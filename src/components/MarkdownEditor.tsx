import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import CodeMirror from "@uiw/react-codemirror";
import { markdown } from "@codemirror/lang-markdown";
import {
  autocompletion,
  type CompletionContext,
} from "@codemirror/autocomplete";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  Check,
  ChevronDown,
  Columns2,
  Eye,
  FileClock,
  Link2,
  Lock,
  Minus,
  Pencil,
  Plus,
  Save,
  SlidersHorizontal,
  TriangleAlert,
  UserPlus,
  Users,
  X,
  ZoomIn,
} from "lucide-react";
import {
  markdownWithWikiLinks,
  noteReferenceFromHref,
  resolveNoteHref,
  wikiLinkCompletion,
} from "../lib/wiki";
import {
  assetIdFromRef,
  assetUrlTransform,
  uploadPlaceholder,
  uploadToken,
} from "../lib/assets";
import { EditorView } from "@codemirror/view";
import { api } from "../services/api";
import { personLabel } from "../lib/people";
import { noteShareUrl } from "../lib/noteLinks";
import type {
  Area,
  Note,
  NoteShare,
  NoteVersion,
  PendingAccessRequest,
  PersonRef,
  Sensitivity,
  ShareAccess,
} from "../types";

type SaveState = "saved" | "dirty" | "saving" | "error";

/**
 * Nivel de zoom de lectura: una sola palanca que sube tamaño de letra y, como
 * --measure está en `ch`, el ancho del bloque. Se guarda en localStorage para
 * que la preferencia se mantenga entre todas las notas.
 */
const READING_ZOOM_KEY = "kb-reading-scale";
const READING_ZOOM_MIN = 1;
const READING_ZOOM_MAX = 1.8;
const READING_ZOOM_STEP = 0.1;

function readStoredZoom(): number {
  const stored = Number(localStorage.getItem(READING_ZOOM_KEY));
  return stored >= READING_ZOOM_MIN && stored <= READING_ZOOM_MAX ? stored : 1;
}

interface Props {
  note: Note;
  notes: Note[];
  areas: Area[];
  canEdit: boolean;
  onSaved: (note: Note) => void;
  onOpenNote: (slug: string) => void;
  /** Pide abrir el panel Compartir (llega desde el enlace del correo de una solicitud de acceso). */
  openAccessPanel?: boolean;
  /** Avisa que el pedido ya se atendió, para que no se repita al volver a esta nota. */
  onAccessPanelOpened?: () => void;
}

export function MarkdownEditor({
  note,
  notes,
  areas,
  canEdit,
  onSaved,
  onOpenNote,
  openAccessPanel = false,
  onAccessPanelOpened,
}: Props) {
  const [title, setTitle] = useState(note.title);
  const [body, setBody] = useState(note.body);
  const [sensitivity, setSensitivity] = useState<Sensitivity>(note.sensitivity);
  const [visibleTo, setVisibleTo] = useState(note.visibleTo);
  const [sharedWith, setSharedWith] = useState<NoteShare[]>(
    note.sharedWith ?? [],
  );
  const [accessOpen, setAccessOpen] = useState(false);
  useEffect(() => {
    if (!openAccessPanel) return;
    setAccessOpen(true);
    onAccessPanelOpened?.();
  }, [openAccessPanel, onAccessPanelOpened]);
  const [linkCopied, setLinkCopied] = useState(false);
  // Quien administra la nota decide quién más accede; sin el dato (mocks) manda el permiso de edición.
  const canAdmin = note.permissions?.canAdmin ?? canEdit;
  const confidential = sensitivity === "confidential";
  const [mode, setMode] = useState<"edit" | "split" | "preview">("preview");
  const [readingScale, setReadingScale] = useState(readStoredZoom);
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [historyVersions, setHistoryVersions] = useState<NoteVersion[] | null>(
    null,
  );
  const [conflict, setConflict] = useState<Note | null>(null);
  const [uploading, setUploading] = useState(0);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const baseVersion = useRef(note.version);
  const dirty = useRef(false);
  /**
   * CodeMirror extensions are memoized, so a handler defined inside them would capture the first
   * render's props forever. The extension calls through this ref, which every render refreshes.
   */
  const onImagesDropped = useRef<(files: File[], view: EditorView) => boolean>(
    () => false,
  );

  useEffect(() => {
    setTitle(note.title);
    setBody(note.body);
    setSensitivity(note.sensitivity);
    setVisibleTo(note.visibleTo);
    setSharedWith(note.sharedWith ?? []);
    baseVersion.current = note.version;
    dirty.current = false;
    setSaveState("saved");
    if (!canEdit) setMode("preview");
  }, [
    note.id,
    note.version,
    note.title,
    note.body,
    note.sensitivity,
    note.visibleTo,
    note.sharedWith,
    canEdit,
  ]);

  useEffect(() => {
    localStorage.setItem(READING_ZOOM_KEY, String(readingScale));
  }, [readingScale]);

  function adjustZoom(delta: number) {
    setReadingScale((current) => {
      const next = Math.round((current + delta) * 100) / 100;
      return Math.min(READING_ZOOM_MAX, Math.max(READING_ZOOM_MIN, next));
    });
  }

  const extensions = useMemo(() => {
    const wikiCompletion = (context: CompletionContext) => {
      const before = context.state.sliceDoc(
        Math.max(0, context.pos - 80),
        context.pos,
      );
      const match = before.match(/\[\[([^\]]*)$/);
      if (!match) return null;
      const followingText = context.state.sliceDoc(
        context.pos,
        context.pos + 2,
      );
      return {
        from: context.pos - match[1].length,
        options: notes
          .filter((item) => !item.archived)
          .map((item) => ({
            label: item.title,
            detail: areas.find((area) => area.key === item.area)?.name,
            type: item.kind === "note" ? "text" : "keyword",
            apply: wikiLinkCompletion(item.title, followingText),
          })),
      };
    };
    const handleTransfer = (
      transfer: DataTransfer | null,
      view: EditorView,
    ) => {
      const images = Array.from(transfer?.files ?? []).filter((file) =>
        file.type.startsWith("image/"),
      );
      if (images.length === 0) return false;
      return onImagesDropped.current(images, view);
    };

    return [
      markdown(),
      autocompletion({ override: [wikiCompletion], activateOnTyping: true }),
      // Returning true tells CodeMirror we handled it, which suppresses the default paste/drop.
      EditorView.domEventHandlers({
        paste: (event, view) => handleTransfer(event.clipboardData, view),
        drop: (event, view) => handleTransfer(event.dataTransfer, view),
      }),
    ];
  }, [notes, areas]);

  function changed() {
    dirty.current = true;
    setSaveState("dirty");
  }

  /** Swaps a placeholder for its final text wherever it currently sits in the document. */
  function replaceText(view: EditorView, find: string, insert: string) {
    const from = view.state.doc.toString().indexOf(find);
    if (from < 0) return;
    view.dispatch({ changes: { from, to: from + find.length, insert } });
  }

  async function uploadImages(files: File[], view: EditorView) {
    setUploadError(null);
    for (const file of files) {
      const placeholder = uploadPlaceholder(file.name, uploadToken());
      view.dispatch(view.state.replaceSelection(placeholder));
      setUploading((count) => count + 1);
      try {
        // The asset inherits the note's visibility so an image is never easier to reach
        // than the note that illustrates it.
        const asset = await api.uploadAsset(file, note.area, {
          sensitivity,
          visibleTo,
        });
        replaceText(view, placeholder, asset.markdown);
      } catch (reason) {
        replaceText(view, placeholder, "");
        setUploadError(
          reason instanceof Error
            ? reason.message
            : `No se pudo subir ${file.name}`,
        );
      } finally {
        setUploading((count) => count - 1);
      }
    }
  }

  useEffect(() => {
    onImagesDropped.current = (files, view) => {
      if (!canEdit) return false;
      void uploadImages(files, view);
      return true;
    };
  });

  async function save(forceVersion?: number) {
    if (!canEdit || !dirty.current) return;
    setSaveState("saving");
    try {
      const saved = await api.saveNote(
        note.id,
        {
          title,
          body,
          sensitivity,
          visibleTo,
          ...(canAdmin ? { sharedWith } : {}),
        },
        forceVersion ?? baseVersion.current,
      );
      baseVersion.current = saved.version;
      dirty.current = false;
      setSaveState("saved");
      setConflict(null);
      onSaved(saved);
    } catch (reason) {
      if (reason instanceof Error && reason.message === "VERSION_CONFLICT") {
        setConflict(await api.getNote(note.slug));
      }
      setSaveState("error");
    }
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(noteShareUrl(note.slug));
      setLinkCopied(true);
      window.setTimeout(() => setLinkCopied(false), 1800);
    } catch {
      // Sin permiso de portapapeles: al menos deja el enlace visible para copiarlo a mano.
      window.prompt("Copia el enlace de la nota", noteShareUrl(note.slug));
    }
  }

  async function openHistory() {
    // El historial (con nombres) se pide recién al abrirlo: no pesa en la carga de la nota.
    setHistoryVersions(null);
    setHistoryOpen(true);
    try {
      setHistoryVersions(await api.getVersions(note.slug));
    } catch {
      setHistoryVersions(note.versions);
    }
  }

  useEffect(() => {
    if (!dirty.current || !canEdit) return;
    // Hold off while an upload is running: otherwise autosave persists the "Subiendo…"
    // placeholder. Dropping back to zero re-runs this effect and saves the final body.
    if (uploading > 0) return;
    const timer = window.setTimeout(() => void save(), 1200);
    return () => window.clearTimeout(timer);
    // Inputs intentionally drive autosave; save is stable enough for this local adapter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [title, body, sensitivity, visibleTo, sharedWith, canEdit, uploading]);

  const status = {
    saved: (
      <>
        <Check size={13} /> Guardado
      </>
    ),
    dirty: <>Cambios pendientes</>,
    saving: (
      <>
        <span className="loader small" /> Guardando
      </>
    ),
    error: (
      <>
        <TriangleAlert size={13} /> Revisa el conflicto
      </>
    ),
  }[saveState];

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-ink">
      <header className="editor-header flex min-h-[62px] items-center gap-3 border-b border-line px-5">
        <div className="min-w-0 flex-1">
          <div className="mb-1 flex items-center gap-2 text-2xs uppercase tracking-label text-muted">
            {note.kind !== "note" && (
              <span className="rounded bg-accent/10 px-1.5 py-0.5 text-accent">
                {note.kind === "index"
                  ? "Índice del área"
                  : "Registro del área"}
              </span>
            )}
            <span>v{baseVersion.current}</span>
          </div>
          <input
            value={title}
            readOnly={!canEdit}
            onChange={(event) => {
              setTitle(event.target.value);
              changed();
            }}
            className="w-full truncate border-0 bg-transparent p-0 font-display text-lg font-medium text-fg outline-none ring-0 focus:ring-0"
          />
        </div>
        <div className={`save-status ${uploading > 0 ? "saving" : saveState}`}>
          {uploading > 0 ? (
            <>
              <span className="loader small" /> Subiendo{" "}
              {uploading > 1 ? `${uploading} imágenes` : "imagen"}
            </>
          ) : (
            status
          )}
        </div>
        <button
          className="icon-button"
          title={linkCopied ? "Enlace copiado" : "Copiar enlace"}
          aria-label="Copiar enlace de la nota"
          onClick={() => void copyLink()}
        >
          {linkCopied ? <Check size={17} /> : <Link2 size={17} />}
        </button>
        <button
          className="icon-button"
          title="Historial"
          onClick={() => void openHistory()}
        >
          <FileClock size={17} />
        </button>
        {canEdit && (
          <button
            className="icon-button"
            title="Guardar ahora"
            onClick={() => void save()}
          >
            <Save size={17} />
          </button>
        )}
        <div className="hidden rounded-lg border border-line bg-sunken p-1 sm:flex">
          <button
            className={`mode-button ${mode === "edit" ? "active" : ""}`}
            title="Editar"
            onClick={() => setMode("edit")}
            disabled={!canEdit}
          >
            <Pencil size={14} />
          </button>
          <button
            className={`mode-button ${mode === "split" ? "active" : ""}`}
            title="Dividir"
            onClick={() => setMode("split")}
            disabled={!canEdit}
          >
            <Columns2 size={14} />
          </button>
          <button
            className={`mode-button ${mode === "preview" ? "active" : ""}`}
            title="Vista previa"
            onClick={() => setMode("preview")}
          >
            <Eye size={14} />
          </button>
        </div>
      </header>
      <div className="mobile-editor-toolbar">
        {canEdit && (
          <button
            className={mode === "edit" ? "active" : ""}
            onClick={() => setMode("edit")}
          >
            <Pencil size={15} /> Editar
          </button>
        )}
        <button
          className={mode !== "edit" ? "active" : ""}
          onClick={() => setMode("preview")}
        >
          <Eye size={15} /> Vista previa
        </button>
      </div>

      <div className={`editor-grid mode-${mode}`}>
        {mode !== "preview" && (
          <div className="min-h-0 overflow-auto border-r border-line">
            <CodeMirror
              value={body}
              extensions={extensions}
              onChange={(value) => {
                setBody(value);
                changed();
              }}
              editable={canEdit}
              theme="dark"
              basicSetup={{
                lineNumbers: false,
                foldGutter: false,
                highlightActiveLineGutter: false,
              }}
              className="min-h-full"
            />
          </div>
        )}
        {mode !== "edit" && (
          <div className="reading-pane">
            <div className="reading-zoom">
              <button
                type="button"
                aria-label="Reducir tamaño de lectura"
                title="Reducir"
                onClick={() => adjustZoom(-READING_ZOOM_STEP)}
                disabled={readingScale <= READING_ZOOM_MIN + 0.001}
              >
                <Minus size={14} />
              </button>
              <span className="reading-zoom-value">
                <ZoomIn size={13} />
                {Math.round(readingScale * 100)}%
              </span>
              <button
                type="button"
                aria-label="Ampliar tamaño de lectura"
                title="Ampliar"
                onClick={() => adjustZoom(READING_ZOOM_STEP)}
                disabled={readingScale >= READING_ZOOM_MAX - 0.001}
              >
                <Plus size={14} />
              </button>
            </div>
            <article
              className="markdown-body px-7 py-8 lg:px-10"
              style={{ "--reading-scale": readingScale } as CSSProperties}
            >
              <ReactMarkdown
                remarkPlugins={[remarkGfm]}
                urlTransform={assetUrlTransform}
                components={{
                  img: ({ src, alt, ...props }) => {
                    const assetId = assetIdFromRef(
                      typeof src === "string" ? src : undefined,
                    );
                    return (
                      <img
                        {...props}
                        src={assetId ? api.assetUrl(assetId) : src}
                        alt={alt ?? ""}
                        loading="lazy"
                        className="kb-asset"
                      />
                    );
                  },
                  a: ({ href, children }) => {
                    const reference = noteReferenceFromHref(href);
                    const link = resolveNoteHref(href, note, notes);
                    const target = link?.target;
                    if (reference) {
                      return (
                        <button
                          type="button"
                          className={`wiki-link ${target ? "" : link?.restricted ? "restricted" : "unresolved"}`}
                          onClick={() => target && onOpenNote(target.slug)}
                          title={
                            target
                              ? `Abrir ${target.title}`
                              : link?.restricted
                                ? "No tienes acceso a esta nota"
                                : "La nota referenciada todavía no existe"
                          }
                        >
                          {children}
                        </button>
                      );
                    }
                    return (
                      <a href={href} target="_blank" rel="noreferrer">
                        {children}
                      </a>
                    );
                  },
                }}
              >
                {markdownWithWikiLinks(body)}
              </ReactMarkdown>
            </article>
          </div>
        )}
      </div>

      {uploadError && (
        <div className="flex items-center gap-2 border-t border-line bg-warn/10 px-5 py-2 text-xs text-warn">
          <TriangleAlert size={13} />
          <span className="flex-1">{uploadError}</span>
          <button
            onClick={() => setUploadError(null)}
            title="Descartar"
            className="text-muted hover:text-fg"
          >
            <X size={13} />
          </button>
        </div>
      )}

      {canEdit && (
        <footer className="editor-settings-footer flex min-h-11 items-center gap-3 border-t border-line px-5 text-xs text-muted">
          <button
            className="mobile-editor-settings"
            onClick={() => setSettingsOpen(true)}
          >
            <SlidersHorizontal size={15} /> Visibilidad y acceso
          </button>
          <span className="relative">
            <select
              value={sensitivity}
              onChange={(event) => {
                setSensitivity(event.target.value as Sensitivity);
                changed();
              }}
              disabled={confidential && !canAdmin}
              className="appearance-none border-0 bg-transparent py-1 pl-0 pr-5 text-xs text-muted ring-0 focus:text-fg focus:ring-0"
            >
              <option value="public_org">Público en la organización</option>
              <option value="internal_area">Interno del área</option>
              <option value="confidential" disabled={!canAdmin}>
                Confidencial
              </option>
            </select>
            <ChevronDown
              size={12}
              className="pointer-events-none absolute right-0 top-1/2 -translate-y-1/2"
            />
          </span>
          <span className="h-3 w-px bg-line" />
          <button
            className="flex items-center gap-1.5 hover:text-fg"
            onClick={() => setAccessOpen(true)}
            title="Personas con acceso individual"
          >
            <Users size={13} />
            {sharedWith.length > 0
              ? `Compartida con ${sharedWith.length}`
              : canAdmin
                ? "Compartir"
                : "Sin accesos individuales"}
          </button>
          {confidential ? (
            <span className="flex items-center gap-1.5">
              <Lock size={12} /> Solo el creador y las personas con acceso
            </span>
          ) : (
            <span>Visible en</span>
          )}
          {!confidential &&
            areas.map((area) => (
              <label key={area.key} className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={visibleTo.includes(area.key)}
                  onChange={(event) => {
                    setVisibleTo((current) =>
                      event.target.checked
                        ? [...current, area.key]
                        : current.filter((key) => key !== area.key),
                    );
                    changed();
                  }}
                  className="h-4 w-4 rounded-xs border-control bg-sunken text-accent"
                />
                {area.name}
              </label>
            ))}
        </footer>
      )}

      {settingsOpen && (
        <div
          className="mobile-sheet-backdrop"
          onClick={() => setSettingsOpen(false)}
        >
          <section
            className="mobile-sheet"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="mobile-sheet-handle" />
            <div className="mobile-sheet-head">
              <div>
                <p className="eyebrow">Configuración</p>
                <h2>Visibilidad de la nota</h2>
              </div>
              <button
                className="icon-button"
                aria-label="Cerrar visibilidad"
                onClick={() => setSettingsOpen(false)}
              >
                <X size={18} />
              </button>
            </div>
            <div className="space-y-5 px-5 pb-6">
              <label className="block">
                <span className="field-label">Sensibilidad</span>
                <select
                  value={sensitivity}
                  onChange={(event) => {
                    setSensitivity(event.target.value as Sensitivity);
                    changed();
                  }}
                  disabled={confidential && !canAdmin}
                  className="field"
                >
                  <option value="public_org">Público en la organización</option>
                  <option value="internal_area">Interno del área</option>
                  <option value="confidential" disabled={!canAdmin}>
                    Confidencial
                  </option>
                </select>
              </label>
              <button
                className="secondary-button h-11 w-full"
                onClick={() => setAccessOpen(true)}
              >
                <Users size={15} />
                {sharedWith.length > 0
                  ? `Compartida con ${sharedWith.length}`
                  : "Personas con acceso"}
              </button>
              {!confidential && (
                <fieldset>
                  <legend className="field-label">Visible en áreas</legend>
                  <div className="space-y-2">
                    {areas.map((area) => (
                      <label key={area.key} className="mobile-check-row">
                        <span
                          className="h-2.5 w-2.5 rounded-full"
                          style={{ backgroundColor: area.color }}
                        />
                        <span className="min-w-0 flex-1 truncate">
                          {area.name}
                        </span>
                        <input
                          type="checkbox"
                          checked={visibleTo.includes(area.key)}
                          onChange={(event) => {
                            setVisibleTo((current) =>
                              event.target.checked
                                ? [...current, area.key]
                                : current.filter((key) => key !== area.key),
                            );
                            changed();
                          }}
                        />
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}
              <button
                className="primary-button h-11 w-full"
                onClick={() => setSettingsOpen(false)}
              >
                Listo
              </button>
            </div>
          </section>
        </div>
      )}
      {historyOpen && (
        <HistoryDialog
          note={note}
          versions={historyVersions}
          local={{ title, body }}
          onClose={() => setHistoryOpen(false)}
        />
      )}
      {accessOpen && (
        <AccessDialog
          noteSlug={note.slug}
          owner={note.createdBy ?? null}
          shares={sharedWith}
          editable={canAdmin}
          confidential={confidential}
          onChange={(next) => {
            setSharedWith(next);
            changed();
          }}
          beforeDecide={() => save()}
          onDecided={onSaved}
          onClose={() => setAccessOpen(false)}
        />
      )}
      {conflict && (
        <ConflictDialog
          local={{ title, body }}
          remote={conflict}
          onKeepRemote={() => {
            setTitle(conflict.title);
            setBody(conflict.body);
            baseVersion.current = conflict.version;
            dirty.current = false;
            setConflict(null);
            setSaveState("saved");
            onSaved(conflict);
          }}
          onKeepLocal={() => {
            baseVersion.current = conflict.version;
            dirty.current = true;
            void save(conflict.version);
          }}
        />
      )}
    </div>
  );
}

function HistoryDialog({
  note,
  versions,
  local,
  onClose,
}: {
  note: Note;
  /** `null` mientras se cargan. */
  versions: NoteVersion[] | null;
  local: { title: string; body: string };
  onClose: () => void;
}) {
  const [selected, setSelected] = useState<number | null>(null);
  const list = versions ?? [];
  const chosen =
    list.find((version) => version.version === selected) ??
    list.find((version) => version.version < note.version) ??
    list[0];

  return (
    <div className="modal-backdrop">
      <div className="modal-card max-w-6xl">
        <div className="modal-head">
          <div>
            <p className="eyebrow">Historial</p>
            <h2>Quién cambió la nota y cuándo</h2>
          </div>
          <button className="text-muted hover:text-fg" onClick={onClose}>
            Cerrar
          </button>
        </div>
        <div className="grid min-h-0 md:grid-cols-[16rem_1fr]">
          <ol className="max-h-[60vh] overflow-auto border-b border-line md:border-b-0 md:border-r">
            {versions === null && (
              <li className="flex items-center gap-2 px-4 py-3 text-xs text-muted">
                <span className="loader small" /> Cargando historial…
              </li>
            )}
            {versions?.length === 0 && (
              <li className="px-4 py-3 text-xs text-muted">
                No hay versiones registradas.
              </li>
            )}
            {list.map((version, index) => {
              const previous = list[index + 1];
              const accessChanged =
                previous !== undefined &&
                (previous.sensitivity !== version.sensitivity ||
                  shareKey(previous.sharedWith) !==
                    shareKey(version.sharedWith));
              return (
                <li key={version.version}>
                  <button
                    className={`w-full px-4 py-3 text-left text-xs hover:bg-sunken ${
                      chosen?.version === version.version ? "bg-sunken" : ""
                    }`}
                    onClick={() => setSelected(version.version)}
                    title={version.editedByEmail}
                  >
                    <span className="flex items-center justify-between gap-2">
                      <strong className="truncate text-fg">
                        {version.editedBy}
                      </strong>
                      <span className="text-muted">v{version.version}</span>
                    </span>
                    <span className="mt-1 block text-muted">
                      {version.editedAt
                        ? new Date(version.editedAt).toLocaleString("es-PE")
                        : "Sin fecha"}
                    </span>
                    {accessChanged && (
                      <span className="mt-1 flex items-center gap-1 text-warn">
                        <Lock size={11} /> Cambió el acceso
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ol>
          <div className="compare-grid">
            <ComparePane
              label={`v${chosen?.version ?? note.version}`}
              meta={
                chosen
                  ? `${chosen.editedBy} · ${chosen.editedAt ? new Date(chosen.editedAt).toLocaleString("es-PE") : ""}`
                  : "No hay una versión anterior"
              }
              body={chosen?.body ?? "Esta es la primera versión de la nota."}
            />
            <ComparePane
              label={`Actual · v${note.version}`}
              meta="Versión local"
              body={local.body}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

function shareKey(shares: NoteShare[] | undefined): string {
  return (shares ?? [])
    .map((share) => `${share.user.id}:${share.access}`)
    .sort()
    .join(",");
}

/**
 * Accesos individuales. Quien administra la nota agrega personas del directorio y elige si
 * pueden solo leer o también editar; el resto solo ve la lista.
 */
function AccessDialog({
  noteSlug,
  owner,
  shares,
  editable,
  confidential,
  onChange,
  beforeDecide,
  onDecided,
  onClose,
}: {
  noteSlug: string;
  owner: PersonRef | null;
  shares: NoteShare[];
  editable: boolean;
  confidential: boolean;
  onChange: (shares: NoteShare[]) => void;
  /** Guarda lo pendiente antes de que el servidor cambie la versión de la nota. */
  beforeDecide: () => Promise<void>;
  onDecided: (note: Note) => void;
  onClose: () => void;
}) {
  const [requests, setRequests] = useState<PendingAccessRequest[]>([]);
  const [deciding, setDeciding] = useState<string | null>(null);
  const [decideError, setDecideError] = useState<string | null>(null);

  useEffect(() => {
    if (!editable) return;
    let cancelled = false;
    api
      .getAccessRequests(noteSlug)
      .then((items) => !cancelled && setRequests(items))
      .catch(() => !cancelled && setRequests([]));
    return () => {
      cancelled = true;
    };
  }, [noteSlug, editable]);

  async function decide(
    request: PendingAccessRequest,
    approve: boolean,
    access?: ShareAccess,
  ) {
    setDeciding(request.id);
    setDecideError(null);
    try {
      await beforeDecide();
      const updated = await api.decideAccessRequest(
        request.id,
        approve,
        access,
      );
      setRequests((current) =>
        current.filter((item) => item.id !== request.id),
      );
      onDecided(updated);
    } catch (reason) {
      setDecideError(
        reason instanceof Error
          ? reason.message
          : "No se pudo resolver la solicitud.",
      );
    } finally {
      setDeciding(null);
    }
  }

  const [query, setQuery] = useState("");
  const [results, setResults] = useState<PersonRef[]>([]);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    if (!editable) return;
    let cancelled = false;
    setSearching(true);
    const timer = window.setTimeout(() => {
      api
        .searchPeople(query)
        .then((people) => !cancelled && setResults(people))
        .catch(() => !cancelled && setResults([]))
        .finally(() => !cancelled && setSearching(false));
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, editable]);

  const taken = new Set([owner?.id, ...shares.map((share) => share.user.id)]);
  const candidates = results.filter((person) => !taken.has(person.id));

  function setAccess(id: string, access: ShareAccess) {
    onChange(
      shares.map((share) =>
        share.user.id === id ? { ...share, access } : share,
      ),
    );
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card max-w-lg p-6"
        onClick={(event) => event.stopPropagation()}
      >
        <p className="eyebrow">Acceso</p>
        <h2 className="mt-1 text-lg font-medium">Personas con acceso</h2>
        <p className="mt-2 text-xs leading-5 text-muted">
          {confidential
            ? "Nota confidencial: además del creador y los administradores de la organización, solo la ven las personas de esta lista."
            : "Estas personas acceden además de quienes ya pueden por el área."}
        </p>

        {requests.length > 0 && (
          <section className="mt-5 rounded-lg border border-accent/20 bg-accent/5 p-3">
            <p className="text-xs font-medium text-fg">
              Solicitudes pendientes ({requests.length})
            </p>
            <ul className="mt-2 space-y-3">
              {requests.map((request) => (
                <li key={request.id} className="text-sm">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="min-w-0 truncate">
                      {personLabel(request.requester)}
                      {request.requester.email && request.requester.name && (
                        <span className="ml-2 text-xs text-muted">
                          {request.requester.email}
                        </span>
                      )}
                    </span>
                    <span className="flex-none text-xs text-muted">
                      Pide {request.access === "write" ? "edición" : "lectura"}
                    </span>
                  </div>
                  {request.message && (
                    <p className="mt-1 text-xs italic text-muted">
                      “{request.message}”
                    </p>
                  )}
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button
                      className="secondary-button h-8 text-xs"
                      disabled={deciding !== null}
                      onClick={() => void decide(request, true, "read")}
                    >
                      Dar lectura
                    </button>
                    <button
                      className="secondary-button h-8 text-xs"
                      disabled={deciding !== null}
                      onClick={() => void decide(request, true, "write")}
                    >
                      Dar edición
                    </button>
                    <button
                      className="secondary-button h-8 text-xs text-warn"
                      disabled={deciding !== null}
                      onClick={() => void decide(request, false)}
                    >
                      Rechazar
                    </button>
                  </div>
                </li>
              ))}
            </ul>
            {decideError && (
              <p className="mt-2 text-xs text-warn">{decideError}</p>
            )}
          </section>
        )}

        <ul className="mt-5 space-y-2">
          {owner && (
            <li className="flex items-center justify-between gap-3 text-sm">
              <span className="min-w-0 truncate">
                {personLabel(owner)}
                {owner.email && owner.name && (
                  <span className="ml-2 text-xs text-muted">{owner.email}</span>
                )}
              </span>
              <span className="text-xs text-muted">Creador</span>
            </li>
          )}
          {shares.map((share) => (
            <li
              key={share.user.id}
              className="flex items-center justify-between gap-3 text-sm"
            >
              <span className="min-w-0 truncate">
                {personLabel(share.user)}
                {share.user.email && share.user.name && (
                  <span className="ml-2 text-xs text-muted">
                    {share.user.email}
                  </span>
                )}
              </span>
              {editable ? (
                <span className="flex flex-none items-center gap-2">
                  <select
                    value={share.access}
                    onChange={(event) =>
                      setAccess(
                        share.user.id,
                        event.target.value as ShareAccess,
                      )
                    }
                    className="field h-8 py-0 text-xs"
                  >
                    <option value="read">Puede leer</option>
                    <option value="write">Puede editar</option>
                  </select>
                  <button
                    className="icon-button"
                    aria-label={`Quitar a ${personLabel(share.user)}`}
                    onClick={() =>
                      onChange(
                        shares.filter((item) => item.user.id !== share.user.id),
                      )
                    }
                  >
                    <X size={15} />
                  </button>
                </span>
              ) : (
                <span className="text-xs text-muted">
                  {share.access === "write" ? "Puede editar" : "Puede leer"}
                </span>
              )}
            </li>
          ))}
          {shares.length === 0 && (
            <li className="text-xs text-muted">
              Nadie tiene acceso individual todavía.
            </li>
          )}
        </ul>

        {editable && (
          <div className="mt-6">
            <label className="block">
              <span className="field-label">Agregar persona</span>
              <input
                autoFocus
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                className="field"
                placeholder="Busca por nombre o correo"
              />
            </label>
            <ul className="mt-2 max-h-48 overflow-auto">
              {searching && candidates.length === 0 && (
                <li className="px-1 py-2 text-xs text-muted">Buscando…</li>
              )}
              {!searching && candidates.length === 0 && (
                <li className="px-1 py-2 text-xs text-muted">
                  Sin resultados.
                </li>
              )}
              {candidates.map((person) => (
                <li key={person.id}>
                  <button
                    className="flex w-full items-center gap-2 rounded px-1 py-2 text-left text-sm hover:bg-sunken"
                    onClick={() =>
                      onChange([...shares, { user: person, access: "read" }])
                    }
                  >
                    <UserPlus size={14} className="flex-none text-muted" />
                    <span className="min-w-0 truncate">
                      {personLabel(person)}
                      {person.name && person.email && (
                        <span className="ml-2 text-xs text-muted">
                          {person.email}
                        </span>
                      )}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="mt-6 flex justify-end">
          <button className="primary-button" onClick={onClose}>
            Listo
          </button>
        </div>
      </div>
    </div>
  );
}

function ConflictDialog({
  local,
  remote,
  onKeepRemote,
  onKeepLocal,
}: {
  local: { title: string; body: string };
  remote: Note;
  onKeepRemote: () => void;
  onKeepLocal: () => void;
}) {
  return (
    <div className="modal-backdrop">
      <div className="modal-card max-w-5xl">
        <div className="modal-head">
          <div>
            <p className="eyebrow text-warn">Conflicto de edición</p>
            <h2>La nota cambió mientras editabas</h2>
            <p>
              Compara ambas versiones antes de decidir. Nada se sobrescribirá
              automáticamente.
            </p>
          </div>
        </div>
        <div className="compare-grid">
          <ComparePane
            label="Tus cambios"
            meta={local.title}
            body={local.body}
          />
          <ComparePane
            label={`Remota · v${remote.version}`}
            meta={`${remote.updatedBy} · ${new Date(remote.updatedAt).toLocaleString("es-PE")}`}
            body={remote.body}
          />
        </div>
        <div className="flex justify-end gap-3 border-t border-line p-4">
          <button className="secondary-button" onClick={onKeepRemote}>
            Usar versión remota
          </button>
          <button className="primary-button" onClick={onKeepLocal}>
            Conservar mis cambios
          </button>
        </div>
      </div>
    </div>
  );
}

function ComparePane({
  label,
  meta,
  body,
}: {
  label: string;
  meta: string;
  body: string;
}) {
  return (
    <section className="min-w-0">
      <div className="border-b border-line px-5 py-3">
        <strong className="text-sm">{label}</strong>
        <p className="mt-1 text-xs text-muted">{meta}</p>
      </div>
      <pre className="max-h-[55vh] overflow-auto whitespace-pre-wrap p-5 font-mono text-xs leading-6 text-fg-2">
        {body}
      </pre>
    </section>
  );
}

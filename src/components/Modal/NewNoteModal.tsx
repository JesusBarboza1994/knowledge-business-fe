import { BookOpen, Lock } from "lucide-react";
import { useState } from "react";

export function NewNoteDialog({
  areaName,
  onClose,
  onCreate,
}: {
  areaName: string;
  onClose: () => void;
  onCreate: (title: string, confidential: boolean) => void;
}) {
  const [title, setTitle] = useState("");
  const [confidential, setConfidential] = useState(false);

  return (
    <div className="modal-backdrop">
      <form
        className="modal-card max-w-md p-6"
        onSubmit={(event) => {
          event.preventDefault();
          if (title.trim()) void onCreate(title.trim(), confidential);
        }}
      >
        <p className="eyebrow">Nueva nota · {areaName}</p>
        <h2 className="mt-1 text-lg font-medium">¿Qué quieres documentar?</h2>
        <label className="mt-6 block">
          <span className="field-label">Título</span>
          <input
            autoFocus
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            className="field"
            placeholder="Ej. Estrategia de búsqueda"
          />
        </label>
        <p className="mt-2 text-xs text-muted">
          El slug se generará automáticamente a partir del título.
        </p>
        <label className="mt-4 flex items-start gap-3 rounded-lg border border-line px-3 py-3">
          <input
            type="checkbox"
            checked={confidential}
            onChange={(event) => setConfidential(event.target.checked)}
            className="mt-0.5 h-4 w-4 rounded-xs border-control bg-sunken text-accent"
          />
          <span>
            <span className="flex items-center gap-1.5 text-xs font-medium text-fg">
              <Lock size={12} /> Confidencial
            </span>
            <span className="mt-1 block text-xs leading-5 text-muted">
              Solo tú podrás verla, editarla y administrarla. Después podrás
              compartirla con personas concretas.
            </span>
          </span>
        </label>
        <div
          role="note"
          className="mt-4 flex gap-3 rounded-lg border border-accent/20 bg-accent/5 px-3 py-3"
        >
          <BookOpen size={16} className="mt-0.5 flex-none text-accent" />
          <div>
            <p className="text-xs font-medium text-fg">
              Recuerda revisar el índice del área
            </p>
            <p className="mt-1 text-xs leading-5 text-muted">
              Si esta nota debe ser fácil de descubrir, agrégala manualmente al
              índice correspondiente.
            </p>
          </div>
        </div>
        <div className="mt-6 flex justify-end gap-3">
          <button type="button" className="secondary-button" onClick={onClose}>
            Cancelar
          </button>
          <button className="primary-button" disabled={!title.trim()}>
            Crear nota
          </button>
        </div>
      </form>
    </div>
  );
}

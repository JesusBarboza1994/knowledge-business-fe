import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, FileQuestion, Lock, Send } from "lucide-react";
import { api } from "../services/api";
import { ApiError } from "../services/httpApi";
import type { Note, ShareAccess } from "../types";

/**
 * Lo que se ve al abrir por enlace una nota que no está en el mapa del usuario. Puede ser una nota
 * accesible que el mapa aún no conocía (se abre normal), una sin acceso (se puede pedir) o una que
 * no existe. Nunca muestra el título: podría ser confidencial.
 */
export function NoteAccessScreen({
  slug,
  onFound,
}: {
  slug: string;
  onFound: (note: Note) => void;
}) {
  const queryClient = useQueryClient();
  const note = useQuery({
    queryKey: ["note", slug],
    queryFn: () => api.getNote(slug),
    retry: false,
  });
  const forbidden = note.error instanceof ApiError && note.error.status === 403;
  const mine = useQuery({
    queryKey: ["access-request", slug],
    queryFn: () => api.getMyAccessRequest(slug),
    enabled: forbidden,
    retry: false,
  });

  const [access, setAccess] = useState<ShareAccess>("read");
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (note.data) onFound(note.data);
  }, [note.data, onFound]);

  async function send() {
    setSending(true);
    setError(null);
    try {
      const request = await api.requestAccess(slug, access, message.trim());
      queryClient.setQueryData(["access-request", slug], request);
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "No se pudo enviar la solicitud.",
      );
    } finally {
      setSending(false);
    }
  }

  if (note.isLoading || note.data || (forbidden && mine.isLoading)) {
    return (
      <div className="grid flex-1 place-items-center text-sm text-muted">
        <span className="flex items-center gap-3">
          <span className="loader" /> Abriendo nota…
        </span>
      </div>
    );
  }

  if (!forbidden) {
    return (
      <div className="grid flex-1 place-items-center px-4">
        <div className="max-w-sm text-center">
          <FileQuestion size={28} className="mx-auto text-muted" />
          <h2 className="mt-4 font-medium">Esta nota no existe</h2>
          <p className="mt-2 text-sm text-muted">
            Puede que el enlace esté mal escrito o que la nota se haya
            archivado.
          </p>
        </div>
      </div>
    );
  }

  const pending = mine.data?.status === "pending" ? mine.data : null;

  return (
    <div className="grid flex-1 place-items-center overflow-auto px-4 py-8">
      <div className="w-full max-w-md">
        <Lock size={28} className="text-muted" />
        <h2 className="mt-4 text-lg font-medium">
          No tienes acceso a esta nota
        </h2>
        {pending ? (
          <div
            role="status"
            className="mt-4 flex gap-3 rounded-lg border border-accent/20 bg-accent/5 px-3 py-3"
          >
            <Check size={16} className="mt-0.5 flex-none text-accent" />
            <div>
              <p className="text-sm font-medium text-fg">Solicitud enviada</p>
              <p className="mt-1 text-xs leading-5 text-muted">
                Pediste acceso de{" "}
                {pending.access === "write" ? "edición" : "lectura"}. Te
                avisaremos por correo cuando lo revisen.
              </p>
            </div>
          </div>
        ) : (
          <>
            <p className="mt-2 text-sm text-muted">
              Pide acceso a quien la administra. Recibirá tu solicitud por
              correo.
            </p>
            <fieldset className="mt-6">
              <legend className="field-label">Qué necesitas</legend>
              <div className="mt-2 flex gap-4 text-sm">
                <label className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="access"
                    checked={access === "read"}
                    onChange={() => setAccess("read")}
                  />
                  Leer
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="access"
                    checked={access === "write"}
                    onChange={() => setAccess("write")}
                  />
                  Editar
                </label>
              </div>
            </fieldset>
            <label className="mt-4 block">
              <span className="field-label">Mensaje (opcional)</span>
              <textarea
                value={message}
                maxLength={500}
                onChange={(event) => setMessage(event.target.value)}
                className="field min-h-20"
                placeholder="¿Para qué la necesitas?"
              />
            </label>
            {error && <p className="mt-3 text-xs text-warn">{error}</p>}
            <button
              className="primary-button mt-5"
              disabled={sending}
              onClick={() => void send()}
            >
              <Send size={15} /> {sending ? "Enviando…" : "Solicitar acceso"}
            </button>
          </>
        )}
      </div>
    </div>
  );
}

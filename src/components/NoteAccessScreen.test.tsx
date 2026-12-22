import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { NoteAccessScreen } from "./NoteAccessScreen";
import { ApiError } from "../services/httpApi";

const getNote = vi.fn();
const getMyAccessRequest = vi.fn();
const requestAccess = vi.fn();

vi.mock("../services/api", () => ({
  api: {
    getNote: (...args: unknown[]) => getNote(...args),
    getMyAccessRequest: (...args: unknown[]) => getMyAccessRequest(...args),
    requestAccess: (...args: unknown[]) => requestAccess(...args),
  },
}));

function renderScreen(onFound = vi.fn()) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <NoteAccessScreen slug="plan-2027" onFound={onFound} />
    </QueryClientProvider>,
  );
  return onFound;
}

describe("NoteAccessScreen", () => {
  beforeEach(() => {
    getNote.mockReset();
    getMyAccessRequest.mockReset().mockResolvedValue(null);
    requestAccess.mockReset();
  });

  it("sin acceso: permite pedir edición con un mensaje, sin mostrar el título", async () => {
    getNote.mockRejectedValue(new ApiError("Forbidden", 403));
    requestAccess.mockResolvedValue({
      id: "r1",
      status: "pending",
      access: "write",
    });
    renderScreen();

    expect(
      await screen.findByText("No tienes acceso a esta nota"),
    ).toBeTruthy();
    expect(screen.queryByText(/Plan 2027/)).toBeNull();

    fireEvent.click(screen.getByLabelText("Editar"));
    fireEvent.change(screen.getByPlaceholderText("¿Para qué la necesitas?"), {
      target: { value: "Reunión" },
    });
    fireEvent.click(screen.getByText("Solicitar acceso"));

    expect(await screen.findByText("Solicitud enviada")).toBeTruthy();
    expect(requestAccess).toHaveBeenCalledWith("plan-2027", "write", "Reunión");
  });

  it("si ya hay una solicitud abierta lo dice en lugar de ofrecer otra", async () => {
    getNote.mockRejectedValue(new ApiError("Forbidden", 403));
    getMyAccessRequest.mockResolvedValue({
      id: "r1",
      status: "pending",
      access: "read",
    });
    renderScreen();

    expect(await screen.findByText("Solicitud enviada")).toBeTruthy();
    expect(screen.queryByText("Solicitar acceso")).toBeNull();
  });

  it("distingue una nota inexistente", async () => {
    getNote.mockRejectedValue(new ApiError("Not found", 404));
    renderScreen();

    expect(await screen.findByText("Esta nota no existe")).toBeTruthy();
    expect(getMyAccessRequest).not.toHaveBeenCalled();
  });

  it("si la nota sí es accesible la entrega para abrirla normal", async () => {
    const note = { id: "n1", slug: "plan-2027" };
    getNote.mockResolvedValue(note);
    const onFound = renderScreen();

    await waitFor(() => expect(onFound).toHaveBeenCalledWith(note));
  });
});

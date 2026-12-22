import type { PersonRef } from '../types'

/** Nombre para mostrar. Un id suelto (como viene en el listado) no le dice nada a una persona. */
export function personLabel(person: PersonRef | null | undefined, fallback = 'Usuario'): string {
  return person?.name || person?.email || fallback
}

/**
 * Ruta propia de cada nota, para poder compartirla como enlace. Debe coincidir con
 * `noteLinkPath` del backend (enlaces de los correos de solicitud de acceso).
 */
export function noteHref(slug: string): string {
  return `/n/${encodeURIComponent(slug)}`;
}

/** Slug de la nota en la URL actual, o `undefined` si la ruta no es de una nota. */
export function noteSlugFromPath(pathname: string): string | undefined {
  const match = pathname.match(/^\/n\/([^/]+)\/?$/);
  if (!match) return undefined;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return undefined;
  }
}

/** Enlace absoluto para copiar y enviar. */
export function noteShareUrl(slug: string): string {
  return `${window.location.origin}${noteHref(slug)}`;
}

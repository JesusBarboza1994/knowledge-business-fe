import { describe, expect, it } from 'vitest'
import { noteHref, noteSlugFromPath } from './noteLinks'

describe('enlaces de notas', () => {
  it('ida y vuelta con slugs con acentos y ñ', () => {
    const slug = 'diseño-de-búsqueda'
    expect(noteSlugFromPath(noteHref(slug))).toBe(slug)
  })

  it('ignora rutas que no son de una nota', () => {
    expect(noteSlugFromPath('/')).toBeUndefined()
    expect(noteSlugFromPath('/conectar-claude')).toBeUndefined()
    expect(noteSlugFromPath('/n/a/b')).toBeUndefined()
  })

  it('no revienta con un escape mal formado', () => {
    expect(noteSlugFromPath('/n/%E0%A4%A')).toBeUndefined()
  })
})

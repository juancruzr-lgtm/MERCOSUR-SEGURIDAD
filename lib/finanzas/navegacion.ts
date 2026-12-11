// Mis finanzas — pestaña y sub-pestaña en la URL, para que «Atrás» del navegador recorra las pantallas
// visitadas en vez de salir de Mis finanzas, y para que recargar vuelva a la misma pantalla.
//
// Se agregan dos parámetros al `?page=finanzas_privado` del panel: `fin` (sección) y `sub` (sub-pestaña).
// La URL sólo PIDE una pantalla: el permiso de Mis finanzas lo sigue resolviendo el panel y el servidor.
// En la URL no viaja ningún dato financiero (ni importes, ni clientes, ni filtros): sólo claves de pantalla.
//
// Funciones puras: se prueban sin navegador (tests/finanzas-navegacion.test.ts).

const CLAVE = /^[a-z_]{1,32}$/

/** Valor del parámetro si es una de las claves admitidas; si no, null. */
export function leerClave<T extends string>(search: string, parametro: string, admitidas: readonly T[]): T | null {
  let v: string | null
  try { v = new URLSearchParams(search).get(parametro) } catch { return null }
  if (!v || !CLAVE.test(v)) return null
  return (admitidas as readonly string[]).includes(v) ? (v as T) : null
}

/** Ruta + query con los parámetros cambiados (null los quita). Conserva los demás (p. ej. `page`). */
export function urlConParametros(pathname: string, search: string, cambios: Record<string, string | null>): string {
  const q = new URLSearchParams(search)
  for (const [k, v] of Object.entries(cambios)) {
    if (v == null) q.delete(k)
    else q.set(k, v)
  }
  const s = q.toString()
  return s ? `${pathname}?${s}` : pathname
}

/** Agrega un paso al historial con esos parámetros (si la URL no cambia, no agrega nada). */
export function pasoEnHistorial(cambios: Record<string, string | null>, estado: Record<string, unknown> = {}) {
  if (typeof window === 'undefined') return
  const actual = `${window.location.pathname}${window.location.search}`
  const url = urlConParametros(window.location.pathname, window.location.search, cambios)
  if (url === actual) return
  // Como en SeccionEnUrl: Next copia su estado interno a la entrada nueva; se pasa sólo lo propio.
  const page = new URLSearchParams(window.location.search).get('page')
  try { window.history.pushState({ seccion: page, ...estado }, '', url) } catch { /* sin historial: sigue en memoria */ }
}

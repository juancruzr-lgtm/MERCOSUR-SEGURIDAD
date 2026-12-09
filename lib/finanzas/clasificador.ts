/**
 * Finanzas — clasificación por reglas y pareo de traspasos entre cuentas propias.
 *
 * Las reglas son DATOS (tabla fin_reglas, condición cifrada): este código no contiene CUIT,
 * nombres, comercios ni cuentas. Cada movimiento recibe UNA clasificación efectiva (la primera
 * regla que aplica, por prioridad); las demás que también aplicaban quedan en `otrasReglas`.
 * Lo que no se puede determinar con los datos va a la bandeja: no se inventa clasificación.
 */

export type Tratamiento = 'operativo' | 'deuda_vieja' | 'reverso' | 'inversion' | 'traspaso_propio' | 'socio' | 'personal' | 'bandeja'

/** Condición de una regla: TODAS las claves presentes deben cumplirse. */
export interface Condicion {
  re?: string // regex sobre la descripción normalizada (mayúsculas, sin acentos)
  tipos?: string // regex sobre la primera línea (tipo de operación)
  cuit?: string // CUIT que debe aparecer en la descripción
  codigo?: string[] // códigos de operación (Banco Municipal)
  comercio?: string // regex sobre la contraparte (2ª línea útil)
  nombre?: string // la contraparte empieza con este nombre
}

export interface Regla {
  id: string
  prioridad: number
  banco: 'galicia' | 'municipal' | 'todos' | 'tarjeta'
  condicion: Condicion
  signo?: '+' | '-' | null
  categoria: string
  detalle?: string | null // «{contraparte}» se reemplaza por el nombre
  tratamiento: Tratamiento
  aBandeja?: boolean
  motivoBandeja?: string | null
  activa?: boolean
}

export interface MovAClasificar { fecha: string; importe: number; descripcion: string; codigo?: string | null }

export interface Clasificacion {
  categoria: string | null
  detalle: string | null
  tratamiento: Tratamiento
  estado: 'clasificado' | 'bandeja'
  reglaId: string | null
  otrasReglas: string[]
  motivoBandeja: string | null
  sugerencia: string | null
}

export const normalizar = (s: string) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim()
export const cuitsEn = (s: string) => Array.from(String(s).matchAll(/\b(\d{2})-?(\d{8})-?(\d)\b/g)).map((m) => m[1] + m[2] + m[3])
const TECNICAS = /^(PROVEEDORES|COELSA|AUTOMATICO|ADMINISTRADO|DEBITO AUTOMATICO AL|\d+)$/i

/** Contraparte = la primera línea útil después del tipo (nombre, comercio o razón social). */
export function contraparte(descripcion: string): string {
  return descripcion.split(' | ').slice(1).find((p) => !TECNICAS.test(p.trim()))?.trim() ?? ''
}

const cacheRe = new Map<string, RegExp>()
const re = (s: string) => { let r = cacheRe.get(s); if (!r) { r = new RegExp(s, 'i'); cacheRe.set(s, r) } return r }

export type Origen = 'galicia' | 'municipal' | 'tarjeta'

/** Las reglas «tarjeta» sólo aplican a consumos de tarjeta, y a esos sólo aplican ellas. */
export function aplica(r: Regla, m: MovAClasificar, banco: Origen): boolean {
  if (r.activa === false) return false
  if (banco === 'tarjeta' ? r.banco !== 'tarjeta' : r.banco !== 'todos' && r.banco !== banco) return false
  if (r.signo === '+' && m.importe <= 0) return false
  if (r.signo === '-' && m.importe >= 0) return false
  const c = r.condicion
  const d = normalizar(m.descripcion)
  if (c.re && !re(c.re).test(d)) return false
  if (c.tipos && !re(c.tipos).test(normalizar(m.descripcion.split(' | ')[0] ?? ''))) return false
  if (c.cuit && !cuitsEn(m.descripcion).includes(c.cuit.replace(/\D/g, ''))) return false
  if (c.codigo && !(m.codigo && c.codigo.includes(m.codigo))) return false
  if (c.comercio && !re(c.comercio).test(normalizar(contraparte(m.descripcion)))) return false
  if (c.nombre && !normalizar(contraparte(m.descripcion)).startsWith(normalizar(c.nombre))) return false
  return Boolean(c.re || c.tipos || c.cuit || c.codigo || c.comercio || c.nombre) // una regla vacía no aplica a todo
}

export function clasificar(m: MovAClasificar, reglas: Regla[], banco: Origen): Clasificacion {
  const orden = [...reglas].sort((a, b) => a.prioridad - b.prioridad)
  const todas = orden.filter((r) => aplica(r, m, banco))
  const ef = todas[0]
  if (!ef) return { categoria: null, detalle: null, tratamiento: 'bandeja', estado: 'bandeja', reglaId: null, otrasReglas: [], motivoBandeja: 'sin_regla', sugerencia: null }
  const det = ef.detalle?.includes('{contraparte}') ? ef.detalle.replace('{contraparte}', contraparte(m.descripcion) || 'sin nombre') : ef.detalle ?? null
  const otras = todas.slice(1).filter((r) => r.categoria !== ef.categoria || r.detalle !== ef.detalle).map((r) => r.id)
  if (ef.aBandeja || ef.tratamiento === 'bandeja') {
    return { categoria: null, detalle: null, tratamiento: 'bandeja', estado: 'bandeja', reglaId: ef.id, otrasReglas: otras,
      motivoBandeja: ef.motivoBandeja ?? 'revisar', sugerencia: ef.categoria ? `${ef.categoria}${det ? ' > ' + det : ''}` : null }
  }
  return { categoria: ef.categoria, detalle: det, tratamiento: ef.tratamiento, estado: 'clasificado', reglaId: ef.id, otrasReglas: otras, motivoBandeja: null, sugerencia: null }
}

/** Escapa un texto literal para usarlo como regex en una regla. */
export const escaparRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Propone la condición de una regla a partir de un movimiento confirmado por el titular.
 * La regla se guarda cifrada y sólo se aplica a lo que se importe después (o si el titular la
 * re-aplica). `por` elige qué identifica al movimiento.
 */
export function condicionDesdeMovimiento(m: MovAClasificar, por: 'cuit' | 'nombre' | 'comercio' | 'texto'): Condicion | null {
  if (por === 'cuit') { const c = cuitsEn(m.descripcion)[0]; return c ? { cuit: c } : null }
  const cp = contraparte(m.descripcion)
  if (por === 'nombre') return cp ? { nombre: normalizar(cp) } : null
  if (por === 'comercio') return cp ? { comercio: '^' + escaparRe(normalizar(cp)) } : null
  const tipo = normalizar(m.descripcion.split(' | ')[0] ?? '')
  return tipo ? { re: '^' + escaparRe(tipo) } : null
}

// ---------- Pareo de traspasos entre cuentas propias ----------
export interface MovPareable { id: string; cuentaId: string; fecha: string; importe: number; tratamiento: Tratamiento; motivoBandeja?: string | null; parId?: string | null }

/** Motivos de bandeja que se resuelven si aparece la contrapartida en otra cuenta propia. */
export const MOTIVOS_PAREABLES = new Set(['credito_sin_ordenante', 'transferencia_sin_destino'])

/**
 * Pares débito ↔ crédito de cuentas distintas, mismo importe con signo opuesto, crédito entre 0 y
 * `dias` días corridos después del débito. Al menos un lado tiene que ser un traspaso propio sin
 * par o un pendiente «pareable». Cada movimiento se usa una sola vez; ante dos candidatos gana
 * el más cercano en fecha.
 */
export function proponerPares(movs: MovPareable[], dias = 3): [string, string][] {
  const candidato = (m: MovPareable) => !m.parId && (m.tratamiento === 'traspaso_propio' || (m.tratamiento === 'bandeja' && MOTIVOS_PAREABLES.has(m.motivoBandeja ?? '')))
  const libres = movs.filter(candidato)
  const debitos = libres.filter((m) => m.importe < 0).sort((a, b) => a.fecha.localeCompare(b.fecha))
  const creditos = libres.filter((m) => m.importe > 0)
  const usados = new Set<string>(), pares: [string, string][] = []
  for (const d of debitos) {
    const t0 = Date.parse(d.fecha)
    const opciones = creditos
      .filter((c) => !usados.has(c.id) && c.cuentaId !== d.cuentaId && c.importe === -d.importe)
      .map((c) => ({ c, dd: (Date.parse(c.fecha) - t0) / 864e5 }))
      .filter((x) => x.dd >= 0 && x.dd <= dias)
      .sort((a, b) => a.dd - b.dd)
    const elegido = opciones[0]?.c
    if (!elegido) continue
    usados.add(elegido.id); usados.add(d.id)
    pares.push([d.id, elegido.id])
  }
  return pares
}

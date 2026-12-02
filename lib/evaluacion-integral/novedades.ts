/**
 * lib/evaluacion-integral/novedades.ts
 *
 * Vinculación de novedades de supervisión con los vigiladores (§9). Aplica
 * igual a registros nuevos e históricos.
 *
 * `supervisiones` no guarda vigilador ni turno: quién cubría se deduce de la
 * cobertura EFECTIVA (registros de asistencia no anulados del objetivo cuyo
 * intervalo contiene la hora de la supervisión; si el registro no tiene
 * salida, el horario del turno). Reglas, en orden:
 *
 *   1. la supervisión identifica al vigilador (valoración rápida o elección
 *      explícita)                                → ese vigilador, «identificado»
 *   2. la novedad es de infraestructura/condiciones del objetivo
 *                                                → novedad del OBJETIVO, contexto
 *   3. un único vigilador cubriendo              → ese vigilador, «por presencia»
 *   4. varios cubriendo y el texto nombra a uno  → ese vigilador, «identificado en el texto»
 *   5. varios cubriendo, novedad general         → todos, «por presencia (general)»
 *   6. nadie determinable                        → sin atribución (no se inventa)
 *
 * Asociar por presencia NO es una falta confirmada: `falta_confirmada` sólo
 * la pone una persona, después de revisar el registro original.
 */

export type TipoAtribucion =
  | 'identificado'
  | 'identificado_texto'
  | 'unico_presente'
  | 'general_presentes'
  | 'objetivo'
  | 'no_determinable'

export const ETIQUETA_ATRIBUCION: Record<TipoAtribucion, string> = {
  identificado: 'Identificado por el supervisor',
  identificado_texto: 'Nombrado en la novedad',
  unico_presente: 'Único vigilador cubriendo (por presencia)',
  general_presentes: 'Novedad general (todos los presentes)',
  objetivo: 'Novedad del objetivo (contexto)',
  no_determinable: 'No se pudo determinar quién cubría',
}

export interface Presente {
  vigilador_id: string
  nombre: string
  apellido: string
}

export interface Atribucion {
  vigilador_id: string | null
  tipo: TipoAtribucion
  regla: string
}

/** Palabras que indican infraestructura o condiciones del lugar (no conducta). Sugerencia: la revisa una persona. */
const INFRAESTRUCTURA = [
  'luz', 'luces', 'iluminaci', 'lampara', 'lámpara', 'camara', 'cámara', 'alarma', 'porton', 'portón', 'puerta rota',
  'cerradura', 'candado', 'baño', 'bano', 'garita', 'agua', 'filtraci', 'techo', 'electric', 'eléctric', 'internet',
  'wifi', 'señal', 'senal', 'celular de la empresa', 'equipo', 'radio', 'linterna', 'matafuego', 'extintor', 'cerco',
  'alambrado', 'perimetr', 'pozo', 'calefac', 'aire acondicionado', 'ventilador', 'silla', 'mobiliario',
]

/** Palabras de conducta personal: si aparecen, no se clasifica como infraestructura aunque se mencione el lugar. */
const CONDUCTA = [
  'durm', 'dorm', 'celular personal', 'uniforme', 'ausente', 'abandon', 'tarde', 'llego', 'llegó', 'trato', 'mal ',
  'no realiz', 'no hizo', 'no cumpl', 'ronda', 'alcohol', 'aliento', 'discut', 'grit', 'falta de',
]

function normal(t: string): string {
  return t.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
}

export function esInfraestructura(texto: string | null | undefined): boolean {
  const t = normal(texto || '')
  if (!t.trim()) return false
  if (CONDUCTA.some(p => t.includes(normal(p)))) return false
  return INFRAESTRUCTURA.some(p => t.includes(normal(p)))
}

/** Vigiladores presentes nombrados en el texto (por apellido, o nombre si es único entre los presentes). */
export function nombradosEnTexto(texto: string | null | undefined, presentes: Presente[]): string[] {
  const t = ` ${normal(texto || '').replace(/[^a-z0-9ñ ]/g, ' ')} `
  const salida: string[] = []
  for (const p of presentes) {
    const ap = normal(p.apellido || '').trim()
    const no = normal(p.nombre || '').split(' ')[0]?.trim()
    const nombreUnico = no && presentes.filter(x => normal(x.nombre || '').split(' ')[0] === no).length === 1
    if ((ap.length >= 3 && t.includes(` ${ap} `)) || (nombreUnico && no.length >= 3 && t.includes(` ${no} `))) salida.push(p.vigilador_id)
  }
  return salida
}

/** Atribución de una novedad (texto de la supervisión o de un ítem observado). */
export function atribuirNovedad(p: {
  texto: string | null | undefined
  presentes: Presente[]
  /** Vigiladores que el supervisor identificó explícitamente (valoración rápida). */
  identificados?: string[]
  /** El supervisor marcó la novedad como del objetivo. */
  marcadaObjetivo?: boolean
}): Atribucion[] {
  const ident = Array.from(new Set((p.identificados || []).filter(Boolean)))
  if (ident.length) return ident.map(v => ({ vigilador_id: v, tipo: 'identificado' as const, regla: 'R1' }))
  if (p.marcadaObjetivo || esInfraestructura(p.texto)) return [{ vigilador_id: null, tipo: 'objetivo', regla: 'R2' }]
  const presentes = dedupPresentes(p.presentes)
  if (presentes.length === 0) return [{ vigilador_id: null, tipo: 'no_determinable', regla: 'R6' }]
  if (presentes.length === 1) return [{ vigilador_id: presentes[0].vigilador_id, tipo: 'unico_presente', regla: 'R3' }]
  const nombrados = nombradosEnTexto(p.texto, presentes)
  if (nombrados.length === 1) return [{ vigilador_id: nombrados[0], tipo: 'identificado_texto', regla: 'R4' }]
  return presentes.map(x => ({ vigilador_id: x.vigilador_id, tipo: 'general_presentes' as const, regla: 'R5' }))
}

function dedupPresentes(l: Presente[]): Presente[] {
  const vistos = new Set<string>()
  return l.filter(x => (vistos.has(x.vigilador_id) ? false : (vistos.add(x.vigilador_id), true)))
}

/** ¿El texto es una novedad real o la observación de rutina «sin novedad»? */
export function esSinNovedad(texto: string | null | undefined): boolean {
  const t = normal(texto || '').replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim()
  if (!t) return true
  return /^(sin novedad(es)?|s n|todo (ok|bien|en orden|normal)|ok|normal|sin observaciones?|nada que informar|todo correcto)( .{0,40})?$/.test(t) && t.length <= 60
}

/** Palabras que sugieren un hecho grave para revisar (NO lo confirman). */
export function sugiereAntecedente(texto: string | null | undefined): 'dormir' | 'abandono' | null {
  const t = normal(texto || '')
  if (/(durmi|dormi|dormido|dormida|durmiendo)/.test(t)) return 'dormir'
  if (/(abandon[oóa]|no estaba en (el|su) puesto|puesto vacio)/.test(t)) return 'abandono'
  return null
}

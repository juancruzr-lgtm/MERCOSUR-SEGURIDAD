/**
 * lib/evaluacion-integral/controles.ts
 *
 * Control preventivo OBLIGATORIO (§16, §17). Extiende el Control preventivo
 * existente (lib/control-preventivo.ts, que es de lectura) con obligaciones
 * concretas para los supervisores.
 *
 * Una obligación = vigilador + objetivo/puesto/turno + motivo + supervisor
 * responsable + tipo de control + plazo + estado + evidencia.
 *
 *   · IDEMPOTENTE: la clave es turno + vigilador + tipo de control. Varias
 *     alertas que piden el mismo control en el mismo turno generan UNA
 *     obligación (se acumulan los motivos).
 *   · IMPREVISIBLE: con frecuencia menor a «todos los turnos», qué turnos se
 *     controlan lo decide un sorteo determinístico con una semilla que no ve
 *     el vigilador; el vigilador nunca ve sus obligaciones.
 *   · NO cierra el riesgo por leer la alerta: reconocida, intervenida,
 *     cumplida y resuelta son estados distintos.
 *   · NO da por incumplido sin verificar: turno anulado/reemplazado → no
 *     aplica; sin dato de asistencia → «a verificar», no vencido.
 */

import {
  CONFIG_INICIAL,
  type ConfigEvaluacionIntegral,
  type NivelControl,
} from './config'
import type { Problema } from './compatibilidad'

export type TipoControl =
  | 'supervision_imprevista'
  | 'verificacion_atencion'
  | 'seguimiento_rondas'
  | 'verificacion_uniforme'
  | 'observacion_atencion_publico'
  | 'verificacion_protocolo'
  | 'control_practico'
  | 'seguimiento_ingresos'

export const ETIQUETA_CONTROL: Record<TipoControl, string> = {
  supervision_imprevista: 'Supervisión adicional imprevista',
  verificacion_atencion: 'Verificación de atención y estado de alerta',
  seguimiento_rondas: 'Seguimiento reforzado de rondas',
  verificacion_uniforme: 'Verificación de uniforme y presentación',
  observacion_atencion_publico: 'Observación de atención al público',
  verificacion_protocolo: 'Verificación específica del protocolo',
  control_practico: 'Control práctico y capacitación',
  seguimiento_ingresos: 'Seguimiento de ingresos y relevos',
}

/** Tabla de la orden (§16): problema → medidas. */
export const MEDIDAS_POR_PROBLEMA: Record<Problema, TipoControl[]> = {
  dormir: ['supervision_imprevista', 'verificacion_atencion'],
  abandono: ['supervision_imprevista', 'verificacion_atencion'],
  rondas: ['seguimiento_rondas'],
  presencia: ['verificacion_uniforme'],
  trato: ['observacion_atencion_publico'],
  consignas: ['verificacion_protocolo'],
  preparacion: ['control_practico'],
  impuntualidad: ['seguimiento_ingresos'],
  otro: ['supervision_imprevista'],
}

/** Controles que se resuelven con una visita del supervisor en el turno (los demás, con evidencia de sistema o capacitación). */
export const REQUIERE_VISITA: Record<TipoControl, boolean> = {
  supervision_imprevista: true,
  verificacion_atencion: true,
  seguimiento_rondas: false,
  verificacion_uniforme: true,
  observacion_atencion_publico: true,
  verificacion_protocolo: true,
  control_practico: true,
  seguimiento_ingresos: false,
}

export function medidasPara(problemas: Problema[], nivel: NivelControl): TipoControl[] {
  const set = new Set<TipoControl>()
  for (const p of problemas) for (const m of MEDIDAS_POR_PROBLEMA[p] || []) set.add(m)
  // Un nivel superior a Normal sin problema específico igual exige una visita imprevista.
  if (nivel !== 'normal' && set.size === 0) set.add('supervision_imprevista')
  return Array.from(set)
}

// ── Sorteo imprevisible ─────────────────────────────────────────────────────

/** Hash FNV-1a de 32 bits → [0, 1). Determinístico: misma semilla, mismo resultado. */
export function sorteo(semilla: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < semilla.length; i++) {
    h ^= semilla.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h / 0x100000000
}

/** Semana ISO-ish 'AAAA-Www' de una fecha 'AAAA-MM-DD' (para repartir la frecuencia semanal). */
export function semanaDe(fecha: string): string {
  const d = new Date(`${fecha}T12:00:00Z`)
  const dia = (d.getUTCDay() + 6) % 7
  d.setUTCDate(d.getUTCDate() - dia + 3)
  const primero = new Date(Date.UTC(d.getUTCFullYear(), 0, 4))
  const n = 1 + Math.round(((d.getTime() - primero.getTime()) / 86400000 - 3 + ((primero.getUTCDay() + 6) % 7)) / 7)
  return `${d.getUTCFullYear()}-W${String(n).padStart(2, '0')}`
}

export interface TurnoRiesgoso {
  turno_id: string
  vigilador_id: string
  objetivo_id: string
  puesto_id: string | null
  fecha: string
  /** Inicio y fin del turno en ISO con zona. */
  inicio: string
  fin: string
  nivel: NivelControl
  problemas: Problema[]
  motivos: string[]
  supervisor_responsable_id: string | null
  /** Excepción registrada para esta asignación (si la hay). */
  excepcion_id?: string | null
}

export interface ObligacionPropuesta {
  clave: string
  turno_id: string
  vigilador_id: string
  objetivo_id: string
  puesto_id: string | null
  tipo_control: TipoControl
  nivel: NivelControl
  motivo: string
  supervisor_responsable_id: string | null
  plazo_desde: string
  plazo_hasta: string
  excepcion_id: string | null
}

export function claveObligacion(turnoId: string, vigiladorId: string, tipo: TipoControl): string {
  return `cpo:${turnoId}:${vigiladorId}:${tipo}`
}

/**
 * Selecciona en qué turnos de cada semana se exige control, con la cantidad
 * semanal del nivel (o el mínimo del protocolo si es mayor), y arma las
 * obligaciones. Idempotente por clave.
 *
 *   · Crítico: todos los turnos (la cantidad semanal es un piso).
 *   · Turnos con excepción: siempre.
 */
export function generarObligaciones(p: {
  turnos: TurnoRiesgoso[]
  cfg?: ConfigEvaluacionIntegral
  /** Mínimo semanal que exige el protocolo del objetivo (si lo hay). */
  minimoProtocolo?: (objetivoId: string) => number
  /** Semilla secreta del servidor: hace el sorteo imprevisible desde afuera. */
  semilla: string
  yaExistentes?: ReadonlySet<string>
}): ObligacionPropuesta[] {
  const cfg = p.cfg ?? CONFIG_INICIAL
  const porSemana: Record<string, TurnoRiesgoso[]> = {}
  for (const t of p.turnos) {
    if (t.nivel === 'normal' && !t.excepcion_id) continue
    const k = `${t.vigilador_id}|${semanaDe(t.fecha)}`
    ;(porSemana[k] = porSemana[k] || []).push(t)
  }
  const salida: ObligacionPropuesta[] = []
  const vistas = new Set<string>()
  for (const k of Object.keys(porSemana)) {
    const lista = porSemana[k]
    const nivelMax = lista.reduce<NivelControl>((a, t) => (ordenControl(t.nivel) > ordenControl(a) ? t.nivel : a), 'normal')
    const cuota = Math.max(cfg.controlesPorSemana[nivelMax] || 0, ...lista.map(t => p.minimoProtocolo?.(t.objetivo_id) ?? 0))
    const ordenados = lista
      .map(t => ({ t, r: sorteo(`${p.semilla}|${t.turno_id}|${t.vigilador_id}`) }))
      .sort((a, b) => a.r - b.r)
    const elegidos = new Set<string>()
    ordenados.forEach((x, i) => {
      if (nivelMax === 'critico' || x.t.excepcion_id || i < cuota) elegidos.add(x.t.turno_id)
    })
    for (const t of lista) {
      if (!elegidos.has(t.turno_id)) continue
      for (const tipo of medidasPara(t.problemas, t.nivel)) {
        const clave = claveObligacion(t.turno_id, t.vigilador_id, tipo)
        if (vistas.has(clave) || p.yaExistentes?.has(clave)) continue
        vistas.add(clave)
        salida.push({
          clave,
          turno_id: t.turno_id,
          vigilador_id: t.vigilador_id,
          objetivo_id: t.objetivo_id,
          puesto_id: t.puesto_id,
          tipo_control: tipo,
          nivel: t.nivel,
          motivo: t.motivos.join(' '),
          supervisor_responsable_id: t.supervisor_responsable_id,
          plazo_desde: t.inicio,
          plazo_hasta: t.fin,
          excepcion_id: t.excepcion_id ?? null,
        })
      }
    }
  }
  return salida
}

export function ordenControl(n: NivelControl): number {
  return ['normal', 'reforzado', 'intensivo', 'critico'].indexOf(n)
}

// ── Estado de una obligación ────────────────────────────────────────────────

export type EstadoObligacion = 'pendiente' | 'cumplido' | 'vencido' | 'no_aplica' | 'a_verificar'

export const ETIQUETA_ESTADO_OBLIGACION: Record<EstadoObligacion, string> = {
  pendiente: 'Pendiente',
  cumplido: 'Cumplido',
  vencido: 'Vencido',
  no_aplica: 'No aplica',
  a_verificar: 'A verificar',
}

export interface HechosObligacion {
  plazo_desde: string
  plazo_hasta: string
  requiere_visita: boolean
  /** Estado actual del turno ('reemplazado', 'anulado', 'cancelado' → no aplica). */
  estado_turno: string | null
  /** El vigilador del control sigue siendo el asignado del turno. */
  vigilador_sigue_asignado: boolean
  /**
   * Cobertura efectiva (regla existente turno_coberturas): true = el vigilador
   * prestó el turno con evidencia; false = lo cubrió otro con evidencia;
   * null = no se puede determinar. La falta de registro NO es false.
   */
  asistio: boolean | null
  /**
   * Supervisiones REALES que acreditan el control: del objetivo, no incompletas,
   * de otra persona que el vigilador, con valoración de ese vigilador y dentro
   * del radio del objetivo (lo filtra la base: control_preventivo_supervisiones_validas).
   */
  supervisionesValidas: Array<{ id: string; created_at: string; ubicacionVerificada?: boolean }>
  /** Operaciones/Gerencia (otra persona) confirmó la presencia de una supervisión sin ubicación verificable. */
  ubicacionConfirmada?: boolean
  /** Constancia escrita de un control REMOTO (rondas, ingresos). No vale para presenciales. */
  evidenciaRemota: boolean
  /** Vía excepcional: solicitada con motivo por el responsable y autorizada por otra persona de Operaciones/Gerencia. */
  excepcionAutorizada: boolean
}

const TURNO_SIN_OBLIGACION = ['reemplazado', 'anulado', 'cancelado']

/**
 * Estado verificado de una obligación (no lo decide nadie a mano salvo la
 * evidencia). Orden de reglas:
 *   1. turno sin obligación o vigilador ya no asignado → no_aplica
 *   2. supervisión real en plazo / constancia remota (sólo controles remotos) /
 *      excepción autorizada                          → cumplido
 *   3. todavía dentro del plazo (+ gracia)            → pendiente
 *   · supervisión sin ubicación verificable            → a_verificar
 *   4. vencido el plazo, lo cubrió otro (con evidencia) → no_aplica
 *   5. vencido el plazo, cobertura no determinable     → a_verificar
 *   6. vencido el plazo, asistió y no hubo control    → vencido
 */
export function estadoObligacion(h: HechosObligacion, ahoraMs: number, cfg: ConfigEvaluacionIntegral = CONFIG_INICIAL): { estado: EstadoObligacion; evidencia: string | null; motivo: string } {
  if (h.estado_turno && TURNO_SIN_OBLIGACION.includes(h.estado_turno)) {
    return { estado: 'no_aplica', evidencia: null, motivo: `El turno quedó ${h.estado_turno}.` }
  }
  if (!h.vigilador_sigue_asignado) return { estado: 'no_aplica', evidencia: null, motivo: 'El vigilador ya no está asignado a ese turno.' }
  const desde = new Date(h.plazo_desde).getTime()
  const hasta = new Date(h.plazo_hasta).getTime()
  const enPlazo = h.supervisionesValidas.filter(s => {
    const t = new Date(s.created_at).getTime()
    return t >= desde && t <= hasta
  })
  const verificada = enPlazo.find(s => s.ubicacionVerificada !== false)
  const sinUbicacion = enPlazo.find(s => s.ubicacionVerificada === false)
  if (verificada) return { estado: 'cumplido', evidencia: verificada.id, motivo: 'Supervisión real con ubicación verificada dentro del turno.' }
  if (sinUbicacion && h.ubicacionConfirmada) return { estado: 'cumplido', evidencia: sinUbicacion.id, motivo: 'Supervisión real; ubicación confirmada por Operaciones/Gerencia.' }
  // §12: un control presencial NUNCA se cumple con texto; sólo con supervisión real o excepción autorizada.
  if (!h.requiere_visita && h.evidenciaRemota) return { estado: 'cumplido', evidencia: null, motivo: 'Constancia de control remoto registrada.' }
  if (h.excepcionAutorizada) return { estado: 'cumplido', evidencia: null, motivo: 'Cumplido por excepción autorizada (sin supervisión presencial).' }
  // Supervisión real sin ubicación verificable (faltan coordenadas o GPS): no se da por cumplida sola.
  if (sinUbicacion) return { estado: 'a_verificar', evidencia: sinUbicacion.id, motivo: 'Supervisión registrada sin ubicación verificable: la confirma Operaciones o Gerencia.' }
  if (ahoraMs <= hasta + cfg.graciaVencimientoHoras * 3_600_000) return { estado: 'pendiente', evidencia: null, motivo: 'Dentro del plazo.' }
  if (h.asistio === false) return { estado: 'no_aplica', evidencia: null, motivo: 'Cobertura efectiva de otro vigilador: no prestó ese turno.' }
  if (h.asistio === null) return { estado: 'a_verificar', evidencia: null, motivo: 'Cobertura efectiva no determinada: pendiente de verificación.' }
  return { estado: 'vencido', evidencia: null, motivo: 'Venció el plazo sin control registrado.' }
}

// ── Ciclo de la alerta de control vencido ──────────────────────────────────

/**
 * Cuatro hitos distintos (§17). Ninguno implica al siguiente: leer la alerta
 * no la interviene, intervenir no cumple el control, cumplir un control no
 * resuelve el riesgo del vigilador.
 */
export interface CicloAlerta {
  reconocida_at: string | null
  intervenida_at: string | null
  cumplida_at: string | null
  riesgo_resuelto_at: string | null
}

export type EtapaAlerta = 'nueva' | 'reconocida' | 'intervenida' | 'cumplida' | 'resuelta'

export function etapaAlerta(c: CicloAlerta): EtapaAlerta {
  if (c.riesgo_resuelto_at) return 'resuelta'
  if (c.cumplida_at) return 'cumplida'
  if (c.intervenida_at) return 'intervenida'
  if (c.reconocida_at) return 'reconocida'
  return 'nueva'
}

export const ETIQUETA_ETAPA: Record<EtapaAlerta, string> = {
  nueva: 'Nueva',
  reconocida: 'Reconocida (leída)',
  intervenida: 'Intervención realizada',
  cumplida: 'Control cumplido',
  resuelta: 'Riesgo resuelto',
}

/** A quién escala un control vencido: siempre a Operaciones (dirección operativa) además del responsable. */
export function escalamientoVencido(o: { supervisor_responsable_id: string | null }, operaciones: string[]): { responsable: string | null; escalaA: string[]; sinResponsable: boolean } {
  return {
    responsable: o.supervisor_responsable_id,
    escalaA: Array.from(new Set(operaciones.filter(Boolean))),
    sinResponsable: !o.supervisor_responsable_id,
  }
}

/** Interruptor de avisos de controles vencidos: apagado salvo EVAL_INTEGRAL_AVISOS === '1' Y config.notificacionesActivas. */
export function avisosControlesHabilitados(cfg: ConfigEvaluacionIntegral, valor: string | undefined = process.env.EVAL_INTEGRAL_AVISOS): boolean {
  return valor === '1' && cfg.notificacionesActivas === true && cfg.reglasActivas === true
}

/** Carga estimada para el supervisor: minutos por tipo de control (para la simulación). */
export const MINUTOS_POR_CONTROL: Record<TipoControl, number> = {
  supervision_imprevista: 20,
  verificacion_atencion: 5,
  seguimiento_rondas: 5,
  verificacion_uniforme: 3,
  observacion_atencion_publico: 10,
  verificacion_protocolo: 10,
  control_practico: 30,
  seguimiento_ingresos: 3,
}

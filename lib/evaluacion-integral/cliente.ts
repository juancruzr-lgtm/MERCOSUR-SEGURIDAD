/**
 * lib/evaluacion-integral/cliente.ts
 *
 * Llamadas del navegador. Toda escritura va por RPC (la base valida rol y
 * alcance con auth.uid()); las lecturas pasan por RLS. Los cálculos que
 * necesitan datos de todos (riesgo, simulación) van a /api/evaluacion-integral.
 *
 * Mientras la migración no esté aplicada, las RPC no existen: los errores se
 * traducen a «La evaluación integral todavía no está habilitada en la base».
 */

import { headersSesion, supabase } from '@/lib/supabase'
import type { RolEvaluacion } from './acceso'

export const MSJ_MIGRACION = 'La evaluación integral todavía no está habilitada en la base (falta aplicar la migración autorizada por Gerencia).'

export function mensajeError(e: unknown): string {
  const m = (e as { message?: string })?.message || String(e || 'Error')
  if (/could not find the (function|table)|does not exist|PGRST20[25]/i.test(m)) return MSJ_MIGRACION
  return m
}

async function rpc<T = unknown>(nombre: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.rpc(nombre, args)
  if (error) throw new Error(mensajeError(error))
  return data as T
}

async function api<T>(ruta: string, init: RequestInit = {}): Promise<T> {
  const r = await fetch(`/api/evaluacion-integral/${ruta}`, { ...init, headers: { ...(await headersSesion()), ...(init.headers || {}) } })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(j?.error || `Error ${r.status}`)
  return j as T
}

export async function rolActual(): Promise<RolEvaluacion | null | undefined> {
  const { data, error } = await supabase.rpc('eval_integral_rol_actual')
  if (error) return undefined // sin migración: la interfaz usa el espejo por puesto
  return (data as RolEvaluacion | null) ?? null
}

// ── Servidor ─────────────────────────────────────────────────────────────────
export const simulacion = (dias = 14) => api<any>(`simulacion?dias=${dias}`)
export const riesgo = (body: { guardia_id: string; turno_ids?: string[]; turnos?: unknown[]; urgente?: boolean; alternativas?: boolean }) =>
  api<any>('riesgo', { method: 'POST', body: JSON.stringify(body) })
export const sincronizar = (aplicar: boolean) => api<any>(`sincronizar${aplicar ? '?aplicar=1' : ''}`, { method: 'POST' })

// ── Escrituras (RPC) ─────────────────────────────────────────────────────────
export const guardarFuente = (p: {
  fuente: 'administracion' | 'operaciones'; vigiladorId: string; criterios: Record<string, number | null>
  observaciones?: string; necesidadesCapacitacion?: string; estado: 'borrador' | 'completa'; ratificaId?: string | null
}) => rpc<string>('eval_vigilador_fuente_guardar', {
  p_fuente: p.fuente, p_vigilador_id: p.vigiladorId, p_criterios: p.criterios, p_observaciones: p.observaciones ?? null,
  p_evidencias: [], p_necesidades_capacitacion: p.necesidadesCapacitacion ?? null, p_estado: p.estado, p_ratifica_id: p.ratificaId ?? null,
})

export const guardarDisponibilidad = (vigiladorId: string, d: Record<string, boolean | null>, observaciones: string | null) =>
  rpc('eval_disponibilidad_guardar', {
    p_vigilador_id: vigiladorId, p_diurna: d.diurna ?? null, p_nocturna: d.nocturna ?? null, p_fines_de_semana: d.fines_de_semana ?? null,
    p_coberturas_urgentes: d.coberturas_urgentes ?? null, p_cambio_objetivo: d.cambio_objetivo ?? null, p_observaciones: observaciones,
  })

/** Objetivos activos (para elegir por nombre, no por código). */
export async function cargarObjetivosActivos(): Promise<Array<{ id: string; nombre: string; cliente: string | null }>> {
  const { data } = await supabase.from('objetivos').select('id, nombre, cliente').eq('estado', 'activo').order('nombre').limit(1000)
  return (data as Array<{ id: string; nombre: string; cliente: string | null }>) || []
}

/** Puestos de un objetivo (restricción opcional a un puesto). */
export async function cargarPuestosObjetivo(objetivoId: string): Promise<Array<{ id: string; nombre: string }>> {
  const { data } = await supabase.from('puestos').select('id, nombre').eq('objetivo_id', objetivoId).order('nombre')
  return (data as Array<{ id: string; nombre: string }>) || []
}

export const guardarRestriccion = (p: { vigiladorId: string; objetivoId: string | null; puestoId: string | null; franja: string | null; motivo: string; desde: string | null; hasta: string | null; expresa: boolean; categoriaObjetivo?: 'A' | 'B' | 'C' | null }) =>
  rpc<string>('eval_restriccion_guardar', {
    p_vigilador_id: p.vigiladorId, p_objetivo_id: p.objetivoId, p_puesto_id: p.puestoId, p_franja: p.franja,
    p_motivo: p.motivo, p_desde: p.desde, p_hasta: p.hasta, p_expresa: p.expresa, p_categoria_objetivo: p.categoriaObjetivo ?? null,
  })

/** Categoría fijada por Administración/Gerencia (limita, nunca sube). */
export const asignarCategoria = (vigiladorId: string, categoria: 'A' | 'B' | 'C', motivo: string, hasta: string | null) =>
  rpc<string>('eval_categoria_asignar', { p_vigilador_id: vigiladorId, p_categoria: categoria, p_motivo: motivo, p_hasta: hasta })
export const anularCategoria = (id: string, motivo: string) => rpc('eval_categoria_anular', { p_id: id, p_motivo: motivo })

export const anularRestriccion = (id: string, motivo: string) => rpc('eval_restriccion_anular', { p_id: id, p_motivo: motivo })

export const registrarAntecedente = (p: { vigiladorId: string; tipo: string; gravedad: 'leve' | 'grave'; fecha: string; objetivoId: string | null; descripcion: string; evidencia: unknown[]; vigenteHasta: string | null; revisarEl: string | null }) =>
  rpc<string>('eval_antecedente_registrar', {
    p_vigilador_id: p.vigiladorId, p_tipo: p.tipo, p_gravedad: p.gravedad, p_fecha_hecho: p.fecha, p_objetivo_id: p.objetivoId,
    p_descripcion: p.descripcion, p_evidencia: p.evidencia, p_vigente_hasta: p.vigenteHasta, p_revisar_el: p.revisarEl,
  })

export const revisarAntecedente = (id: string, estado: 'confirmado' | 'descartado' | 'a_verificar', motivo: string) =>
  rpc('eval_antecedente_revisar', { p_id: id, p_estado: estado, p_motivo: motivo })

export const guardarObjetivo = (p: {
  objetivoId: string; puestoId: string | null; franja: string | null; factores: Record<string, number | null>; necesidades: Record<string, number | null>
  detalle: Record<string, unknown>; riesgoCritico: boolean; habilitaciones: string[]; dotacion: number | null; acompanamiento: boolean | null; observaciones: string | null
}) => rpc<string>('eval_objetivo_guardar', {
  p_objetivo_id: p.objetivoId, p_puesto_id: p.puestoId, p_franja: p.franja, p_factores: p.factores, p_necesidades: p.necesidades,
  p_detalle: p.detalle, p_riesgo_critico: p.riesgoCritico, p_habilitaciones: p.habilitaciones, p_dotacion: p.dotacion,
  p_acompanamiento: p.acompanamiento, p_observaciones: p.observaciones, p_estado: 'completa',
})

export const guardarValoracion = (supervisionId: string, vigiladorId: string, v: Record<string, string | null>, explicacion: string | null) =>
  rpc<string>('supervision_valoracion_guardar', {
    p_supervision_id: supervisionId, p_vigilador_id: vigiladorId, p_presencia: v.presencia ?? null, p_comunicacion: v.comunicacion ?? null,
    p_atencion: v.atencion ?? null, p_consignas: v.consignas ?? null, p_predisposicion: v.predisposicion ?? null, p_explicacion: explicacion,
  })

export const registrarExcepcion = (p: { turnoId: string; vigiladorId: string; motivo: string; justificacion: string; nivel: string; motivosRiesgo: string[]; medidas: string[] }) =>
  rpc<string>('eval_excepcion_registrar', {
    p_turno_id: p.turnoId, p_vigilador_id: p.vigiladorId, p_motivo: p.motivo, p_justificacion: p.justificacion,
    p_nivel_riesgo: p.nivel, p_motivos_riesgo: p.motivosRiesgo, p_medidas: p.medidas,
  })

export type AccionControl = 'reconocer' | 'intervenir' | 'evidencia' | 'confirmar_ubicacion' | 'solicitar_excepcion' | 'autorizar_excepcion' | 'resolver_riesgo'
export const accionControl = (id: string, accion: AccionControl, comentario?: string, supervisionId?: string | null) =>
  rpc('control_preventivo_accion', { p_id: id, p_accion: accion, p_comentario: comentario ?? null, p_supervision_id: supervisionId ?? null })

export const guardarConfig = (config: unknown, motivo: string) => rpc<number>('eval_integral_config_guardar', { p_config: config, p_motivo: motivo })
export const atribuirNovedades = (desde: string, hasta: string) => rpc<any>('eval_atribuir_novedades', { p_desde: desde, p_hasta: hasta })
export const confirmarFalta = (id: string, confirmada: boolean) => rpc('eval_novedad_confirmar_falta', { p_atribucion_id: id, p_confirmada: confirmada })

// ── Lecturas (RLS) ───────────────────────────────────────────────────────────
async function sel<T>(q: PromiseLike<{ data: unknown; error: any }>): Promise<{ filas: T[]; error: string | null }> {
  const { data, error } = await q
  return { filas: ((data as T[]) || []), error: error ? mensajeError(error) : null }
}

export async function cargarFichaVigilador(vigiladorId: string) {
  const [fuentes, antecedentes, restricciones, disponibilidad, novedades, supervisorMensual, desempeno, categorias] = await Promise.all([
    sel<any>(supabase.from('eval_vigilador_fuente').select('*').eq('vigilador_id', vigiladorId).order('periodo', { ascending: false }).limit(24)),
    sel<any>(supabase.from('eval_antecedentes').select('*').eq('vigilador_id', vigiladorId).order('fecha_hecho', { ascending: false })),
    sel<any>(supabase.from('eval_vigilador_restricciones').select('*, objetivos(nombre)').eq('vigilador_id', vigiladorId).order('creado_at', { ascending: false })),
    sel<any>(supabase.from('eval_vigilador_disponibilidad').select('*').eq('vigilador_id', vigiladorId)),
    sel<any>(supabase.from('supervision_novedad_atribucion').select('id, tipo, regla, falta_confirmada, sugiere_antecedente, supervision_id, supervisiones(id, created_at, observaciones, estado, supervisor_id, objetivos(nombre))').eq('vigilador_id', vigiladorId).order('calculado_at', { ascending: false }).limit(60)),
    sel<any>(supabase.from('evaluaciones_vigilador_supervisor').select('*').eq('vigilador_id', vigiladorId).order('periodo', { ascending: false }).limit(12)),
    sel<any>(supabase.from('evaluaciones_mensuales').select('periodo, nota_final, concepto, datos_insuficientes, estado').eq('empleado_id', vigiladorId).order('periodo', { ascending: false }).limit(6)),
    sel<any>(supabase.from('eval_vigilador_categoria_asignada').select('*').eq('vigilador_id', vigiladorId).order('asignado_at', { ascending: false }).limit(20)),
  ])
  return {
    fuentes: fuentes.filas, antecedentes: antecedentes.filas, restricciones: restricciones.filas,
    disponibilidad: disponibilidad.filas[0] || null, novedades: novedades.filas,
    supervisorMensual: supervisorMensual.filas, desempeno: desempeno.filas, categorias: categorias.filas,
    migracionPendiente: [fuentes, antecedentes, restricciones].some(x => x.error === MSJ_MIGRACION),
  }
}

export async function cargarControles(p: { estados?: string[]; soloMios?: boolean; usuarioId?: string | null } = {}) {
  let q = supabase.from('control_preventivo_obligaciones')
    .select('*, objetivos(nombre), vigilador:usuarios!control_preventivo_obligaciones_vigilador_id_fkey(nombre, apellido), supervisor:usuarios!control_preventivo_obligaciones_supervisor_responsable_id_fkey(nombre, apellido)')
    .order('plazo_hasta', { ascending: true }).limit(500)
  if (p.estados?.length) q = q.in('estado', p.estados)
  if (p.soloMios && p.usuarioId) q = q.eq('supervisor_responsable_id', p.usuarioId)
  return sel<any>(q)
}

export async function cargarExcepciones() {
  return sel<any>(supabase.from('eval_asignacion_excepciones').select('*, objetivos(nombre), vigilador:usuarios!eval_asignacion_excepciones_vigilador_id_fkey(nombre, apellido)').is('anulada_at', null).order('autorizado_at', { ascending: false }).limit(200))
}

export async function cargarRiesgoFuturo() {
  return sel<any>(supabase.from('eval_asignacion_riesgo').select('*, objetivos(nombre), vigilador:usuarios!eval_asignacion_riesgo_vigilador_id_fkey(nombre, apellido)').neq('nivel', 'normal').order('fecha').limit(500))
}

export async function cargarEvalObjetivos(objetivoId?: string) {
  let q = supabase.from('eval_objetivo').select('*').order('updated_at', { ascending: false })
  if (objetivoId) q = q.eq('objetivo_id', objetivoId)
  return sel<any>(q)
}

export async function cargarConfigVigente() {
  const { data, error } = await supabase.rpc('eval_integral_config_vigente')
  return { config: data as any, error: error ? mensajeError(error) : null }
}

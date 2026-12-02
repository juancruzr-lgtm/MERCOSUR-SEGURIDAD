/**
 * lib/evaluacion-integral/bloqueos.ts
 *
 * Errores del trigger turnos_eval_integral_bloqueo (migración 20270105110000).
 * La autoridad es la base: cualquier camino que escriba turnos (programación
 * individual o mensual, edición, reemplazos, coberturas, RPC) recibe el mismo
 * rechazo. Sólo con reglasActivas; nunca por categoría ABC.
 */

type ErrorDb = { message?: string | null; code?: string | null; details?: string | null } | null | undefined

export const PREFIJO_BLOQUEO = 'EVAL_BLOQUEO_ASIGNACION'

export function esErrorBloqueoEvaluacion(error: ErrorDb): boolean {
  return !!error && (error.message ?? '').includes(PREFIJO_BLOQUEO)
}

export function mensajeBloqueoEvaluacion(error: ErrorDb): string {
  const m = (error?.message ?? '').replace(`${PREFIJO_BLOQUEO}:`, '').trim()
  return m ? `No se puede asignar: ${m}` : 'No se puede asignar: requisito obligatorio de la evaluación integral.'
}

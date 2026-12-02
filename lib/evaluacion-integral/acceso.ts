/**
 * lib/evaluacion-integral/acceso.ts
 *
 * Quién hace qué en la evaluación integral (§20). Espejo para la INTERFAZ de
 * `eval_integral_rol_actual()` (la base es la que decide: toda escritura pasa
 * por RPC que vuelve a validar rol y alcance con auth.uid()).
 *
 *   gerencia        → todo, configuración y activación
 *   operaciones     → dirección operativa y jefe de supervisores: evalúa como
 *                     Operaciones, objetivos (incluido riesgo crítico), revisa
 *                     antecedentes, interviene controles vencidos
 *   administracion  → evalúa como Administración, objetivos (comercial),
 *                     disponibilidad y restricciones, autoriza excepciones
 *   supervisor      → valoración rápida, objetivos de su alcance, sus controles
 *   vigilador       → nada (Mi Desempeño sigue igual)
 */

import { esGerenciaReal, puestoDe, type SujetoAcceso } from '@/lib/capacidades'

export type RolEvaluacion = 'gerencia' | 'operaciones' | 'administracion' | 'supervisor'

export function rolEvaluacionIntegral(u: (SujetoAcceso & { delegacion_gerencia?: boolean }) | null | undefined): RolEvaluacion | null {
  if (!u) return null
  if (esGerenciaReal(u) || u.delegacion_gerencia) return 'gerencia'
  const p = puestoDe(u)
  if (p === 'direccion_operativa' || p === 'jefe_supervisores') return 'operaciones'
  if (p === 'administracion') return 'administracion'
  if (p === 'supervisor') return 'supervisor'
  if (!p) {
    const rol = String(u.rol || '').toLowerCase()
    if (rol === 'admin') return 'gerencia'
    if (rol === 'supervisor') return 'supervisor'
  }
  return null
}

export function veTodo(rol: RolEvaluacion | null): boolean {
  return rol === 'gerencia' || rol === 'operaciones' || rol === 'administracion'
}

export function evaluaComo(rol: RolEvaluacion | null): Array<'administracion' | 'operaciones'> {
  if (rol === 'gerencia') return ['administracion', 'operaciones']
  if (rol === 'administracion') return ['administracion']
  if (rol === 'operaciones') return ['operaciones']
  return []
}

export function puedeAutorizarExcepcion(rol: RolEvaluacion | null): boolean {
  return veTodo(rol)
}

export function puedeConfigurar(rol: RolEvaluacion | null): boolean {
  return rol === 'gerencia'
}

export function puedeIntervenirControl(rol: RolEvaluacion | null): boolean {
  return rol === 'gerencia' || rol === 'operaciones'
}

/**
 * Activación por etapas (§19). Cuatro interruptores independientes:
 *
 *   1. Evaluaciones       NEXT_PUBLIC_EVAL_INTEGRAL ≥ 1: formularios de
 *                         Administración y Operaciones, objetivos, evaluaciones
 *                         existentes, antecedentes, documentación, perfiles,
 *                         compatibilidad y clasificación PROVISIONAL, pendientes.
 *   2. Simulación         NEXT_PUBLIC_EVAL_INTEGRAL ≥ 2: advertencia en la
 *                         programación y simulación de controles y carga.
 *
 * La evaluación integral NUNCA bloquea asignaciones (decisión de Gerencia):
 * en ninguna etapa; sólo advierte y genera controles.
 *   3. Reglas activas     NEXT_PUBLIC_EVAL_INTEGRAL = 3 (pantallas de controles)
 *                         + config vigente reglasActivas = true (lo guarda
 *                         Gerencia: el servidor genera controles obligatorios
 *                         y vencimientos) + migración del cron.
 *   4. Notificaciones     config notificacionesActivas = true + EVAL_INTEGRAL_AVISOS=1
 *                         (y reglasActivas): ver avisosControlesHabilitados.
 *
 * Cualquier otro valor (o ausente) = 0: nada visible.
 */
export type EtapaInterfaz = 0 | 1 | 2 | 3

/**
 * Etapa 1 AUTORIZADA por Gerencia (02/12/2026): sin variable definida rige la
 * etapa 1. Para apagar la interfaz: NEXT_PUBLIC_EVAL_INTEGRAL=0.
 */
export const ETAPA_AUTORIZADA = '1'

export function etapaEvaluacionIntegral(valor: string | undefined = process.env.NEXT_PUBLIC_EVAL_INTEGRAL ?? ETAPA_AUTORIZADA): EtapaInterfaz {
  return valor === '1' ? 1 : valor === '2' ? 2 : valor === '3' ? 3 : 0
}

/** Etapa 1: el acceso «Evaluación integral» y los formularios. */
export function evaluacionIntegralVisible(valor: string | undefined = process.env.NEXT_PUBLIC_EVAL_INTEGRAL ?? ETAPA_AUTORIZADA): boolean {
  return etapaEvaluacionIntegral(valor) >= 1
}

/** Etapa 2: advertencia al programar y simulación de controles. */
export function simulacionVisible(valor: string | undefined = process.env.NEXT_PUBLIC_EVAL_INTEGRAL ?? ETAPA_AUTORIZADA): boolean {
  return etapaEvaluacionIntegral(valor) >= 2
}

/** Etapa 3: controles obligatorios en Revisión Operativa y en la app del supervisor. */
export function controlesVisibles(valor: string | undefined = process.env.NEXT_PUBLIC_EVAL_INTEGRAL ?? ETAPA_AUTORIZADA): boolean {
  return etapaEvaluacionIntegral(valor) >= 3
}

/** Incoherencias entre los interruptores que Configuración debe mostrar. */
export function avisosDeEtapas(etapa: EtapaInterfaz, cfg: { reglasActivas: boolean; notificacionesActivas: boolean }): string[] {
  const a: string[] = []
  if (cfg.reglasActivas && etapa < 3) a.push('Las reglas están activas en el servidor pero la interfaz no muestra los controles (NEXT_PUBLIC_EVAL_INTEGRAL < 3): los supervisores no ven sus obligaciones.')
  if (cfg.notificacionesActivas && !cfg.reglasActivas) a.push('Los avisos están marcados como activos pero las reglas no: no se envía nada hasta activar las reglas.')
  return a
}

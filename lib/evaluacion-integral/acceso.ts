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
 * Interruptor de la INTERFAZ (patrón de control-preventivo): hasta que
 * Gerencia autorice la migración y la activación, las pantallas nuevas no se
 * muestran. `NEXT_PUBLIC_EVAL_INTEGRAL=1` las habilita.
 */
export function evaluacionIntegralVisible(valor: string | undefined = process.env.NEXT_PUBLIC_EVAL_INTEGRAL): boolean {
  return valor === '1'
}

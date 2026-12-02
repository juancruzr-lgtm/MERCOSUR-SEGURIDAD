/**
 * lib/evaluacion-integral/objetivos.ts
 *
 * Exigencia y riesgo de objetivos, puestos y turnos (§6, §7, §12).
 *
 *   puntaje = 10 · Σ_k (w_k · v_k) / Σ_k w_k       (k = factores evaluados, 1-10)
 *   cobertura = Σ_k w_k de los factores evaluados
 *
 * Cobertura debajo de `coberturaMinimaObjetivo` → «Sin evaluar». Un riesgo
 * crítico CONFIRMADO lleva la categoría a A aunque el promedio sea menor.
 *
 * Varias evaluaciones (Administración evalúa lo comercial, Operaciones lo
 * operativo, el supervisor lo que conoce) se combinan por factor con promedio
 * simple: cada factor pesa una sola vez.
 *
 * Particularización: una evaluación puede ser del objetivo entero, de un
 * puesto, o de un puesto en una franja (diurno/nocturno). La más específica
 * reemplaza, factor por factor, a la más general.
 */

import {
  CLAVES_COMPETENCIA,
  CONFIG_INICIAL,
  FACTORES_OBJETIVO,
  type Categoria,
  type Competencia,
  type ConfigEvaluacionIntegral,
  type FactorObjetivo,
} from './config'
import { categoriaPorPuntaje, notaValida } from './puntaje'

export type Franja = 'diurno' | 'nocturno'

export interface EvaluacionObjetivo {
  objetivo_id: string
  puesto_id?: string | null
  franja?: Franja | null
  fuente: 'administracion' | 'operaciones' | 'supervision'
  factores: Partial<Record<FactorObjetivo, number | null>>
  /** Nivel requerido (1-10) por competencia; null = no relevante / sin definir. */
  necesidades: Partial<Record<Competencia, number | null>>
  riesgo_critico_confirmado?: boolean
  /** Habilitaciones obligatorias del puesto (p. ej. 'credencial_vigente'). */
  habilitaciones?: string[]
  /** El puesto se cubre con más de un vigilador a la vez. */
  dotacion_simultanea?: number | null
  /** Hay personal experimentado que puede acompañar. */
  acompanamiento_posible?: boolean | null
  fecha?: string | null
}

export interface PerfilObjetivo {
  puntaje: number | null
  cobertura: number
  provisional: boolean
  categoriaCalculada: Categoria
  categoria: Categoria
  motivos: string[]
  factores: Record<FactorObjetivo, number | null>
  necesidades: Record<Competencia, number | null>
  habilitaciones: string[]
  dotacionSimultanea: number
  acompanamientoPosible: boolean
}

const r2 = (x: number) => Math.round(x * 100) / 100

function especificidad(e: EvaluacionObjetivo): number {
  return (e.puesto_id ? 1 : 0) + (e.franja ? 1 : 0)
}

/** ¿La evaluación aplica al puesto/franja consultado? */
function aplica(e: EvaluacionObjetivo, puestoId: string | null, franja: Franja | null): boolean {
  if (e.puesto_id && e.puesto_id !== puestoId) return false
  if (e.franja && e.franja !== franja) return false
  return true
}

/** Promedio simple de valores válidos entre evaluaciones del mismo nivel de especificidad. */
function combinar<K extends string>(lista: EvaluacionObjetivo[], claves: K[], campo: 'factores' | 'necesidades'): Record<K, number | null> {
  // De la más específica a la más general: el primer nivel con dato manda.
  const niveles = Array.from(new Set(lista.map(especificidad))).sort((a, b) => b - a)
  const salida = {} as Record<K, number | null>
  for (const k of claves) {
    salida[k] = null
    for (const n of niveles) {
      const vals = lista
        .filter(e => especificidad(e) === n)
        .map(e => (e[campo] as Record<string, number | null | undefined>)[k])
        .filter(notaValida)
      if (vals.length) {
        salida[k] = r2(vals.reduce((a, b) => a + b, 0) / vals.length)
        break
      }
    }
  }
  return salida
}

export function perfilObjetivo(p: {
  evaluaciones: EvaluacionObjetivo[]
  puestoId?: string | null
  franja?: Franja | null
  cfg?: ConfigEvaluacionIntegral
}): PerfilObjetivo {
  const cfg = p.cfg ?? CONFIG_INICIAL
  const puestoId = p.puestoId ?? null
  const franja = p.franja ?? null
  const lista = p.evaluaciones.filter(e => aplica(e, puestoId, franja))
  const claves = FACTORES_OBJETIVO.map(f => f.clave)
  const factores = combinar(lista, claves, 'factores')
  const necesidades = combinar(lista, CLAVES_COMPETENCIA, 'necesidades')

  let num = 0
  let den = 0
  for (const k of claves) {
    const v = factores[k]
    if (v === null) continue
    const w = cfg.pesosObjetivo[k] || 0
    num += w * v
    den += w
  }
  const cobertura = r2(den)
  const suficiente = den > 0 && cobertura + 1e-9 >= cfg.coberturaMinimaObjetivo
  const puntaje = suficiente ? r2((10 * num) / den) : null
  const categoriaCalculada = categoriaPorPuntaje(puntaje, cfg)
  const motivos: string[] = []
  let categoria = categoriaCalculada
  const critico = lista.some(e => e.riesgo_critico_confirmado)
  if (critico && categoria !== 'A') {
    motivos.push('Riesgo crítico confirmado: se eleva a categoría A.')
    categoria = 'A'
  }
  const habilitaciones = Array.from(new Set(lista.reduce<string[]>((a, e) => a.concat(e.habilitaciones || []), [])))
  const dot = lista.map(e => e.dotacion_simultanea).filter((x): x is number => typeof x === 'number' && x > 0)
  return {
    puntaje,
    cobertura,
    provisional: puntaje !== null && cobertura < 0.999,
    categoriaCalculada,
    categoria,
    motivos,
    factores,
    necesidades,
    habilitaciones,
    dotacionSimultanea: dot.length ? Math.max(...dot) : 1,
    acompanamientoPosible: lista.some(e => e.acompanamiento_posible === true),
  }
}

/** Franja de un turno por su hora de inicio (Argentina): 06-18 diurno, resto nocturno. */
export function franjaDeTurno(horaInicio: string | null | undefined): Franja | null {
  if (!horaInicio) return null
  const h = Number(String(horaInicio).slice(0, 2))
  if (!Number.isFinite(h)) return null
  return h >= 6 && h < 18 ? 'diurno' : 'nocturno'
}

/**
 * Necesidades sugeridas a partir de los factores, para que Operaciones no
 * arranque de cero. Son SUGERENCIAS: el evaluador las confirma o corrige.
 *   riesgo de seguridad alto         → aptitud para la seguridad alta
 *   atención y presencia alta        → presencia y comunicación altas
 *   autonomía alta                   → iniciativa alta
 *   complejidad operativa alta       → preparación técnica alta
 *   todo objetivo                    → responsabilidad ≥ 6
 */
export function necesidadesSugeridas(f: Partial<Record<FactorObjetivo, number | null>>): Record<Competencia, number | null> {
  const v = (k: FactorObjetivo) => (notaValida(f[k]) ? (f[k] as number) : null)
  const req = (x: number | null, piso = 5) => (x === null ? null : Math.max(piso, Math.min(9, Math.round(x - 1))))
  const consecuencias = v('consecuencias_incumplimiento')
  return {
    responsabilidad: Math.max(6, req(consecuencias, 6) ?? 6),
    aptitud_seguridad: req(v('riesgo_seguridad')),
    predisposicion: null,
    comunicacion: req(v('exigencia_atencion_presencia')),
    presencia: req(v('exigencia_atencion_presencia')),
    iniciativa: req(v('necesidad_autonomia')),
    preparacion_tecnica: req(v('complejidad_operativa')),
    // La documentación es requisito legal aparte (habilitaciones), no una «necesidad» graduable.
    cumplimiento_documental: null,
  }
}

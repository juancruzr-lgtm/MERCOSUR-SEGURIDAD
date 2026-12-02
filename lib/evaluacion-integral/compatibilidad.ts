/**
 * lib/evaluacion-integral/compatibilidad.ts
 *
 * Compatibilidad vigilador ↔ objetivo/puesto/turno y riesgo de una
 * asignación concreta (§13, §14, §15).
 *
 * Riesgo = matriz inicial [cat. vigilador][cat. objetivo], elevado por:
 *   · antecedente grave vigente relacionado (p. ej. dormir) → al menos
 *     Reforzado; en objetivo A, Excepcional;
 *   · competencia requerida con brecha ≥ `brechaQueEleva` → +1 nivel;
 *   · disponibilidad declarada incompatible con la franja → +1 nivel;
 * y atenuado en UN nivel cuando el puesto tiene dotación simultánea con un
 * compañero A (acompañamiento), nunca por debajo de lo que exige un
 * antecedente.
 *
 * DECISIÓN DE GERENCIA: ALERTAS, NO BLOQUEOS. Restricción expresa vigente
 * (alerta crítica) y habilitación obligatoria faltante (alerta grave) elevan
 * el nivel y generan controles, igual que ABC, competencias, antecedentes,
 * documentación o evaluaciones insuficientes. Nada impide asignar.
 */

import {
  CLAVES_COMPETENCIA,
  CONFIG_INICIAL,
  ORDEN_RIESGO,
  etiquetaCompetencia,
  type Categoria,
  type Competencia,
  type ConfigEvaluacionIntegral,
  type NivelControl,
  type NivelRiesgo,
} from './config'
import type { Antecedente } from './puntaje'
import { antecedenteVigente } from './puntaje'
import type { Franja, PerfilObjetivo } from './objetivos'

// ── Competencias ─────────────────────────────────────────────────────────────

export type EstadoCompetencia = 'cumple' | 'insuficiente' | 'sin_informacion' | 'no_requerida'

export interface ComparacionCompetencia {
  competencia: Competencia
  requerido: number | null
  evaluado: number | null
  estado: EstadoCompetencia
  brecha: number | null
}

export interface Compatibilidad {
  competencias: ComparacionCompetencia[]
  cumplen: Competencia[]
  insuficientes: Competencia[]
  sinInformacion: Competencia[]
  /** 0-100. null si no hay ninguna competencia requerida con dato. */
  porcentaje: number | null
  /** false cuando falta información de alguna competencia requerida: no presentar como definitivo. */
  definitivo: boolean
}

const r1 = (x: number) => Math.round(x * 10) / 10

export function compararCompetencias(
  perfil: Record<Competencia, number | null>,
  necesidades: Record<Competencia, number | null>,
  cfg: ConfigEvaluacionIntegral = CONFIG_INICIAL,
): Compatibilidad {
  const competencias: ComparacionCompetencia[] = CLAVES_COMPETENCIA.map(c => {
    const requerido = necesidades[c] ?? null
    const evaluado = perfil[c] ?? null
    if (requerido === null) return { competencia: c, requerido, evaluado, estado: 'no_requerida' as const, brecha: null }
    if (evaluado === null) return { competencia: c, requerido, evaluado, estado: 'sin_informacion' as const, brecha: null }
    const brecha = Math.max(0, r1(requerido - evaluado))
    return { competencia: c, requerido, evaluado, estado: evaluado >= requerido ? 'cumple' as const : 'insuficiente' as const, brecha }
  })
  let num = 0
  let den = 0
  for (const x of competencias) {
    if (x.estado !== 'cumple' && x.estado !== 'insuficiente') continue
    const w = cfg.pesosCompetencias[x.competencia] || 0
    num += w * Math.min(1, (x.evaluado as number) / (x.requerido as number))
    den += w
  }
  const sinInformacion = competencias.filter(x => x.estado === 'sin_informacion').map(x => x.competencia)
  return {
    competencias,
    cumplen: competencias.filter(x => x.estado === 'cumple').map(x => x.competencia),
    insuficientes: competencias.filter(x => x.estado === 'insuficiente').map(x => x.competencia),
    sinInformacion,
    porcentaje: den > 0 ? Math.round((100 * num) / den) : null,
    definitivo: den > 0 && sinInformacion.length === 0,
  }
}

// ── Restricciones y disponibilidad ──────────────────────────────────────────

export interface Restriccion {
  id: string
  objetivo_id?: string | null
  puesto_id?: string | null
  franja?: Franja | null
  /** Restricción a un TIPO de objetivo («no debe ir a objetivos A»). */
  categoria_objetivo?: 'A' | 'B' | 'C' | null
  motivo: string
  desde?: string | null
  hasta?: string | null
  /** Expresa = alerta crítica (nivel máximo y controles). Si es false, advierte y eleva un nivel. Nunca bloquea. */
  expresa: boolean
  anulada_at?: string | null
}

export interface Disponibilidad {
  diurna?: boolean | null
  nocturna?: boolean | null
  fines_de_semana?: boolean | null
  coberturas_urgentes?: boolean | null
  cambio_objetivo?: boolean | null
}

export function restriccionAplica(r: Restriccion, a: { objetivoId: string; puestoId: string | null; franja: Franja | null; fecha: string; categoriaObjetivo?: Categoria | null }): boolean {
  if (r.anulada_at) return false
  if (r.desde && a.fecha < r.desde.slice(0, 10)) return false
  if (r.hasta && a.fecha > r.hasta.slice(0, 10)) return false
  if (r.objetivo_id && r.objetivo_id !== a.objetivoId) return false
  if (r.puesto_id && r.puesto_id !== a.puestoId) return false
  if (r.franja && r.franja !== a.franja) return false
  if (r.categoria_objetivo && r.categoria_objetivo !== a.categoriaObjetivo) return false
  // Una restricción sin objetivo, puesto, franja ni tipo no restringe nada concreto.
  return Boolean(r.objetivo_id || r.puesto_id || r.franja || r.categoria_objetivo)
}

function esFinDeSemana(fecha: string): boolean {
  const d = new Date(`${fecha}T12:00:00-03:00`).getUTCDay()
  return d === 0 || d === 6
}

// ── Antecedentes relevantes ─────────────────────────────────────────────────

/** Tipos de antecedente y el problema que representan (para elegir la medida preventiva). */
export type Problema =
  | 'dormir'
  | 'rondas'
  | 'presencia'
  | 'trato'
  | 'consignas'
  | 'preparacion'
  | 'impuntualidad'
  | 'abandono'
  | 'otro'

export const ETIQUETA_PROBLEMA: Record<Problema, string> = {
  dormir: 'Encontrado durmiendo en servicio',
  rondas: 'Incumplimiento de rondas',
  presencia: 'Mala presencia',
  trato: 'Dificultades de trato',
  consignas: 'Incumplimiento de consignas',
  preparacion: 'Preparación insuficiente',
  impuntualidad: 'Impuntualidad',
  abandono: 'Abandono de puesto',
  otro: 'Otro',
}

export function problemaDe(tipo: string): Problema {
  return (Object.keys(ETIQUETA_PROBLEMA) as Problema[]).includes(tipo as Problema) ? (tipo as Problema) : 'otro'
}

/** Competencia insuficiente → problema preventivo asociado. */
const PROBLEMA_POR_COMPETENCIA: Partial<Record<Competencia, Problema>> = {
  presencia: 'presencia',
  comunicacion: 'trato',
  preparacion_tecnica: 'preparacion',
  responsabilidad: 'consignas',
  aptitud_seguridad: 'consignas',
}

/** Habilitaciones que un objetivo puede exigir. Sólo se usan las que el sistema puede verificar. */
export const ETIQUETA_HABILITACION: Record<string, string> = {
  credencial_vigente: 'credencial de vigilador vigente registrada',
}

// ── Riesgo de una asignación ────────────────────────────────────────────────

export interface EntradaAsignacion {
  fecha: string
  objetivoId: string
  puestoId: string | null
  franja: Franja | null
  categoriaVigilador: Categoria
  perfilVigilador: Record<Competencia, number | null>
  antecedentes: Antecedente[]
  restricciones: Restriccion[]
  disponibilidad: Disponibilidad | null
  /** Habilitaciones que el vigilador tiene vigentes. */
  habilitacionesVigilador: string[]
  objetivo: PerfilObjetivo
  /** Categorías de los compañeros que cubren el mismo puesto/franja ese día. */
  companeros?: Categoria[]
  /** Es una cobertura urgente (reemplazo del día). */
  urgente?: boolean
  /**
   * Alertas documentales del vigilador (vencidos, faltantes, por vencer).
   * Se MUESTRAN en la asignación pero no suben el nivel: la documentación no
   * describe cómo trabaja. Lo legal que el objetivo exige va por
   * habilitaciones (advertencia grave, sin bloqueo).
   */
  alertasDocumentales?: string[]
}

export interface ResultadoRiesgo {
  nivel: NivelRiesgo
  nivelBase: NivelRiesgo
  /**
   * Advertencias graves (restricción registrada, habilitación o credencial
   * faltante). Decisión de Gerencia: la evaluación integral NUNCA bloquea una
   * asignación; estas advertencias elevan el nivel y generan controles.
   */
  advertenciasGraves: string[]
  motivos: string[]
  compatibilidad: Compatibilidad
  problemas: Problema[]
  /**
   * Se sugiere registrar una justificación (motivo, responsable, medidas). Nunca
   * es condición para asignar: sin justificación la asignación se guarda igual,
   * queda «sin justificar» en Revisión Operativa y los controles se generan igual.
   */
  requiereExcepcion: boolean
  nivelControl: NivelControl
  advertenciasDisponibilidad: string[]
  advertenciasDocumentales: string[]
  /**
   * §11: falta información para afirmar que la asignación es segura (vigilador
   * sin evaluar en objetivo A, o compatibilidad no definitiva en objetivo A).
   * No sube el nivel ni bloquea: obliga a mostrar la advertencia.
   */
  informacionInsuficiente: string | null
}

function subir(n: NivelRiesgo, pasos = 1): NivelRiesgo {
  return ORDEN_RIESGO[Math.min(ORDEN_RIESGO.length - 1, ORDEN_RIESGO.indexOf(n) + pasos)]
}
function maxNivel(a: NivelRiesgo, b: NivelRiesgo): NivelRiesgo {
  return ORDEN_RIESGO.indexOf(a) >= ORDEN_RIESGO.indexOf(b) ? a : b
}

/** Nivel de control preventivo que corresponde a un nivel de riesgo. */
export function nivelControlDe(n: NivelRiesgo): NivelControl {
  switch (n) {
    case 'normal': return 'normal'
    case 'seguimiento':
    case 'reforzado': return 'reforzado'
    case 'excepcional': return 'intensivo'
    case 'critico': return 'critico'
  }
}

export function riesgoAsignacion(e: EntradaAsignacion, cfg: ConfigEvaluacionIntegral = CONFIG_INICIAL): ResultadoRiesgo {
  const motivos: string[] = []
  const advertenciasGraves: string[] = []
  const problemas = new Set<Problema>()
  const advertenciasDisponibilidad: string[] = []

  // 1) Base: matriz. Sin evaluar (vigilador u objetivo) → no se inventa: Normal + motivo.
  let nivelBase: NivelRiesgo = 'normal'
  const cv = e.categoriaVigilador
  const co = e.objetivo.categoria
  if (cv !== 'sin_evaluar' && co !== 'sin_evaluar') {
    nivelBase = cfg.matriz[cv][co]
    if (nivelBase !== 'normal') motivos.push(`Matriz: vigilador ${cv} en objetivo ${co} → ${nivelBase}.`)
  } else {
    motivos.push(cv === 'sin_evaluar' ? 'Vigilador sin evaluar: la matriz no se aplica.' : 'Objetivo sin evaluar: la matriz no se aplica.')
  }
  let nivel = nivelBase
  let piso: NivelRiesgo = 'normal'

  // 2) Antecedentes graves confirmados y vigentes.
  const graves = e.antecedentes.filter(a => a.gravedad === 'grave' && antecedenteVigente(a, e.fecha))
  for (const a of graves) {
    const pr = problemaDe(a.tipo)
    problemas.add(pr)
    const exigido: NivelRiesgo = co === 'A' ? 'excepcional' : 'reforzado'
    piso = maxNivel(piso, exigido)
    motivos.push(`Antecedente grave vigente: ${ETIQUETA_PROBLEMA[pr]}.`)
  }
  if (graves.length >= 2) {
    piso = maxNivel(piso, co === 'A' ? 'critico' : 'excepcional')
    motivos.push('Reincidencia grave vigente.')
  }
  // Leves confirmados vigentes: generan la medida específica, no elevan el nivel.
  for (const a of e.antecedentes) {
    if (a.gravedad === 'leve' && antecedenteVigente(a, e.fecha)) problemas.add(problemaDe(a.tipo))
  }

  // 3) Competencias.
  const compatibilidad = compararCompetencias(e.perfilVigilador, e.objetivo.necesidades, cfg)
  const grandes = compatibilidad.competencias.filter(x => x.estado === 'insuficiente' && (x.brecha as number) >= cfg.brechaQueEleva)
  if (grandes.length) {
    nivel = subir(nivel)
    motivos.push(`Brecha importante en: ${grandes.map(x => etiquetaCompetencia(x.competencia)).join(', ')}.`)
  }
  for (const x of compatibilidad.competencias) {
    if (x.estado !== 'insuficiente') continue
    const pr = PROBLEMA_POR_COMPETENCIA[x.competencia]
    if (pr) problemas.add(pr)
  }
  if (!compatibilidad.definitivo && compatibilidad.sinInformacion.length) {
    motivos.push(`Sin información de: ${compatibilidad.sinInformacion.map(etiquetaCompetencia).join(', ')} (compatibilidad no definitiva).`)
  }

  // 4) Restricciones: advierten y elevan; la expresa es una advertencia crítica (no bloquea).
  for (const r of e.restricciones) {
    // Restricción por tipo sobre un objetivo sin evaluar: no se puede verificar, se informa.
    if (r.categoria_objetivo && co === 'sin_evaluar' && restriccionAplica(r, { ...e, categoriaObjetivo: r.categoria_objetivo })) {
      motivos.push(`Restricción a objetivos ${r.categoria_objetivo}: este objetivo no está evaluado, no se puede verificar.`)
      continue
    }
    if (!restriccionAplica(r, { ...e, categoriaObjetivo: co })) continue
    if (r.expresa) {
      advertenciasGraves.push(`Restricción registrada${r.categoria_objetivo ? ` (objetivos ${r.categoria_objetivo})` : ''}: ${r.motivo}`)
      piso = maxNivel(piso, 'critico')
    } else {
      nivel = subir(nivel)
      motivos.push(`Restricción (no expresa): ${r.motivo}`)
    }
  }

  // 5) Habilitaciones obligatorias.
  const faltan = e.objetivo.habilitaciones.filter(h => !e.habilitacionesVigilador.includes(h))
  // Requisito legal: se informa como advertencia grave y eleva el nivel; no bloquea (decisión de Gerencia).
  if (faltan.length) {
    advertenciasGraves.push(`Falta habilitación obligatoria: ${faltan.map(h => ETIQUETA_HABILITACION[h] || h).join(', ')}.`)
    piso = maxNivel(piso, 'excepcional')
  }

  // 6) Disponibilidad declarada (no penaliza la evaluación: sólo advierte en la asignación).
  const d = e.disponibilidad
  if (d) {
    if (e.franja === 'nocturno' && d.nocturna === false) advertenciasDisponibilidad.push('Declaró no estar disponible de noche.')
    if (e.franja === 'diurno' && d.diurna === false) advertenciasDisponibilidad.push('Declaró no estar disponible de día.')
    if (esFinDeSemana(e.fecha) && d.fines_de_semana === false) advertenciasDisponibilidad.push('Declaró no estar disponible los fines de semana.')
    if (e.urgente && d.coberturas_urgentes === false) advertenciasDisponibilidad.push('Declaró no estar disponible para coberturas urgentes.')
    if (advertenciasDisponibilidad.length) {
      nivel = subir(nivel)
      motivos.push('Asignación fuera de la disponibilidad declarada.')
    }
  }

  // 7) Acompañamiento: un compañero A en el mismo puesto/franja baja un nivel.
  if ((e.companeros || []).includes('A') && ORDEN_RIESGO.indexOf(nivel) > 0) {
    nivel = ORDEN_RIESGO[ORDEN_RIESGO.indexOf(nivel) - 1]
    motivos.push('Trabaja acompañado por personal A: se atenúa un nivel.')
  }

  nivel = maxNivel(nivel, piso)
  return {
    nivel,
    nivelBase,
    advertenciasGraves,
    motivos,
    compatibilidad,
    problemas: Array.from(problemas),
    requiereExcepcion: ORDEN_RIESGO.indexOf(nivel) >= ORDEN_RIESGO.indexOf('excepcional'),
    nivelControl: nivelControlDe(nivel),
    advertenciasDisponibilidad,
    advertenciasDocumentales: e.alertasDocumentales || [],
    informacionInsuficiente: co === 'A' && cv === 'sin_evaluar'
      ? 'Información insuficiente: vigilador sin evaluar en un objetivo A. No se puede afirmar que la asignación sea segura.'
      : co === 'A' && !compatibilidad.definitivo
        ? 'Información insuficiente: la compatibilidad con este objetivo A es provisional (faltan evaluaciones).'
        : null,
  }
}

/** ¿Hay que mostrar una advertencia antes de confirmar? */
export function requiereAdvertencia(r: ResultadoRiesgo): boolean {
  return r.advertenciasGraves.length > 0 || r.nivel !== 'normal' || r.advertenciasDisponibilidad.length > 0 || r.advertenciasDocumentales.length > 0 || !!r.informacionInsuficiente
}

// ── Excepciones ─────────────────────────────────────────────────────────────

export type MotivoExcepcion = 'sin_alternativa' | 'emergencia_temporal' | 'acompanado' | 'caracteristicas_puesto' | 'otro'

export const ETIQUETA_MOTIVO_EXCEPCION: Record<MotivoExcepcion, string> = {
  sin_alternativa: 'No existe otro vigilador disponible',
  emergencia_temporal: 'Cobertura temporal de emergencia',
  acompanado: 'Trabajará acompañado',
  caracteristicas_puesto: 'Las características particulares del puesto lo permiten',
  otro: 'Otro motivo justificado',
}

export const JUSTIFICACION_MIN = 15

/** Errores de una solicitud de asignación excepcional. Vacío = se puede registrar. */
export function validarExcepcion(r: ResultadoRiesgo, s: { motivo: MotivoExcepcion | null; justificacion: string }): string[] {
  const err: string[] = []
  if (!s.motivo) err.push('Elegí un motivo.')
  if ((s.justificacion || '').trim().length < JUSTIFICACION_MIN) err.push(`La justificación necesita al menos ${JUSTIFICACION_MIN} caracteres.`)
  return err
}

// ── Rankings ────────────────────────────────────────────────────────────────

export interface Candidato {
  vigilador_id: string
  nombre: string
  riesgo: ResultadoRiesgo
}

/** Ordena alternativas: sin advertencias graves primero, menor riesgo, mayor compatibilidad, más definitiva. */
export function ordenarAlternativas(lista: Candidato[]): Candidato[] {
  return lista.slice().sort((a, b) => {
    const ga = a.riesgo.advertenciasGraves.length > 0, gb = b.riesgo.advertenciasGraves.length > 0
    if (ga !== gb) return ga ? 1 : -1
    const n = ORDEN_RIESGO.indexOf(a.riesgo.nivel) - ORDEN_RIESGO.indexOf(b.riesgo.nivel)
    if (n) return n
    const pa = a.riesgo.compatibilidad.porcentaje ?? -1
    const pb = b.riesgo.compatibilidad.porcentaje ?? -1
    if (pa !== pb) return pb - pa
    if (a.riesgo.compatibilidad.definitivo !== b.riesgo.compatibilidad.definitivo) return a.riesgo.compatibilidad.definitivo ? -1 : 1
    return a.nombre.localeCompare(b.nombre)
  })
}

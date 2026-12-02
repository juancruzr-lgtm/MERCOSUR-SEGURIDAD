/**
 * lib/evaluacion-integral/config.ts
 *
 * Evaluación integral de vigiladores y objetivos — configuración versionada.
 *
 * Todo lo que Gerencia puede ajustar (ponderaciones, umbrales, topes por
 * antecedentes, matriz de asignaciones y frecuencias de control) vive en UN
 * objeto `ConfigEvaluacionIntegral`. La base guarda cada versión en
 * `eval_integral_config` (una fila por versión, nunca se pisa): un cálculo
 * siempre informa con qué versión se hizo.
 *
 * `CONFIG_INICIAL` es la versión 1, tal como la pidió la orden de Gerencia
 * (12/2026). Mientras la migración no esté aplicada, la app usa ésta.
 *
 * Las reglas nacen en modo SIMULACIÓN (`reglasActivas: false`): se calculan y
 * se muestran, pero no generan controles obligatorios ni avisos hasta que
 * Gerencia las active.
 */

// ── Competencias ─────────────────────────────────────────────────────────────

export type Competencia =
  | 'responsabilidad'
  | 'aptitud_seguridad'
  | 'predisposicion'
  | 'comunicacion'
  | 'presencia'
  | 'iniciativa'
  | 'preparacion_tecnica'
  | 'cumplimiento_documental'

export interface DefCompetencia {
  clave: Competencia
  etiqueta: string
  aspectos: string
}

/** Las ocho dimensiones comunes al perfil del vigilador y a las necesidades del objetivo. */
export const COMPETENCIAS: DefCompetencia[] = [
  { clave: 'responsabilidad', etiqueta: 'Responsabilidad y disciplina', aspectos: 'Asistencia, puntualidad, cumplimiento, confiabilidad y conducta' },
  { clave: 'aptitud_seguridad', etiqueta: 'Aptitud para la seguridad', aspectos: 'Atención, observación, firmeza, criterio, reacción y autocontrol' },
  { clave: 'predisposicion', etiqueta: 'Predisposición y colaboración', aspectos: 'Disponibilidad, colaboración, adaptación y actitud constructiva' },
  { clave: 'comunicacion', etiqueta: 'Comunicación y trato', aspectos: 'Lenguaje, educación, sociabilidad, atención al público y relaciones interpersonales' },
  { clave: 'presencia', etiqueta: 'Presencia profesional', aspectos: 'Uniforme, higiene, presentación y postura' },
  { clave: 'iniciativa', etiqueta: 'Iniciativa y autonomía', aspectos: 'Proactividad, anticipación y resolución de problemas' },
  { clave: 'preparacion_tecnica', etiqueta: 'Preparación técnica', aspectos: 'Procedimientos, tecnología, registros, cámaras, alarmas y accesos' },
  {
    clave: 'cumplimiento_documental', etiqueta: 'Cumplimiento documental',
    aspectos: 'Presentación y renovación en término de la documentación a su cargo (se calcula sola desde Documentación; las demoras de Administración u organismos no le restan)',
  },
]

export const CLAVES_COMPETENCIA: Competencia[] = COMPETENCIAS.map(c => c.clave)

export function etiquetaCompetencia(c: Competencia): string {
  return COMPETENCIAS.find(x => x.clave === c)?.etiqueta ?? c
}

// ── Fuentes ──────────────────────────────────────────────────────────────────

export type Fuente = 'administracion' | 'supervision' | 'operaciones' | 'aplicacion'

export const FUENTES: Array<{ clave: Fuente; etiqueta: string }> = [
  { clave: 'administracion', etiqueta: 'Administración' },
  { clave: 'supervision', etiqueta: 'Supervisión' },
  { clave: 'operaciones', etiqueta: 'Operaciones' },
  { clave: 'aplicacion', etiqueta: 'Aplicación' },
]

export function etiquetaFuente(f: Fuente): string {
  return FUENTES.find(x => x.clave === f)?.etiqueta ?? f
}

// ── Objetivos ────────────────────────────────────────────────────────────────

export type FactorObjetivo =
  | 'sensibilidad_comercial'
  | 'riesgo_seguridad'
  | 'consecuencias_incumplimiento'
  | 'complejidad_operativa'
  | 'exigencia_atencion_presencia'
  | 'necesidad_autonomia'

export const FACTORES_OBJETIVO: Array<{ clave: FactorObjetivo; etiqueta: string; ayuda: string }> = [
  { clave: 'sensibilidad_comercial', etiqueta: 'Sensibilidad comercial', ayuda: 'Importancia comercial, sensibilidad del cliente ante incumplimientos, situación contractual' },
  { clave: 'riesgo_seguridad', etiqueta: 'Riesgo de seguridad', ayuda: 'Exposición a delitos, intrusiones, conflictos y emergencias' },
  { clave: 'consecuencias_incumplimiento', etiqueta: 'Consecuencias del incumplimiento', ayuda: 'Qué pasa (comercial y operativamente) si el servicio falla' },
  { clave: 'complejidad_operativa', etiqueta: 'Complejidad operativa', ayuda: 'Procedimientos, tecnología, cantidad de puestos, exigencias administrativas' },
  { clave: 'exigencia_atencion_presencia', etiqueta: 'Exigencia de atención y presencia', ayuda: 'Atención al público, comunicación y presentación requeridas' },
  { clave: 'necesidad_autonomia', etiqueta: 'Necesidad de autonomía', ayuda: 'Cuánto debe resolver el vigilador solo, sin supervisión cercana' },
]

export function etiquetaFactor(f: FactorObjetivo): string {
  return FACTORES_OBJETIVO.find(x => x.clave === f)?.etiqueta ?? f
}

// ── Niveles ──────────────────────────────────────────────────────────────────

export type Categoria = 'A' | 'B' | 'C' | 'sin_evaluar'

/** Riesgo de una asignación (matriz §14 más los agravantes). */
export type NivelRiesgo = 'normal' | 'seguimiento' | 'reforzado' | 'excepcional' | 'critico'

export const ORDEN_RIESGO: NivelRiesgo[] = ['normal', 'seguimiento', 'reforzado', 'excepcional', 'critico']

export const ETIQUETA_RIESGO: Record<NivelRiesgo, string> = {
  normal: 'Normal',
  seguimiento: 'Seguimiento',
  reforzado: 'Reforzado',
  excepcional: 'Excepcional',
  critico: 'Crítico',
}

/** Nivel de control preventivo (§16). */
export type NivelControl = 'normal' | 'reforzado' | 'intensivo' | 'critico'

export const ETIQUETA_NIVEL_CONTROL: Record<NivelControl, string> = {
  normal: 'Normal',
  reforzado: 'Reforzado',
  intensivo: 'Intensivo',
  critico: 'Crítico',
}

// ── Configuración ────────────────────────────────────────────────────────────

type Matriz = Record<'A' | 'B' | 'C', Record<'A' | 'B' | 'C', NivelRiesgo>>

export interface ConfigEvaluacionIntegral {
  version: number
  /** Pesos de las competencias (suman 1). Se aplican UNA vez, dentro de cada fuente. */
  pesosCompetencias: Record<Competencia, number>
  /** Pesos de las fuentes (suman 1). Se aplican UNA vez, sobre la nota de cada fuente. */
  pesosFuentes: Record<Fuente, number>
  /** Pesos de los factores del objetivo (suman 1). */
  pesosObjetivo: Record<FactorObjetivo, number>
  /** Pisos inclusive de A y B, sobre 100. Debajo de B es C. */
  umbrales: { A: number; B: number }
  /**
   * Cobertura mínima (0-1, suma de pesos de las fuentes con nota) para
   * calcular una categoría. Debajo: «Sin evaluar». Entre el mínimo y 1:
   * resultado PROVISIONAL.
   */
  coberturaMinimaVigilador: number
  /** Ídem para objetivos (suma de pesos de los factores evaluados). */
  coberturaMinimaObjetivo: number
  /** Topes por antecedentes graves confirmados y vigentes (§11). */
  topes: { graveVigente: 'A' | 'B' | 'C'; reincidenciaGrave: 'A' | 'B' | 'C' }
  /** Matriz inicial [categoría vigilador][categoría objetivo] (§14). */
  matriz: Matriz
  /** Diferencia (sobre 10) entre fuentes que se marca como relevante. */
  diferenciaRelevante: number
  /** Brecha (sobre 10) entre requerido y evaluado que eleva el riesgo. */
  brechaQueEleva: number
  /** Controles por semana según nivel; el mínimo de los protocolos manda si es mayor. */
  controlesPorSemana: Record<NivelControl, number>
  /** Días que tiene el vigilador para responder un pedido documental antes de que cuente en su contra. */
  graciaDocumentalDias: number
  /**
   * §9: mientras sea false, vencer la gracia documental NO resta en la nota:
   * el ítem queda «a verificar» (¿el vigilador fue informado, puede acceder,
   * la aceptación funciona, la obligación es suya?). Lo habilita Gerencia.
   */
  documentalEfectosDefinitivos: boolean
  /** Horas de gracia después del plazo antes de marcar vencido. */
  graciaVencimientoHoras: number
  /** Simulación: mientras sea false no se generan obligaciones ni avisos. */
  reglasActivas: boolean
  /** Avisos (push/WhatsApp) de controles vencidos: nacen apagados. */
  notificacionesActivas: boolean
}

export const CONFIG_INICIAL: ConfigEvaluacionIntegral = {
  version: 1, // pesos de competencias según la ampliación documental (12/2026)
  pesosCompetencias: {
    responsabilidad: 0.20,
    aptitud_seguridad: 0.25,
    predisposicion: 0.15,
    comunicacion: 0.10,
    presencia: 0.10,
    iniciativa: 0.05,
    preparacion_tecnica: 0.05,
    cumplimiento_documental: 0.10,
  },
  pesosFuentes: { administracion: 0.40, supervision: 0.30, operaciones: 0.20, aplicacion: 0.10 },
  pesosObjetivo: {
    sensibilidad_comercial: 0.25,
    riesgo_seguridad: 0.25,
    consecuencias_incumplimiento: 0.20,
    complejidad_operativa: 0.15,
    exigencia_atencion_presencia: 0.10,
    necesidad_autonomia: 0.05,
  },
  umbrales: { A: 80, B: 60 },
  coberturaMinimaVigilador: 0.30,
  coberturaMinimaObjetivo: 0.50,
  topes: { graveVigente: 'B', reincidenciaGrave: 'C' },
  matriz: {
    A: { A: 'normal', B: 'normal', C: 'normal' },
    B: { A: 'reforzado', B: 'normal', C: 'normal' },
    C: { A: 'excepcional', B: 'reforzado', C: 'seguimiento' },
  },
  diferenciaRelevante: 2.5,
  brechaQueEleva: 3,
  controlesPorSemana: { normal: 0, reforzado: 1, intensivo: 2, critico: 4 },
  graciaVencimientoHoras: 2,
  graciaDocumentalDias: 15,
  documentalEfectosDefinitivos: false,
  reglasActivas: false,
  notificacionesActivas: false,
}

/** Errores de una configuración (pesos que no suman 1, umbrales invertidos…). Vacío = válida. */
export function validarConfig(c: ConfigEvaluacionIntegral): string[] {
  const errores: string[] = []
  const suma = (o: Record<string, number>) => Object.keys(o).reduce((a, k) => a + (Number(o[k]) || 0), 0)
  const casi = (x: number) => Math.abs(x - 1) < 0.001
  if (!casi(suma(c.pesosCompetencias))) errores.push('Los pesos de las competencias deben sumar 100 %.')
  if (!casi(suma(c.pesosFuentes))) errores.push('Los pesos de las fuentes deben sumar 100 %.')
  if (!casi(suma(c.pesosObjetivo))) errores.push('Los pesos de los factores del objetivo deben sumar 100 %.')
  const negativos = [c.pesosCompetencias, c.pesosFuentes, c.pesosObjetivo]
    .some(o => Object.keys(o).some(k => (o as Record<string, number>)[k] < 0))
  if (negativos) errores.push('Ningún peso puede ser negativo.')
  if (!(c.umbrales.A > c.umbrales.B && c.umbrales.B > 0 && c.umbrales.A <= 100)) errores.push('Umbrales inválidos: debe cumplirse 0 < B < A ≤ 100.')
  if (c.coberturaMinimaVigilador < 0 || c.coberturaMinimaVigilador > 1) errores.push('La cobertura mínima del vigilador va de 0 a 100 %.')
  if (c.coberturaMinimaObjetivo < 0 || c.coberturaMinimaObjetivo > 1) errores.push('La cobertura mínima del objetivo va de 0 a 100 %.')
  if (!(c.graciaDocumentalDias >= 0 && c.graciaDocumentalDias <= 120)) errores.push('La gracia documental va de 0 a 120 días.')
  return errores
}

/** Combina una configuración guardada (parcial o de una versión anterior) con la inicial. */
export function normalizarConfig(guardada: Partial<ConfigEvaluacionIntegral> | null | undefined): ConfigEvaluacionIntegral {
  if (!guardada || typeof guardada !== 'object') return CONFIG_INICIAL
  const c = CONFIG_INICIAL
  return {
    ...c,
    ...guardada,
    pesosCompetencias: { ...c.pesosCompetencias, ...(guardada.pesosCompetencias || {}) },
    pesosFuentes: { ...c.pesosFuentes, ...(guardada.pesosFuentes || {}) },
    pesosObjetivo: { ...c.pesosObjetivo, ...(guardada.pesosObjetivo || {}) },
    umbrales: { ...c.umbrales, ...(guardada.umbrales || {}) },
    topes: { ...c.topes, ...(guardada.topes || {}) },
    matriz: {
      A: { ...c.matriz.A, ...(guardada.matriz?.A || {}) },
      B: { ...c.matriz.B, ...(guardada.matriz?.B || {}) },
      C: { ...c.matriz.C, ...(guardada.matriz?.C || {}) },
    },
    controlesPorSemana: { ...c.controlesPorSemana, ...(guardada.controlesPorSemana || {}) },
  }
}

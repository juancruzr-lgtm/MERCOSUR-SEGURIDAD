/**
 * lib/evaluacion-integral/motor.ts
 *
 * Arma la evaluación integral con datos REALES. Dos capas:
 *   · cargarDatosMotor(cliente, …): lee la base (con la sesión del usuario o
 *     con la clave de servicio en el servidor). Si la migración todavía no está
 *     aplicada, las tablas nuevas vuelven vacías y `migracionPendiente` = true:
 *     se sigue calculando con lo que ya existe (evaluación mensual de
 *     supervisores y Mi Desempeño).
 *   · funciones puras que combinan esos datos (testeables sin base).
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { CONFIG_INICIAL, normalizarConfig, type Categoria, type ConfigEvaluacionIntegral, type NivelRiesgo } from './config'
import { evaluarVigilador, type Antecedente, type CategoriaAsignada, type NotaFuente, type ResultadoIntegral } from './puntaje'
import { fuenteAplicacion, fuenteSupervision, type ValoracionRapida } from './fuentes'
import { perfilObjetivo, franjaDeTurno, type EvaluacionObjetivo, type PerfilObjetivo } from './objetivos'
import { riesgoAsignacion, ordenarAlternativas, type Disponibilidad, type Restriccion, type ResultadoRiesgo, type Candidato } from './compatibilidad'
import { evaluarDocumental, type ResultadoDocumental, type TramiteHabilitacion, type CredencialRegistrada } from './documental'
import type { DocumentoLegajo, SituacionMarcada, TipoDocumento } from '@/lib/documentacion'

// ── Tipos de filas ──────────────────────────────────────────────────────────

export interface FilaFuenteAO {
  id: string
  fuente: 'administracion' | 'operaciones'
  periodo: string
  vigilador_id: string
  evaluador_id: string
  competencias: Record<string, number>
  criterios: Record<string, number>
  observaciones: string | null
  estado: 'borrador' | 'completa'
  updated_at: string
}

export interface FilaSupervisionMensual {
  id: string
  periodo: string
  supervisor_id: string
  vigilador_id: string
  [k: string]: unknown
}

export interface FilaRapida extends ValoracionRapida {
  supervision_id: string
  vigilador_id: string
  created_at: string
}

export interface FilaDesempeno {
  empleado_id: string
  periodo: string
  nota_final: number | null
  datos_insuficientes: boolean | null
}

export interface FilaAntecedente extends Antecedente {
  vigilador_id: string
  objetivo_id: string | null
  descripcion: string
}

export interface FilaRestriccion extends Restriccion {
  vigilador_id: string
}

export interface DatosMotor {
  config: ConfigEvaluacionIntegral
  migracionPendiente: boolean
  fuentesAO: FilaFuenteAO[]
  supervisionMensual: FilaSupervisionMensual[]
  rapidas: FilaRapida[]
  desempeno: FilaDesempeno[]
  antecedentes: FilaAntecedente[]
  restricciones: FilaRestriccion[]
  disponibilidad: Record<string, Disponibilidad>
  credencialVigente: Set<string>
  evalObjetivos: EvaluacionObjetivo[]
  /** Documentación existente (lib/documentacion.ts), reutilizada tal cual. */
  docTipos: TipoDocumento[]
  docDocumentos: Array<DocumentoLegajo & { empleado_id: string }>
  docSituaciones: Array<SituacionMarcada & { empleado_id: string }>
  tramites: Array<TramiteHabilitacion & { empleado_id: string }>
  credenciales: Array<CredencialRegistrada & { empleado_id: string }>
  /**
   * El vigilador puede dar su constancia en la app (legajo_habilitacion,
   * módulo «documentacion», empleados = true). Si no, lo pendiente de su
   * aceptación no se le imputa. undefined = habilitada (pruebas).
   */
  aceptacionDocumentalHabilitada?: boolean
  /** Fecha del aviso «para confirmar» por documento (el plazo corre desde ahí). */
  avisosConformidad?: Record<string, string>
  /** Categoría vigente fijada por Administración/Gerencia, por vigilador (limita, nunca sube). */
  categoriasAsignadas?: Record<string, CategoriaAsignada>
}

// ── Lectura ────────────────────────────────────────────────────────────────

function tablaFaltante(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false
  return error.code === '42P01' || error.code === 'PGRST205' || error.code === 'PGRST202' ||
    /does not exist|could not find the (table|function)/i.test(error.message || '')
}

/** Lee paginando (PostgREST corta en 1000 sin avisar). Tabla faltante → []. */
async function leerTodo<T>(armar: (desde: number, hasta: number) => PromiseLike<{ data: unknown; error: any }>): Promise<{ filas: T[]; faltante: boolean }> {
  const filas: T[] = []
  for (let desde = 0; desde < 50_000; desde += 1000) {
    const { data, error } = await armar(desde, desde + 999)
    if (error) {
      if (tablaFaltante(error)) return { filas: [], faltante: true }
      throw new Error(error.message || String(error))
    }
    const lote = (data as T[]) || []
    filas.push(...lote)
    if (lote.length < 1000) break
  }
  return { filas, faltante: false }
}

/** 'AAAA-MM' menos n meses. */
export function periodoMenos(periodo: string, n: number): string {
  const [a, m] = periodo.split('-').map(Number)
  const d = new Date(Date.UTC(a, m - 1 - n, 1))
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

export async function cargarDatosMotor(cli: SupabaseClient, p: { periodo: string; fechaIso: string }): Promise<DatosMotor> {
  const desdePeriodo = periodoMenos(p.periodo, 2)
  const desdeRapidas = new Date(new Date(`${p.fechaIso}T12:00:00-03:00`).getTime() - 60 * 86400000).toISOString()

  const [cfg, ao, sup, rap, des, ant, res, disp, cred, eo, dt, dd, ds, ht, hp, hab, avc, cas] = await Promise.all([
    cli.rpc('eval_integral_config_vigente').then(r => r, e => ({ data: null, error: e })),
    leerTodo<FilaFuenteAO>((a, b) => cli.from('eval_vigilador_fuente').select('id, fuente, periodo, vigilador_id, evaluador_id, competencias, criterios, observaciones, estado, updated_at').gte('periodo', desdePeriodo).lte('periodo', p.periodo).range(a, b)),
    leerTodo<FilaSupervisionMensual>((a, b) => cli.from('evaluaciones_vigilador_supervisor').select('*').gte('periodo', desdePeriodo).lte('periodo', p.periodo).range(a, b)),
    leerTodo<FilaRapida>((a, b) => cli.from('supervision_valoraciones').select('supervision_id, vigilador_id, presencia, comunicacion, atencion, consignas, predisposicion, explicacion, created_at').gte('created_at', desdeRapidas).range(a, b)),
    leerTodo<FilaDesempeno>((a, b) => cli.from('evaluaciones_mensuales').select('empleado_id, periodo, nota_final, datos_insuficientes').gte('periodo', desdePeriodo).lte('periodo', p.periodo).range(a, b)),
    leerTodo<FilaAntecedente>((a, b) => cli.from('eval_antecedentes').select('id, vigilador_id, tipo, gravedad, estado, fecha_hecho, vigente_hasta, bajo_seguimiento, objetivo_id, descripcion').neq('estado', 'descartado').range(a, b)),
    leerTodo<FilaRestriccion>((a, b) => cli.from('eval_vigilador_restricciones').select('id, vigilador_id, objetivo_id, puesto_id, franja, categoria_objetivo, motivo, desde, hasta, expresa, anulada_at').is('anulada_at', null).range(a, b)),
    leerTodo<Disponibilidad & { vigilador_id: string }>((a, b) => cli.from('eval_vigilador_disponibilidad').select('*').range(a, b)),
    leerTodo<{ empleado_id: string; vence_el: string }>((a, b) => cli.from('habilitacion_credenciales').select('empleado_id, vence_el').is('anulada_at', null).range(a, b)),
    leerTodo<EvaluacionObjetivo & { estado: string }>((a, b) => cli.from('eval_objetivo').select('objetivo_id, puesto_id, franja, fuente, factores, necesidades, riesgo_critico_confirmado, habilitaciones, dotacion_simultanea, acompanamiento_posible, estado').range(a, b)),
    // Documentación y habilitaciones: tablas existentes, sólo lectura.
    leerTodo<TipoDocumento>((a, b) => cli.from('documentacion_tipos').select('*').eq('activo', true).range(a, b)),
    leerTodo<DocumentoLegajo & { empleado_id: string }>((a, b) => cli.from('documentacion_documentos').select('id, empleado_id, tipo, detalle, fecha_emision, vence_el, origen, estado, creado_at, confirmado_at, revisado_at, respondido_at, respuesta').not('estado', 'in', '(reemplazado,anulado,subiendo)').range(a, b)),
    leerTodo<SituacionMarcada & { empleado_id: string; situacion: string }>((a, b) => cli.from('documentacion_situaciones').select('empleado_id, tipo, situacion, motivo, at').order('at', { ascending: true }).range(a, b)),
    leerTodo<TramiteHabilitacion & { id: string; empleado_id: string }>((a, b) => cli.from('habilitacion_tramites').select('id, empleado_id, estado, abierto_at, presentado_at').in('estado', ['en_curso', 'presentado']).range(a, b)),
    leerTodo<{ tramite_id: string; paso: string; estado: string; actualizado_at: string; habilitacion_pasos_catalogo: { responsable_rol: string } | null }>((a, b) => cli.from('habilitacion_pasos').select('tramite_id, paso, estado, actualizado_at, habilitacion_pasos_catalogo(responsable_rol)').in('estado', ['pendiente', 'en_curso']).range(a, b)),
    // ¿El vigilador puede responder en la app? Ante cualquier duda, se considera que no (no se le imputa).
    Promise.resolve(cli.from('legajo_habilitacion').select('empleados').eq('modulo', 'documentacion').maybeSingle())
      .then(r => (r as { data: { empleados?: boolean } | null }).data?.empleados === true, () => false),
    leerTodo<{ documento_id: string; creada_at: string }>((a, b) => cli.from('documentacion_alertas').select('documento_id, creada_at').eq('motivo', 'para_confirmar').range(a, b)),
    leerTodo<CategoriaAsignada & { vigilador_id: string }>((a, b) => cli.from('eval_vigilador_categoria_asignada').select('vigilador_id, categoria, motivo, hasta').is('anulada_at', null).range(a, b)),
  ])

  const disponibilidad: Record<string, Disponibilidad> = {}
  for (const d of disp.filas) disponibilidad[d.vigilador_id] = d
  const credencialVigente = new Set(cred.filas.filter(c => c.vence_el >= p.fechaIso).map(c => c.empleado_id))
  // Situaciones: es un registro; vale la última marca por persona y tipo («sin_efecto» la levanta).
  const ultimaMarca: Record<string, SituacionMarcada & { empleado_id: string; situacion: string }> = {}
  for (const x of ds.filas) ultimaMarca[`${x.empleado_id}|${x.tipo}`] = x
  const docSituaciones = Object.values(ultimaMarca).filter(x => (x.situacion as string) !== 'sin_efecto') as Array<SituacionMarcada & { empleado_id: string }>
  const pasosPor = agrupar(hp.filas, x => x.tramite_id)
  const tramites = ht.filas.map(t => ({
    ...t,
    pasosPendientes: (pasosPor[t.id] || []).map(x => ({ paso: x.paso, responsable_rol: x.habilitacion_pasos_catalogo?.responsable_rol || 'administracion', desde: x.actualizado_at })),
  }))
  const cfgData = (cfg as { data: unknown }).data as Partial<ConfigEvaluacionIntegral> | null

  return {
    config: normalizarConfig(cfgData),
    migracionPendiente: ao.faltante || ant.faltante || eo.faltante,
    fuentesAO: ao.filas.filter(f => f.estado === 'completa'),
    supervisionMensual: sup.filas,
    rapidas: rap.filas,
    desempeno: des.filas,
    antecedentes: ant.filas,
    restricciones: res.filas,
    disponibilidad,
    credencialVigente,
    evalObjetivos: eo.filas.filter(e => e.estado !== 'borrador'),
    docTipos: dt.filas,
    docDocumentos: dd.filas,
    docSituaciones,
    tramites,
    credenciales: cred.filas,
    aceptacionDocumentalHabilitada: hab,
    categoriasAsignadas: Object.fromEntries(cas.filas.map(x => [x.vigilador_id, { categoria: x.categoria, motivo: x.motivo, hasta: x.hasta }])),
    avisosConformidad: avc.faltante ? undefined : Object.fromEntries(avc.filas.map(x => [x.documento_id, x.creada_at])),
  }
}

// ── Armado puro ────────────────────────────────────────────────────────────

export interface IndiceMotor {
  ao: Record<string, FilaFuenteAO[]>
  sup: Record<string, FilaSupervisionMensual[]>
  rap: Record<string, FilaRapida[]>
  des: Record<string, FilaDesempeno[]>
  ant: Record<string, FilaAntecedente[]>
  res: Record<string, FilaRestriccion[]>
  obj: Record<string, EvaluacionObjetivo[]>
  doc: Record<string, ResultadoDocumental>
}

function agrupar<T>(l: T[], k: (x: T) => string): Record<string, T[]> {
  const r: Record<string, T[]> = {}
  for (const x of l) (r[k(x)] = r[k(x)] || []).push(x)
  return r
}

/** Cumplimiento documental de cada persona con documentación o credencial. */
export function documentalPorVigilador(d: DatosMotor, hoy: string): Record<string, ResultadoDocumental> {
  const docs = agrupar(d.docDocumentos, x => x.empleado_id)
  const sits = agrupar(d.docSituaciones, x => x.empleado_id)
  const creds = agrupar(d.credenciales, x => x.empleado_id)
  const tram: Record<string, TramiteHabilitacion> = {}
  for (const t of d.tramites) tram[t.empleado_id] = t
  const ids = new Set([...Object.keys(docs), ...Object.keys(sits), ...Object.keys(creds), ...Object.keys(tram)])
  const r: Record<string, ResultadoDocumental> = {}
  if (!d.docTipos.length) return r
  for (const id of Array.from(ids)) {
    r[id] = evaluarDocumental({
      tipos: d.docTipos, documentos: docs[id] || [], situaciones: sits[id] || [], hoy,
      graciaDias: d.config.graciaDocumentalDias, efectosDefinitivos: d.config.documentalEfectosDefinitivos, aceptacionHabilitada: d.aceptacionDocumentalHabilitada !== false, avisosConformidad: d.avisosConformidad, tramite: tram[id] || null, credenciales: creds[id] || [],
    })
  }
  return r
}

export function indexar(d: DatosMotor, hoy: string = new Date().toISOString().slice(0, 10)): IndiceMotor {
  return {
    doc: documentalPorVigilador(d, hoy),
    ao: agrupar(d.fuentesAO, x => x.vigilador_id),
    sup: agrupar(d.supervisionMensual, x => x.vigilador_id),
    rap: agrupar(d.rapidas, x => x.vigilador_id),
    des: agrupar(d.desempeno, x => x.empleado_id),
    ant: agrupar(d.antecedentes, x => x.vigilador_id),
    res: agrupar(d.restricciones, x => x.vigilador_id),
    obj: agrupar(d.evalObjetivos, x => x.objetivo_id),
  }
}

/** Notas por fuente de un vigilador: la evaluación más reciente de cada evaluador. */
export function notasDeVigilador(i: IndiceMotor, vigiladorId: string): NotaFuente[] {
  const notas: NotaFuente[] = []
  // Administración / Operaciones: el último período de cada evaluador.
  const ultimos: Record<string, FilaFuenteAO> = {}
  for (const f of i.ao[vigiladorId] || []) {
    const k = `${f.fuente}|${f.evaluador_id}`
    if (!ultimos[k] || ultimos[k].periodo < f.periodo) ultimos[k] = f
  }
  for (const k of Object.keys(ultimos)) {
    const f = ultimos[k]
    notas.push({ fuente: f.fuente, competencias: f.competencias || {}, responsable: f.evaluador_id, fecha: f.updated_at })
  }
  // Supervisión: el último período con evaluación mensual (todos sus supervisores) + rápidas.
  const mens = i.sup[vigiladorId] || []
  const ultimoPeriodo = mens.map(m => m.periodo).sort().pop()
  const fs = fuenteSupervision({
    mensuales: mens.filter(m => m.periodo === ultimoPeriodo) as never,
    rapidas: i.rap[vigiladorId] || [],
  })
  if (fs) notas.push(fs)
  // Aplicación: Mi Desempeño del último período con fila.
  const des = (i.des[vigiladorId] || []).slice().sort((a, b) => (a.periodo < b.periodo ? 1 : -1))[0] || null
  const fa = fuenteAplicacion(des ? { ...des, nota_final: des.nota_final === null ? null : Number(des.nota_final) } : null)
  if (fa) notas.push(fa)
  // Cumplimiento documental: se calcula solo (nadie lo carga a mano) y entra
  // en las fuentes que lo pueden constatar. Aplicación lo registra siempre que
  // haya dato; Administración, como responsable del legajo, lo suma a su
  // evaluación cuando la hay. Dentro de cada fuente pesa su 10 %: no se
  // aplica dos veces porque la combinación por fuente es un promedio.
  const doc = i.doc[vigiladorId]
  if (doc && doc.nota !== null) {
    for (const n of notas) {
      if (n.fuente === 'administracion' || n.fuente === 'aplicacion') n.competencias = { ...n.competencias, cumplimiento_documental: doc.nota }
    }
    if (!notas.some(n => n.fuente === 'aplicacion')) {
      notas.push({ fuente: 'aplicacion', competencias: { cumplimiento_documental: doc.nota }, responsable: 'sistema', fecha: null })
    }
  }
  return notas
}

export function integralDe(d: DatosMotor, i: IndiceMotor, vigiladorId: string, fechaIso: string): ResultadoIntegral {
  return evaluarVigilador({ notas: notasDeVigilador(i, vigiladorId), antecedentes: i.ant[vigiladorId] || [], fechaIso, cfg: d.config, categoriaAsignada: d.categoriasAsignadas?.[vigiladorId] ?? null })
}

export function objetivoDe(d: DatosMotor, i: IndiceMotor, objetivoId: string, puestoId: string | null, horaInicio: string | null): PerfilObjetivo {
  return perfilObjetivo({ evaluaciones: i.obj[objetivoId] || [], puestoId, franja: franjaDeTurno(horaInicio), cfg: d.config })
}

export interface TurnoParaRiesgo {
  id: string
  guardia_id: string | null
  objetivo_id: string
  puesto_id: string | null
  fecha: string
  hora_inicio: string | null
  hora_fin: string | null
  estado?: string | null
}

export function riesgoDeTurno(
  d: DatosMotor,
  i: IndiceMotor,
  t: TurnoParaRiesgo,
  vigiladorId: string,
  opciones: { companeros?: Categoria[]; urgente?: boolean; cache?: Record<string, ResultadoIntegral> } = {},
): { riesgo: ResultadoRiesgo; integral: ResultadoIntegral; objetivo: PerfilObjetivo } {
  const cache = opciones.cache
  const integral = cache?.[vigiladorId] ?? integralDe(d, i, vigiladorId, t.fecha)
  if (cache) cache[vigiladorId] = integral
  const objetivo = objetivoDe(d, i, t.objetivo_id, t.puesto_id, t.hora_inicio)
  const riesgo = riesgoAsignacion({
    fecha: t.fecha,
    objetivoId: t.objetivo_id,
    puestoId: t.puesto_id,
    franja: franjaDeTurno(t.hora_inicio),
    categoriaVigilador: integral.categoria,
    perfilVigilador: integral.perfil,
    antecedentes: i.ant[vigiladorId] || [],
    restricciones: i.res[vigiladorId] || [],
    disponibilidad: d.disponibilidad[vigiladorId] || null,
    habilitacionesVigilador: d.credencialVigente.has(vigiladorId) ? ['credencial_vigente'] : [],
    alertasDocumentales: i.doc[vigiladorId]?.alertas || (d.docTipos.length ? ['Sin documentación registrada.'] : []),
    objetivo,
    companeros: opciones.companeros,
    urgente: opciones.urgente,
  }, d.config)
  return { riesgo, integral, objetivo }
}

/** Alternativas de cobertura para un turno, ordenadas por menor riesgo y mayor compatibilidad. */
export function alternativas(
  d: DatosMotor,
  i: IndiceMotor,
  t: TurnoParaRiesgo,
  candidatos: Array<{ id: string; nombre: string }>,
  limite = 8,
): Candidato[] {
  const cache: Record<string, ResultadoIntegral> = {}
  const lista = candidatos
    .filter(c => c.id !== t.guardia_id)
    .map(c => ({ vigilador_id: c.id, nombre: c.nombre, riesgo: riesgoDeTurno(d, i, t, c.id, { cache }).riesgo }))
  return ordenarAlternativas(lista).slice(0, limite)
}

export const NIVELES_CON_ALERTA: NivelRiesgo[] = ['reforzado', 'excepcional', 'critico']

export { CONFIG_INICIAL }

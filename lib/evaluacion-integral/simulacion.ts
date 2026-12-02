/**
 * lib/evaluacion-integral/simulacion.ts
 *
 * Simulación con datos reales ANTES de activar las reglas (§22): distribución
 * de categorías, cobertura, información faltante, asignaciones que generarían
 * alertas, controles adicionales estimados, carga por supervisor y ejemplos
 * de compatibilidad. No escribe nada.
 */

import { ORDEN_RIESGO, type Categoria, type NivelRiesgo } from './config'
import type { ResultadoIntegral } from './puntaje'
import type { ResultadoRiesgo } from './compatibilidad'
import { generarObligaciones, MINUTOS_POR_CONTROL, type ObligacionPropuesta, type TurnoRiesgoso } from './controles'
import { indicadoresDocumentales, type IndicadoresDocumentales, type ResultadoDocumental } from './documental'
import { indexar, integralDe, objetivoDe, riesgoDeTurno, type DatosMotor, type TurnoParaRiesgo } from './motor'

export interface Persona { id: string; nombre: string }
export interface ObjetivoSim { id: string; nombre: string; zona_id: string | null }

export interface ObjetivoDetalleSim {
  id: string
  nombre: string
  categoria: Categoria
  puntaje: number | null
  cobertura: number
  provisional: boolean
  necesidades: Record<string, number | null>
  habilitaciones: string[]
}

export interface FilaVigiladorSim {
  id: string
  nombre: string
  integral: ResultadoIntegral
  fuentes: string[]
  documental: ResultadoDocumental | null
}

export interface AsignacionSim {
  turno_id: string
  fecha: string
  vigilador_id: string
  vigilador: string
  objetivo_id: string
  objetivo: string
  riesgo: ResultadoRiesgo
  categoriaVigilador: Categoria
  categoriaObjetivo: Categoria
}

export interface ResultadoSimulacion {
  configVersion: number
  migracionPendiente: boolean
  vigiladores: {
    total: number
    distribucion: Record<Categoria, number>
    provisionales: number
    completas: number
    coberturaPromedio: number
    porFuente: Record<string, number>
    conDiferencias: number
    ajustadosPorAntecedentes: number
  }
  objetivos: { total: number; distribucion: Record<Categoria, number>; detalle: ObjetivoDetalleSim[] }
  asignaciones: {
    analizadas: number
    porNivel: Record<NivelRiesgo, number>
    bloqueadas: number
    requierenExcepcion: number
    noDefinitivas: number
    top: AsignacionSim[]
  }
  controles: {
    estimados: number
    porTipo: Record<string, number>
    porSupervisor: Array<{ supervisor_id: string | null; nombre: string; controles: number; minutos: number }>
  }
  /** Indicadores documentales del personal evaluado y de la gestión administrativa. */
  documental: IndicadoresDocumentales
  faltantes: string[]
  filas: FilaVigiladorSim[]
}

export function simular(p: {
  datos: DatosMotor
  vigiladores: Persona[]
  objetivos: ObjetivoSim[]
  turnos: TurnoParaRiesgo[]
  supervisorDeObjetivo: (objetivoId: string) => { id: string; nombre: string } | null
  fechaIso: string
  semilla: string
}): ResultadoSimulacion {
  const d = p.datos
  const i = indexar(d, p.fechaIso)
  const cache: Record<string, ResultadoIntegral> = {}
  const nombre: Record<string, string> = {}
  for (const v of p.vigiladores) nombre[v.id] = v.nombre
  const nombreObj: Record<string, string> = {}
  for (const o of p.objetivos) nombreObj[o.id] = o.nombre

  const distV: Record<Categoria, number> = { A: 0, B: 0, C: 0, sin_evaluar: 0 }
  const porFuente: Record<string, number> = { administracion: 0, supervision: 0, operaciones: 0, aplicacion: 0 }
  let prov = 0, comp = 0, cob = 0, dif = 0, aj = 0
  const filas: FilaVigiladorSim[] = []
  for (const v of p.vigiladores) {
    const r = integralDe(d, i, v.id, p.fechaIso)
    cache[v.id] = r
    distV[r.categoria]++
    if (r.puntaje !== null) (r.provisional ? prov++ : comp++)
    cob += r.cobertura
    if (r.diferencias.length) dif++
    if (r.categoria !== r.categoriaCalculada) aj++
    const fuentes = r.fuentes.filter(f => f.nota !== null).map(f => f.fuente)
    for (const f of fuentes) porFuente[f]++
    filas.push({ id: v.id, nombre: v.nombre, integral: r, fuentes, documental: i.doc[v.id] || null })
  }

  const distO: Record<Categoria, number> = { A: 0, B: 0, C: 0, sin_evaluar: 0 }
  const objetivosDetalle: ObjetivoDetalleSim[] = []
  for (const o of p.objetivos) {
    const po = objetivoDe(d, i, o.id, null, null)
    distO[po.categoria]++
    objetivosDetalle.push({ id: o.id, nombre: o.nombre, categoria: po.categoria, puntaje: po.puntaje, cobertura: po.cobertura, provisional: po.provisional, necesidades: po.necesidades, habilitaciones: po.habilitaciones })
  }

  const porNivel = Object.fromEntries(ORDEN_RIESGO.map(n => [n, 0])) as Record<NivelRiesgo, number>
  const asign: AsignacionSim[] = []
  const riesgosos: TurnoRiesgoso[] = []
  let bloq = 0, exc = 0, nodef = 0
  for (const t of p.turnos) {
    if (!t.guardia_id) continue
    const { riesgo, integral, objetivo } = riesgoDeTurno(d, i, t, t.guardia_id, { cache })
    porNivel[riesgo.nivel]++
    if (riesgo.advertenciasGraves.length) bloq++
    if (riesgo.requiereExcepcion) exc++
    if (!riesgo.compatibilidad.definitivo) nodef++
    asign.push({
      turno_id: t.id, fecha: t.fecha, vigilador_id: t.guardia_id, vigilador: nombre[t.guardia_id] || '—',
      objetivo_id: t.objetivo_id, objetivo: nombreObj[t.objetivo_id] || '—', riesgo,
      categoriaVigilador: integral.categoria, categoriaObjetivo: objetivo.categoria,
    })
    if (riesgo.nivelControl !== 'normal') {
      const sup = p.supervisorDeObjetivo(t.objetivo_id)
      riesgosos.push({
        turno_id: t.id, vigilador_id: t.guardia_id, objetivo_id: t.objetivo_id, puesto_id: t.puesto_id, fecha: t.fecha,
        inicio: `${t.fecha}T${(t.hora_inicio || '00:00').slice(0, 5)}:00-03:00`,
        fin: `${t.fecha}T${(t.hora_fin || '23:59').slice(0, 5)}:00-03:00`,
        nivel: riesgo.nivelControl, problemas: riesgo.problemas, motivos: riesgo.motivos,
        supervisor_responsable_id: sup?.id ?? null,
      })
    }
  }
  const obligaciones: ObligacionPropuesta[] = generarObligaciones({ turnos: riesgosos, cfg: d.config, semilla: p.semilla })
  const porTipo: Record<string, number> = {}
  const carga: Record<string, { supervisor_id: string | null; nombre: string; controles: number; minutos: number }> = {}
  for (const o of obligaciones) {
    porTipo[o.tipo_control] = (porTipo[o.tipo_control] || 0) + 1
    const sup = p.supervisorDeObjetivo(o.objetivo_id)
    const k = sup?.id || 'sin_responsable'
    const c = (carga[k] = carga[k] || { supervisor_id: sup?.id ?? null, nombre: sup?.nombre || 'Sin supervisor de zona', controles: 0, minutos: 0 })
    c.controles++
    c.minutos += MINUTOS_POR_CONTROL[o.tipo_control]
  }

  const faltantes: string[] = []
  if (d.migracionPendiente) faltantes.push('La migración de la evaluación integral no está aplicada: no hay evaluaciones de Administración ni de Operaciones, ni objetivos evaluados, ni antecedentes cargados.')
  if (porFuente.administracion === 0) faltantes.push('Ningún vigilador tiene evaluación de Administración (40 % del puntaje).')
  if (porFuente.operaciones === 0) faltantes.push('Ningún vigilador tiene evaluación de Operaciones (20 % del puntaje).')
  if (distO.sin_evaluar === p.objetivos.length) faltantes.push('Ningún objetivo está evaluado: la matriz vigilador × objetivo no se puede aplicar todavía.')
  if (!d.docTipos.length) faltantes.push('No se pudo leer el catálogo de documentación: el cumplimiento documental queda sin evaluar.')
  if (d.antecedentes.length === 0) faltantes.push('No hay antecedentes confirmados cargados (la base no tiene tabla de sanciones).')

  const top = asign
    .filter(a => a.riesgo.nivel !== 'normal' || a.riesgo.advertenciasGraves.length > 0)
    .sort((a, b) => (b.riesgo.advertenciasGraves.length ? 1 : 0) - (a.riesgo.advertenciasGraves.length ? 1 : 0) || ORDEN_RIESGO.indexOf(b.riesgo.nivel) - ORDEN_RIESGO.indexOf(a.riesgo.nivel))
    .slice(0, 30)

  return {
    configVersion: d.config.version,
    migracionPendiente: d.migracionPendiente,
    vigiladores: {
      total: p.vigiladores.length,
      distribucion: distV,
      provisionales: prov,
      completas: comp,
      coberturaPromedio: p.vigiladores.length ? Math.round((cob / p.vigiladores.length) * 100) / 100 : 0,
      porFuente,
      conDiferencias: dif,
      ajustadosPorAntecedentes: aj,
    },
    objetivos: { total: p.objetivos.length, distribucion: distO, detalle: objetivosDetalle.sort((a, b) => a.nombre.localeCompare(b.nombre)) },
    asignaciones: { analizadas: asign.length, porNivel, bloqueadas: bloq, requierenExcepcion: exc, noDefinitivas: nodef, top },
    controles: {
      estimados: obligaciones.length,
      porTipo,
      porSupervisor: Object.keys(carga).map(k => carga[k]).sort((a, b) => b.controles - a.controles),
    },
    documental: indicadoresDocumentales(filas.map(f => f.documental).filter((x): x is ResultadoDocumental => !!x), d.config.graciaDocumentalDias),
    faltantes,
    filas: filas.sort((a, b) => (b.integral.puntaje ?? -1) - (a.integral.puntaje ?? -1)),
  }
}

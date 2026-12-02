/**
 * lib/evaluacion-integral/fuentes.ts
 *
 * Qué evalúa cada fuente y cómo se lleva a las siete competencias (§4-§8, §10).
 *
 *  · ADMINISTRACIÓN y OPERACIONES: formularios nuevos con criterios propios;
 *    cada criterio pertenece a UNA competencia. Si varios criterios caen en la
 *    misma competencia se promedian (sin pesos: el peso de la competencia se
 *    aplica después, una sola vez).
 *  · SUPERVISIÓN: la evaluación mensual existente (planilla R 6.2 (3)), sin
 *    tocarla. Se relaciona cada pregunta con una competencia. «Concepto
 *    general» no es una competencia: queda como evidencia, no suma.
 *    Las valoraciones rápidas de cada supervisión son EVIDENCIA de esta
 *    fuente: sólo completan una competencia que la mensual no cubre, y sólo
 *    con 2 o más observaciones en el período.
 *  · APLICACIÓN: Mi Desempeño (evaluaciones_mensuales.nota_final), sin
 *    recalcular nada. Mide asistencia, puntualidad, fichajes y rondas →
 *    Responsabilidad y disciplina. Con datos insuficientes no aporta.
 */

import type { Competencia } from './config'
import type { NotaFuente, NotasCompetencias } from './puntaje'
import { notaValida } from './puntaje'

export interface CriterioFormulario {
  clave: string
  etiqueta: string
  competencia: Competencia
  ayuda?: string
}

/** §6 — Administración evalúa vigiladores. */
export const CRITERIOS_ADMINISTRACION: CriterioFormulario[] = [
  { clave: 'presencia', etiqueta: 'Presencia profesional', competencia: 'presencia', ayuda: 'Uniforme, higiene y presentación cuando se presenta en la oficina o según lo informado' },
  { clave: 'comunicacion', etiqueta: 'Comunicación y trato', competencia: 'comunicacion' },
  { clave: 'responsabilidad', etiqueta: 'Responsabilidad y confiabilidad', competencia: 'responsabilidad' },
  { clave: 'predisposicion', etiqueta: 'Predisposición y colaboración', competencia: 'predisposicion' },
  { clave: 'iniciativa', etiqueta: 'Iniciativa', competencia: 'iniciativa' },
  { clave: 'preparacion', etiqueta: 'Preparación conocida', competencia: 'preparacion_tecnica', ayuda: 'Cursos, experiencia y habilitaciones conocidas' },
  { clave: 'compromisos', etiqueta: 'Cumplimiento de compromisos', competencia: 'responsabilidad', ayuda: 'Documentación, trámites y acuerdos con la empresa' },
]

/** §7 — Operaciones evalúa vigiladores. */
export const CRITERIOS_OPERACIONES: CriterioFormulario[] = [
  { clave: 'presencia', etiqueta: 'Presencia profesional', competencia: 'presencia' },
  { clave: 'comunicacion', etiqueta: 'Comunicación y manejo de conflictos', competencia: 'comunicacion' },
  { clave: 'aptitud', etiqueta: 'Aptitud para la seguridad', competencia: 'aptitud_seguridad', ayuda: 'Firmeza, criterio, reacción y autocontrol observados' },
  { clave: 'atencion', etiqueta: 'Atención y capacidad de observación', competencia: 'aptitud_seguridad' },
  { clave: 'responsabilidad', etiqueta: 'Responsabilidad operativa', competencia: 'responsabilidad' },
  { clave: 'predisposicion', etiqueta: 'Predisposición', competencia: 'predisposicion' },
  { clave: 'iniciativa', etiqueta: 'Iniciativa y autonomía', competencia: 'iniciativa' },
  { clave: 'preparacion', etiqueta: 'Preparación técnica', competencia: 'preparacion_tecnica', ayuda: 'Procedimientos, registros, cámaras, alarmas y accesos' },
  { clave: 'confiabilidad', etiqueta: 'Confiabilidad', competencia: 'responsabilidad' },
]

/** §8 — Relación de la evaluación mensual existente con las competencias. */
export const MAPEO_SUPERVISION_MENSUAL: Record<string, Competencia | null> = {
  asistencia_puntualidad: 'responsabilidad',
  pulcritud: 'presencia',
  disposicion: 'predisposicion',
  relacion_objetivo: 'comunicacion',
  relacion_supervisores: 'comunicacion',
  relacion_companeros: 'predisposicion',
  concepto_general: null,
}

/** Competencias que la mensual NO mide (las pueden completar las valoraciones rápidas). */
export const SIN_COBERTURA_MENSUAL: Competencia[] = ['aptitud_seguridad', 'iniciativa', 'preparacion_tecnica']

/** Promedia criterios → competencias. Criterios sin nota quedan fuera. */
export function competenciasDesdeCriterios(criterios: CriterioFormulario[], valores: Record<string, number | null | undefined>): NotasCompetencias {
  const acum: Partial<Record<Competencia, number[]>> = {}
  for (const c of criterios) {
    const v = valores[c.clave]
    if (!notaValida(v)) continue
    ;(acum[c.competencia] = acum[c.competencia] || []).push(v)
  }
  const salida: NotasCompetencias = {}
  for (const k of Object.keys(acum) as Competencia[]) {
    const vals = acum[k] as number[]
    salida[k] = Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 100) / 100
  }
  return salida
}

export function competenciasSupervisionMensual(fila: Record<string, number | null | undefined>): NotasCompetencias {
  const acum: Partial<Record<Competencia, number[]>> = {}
  for (const k of Object.keys(MAPEO_SUPERVISION_MENSUAL)) {
    const comp = MAPEO_SUPERVISION_MENSUAL[k]
    const v = fila[k]
    if (!comp || !notaValida(v)) continue
    ;(acum[comp] = acum[comp] || []).push(v)
  }
  const salida: NotasCompetencias = {}
  for (const k of Object.keys(acum) as Competencia[]) {
    const vals = acum[k] as number[]
    salida[k] = Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 100) / 100
  }
  return salida
}

// ── Valoración rápida en cada supervisión ──────────────────────────────────

export type ValorRapido = 'bueno' | 'regular' | 'malo' | 'no_observado'

export interface DefValoracionRapida {
  clave: 'presencia' | 'comunicacion' | 'atencion' | 'consignas' | 'predisposicion'
  etiqueta: string
  competencias: Competencia[]
}

/** §8 — Las cinco valoraciones rápidas y la competencia a la que aportan evidencia. */
export const VALORACIONES_RAPIDAS: DefValoracionRapida[] = [
  { clave: 'presencia', etiqueta: 'Presencia profesional', competencias: ['presencia'] },
  { clave: 'comunicacion', etiqueta: 'Comunicación y trato', competencias: ['comunicacion'] },
  { clave: 'atencion', etiqueta: 'Atención y estado de alerta', competencias: ['aptitud_seguridad'] },
  { clave: 'consignas', etiqueta: 'Cumplimiento de consignas y protocolos', competencias: ['responsabilidad', 'preparacion_tecnica'] },
  { clave: 'predisposicion', etiqueta: 'Predisposición e iniciativa', competencias: ['predisposicion', 'iniciativa'] },
]

export type ValoracionRapida = Partial<Record<DefValoracionRapida['clave'], ValorRapido>> & { explicacion?: string | null }

/** Equivalencia a escala 1-10 SÓLO para completar competencias sin dato mensual. */
export const VALOR_NUMERICO: Record<Exclude<ValorRapido, 'no_observado'>, number> = { bueno: 8.5, regular: 6, malo: 3 }

/** ¿Hace falta explicación? Toda valoración «Malo» la exige. */
export function requiereExplicacion(v: ValoracionRapida): boolean {
  return VALORACIONES_RAPIDAS.some(d => v[d.clave] === 'malo')
}

export function validarValoracionRapida(v: ValoracionRapida): string[] {
  const err: string[] = []
  const algun = VALORACIONES_RAPIDAS.some(d => v[d.clave] && v[d.clave] !== 'no_observado')
  if (!algun) err.push('Marcá al menos una valoración o dejá la evaluación sin cargar.')
  if (requiereExplicacion(v) && (v.explicacion || '').trim().length < 10) err.push('Una valoración «Malo» necesita una explicación (al menos 10 caracteres).')
  return err
}

/** Resumen del período: por competencia, promedio numérico y cantidad de observaciones. */
export function resumenRapidas(lista: ValoracionRapida[]): Record<Competencia, { promedio: number | null; n: number; malos: number }> {
  const acum: Record<string, { s: number; n: number; malos: number }> = {}
  for (const v of lista) {
    for (const d of VALORACIONES_RAPIDAS) {
      const x = v[d.clave]
      if (!x || x === 'no_observado') continue
      for (const c of d.competencias) {
        const a = (acum[c] = acum[c] || { s: 0, n: 0, malos: 0 })
        a.s += VALOR_NUMERICO[x]
        a.n += 1
        if (x === 'malo') a.malos += 1
      }
    }
  }
  const salida = {} as Record<Competencia, { promedio: number | null; n: number; malos: number }>
  for (const c of ['responsabilidad', 'aptitud_seguridad', 'predisposicion', 'comunicacion', 'presencia', 'iniciativa', 'preparacion_tecnica'] as Competencia[]) {
    const a = acum[c]
    salida[c] = a ? { promedio: Math.round((a.s / a.n) * 100) / 100, n: a.n, malos: a.malos } : { promedio: null, n: 0, malos: 0 }
  }
  return salida
}

export const MIN_RAPIDAS_PARA_COMPLETAR = 2

/**
 * Fuente Supervisión del período: mensual(es) + complemento de las rápidas
 * sólo en las competencias que la mensual no cubre.
 */
export function fuenteSupervision(p: {
  mensuales: Array<Record<string, number | null | undefined> & { supervisor_id?: string; updated_at?: string }>
  rapidas: ValoracionRapida[]
}): NotaFuente | null {
  const comp: NotasCompetencias = {}
  const porComp: Partial<Record<Competencia, number[]>> = {}
  for (const m of p.mensuales) {
    const c = competenciasSupervisionMensual(m)
    for (const k of Object.keys(c) as Competencia[]) (porComp[k] = porComp[k] || []).push(c[k] as number)
  }
  for (const k of Object.keys(porComp) as Competencia[]) {
    const v = porComp[k] as number[]
    comp[k] = Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 100) / 100
  }
  const res = resumenRapidas(p.rapidas)
  for (const k of Object.keys(res) as Competencia[]) {
    if (comp[k] != null) continue
    if (res[k].n >= MIN_RAPIDAS_PARA_COMPLETAR && res[k].promedio !== null) comp[k] = res[k].promedio
  }
  if (!Object.keys(comp).length) return null
  return {
    fuente: 'supervision',
    competencias: comp,
    cantidad: p.mensuales.length,
    fecha: p.mensuales.map(m => m.updated_at || '').sort().pop() || null,
  }
}

/** Fuente Aplicación desde Mi Desempeño. Datos insuficientes o sin nota → no aporta (no es cero). */
export function fuenteAplicacion(ev: { nota_final: number | null; datos_insuficientes: boolean | null; periodo?: string } | null): NotaFuente | null {
  if (!ev || ev.datos_insuficientes || !notaValida(ev.nota_final)) return null
  return { fuente: 'aplicacion', competencias: { responsabilidad: ev.nota_final }, fecha: ev.periodo ?? null }
}

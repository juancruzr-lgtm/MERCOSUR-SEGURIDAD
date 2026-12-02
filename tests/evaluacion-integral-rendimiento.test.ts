// §15 Rendimiento del motor con datos SINTÉTICOS (sin datos reales).
// Escala de referencia: el doble de la dotación actual (≈ 56 vigiladores con
// datos y ≈ 40 programados) para tener margen. Los umbrales son holgados: la
// prueba detecta regresiones de orden (p. ej. O(n²) accidental), no micro-variaciones.
// Los tiempos medidos se informan en docs/evaluacion-integral/PRUEBAS.md.
import { describe, expect, it } from 'vitest'
import { CONFIG_INICIAL } from '@/lib/evaluacion-integral/config'
import { alternativas, indexar, riesgoDeTurno, type DatosMotor, type TurnoParaRiesgo } from '@/lib/evaluacion-integral/motor'
import type { ResultadoIntegral } from '@/lib/evaluacion-integral/puntaje'

const V = 300, O = 60, DIAS = 31
const HOY = '2026-12-01'
const dia = (n: number) => { const d = new Date(`${HOY}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
const vig = Array.from({ length: V }, (_, k) => ({ id: `v${k}`, nombre: `Vigilador ${k}` }))

function datos(): DatosMotor {
  const fuentesAO: DatosMotor['fuentesAO'] = []
  for (const v of vig) for (const fuente of ['administracion', 'operaciones'] as const) {
    fuentesAO.push({ id: `${fuente}-${v.id}`, fuente, periodo: '2026-11', vigilador_id: v.id, evaluador_id: 'e', competencias: { responsabilidad: 7, aptitud_seguridad: 6 + (v.id.length % 3), presencia: 8 }, criterios: {}, observaciones: null, estado: 'completa', updated_at: '2026-11-30' })
  }
  return {
    config: CONFIG_INICIAL, migracionPendiente: false, fuentesAO,
    supervisionMensual: [], rapidas: [],
    desempeno: vig.map(v => ({ empleado_id: v.id, periodo: '2026-11', nota_final: 7.5, datos_insuficientes: false })),
    antecedentes: vig.filter((_, k) => k % 15 === 0).map((v, k) => ({ id: `a${k}`, vigilador_id: v.id, objetivo_id: null, descripcion: 'x', tipo: 'dormir', gravedad: 'grave', estado: 'confirmado', fecha_hecho: '2026-11-10', vigente_hasta: null })),
    restricciones: [], disponibilidad: {}, credencialVigente: new Set(vig.filter((_, k) => k % 3).map(v => v.id)),
    evalObjetivos: Array.from({ length: O }, (_, k) => ({ objetivo_id: `o${k}`, fuente: 'operaciones' as const, factores: { sensibilidad_comercial: 4 + (k % 6), riesgo_seguridad: 5 + (k % 5), consecuencias_incumplimiento: 6 }, necesidades: { aptitud_seguridad: 6 + (k % 3) } })),
    docTipos: [], docDocumentos: [], docSituaciones: [], tramites: [], credenciales: [],
  }
}

function turnos(): TurnoParaRiesgo[] {
  const t: TurnoParaRiesgo[] = []
  let n = 0
  for (let d = 0; d < DIAS; d++) for (let o = 0; o < O; o++) for (const h of ['07:00', '19:00']) {
    t.push({ id: `t${n}`, guardia_id: `v${n % V}`, objetivo_id: `o${o}`, puesto_id: null, fecha: dia(d), hora_inicio: h, hora_fin: h === '07:00' ? '19:00' : '07:00' })
    n++
  }
  return t
}

const medir = <T>(fn: () => T): { ms: number; r: T } => { const a = performance.now(); const r = fn(); return { ms: performance.now() - a, r } }

describe('§15 rendimiento (datos sintéticos)', () => {
  const d = datos()
  const ts = turnos()
  const ix = medir(() => indexar(d, HOY))

  it(`programación mensual: riesgo de ${O * DIAS * 2} turnos con caché por vigilador`, () => {
    const cache: Record<string, ResultadoIntegral> = {}
    const m = medir(() => ts.map(t => riesgoDeTurno(d, ix.r, t, t.guardia_id as string, { cache }).riesgo.nivel))
    console.info(`[rendimiento] indexar: ${ix.ms.toFixed(1)} ms · mensual ${ts.length} turnos: ${m.ms.toFixed(1)} ms (${(m.ms / ts.length * 1000).toFixed(0)} µs/turno)`)
    expect(m.r).toHaveLength(ts.length)
    expect(m.ms).toBeLessThan(15_000)
  })

  it(`selección sucesiva: alternativas entre ${V} candidatos para 20 turnos`, () => {
    const m = medir(() => ts.slice(0, 20).map(t => alternativas(d, ix.r, t, vig)))
    console.info(`[rendimiento] alternativas: ${(m.ms / 20).toFixed(1)} ms por turno (${V} candidatos)`)
    expect(m.r[0].length).toBeGreaterThan(0)
    expect(m.ms / 20).toBeLessThan(1_500)
  })

  it('sin caché el riesgo se recalcula siempre (un cambio no deja datos viejos)', () => {
    const t = ts[0]
    const antes = riesgoDeTurno(d, ix.r, t, 'v1').riesgo.nivel
    const d2 = { ...d, antecedentes: [...d.antecedentes, { id: 'nuevo', vigilador_id: 'v1', objetivo_id: null, descripcion: 'x', tipo: 'abandono', gravedad: 'grave' as const, estado: 'confirmado' as const, fecha_hecho: '2026-11-30', vigente_hasta: null }] }
    const despues = riesgoDeTurno(d2, indexar(d2, HOY), t, 'v1').riesgo
    expect(despues.problemas).toContain('abandono')
    expect(antes).toBeDefined()
  })
})

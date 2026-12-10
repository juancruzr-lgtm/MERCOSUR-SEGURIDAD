// Margen de contribución y simulaciones: datos FICTICIOS (clientes A/B, personas p1…).
import { describe, expect, it } from 'vitest'
import { calcularMes, type EntradaGerente } from '@/lib/finanzas/gerente'
import { coberturaEstructura, costoDesvinculacion, elasticidad, equilibrioEmpresa, estructuraFija, simularNuevo, simularPerdida } from '@/lib/finanzas/contribucion'
import type { MesResultado, Valor } from '@/lib/finanzas/tablero'

const OCT = '2026-10-01'
const V = (v: number | null, nat: Valor['nat'] = 'real'): Valor => ({ v, nat, fuente: 'prueba' })
const res: MesResultado = {
  mes: OCT, ingresos: V(1_000_000), sueldos: V(0), extras: V(0), cargas: V(50_000), aguinaldo: V(0), otros: V(0), estructura: V(30_000), drei: V(0), iibb: V(45_000, 'estimado'), horas: V(null, 'falta'),
  costo: null, resultado: null, margen: null, precioHora: null, costoHora: null, completo: false, resultadoHistorico: null, resultadoHistoricoNat: null, resultadoHistoricoFuente: null,
}
const e: EntradaGerente = {
  meses: [OCT], mesEnCurso: '2026-12-01', hoy: '2026-12-09',
  turnos: [{ mes: OCT, cliente: 'A', usuario_id: 'p1', horas: 100 }, { mes: OCT, cliente: 'B', usuario_id: 'p2', horas: 100 }],
  horasFacturadas: [], ingresos: [{ mes: OCT, cliente: 'A', ingresos: 600_000 }, { mes: OCT, cliente: 'B', ingresos: 400_000 }], ajustes: [],
  costos: [
    { mes: OCT, usuario_id: 'p1', bloque: 'vigilador', sueldo_c: 200_000, extras_c: 0 },
    { mes: OCT, usuario_id: 'p2', bloque: 'vigilador', sueldo_c: 200_000, extras_c: 0 },
    { mes: OCT, usuario_id: 's1', bloque: 'supervisor', sueldo_c: 40_000, extras_c: 0 },
  ],
  resultado: [res], flujo: [], gastosSupervisores: [], saldos: [], plazos: {}, cobros: [], facturas: [], personales: [],
}
const c = (() => { const k = calcularMes(OCT, e)!; return k })()

describe('contribución', () => {
  it('fijo + variable + extraordinario = costo total; la contribución por cliente suma a la de la empresa', () => {
    const f = estructuraFija(c)
    expect(f.fijo + f.variable + f.extraordinario).toBeCloseTo(c.costo.costo)
    expect(f.contribucion).toBeCloseTo(c.costo.ingresos - f.variable)
  })
  it('A contribuye más que B; la cobertura acumulada termina en la contribución total', () => {
    const cob = coberturaEstructura(c)
    expect(cob.filas[0].cliente).toBe('A')
    expect(cob.filas[cob.filas.length - 1].acumulada).toBeCloseTo(estructuraFija(c).contribucion)
    expect(cob.excedente).toBeCloseTo(estructuraFija(c).contribucion - cob.fijo)
  })
  it('equilibrio: horas × contribución por hora = costo fijo', () => {
    const eq = equilibrioEmpresa(c)
    if (eq.horasEq != null) expect(eq.horasEq * eq.mcHora).toBeCloseTo(eq.fijo)
  })
  it('elasticidad: sin datos suficientes no inventa', () => {
    expect(elasticidad([{ horas: 100, costo: 10 }, { horas: 200, costo: 20 }])).toBeNull()
    expect(elasticidad([{ horas: 100, costo: 10 }, { horas: 200, costo: 20 }, { horas: 400, costo: 40 }])).toBeCloseTo(1)
    expect(elasticidad([{ horas: 100, costo: 10 }, { horas: 101, costo: 20 }, { horas: 102, costo: 40 }])).toBeNull()
  })
})

describe('simulaciones', () => {
  it('perder un cliente: inmediato sólo bajan impuestos y eventuales; el personal sigue', () => {
    const s = simularPerdida(c, ['B'], { hoy: '2026-12-09', horasReasignables: 0 })
    expect(s.ingresos).toBe(400_000)
    expect(s.horizontes[0].costoEvitado).toBeCloseTo(s.impuestos + s.variables)
    expect(s.separados).toBe(1)
    expect(s.horizontes[1].costoEvitado).toBeGreaterThan(s.horizontes[0].costoEvitado)
    expect(s.costoDesvinculacion).toBeGreaterThan(0)
  })
  it('sin desvincular, el sueldo del dedicado no se evita', () => {
    const s = simularPerdida(c, ['B'], { hoy: '2026-12-09', horasReasignables: 0, desvincular: false })
    expect(s.horizontes[1].costoEvitado).toBeCloseTo(s.horizontes[0].costoEvitado)
    expect(s.costoDesvinculacion).toBe(0)
  })
  it('desvinculación: sin fecha de ingreso se toma 1 período; 6 años → 2 meses de preaviso', () => {
    expect(costoDesvinculacion(1000, 0, undefined, '2026-12-09').conAntiguedad).toBe(false)
    const d = costoDesvinculacion(830, 0, '2020-12-01', '2026-12-09')
    expect(d.bruto).toBeCloseTo(1000)
    expect(d.total).toBeCloseTo(1000 * (6 + 2 + 0.5))
  })
  it('contrato nuevo: precio mínimo ≤ integral ≤ objetivo; resultado incremental = contribución − recursos − escalón', () => {
    const r = simularNuevo(c, { horas: 100, precioHora: 6_000, costoLaboralHora: 2_000, recursosMes: 10_000, inicial: 0, escalones: true, margenObjetivo: 0.1 })
    expect(r.resultadoIncremental).toBeCloseTo(r.contribucion - 10_000 - r.costoEscalon)
    expect(r.precioMinimo!).toBeLessThanOrEqual(r.precioIntegral)
    expect(r.precioIntegral).toBeLessThanOrEqual(r.precioObjetivo!)
  })
})

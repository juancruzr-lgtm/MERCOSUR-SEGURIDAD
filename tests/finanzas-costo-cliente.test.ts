// Costo por hora propio y repartido de cada cliente: datos FICTICIOS (clientes A/B, personas p1…).
import { describe, expect, it } from 'vitest'
import { calcularMes, type EntradaGerente } from '@/lib/finanzas/gerente'
import { costoDelCliente } from '@/lib/finanzas/costo-cliente'
import { EMPRESA } from '@/lib/finanzas/composicion-hora'
import type { MesResultado, Valor } from '@/lib/finanzas/tablero'

const OCT = '2026-10-01'
const V = (v: number | null, nat: Valor['nat'] = 'real'): Valor => ({ v, nat, fuente: 'prueba' })
const res: MesResultado = {
  mes: OCT, ingresos: V(1_000_000), sueldos: V(0), extras: V(0), cargas: V(50_000), aguinaldo: V(0), otros: V(0), estructura: V(30_000), drei: V(0), iibb: V(45_000, 'estimado'), horas: V(null, 'falta'),
  costo: null, resultado: null, margen: null, precioHora: null, costoHora: null, completo: false, resultadoHistorico: null, resultadoHistoricoNat: null, resultadoHistoricoFuente: null,
}
const e: EntradaGerente = {
  meses: [OCT], mesEnCurso: '2026-12-01', hoy: '2026-12-09',
  turnos: [{ mes: OCT, cliente: 'A', usuario_id: 'p1', horas: 100 }, { mes: OCT, cliente: 'B', usuario_id: 'p2', horas: 300 }],
  horasFacturadas: [], ingresos: [{ mes: OCT, cliente: 'A', ingresos: 600_000 }, { mes: OCT, cliente: 'B', ingresos: 400_000 }], ajustes: [],
  costos: [
    { mes: OCT, usuario_id: 'p1', bloque: 'vigilador', sueldo_c: 200_000, extras_c: 0 },
    { mes: OCT, usuario_id: 'p2', bloque: 'vigilador', sueldo_c: 300_000, extras_c: 0 },
    { mes: OCT, usuario_id: 's1', bloque: 'supervisor', sueldo_c: 40_000, extras_c: 0 },
  ],
  resultado: [res], flujo: [], gastosSupervisores: [], saldos: [], plazos: {}, cobros: [], facturas: [], personales: [],
}
const c = calcularMes(OCT, e)!

describe('costo propio y repartido por cliente', () => {
  it('propio + repartido = costo total del cliente, igual que el modelo (nada se suma dos veces)', () => {
    for (const cli of ['A', 'B', EMPRESA]) {
      const x = costoDelCliente(c, cli)!
      expect(x.propio + x.repartido).toBeCloseTo(x.costo)
      expect(x.partes.reduce((a, p) => a + p.importe, 0)).toBeCloseTo(x.costo)
    }
    const a = costoDelCliente(c, 'A')!, b = costoDelCliente(c, 'B')!, emp = costoDelCliente(c, EMPRESA)!
    expect(a.costo + b.costo).toBeCloseTo(emp.costo)
    expect(emp.costo).toBeCloseTo(c.costo.costo)
  })
  it('el sueldo del vigilador es propio de su cliente; la supervisión se reparte por horas', () => {
    const a = costoDelCliente(c, 'A')!, b = costoDelCliente(c, 'B')!
    const sueldo = (x: typeof a) => x.partes.find((p) => p.rubro === 'sueldos_vig')!
    expect(sueldo(a).atribucion).toBe('propio')
    expect(sueldo(a).importe).toBeCloseTo(200_000)
    expect(sueldo(b).importe).toBeCloseTo(300_000)
    const sup = (x: typeof a) => x.partes.find((p) => p.rubro === 'supervision')!
    expect(sup(a).atribucion).toBe('repartido')
    expect(sup(a).criterio).toBe('por horas del cliente')
    expect(sup(b).importe / sup(a).importe).toBeCloseTo(3) // 300 h contra 100 h
  })
  it('IIBB es propio (tasa sobre lo facturado al cliente) y provisionado; precio, resultado y margen del cliente', () => {
    const a = costoDelCliente(c, 'A')!
    const iibb = a.partes.find((p) => p.rubro === 'iibb')!
    expect(iibb.atribucion).toBe('propio')
    expect(iibb.nat).toBe('provisionado')
    expect(a.precioHora).toBeCloseTo(6_000)
    expect(a.resultado).toBeCloseTo(a.ingresos - a.costo)
    expect(a.margen).toBeCloseTo((a.ingresos - a.costo) / a.ingresos)
    expect(a.parteHoras).toBeCloseTo(0.25)
  })
  it('cliente inexistente: sin datos (no cero)', () => {
    expect(costoDelCliente(c, 'Z')).toBeNull()
  })
})

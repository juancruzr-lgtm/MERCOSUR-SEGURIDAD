import { describe, expect, it } from 'vitest'
import { horasDeRemitos, horasPorCliente } from '@/lib/finanzas/gerente'

describe('horas cobradas con remito', () => {
  const preciosRemito = [{ cliente: 'Cliente A', desde: '2026-01-01', hasta: null, precio_c: 1_000 }]
  const ingresos = [{ mes: '2026-01-01', cliente: 'Cliente A', ingresos: 20_000 + 80_000 }, { mes: '2026-01-01', cliente: 'Cliente B', ingresos: 50_000 }]
  it('factura + remito ÷ precio de la hora del remito', () => {
    expect(horasDeRemitos('2026-01-01', { ingresos, preciosRemito })).toEqual([{ mes: '2026-01-01', cliente: 'Cliente A', horas: 100 }])
  })
  it('se suman a las horas facturadas sin duplicar las aprobadas', () => {
    const base = { meses: ['2026-01-01'], mesEnCurso: '2026-03-01', turnos: [{ mes: '2026-01-01', cliente: 'Cliente A', horas: 100 }, { mes: '2026-01-01', cliente: 'Cliente B', horas: 10 }] as any }
    const sin = horasPorCliente({ ...base, horasFacturadas: [{ mes: '2026-01-01', cliente: 'Cliente B', horas: 10 }], ingresos, preciosRemito })
    expect(sin.find((h) => h.cliente === 'Cliente A')!.facturadas).toBe(100)
    const con = horasPorCliente({ ...base, horasFacturadas: [{ mes: '2026-01-01', cliente: 'Cliente A', horas: 90 }], ingresos, preciosRemito })
    expect(con.find((h) => h.cliente === 'Cliente A')!.facturadas).toBe(90)
  })
  it('sin precio del mes usa el más cercano; sin aprobaciones en el mes no suma', () => {
    const pr = [{ cliente: 'Cliente A', desde: '2026-02-01', hasta: null, precio_c: 1_000 }]
    expect(horasDeRemitos('2026-01-01', { ingresos, preciosRemito: pr })[0].horas).toBe(100)
    const r = horasPorCliente({ meses: ['2026-01-01'], mesEnCurso: '2026-03-01', turnos: [{ mes: '2026-01-01', cliente: 'Cliente A', horas: 100 }] as any, horasFacturadas: [], ingresos, preciosRemito: pr })
    expect(r[0].facturadas).toBeNull()
  })
})

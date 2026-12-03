// Gráfico de horas facturadas: planilla histórica hasta su último mes, después prefacturas emitidas.
import { describe, it, expect } from 'vitest'
import { horasDePrefactura, serieHorasFacturadas } from '@/lib/facturacion/horas-facturadas'

describe('horas facturadas por mes', () => {
  it('planilla hasta su último mes y app después; parcial si quedan prefacturas sin emitir', () => {
    const s = serieHorasFacturadas(
      [{ mes: '2026-08', horas_total: 11385 }, { mes: '2026-09', horas_total: '10188.5' }],
      [
        { periodo_mes: '2026-09', estado: 'emitida', minutos_aprobados: 999 * 60 }, // ya está en la planilla: no se suma
        { periodo_mes: '2026-10', estado: 'emitida', minutos_aprobados: 13000 * 60 },
        { periodo_mes: '2026-11', estado: 'emitida', minutos_aprobados: 3718 * 60 },
        { periodo_mes: '2026-11', estado: 'lista_revision', minutos_aprobados: 6690 * 60 },
        { periodo_mes: '2026-11', estado: 'descartada', minutos_aprobados: 100 * 60 },
      ], '2026-12')
    expect(s.map(p => [p.mes, p.horas, p.fuente, p.parcial])).toEqual([
      ['2026-08', 11385, 'planilla', false], ['2026-09', 10188.5, 'planilla', false],
      ['2026-10', 13000, 'app', false], ['2026-11', 3718, 'app', true],
    ])
  })
  it('un mes sin dato queda como hueco', () => {
    const s = serieHorasFacturadas([{ mes: '2015-01', horas_total: 3195 }, { mes: '2015-03', horas_total: 4056 }], [], '2015-03')
    expect(s.map(p => p.horas)).toEqual([3195, null, 4056])
  })
  it('factura anticipada: horas de los renglones (programadas ± ajuste)', () => {
    expect(horasDePrefactura({ periodo_mes: '2027-01', estado: 'emitida', minutos_aprobados: null, lineas: [
      { anticipoMes: '2027-01', minutos: 696 * 60 }, { anticipoMes: '2027-01', minutos: 48 * 60, feriado: true }, { ajusteMes: '2026-12', minutos: -10 * 60 }, { concepto: 'extra' },
    ] })).toBe(734)
  })
})

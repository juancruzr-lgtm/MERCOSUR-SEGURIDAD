// Factura anticipada (C&E): el mes se factura durante el mes con sus horas PROGRAMADAS y, en la factura
// siguiente, va el ajuste reales − facturadas por adelantado (a la tarifa de aquel mes).
import { describe, it, expect } from 'vitest'
import { calcularPrefactura, facturadoPorAdelantado, type TarifaVigente, type EntradaPrefactura } from '@/lib/facturacion/prefacturacion'

const dic = { desde: '2026-12-01', hastaExclusivo: '2027-01-01' }
const ene = { desde: '2027-01-01', hastaExclusivo: '2027-02-01' }
const hDic: TarifaVigente = { id: 'hd', concepto: 'hora', precio: '14154.84', tratamientoIva: 'adicional', alicuotaIva: '21' }
const fDic: TarifaVigente = { id: 'fd', concepto: 'hora_feriado', precio: '28309.68', tratamientoIva: 'adicional', alicuotaIva: '21' }
const hEne: TarifaVigente = { id: 'he', concepto: 'hora', precio: '15000', tratamientoIva: 'adicional', alicuotaIva: '21' }
const calc = (periodo: typeof dic, mes: string, tarifas: TarifaVigente[], anticipada: EntradaPrefactura['anticipada']) => calcularPrefactura({
  modalidad: 'por_hora', cuitReceptor: '30000000007', periodo, mes, ajustes: [], separarDiurnaNocturna: false,
  requiere: [], cumplidos: [], oc: null, anticipoNeto: 0, pendientesComerciales: [], tarifas,
  horas: null, // las horas reales del mes todavía no existen
  anticipada,
})

describe('factura anticipada', () => {
  it('primer mes: horas programadas del mes, feriado aparte, sin pedir horas aprobadas', () => {
    const r = calc(dic, '2026-12', [hDic, fDic], { programadas: { minutos: 744 * 60, minutosFeriado: 48 * 60 }, ajustes: [] })
    expect(r.lineas.map(l => [l.concepto, l.cantidad, l.anticipoMes ?? null, l.feriado ?? false])).toEqual([
      ['Horas de vigilancia diciembre 2026 (por adelantado, programadas)', '696', '2026-12', false],
      ['Horas en feriado diciembre 2026 (por adelantado, programadas)', '48', '2026-12', true],
    ])
    expect(r.requisitos.some(q => q.tipo === 'horas_aprobadas')).toBe(false)
    expect(r.importes!.neto).toBe(696 * 1415484 + 48 * 2830968)
  })
  it('mes siguiente: programadas del mes + ajuste del anterior (negativo si se hizo menos, a la tarifa de aquel mes)', () => {
    const r = calc(ene, '2027-01', [hEne], { programadas: { minutos: 744 * 60, minutosFeriado: 0 }, ajustes: [
      { mes: '2026-12', reales: { minutos: 734 * 60, minutosFeriado: 48 * 60 }, facturado: { minutos: 696 * 60, minutosFeriado: 48 * 60 }, tarifas: [hDic, fDic] },
    ] })
    expect(r.lineas.map(l => [l.concepto, l.cantidad, l.ajusteMes ?? null])).toEqual([
      ['Horas de vigilancia enero 2027 (por adelantado, programadas)', '744', null],
      ['Ajuste horas diciembre 2026 (reales − facturadas por adelantado)', '-10', '2026-12'],
    ])
    expect(r.lineas[1].importes.neto).toBe(-10 * 1415484)
    expect(r.importes!.neto).toBe(744 * 1500000 - 10 * 1415484)
  })
  it('sin diferencia no hay renglón de ajuste (sólo aviso)', () => {
    const r = calc(ene, '2027-01', [hEne], { programadas: { minutos: 744 * 60, minutosFeriado: 0 }, ajustes: [
      { mes: '2026-12', reales: { minutos: 744 * 60, minutosFeriado: 48 * 60 }, facturado: { minutos: 696 * 60, minutosFeriado: 48 * 60 }, tarifas: [hDic, fDic] },
    ] })
    expect(r.lineas).toHaveLength(1)
    expect(r.avisos.join(' ')).toContain('no hay ajuste')
  })
  it('sin turnos programados no se puede facturar', () => {
    const r = calc(dic, '2026-12', [hDic], { programadas: { minutos: 0, minutosFeriado: 0 }, ajustes: [] })
    expect(r.importes).toBeNull()
    expect(r.requisitos.some(q => q.tipo === 'horas_aprobadas')).toBe(true)
  })
  it('lee lo facturado por adelantado de los renglones marcados', () => {
    const prev = [{ lineas: [{ anticipoMes: '2026-12', minutos: 696 * 60 }, { anticipoMes: '2026-12', minutos: 48 * 60, feriado: true }, { ajusteMes: '2026-11', minutos: 60 }, { concepto: 'x' }] }]
    expect(facturadoPorAdelantado(prev, '2026-12')).toEqual({ minutos: 696 * 60, minutosFeriado: 48 * 60 })
    expect(facturadoPorAdelantado(prev, '2027-01')).toBeNull()
  })
})

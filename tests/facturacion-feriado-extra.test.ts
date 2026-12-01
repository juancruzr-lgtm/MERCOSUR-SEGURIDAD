// Tarifa de feriado (renglón aparte para las horas en feriado nacional) y servicio extra mensual (renglón fijo).
import { describe, it, expect } from 'vitest'
import { calcularPrefactura, tarifasParaObjetivo, type TarifaVigente } from '@/lib/facturacion/prefacturacion'

const dic = { desde: '2026-12-01', hastaExclusivo: '2027-01-01' }
const base = (tarifas: TarifaVigente[], minutosFeriado: number | undefined, separar = false) => calcularPrefactura({
  modalidad: 'por_hora', cuitReceptor: '30000000007', periodo: dic, ajustes: [], separarDiurnaNocturna: separar,
  requiere: [], cumplidos: [], oc: null, anticipoNeto: 0, pendientesComerciales: [],
  horas: { minutosTotales: 100 * 60, minutosProgramados: 100 * 60, minutosCubiertos: 100 * 60, minutosDescubiertosNoFacturados: 0, fuentes: ['h'], minutosFeriado,
    minutosDiurnos: separar ? 60 * 60 : undefined, minutosNocturnos: separar ? 40 * 60 : undefined },
  tarifas,
})
const hora: TarifaVigente = { id: 'h', concepto: 'hora', precio: '10000', tratamientoIva: 'adicional', alicuotaIva: '21' }
const feriado: TarifaVigente = { id: 'f', concepto: 'hora_feriado', precio: '20000', tratamientoIva: 'adicional', alicuotaIva: '21' }
const extra: TarifaVigente = { id: 'x', concepto: 'extra_mensual', precio: '135246.77', tratamientoIva: 'adicional', alicuotaIva: '21' }

describe('tarifa de feriado', () => {
  it('separa las horas en feriado en su renglón', () => {
    const r = base([hora, feriado], 24 * 60)
    expect(r.lineas.map(l => [l.concepto, l.cantidad])).toEqual([['Horas de vigilancia', '76'], ['Horas en feriado', '24']])
    expect(r.importes!.neto).toBe((76 * 10000 + 24 * 20000) * 100)
  })
  it('sin tarifa de feriado todo va a la hora común', () => {
    const r = base([hora], 24 * 60)
    expect(r.lineas.map(l => l.cantidad)).toEqual(['100'])
  })
  it('sin detalle por turno avisa y factura todo a la hora común', () => {
    const r = base([hora, feriado], undefined)
    expect(r.lineas.map(l => l.cantidad)).toEqual(['100'])
    expect(r.avisos.some(a => a.includes('feriado'))).toBe(true)
  })
  it('contrato con diurnas/nocturnas: avisa, no separa solo', () => {
    const r = base([{ ...hora, id: 'd', concepto: 'hora_diurna' }, { ...hora, id: 'n', concepto: 'hora_nocturna' }, feriado], 8 * 60, true)
    expect(r.lineas).toHaveLength(2)
    expect(r.avisos.some(a => a.includes('8 h en feriado'))).toBe(true)
  })
})

describe('servicio extra mensual', () => {
  it('se suma como renglón fijo a las horas', () => {
    const r = base([hora, extra], 0)
    expect(r.lineas.map(l => [l.concepto, l.cantidad])).toEqual([['Horas de vigilancia', '100'], ['Servicio adicional mensual', '1']])
    expect(r.importes!.neto).toBe(100 * 10000 * 100 + 13524677)
  })
  it('la hora por remito nunca entra en la factura', () => {
    const t = tarifasParaObjetivo([{ id: 'r', concepto: 'hora_remito', precio: '11506.06', tratamiento_iva: 'adicional', alicuota_iva: '21', objetivo_id: null },
      { id: 'a', concepto: 'abono', precio: '1000000', tratamiento_iva: 'adicional', alicuota_iva: '21', objetivo_id: null }], null)
    const r = calcularPrefactura({ modalidad: 'abono', cuitReceptor: '30000000007', periodo: dic, ajustes: [], separarDiurnaNocturna: false,
      requiere: [], cumplidos: [], oc: null, anticipoNeto: 0, pendientesComerciales: [], horas: null, tarifas: t })
    expect(r.importes!.total).toBe(121000000)
  })
})

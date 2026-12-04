// Servicio eventual: factura a cuenta (horas elegidas) y factura de cierre (horas hechas − a cuenta).
import { describe, it, expect } from 'vitest'
import { aCuentaPendientes, armarACuenta, armarCierre, minutosDeHoras, textoEventual, tipoEventual } from '@/lib/facturacion/a-cuenta'

const T = { id: 't-hora', concepto: 'hora' as const, precio: '20000', tratamientoIva: 'adicional' as const, alicuotaIva: '21' }

describe('factura a cuenta y de cierre', () => {
  it('a cuenta: 120 h a $20.000 + IVA = $2.904.000', () => {
    const r = armarACuenta({ minutos: minutosDeHoras('120'), tarifa: T, nombre: 'Movistar VGG' })
    expect(r.importes).toEqual({ neto: 240000000, iva: 50400000, total: 290400000 })
    expect(r.lineas[0]).toMatchObject({ cantidad: '120', aCuenta: true, minutos: 7200 })
  })

  it('cierre a los 7 días: 168 h − 120 h a cuenta = 48 h ($1.161.600)', () => {
    const ac = armarACuenta({ minutos: 7200, tarifa: T, nombre: 'x' })
    const previa = { id: 'p1', estado: 'emitida', lineas: ac.lineas, numero: 'FC A 0004-00000010' }
    const r = armarCierre({ minutos: 168 * 60, tarifa: T, nombre: 'x', desde: '2026-12-09', hasta: '2026-12-15', pendientes: [previa] })
    expect(r.importes).toEqual({ neto: 96000000, iva: 20160000, total: 116160000 })
    expect(r.minutosACuenta).toBe(7200)
    expect(r.lineas[1]).toMatchObject({ cantidad: '-120', concepto: 'Menos facturado a cuenta (FC A 0004-00000010)' })
    expect(r.lineas[0].descuentaACuenta).toEqual(['p1'])
  })

  it('el cierre exige que lo facturado a cuenta esté emitido, y no deja saldo negativo', () => {
    const ac = armarACuenta({ minutos: 7200, tarifa: T, nombre: 'x' })
    expect(() => armarCierre({ minutos: 9000, tarifa: T, nombre: 'x', desde: '2026-12-09', hasta: '2026-12-15', pendientes: [{ id: 'p', estado: 'lista_revision', lineas: ac.lineas }] })).toThrow(/sin emitir/)
    expect(() => armarCierre({ minutos: 6000, tarifa: T, nombre: 'x', desde: '2026-12-09', hasta: '2026-12-15', pendientes: [{ id: 'p', estado: 'emitida', lineas: ac.lineas }] })).toThrow(/nota de crédito/)
  })

  it('una factura a cuenta ya descontada por un cierre vivo no se vuelve a descontar', () => {
    const cierre = { id: 'c', estado: 'emitida', lineas: [{ descuentaACuenta: ['p1'] }] }
    const descartado = { id: 'c2', estado: 'descartada', lineas: [{ descuentaACuenta: ['p2'] }] }
    const ac = [{ id: 'p1', estado: 'emitida', lineas: [] }, { id: 'p2', estado: 'emitida', lineas: [] }, { id: 'p3', estado: 'descartada', lineas: [] }]
    expect(aCuentaPendientes(ac, [cierre, descartado]).map(p => p.id)).toEqual(['p2'])
  })

  it('horas inválidas, tipo por agrupación y texto', () => {
    expect(() => minutosDeHoras('0')).toThrow()
    expect(minutosDeHoras('120,5')).toBe(7230)
    expect(tipoEventual('a_cuenta:k:1')).toBe('a_cuenta')
    expect(tipoEventual('cierre:k:1')).toBe('cierre')
    expect(tipoEventual('contrato:k')).toBeNull()
    expect(textoEventual({ tipo: 'cierre', lugar: 'Movistar', minutos: 10080, minutosACuenta: 7200, desde: '2026-12-09', hasta: '2026-12-15' }))
      .toBe('Servicio de seguridad y vigilancia en Movistar.\nServicio del 09/12/2026 al 15/12/2026: 168 h, menos 120 h ya facturadas a cuenta.')
  })
})

import { describe, expect, it } from 'vitest'
import { importesNota, alicuotaDe } from '@/lib/facturacion/comprobantes'
import { comprobanteDesdeSolicitud, type Emision } from '@/lib/facturacion/emision-servidor'
import { validarComprobante } from '@/lib/afip/wsfe'

// FC B 0004-00000008 Municipalidad de Rosario (01/12/2026): neto 23.166.942,15 + IVA 21 % 4.865.057,85 = 28.032.000.
const FB8 = { neto_c: 2316694215, iva_c: 486505785 }

describe('importes de una NC/ND con la alícuota de su factura', () => {
  it('NC B total por el total de la factura: discrimina el IVA igual que la factura', () => {
    expect(importesNota(FB8, 2803200000, true)).toEqual({ neto_c: 2316694215, iva_c: 486505785, total_c: 2803200000, alicuota: '21' })
  })
  it('importe sin IVA: suma el IVA de la alícuota', () => {
    expect(importesNota({ neto_c: 650739188, iva_c: 136655229 }, 747045375, false)).toEqual({ neto_c: 747045375, iva_c: 156879529, total_c: 903924904, alicuota: '21' })
  })
  it('parcial con IVA: neto + IVA = total exacto', () => {
    const r = importesNota(FB8, 123456789, true)!
    expect(r.neto_c + r.iva_c).toBe(123456789)
    expect(alicuotaDe(r.neto_c, r.iva_c)).toBe('21')
  })
  it('factura sin alícuota única o importe inválido → null (carga manual)', () => {
    expect(importesNota({ neto_c: 100000, iva_c: 5000 }, 1000, true)).toBeNull()
    expect(importesNota(FB8, 0, true)).toBeNull()
  })
  it('la NC B armada así pasa la validación previa a ARCA; la de IVA 0 no', () => {
    const r = importesNota(FB8, 2803200000, true)!
    const nota = (sol: any): Emision => ({ id: 'n', estado: 'preparada', ambiente: 'produccion', cuit_emisor: '30710705417', tipo: 8, punto_venta: 4, numero: null,
      solicitud: { ...sol, cuit_receptor: '30999003156', periodo_desde: '2026-11-01', periodo_hasta: '2026-11-30',
        asociado: { tipo: 6, punto_venta: 4, numero: 8, cuit: '30710705417', fecha: '2026-12-01' } } })
    const val = (e: Emision) => validarComprobante(comprobanteDesdeSolicitud(e, { numero: 1, hoy: '2026-12-10', condicionIva: 'exento' }))
    expect(val(nota(r))).toEqual([])
    expect(val(nota({ neto_c: 2803200000, iva_c: 0, total_c: 2803200000 })).join(' ')).toMatch(/sin IVA/)
  })
})

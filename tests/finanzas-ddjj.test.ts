import { describe, expect, it } from 'vitest'
import { leerDdjjIva } from '@/lib/finanzas/ddjj'

// Importes inventados: sólo prueban el formato.
const cab = 'IMPUESTO AL VALOR AGREGADO\nF.2051 V.100\nCUIT\n00-00000000-0\nPeríodo\n202601\nFecha de Presentación\n20/02/2026\nDenominación\nEMPRESA DE PRUEBA\nSecuencia\nOriginal\nNro. de Transacción\n123'
const renglones = [
  ['Total del débito fiscal del período', '$ 1.000,00'],
  ['Total del crédito fiscal del período', '$ 300,00'],
  ['Saldo técnico a favor del contribuyente del período anterior', '$ 0,00'],
  ['Saldo técnico a favor de ARCA', '$ 700,00'],
]
const posicion = [
  ['Saldo técnico a favor de ARCA', '$ 700,00'],
  ['Saldo a favor de libre disponibilidad del período anterior neto de usos', '$ 500,00'],
  ['Total de retenciones, percepciones y pagos a cuenta neto de restituciones', '$ 250,50'],
  ['Saldo de libre disponibilidad a favor del contribuyente del período', '$ 50,50'],
]
const pie = 'Declaro que los datos consignados en este formulario son correctos'
const enLinea = (rs: string[][]) => rs.map(([a, b]) => `${a} ${b}`).join('\n')
const enColumna = (rs: string[][]) => rs.map(([a]) => a).join('\n') + '\n' + rs.map(([, b]) => b).join('\n')

describe('DDJJ de IVA (F.2051)', () => {
  it('lee cabecera y conceptos con el importe en la misma línea', () => {
    const l = leerDdjjIva(`${cab}\nDeterminación del impuesto\n${enLinea(renglones)}\nDeterminación de la posición mensual\n${enLinea(posicion)}\n${pie}`)
    expect(l.errores).toEqual([])
    expect(l.cabecera).toEqual({ impuesto: 'iva', formulario: 'F.2051', periodo: '2026-01-01', secuencia: 0, presentada_el: '2026-02-20', transaccion: '123' })
    const v = Object.fromEntries(l.conceptos.map((c) => [c.concepto, c.importe_c]))
    expect(v).toEqual({ debito_fiscal: 100000, credito_fiscal: 30000, saldo_tecnico_anterior: 0, impuesto_determinado: 70000, saldo_ld_anterior: 50000, ret_perc_pagos_a_cuenta: 25050, saldo_ld_siguiente: 5050 })
  })
  it('lee igual si los importes vienen en columna aparte', () => {
    const l = leerDdjjIva(`${cab}\nDeterminación del impuesto\n${enColumna(renglones)}\nDeterminación de la posición mensual\n${enColumna(posicion)}\n${pie}`)
    expect(l.errores).toEqual([])
    expect(l.conceptos.find((c) => c.concepto === 'saldo_ld_siguiente')?.importe_c).toBe(5050)
  })
  it('rectificativa con saldo a pagar', () => {
    const pos = [posicion[0], ['Saldo a favor de libre disponibilidad del período anterior neto de usos', '$ 100,00'], ['Total de retenciones, percepciones y pagos a cuenta neto de restituciones', '$ 200,00'], ['Saldo de impuesto a favor de ARCA', '$ 400,00']]
    const l = leerDdjjIva(`${cab.replace('Original', 'Rectificativa 1')}\nDeterminación del impuesto\n${enLinea(renglones)}\n${enLinea(pos)}\n${pie}`)
    expect(l.errores).toEqual([])
    expect(l.cabecera?.secuencia).toBe(1)
    expect(l.conceptos.find((c) => c.concepto === 'saldo_a_pagar')?.importe_c).toBe(40000)
  })
  it('no carga nada si la posición no cierra', () => {
    const mal = posicion.map((r, i) => (i === 3 ? [r[0], '$ 50,49'] : r))
    const l = leerDdjjIva(`${cab}\nDeterminación del impuesto\n${enLinea(renglones)}\n${enLinea(mal)}\n${pie}`)
    expect(l.cabecera).toBeNull()
    expect(l.conceptos).toEqual([])
    expect(l.errores.join(' ')).toMatch(/posición mensual no cierra/)
  })
  it('rechaza otro documento', () => {
    expect(leerDdjjIva('Resumen de cuenta').errores[0]).toMatch(/No es una declaración jurada de IVA/)
  })
})

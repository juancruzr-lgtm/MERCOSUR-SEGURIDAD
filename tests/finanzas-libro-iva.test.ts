// Lector del Libro IVA Digital: datos FICTICIOS con el formato de ARCA (latin-1 ya decodificado, «;», coma decimal).
import { describe, expect, it } from 'vitest'
import { centavosAr, leerLibroIva } from '@/lib/finanzas/libro-iva'

const xml = (deb: string, cred: string) => `<?xml version="1.0"?><libro_iva xmlns="http://fisca.afip.gob.ar/xml"><info_presentacion><codigo>1</codigo><periodo>202607</periodo><secuencia>1</secuencia></info_presentacion>
<iva_compras><informacion_consolidada><total_compras_no_fiscal>50.00</total_compras_no_fiscal></informacion_consolidada></iva_compras>
<total_debito_fiscal>${deb}</total_debito_fiscal><total_credito_fiscal>${cred}</total_credito_fiscal></libro_iva>`
const V = `"Fecha de Emisión";"Tipo de Comprobante";"Punto de Venta";"Número de Comprobante";"Número de Comprobante Hasta";"Tipo Doc. Comprador";"Nro. Doc. Comprador";"Denominación Comprador";"Fecha de Vencimiento del Pago";"Importe Total";"Moneda Original";"Tipo de Cambio";"Importe No Gravado";"Importe Exento";"Importe de Per. o Pagos a Cta. de Otros Imp. Nac.";"Importe de Percepciones de Ingresos Brutos";"Importe de Impuestos Municipales";"Percepción a No Categorizados";"Importe de Impuestos Internos";"Importe Otros Tributos";"Neto Gravado IVA 0%";"Neto Gravado IVA 2,5%";"Importe IVA 2,5%";"Neto Gravado IVA 5%";"Importe IVA 5%";"Neto Gravado IVA 10,5%";"Importe IVA 10,5%";"Neto Gravado IVA 21%";"Importe IVA 21%";"Neto Gravado IVA 27%";"Importe IVA 27%";"Total Neto Gravado";"Total IVA"
2026-07-01;1;1;10;10;80;20000000001;"CLIENTE A";;1210,00;"PES";1,00;0,00;0,00;0,00;0,00;0,00;0,00;0,00;0,00;;;;;;;;1000,00;210,00;;;1000,00;210,00
2026-07-05;3;1;5;5;80;20000000001;"CLIENTE A";;-121,00;"PES";1,00;0,00;0,00;0,00;0,00;0,00;0,00;0,00;0,00;;;;;;;;-100,00;-21,00;;;-100,00;-21,00`
const C = `"Fecha de Emisión";"Tipo de Comprobante";"Punto de Venta";"Número de Comprobante";"Tipo Doc. Vendedor";"Nro. Doc. Vendedor";"Denominación Vendedor";"Importe Total";"Moneda Original";"Tipo de Cambio";"Importe No Gravado";"Importe Exento";"Crédito Fiscal Computable";"Importe de Per. o Pagos a Cta. de Otros Imp. Nac.";"Importe de Percepciones de Ingresos Brutos";"Importe de Impuestos Municipales";"Importe de Percepciones o Pagos a Cuenta de IVA";"Importe de Impuestos Internos";"Importe Otros Tributos";"Neto Gravado IVA 0%";"Neto Gravado IVA 2,5%";"Importe IVA 2,5%";"Neto Gravado IVA 5%";"Importe IVA 5%";"Neto Gravado IVA 10,5%";"Importe IVA 10,5%";"Neto Gravado IVA 21%";"Importe IVA 21%";"Neto Gravado IVA 27%";"Importe IVA 27%";"Total Neto Gravado";"Total IVA"
2026-07-02;1;2;7;80;30000000002;"PROVEEDOR B";1.615,00;"PES";1,00;0,00;0,00;105,00;0,00;0,00;0,00;10,00;0,00;0,00;;;;;;;;500,00;105,00;;;500,00;105,00
2026-07-03;11;3;9;80;30000000003;"MONOTRIBUTO C";300,00;"PES";1,00;0,00;300,00;0,00;0,00;0,00;0,00;0,00;0,00;0,00;;;;;;;;;;;;0,00;0,00
2026-07-04;3;2;8;80;30000000002;"PROVEEDOR B";-60,50;"PES";1,00;0,00;0,00;-10,50;0,00;0,00;0,00;0,00;0,00;0,00;;;;;;;;-50,00;-10,50;;;-50,00;-10,50`

describe('Libro IVA Digital', () => {
  it('importes en centavos con coma decimal y miles con punto', () => {
    expect(centavosAr('1.615,00')).toBe(161500)
    expect(centavosAr('-10,50')).toBe(-1050)
    expect(centavosAr('')).toBe(0)
  })
  it('lee período, secuencia y totales; débito y crédito cuadran con el XML (NC con signo de ARCA)', () => {
    // débito = 210 + 10,50 (NC compras) ; crédito = 105 + 21 (NC ventas)
    const r = leerLibroIva({ xml: xml('220.50', '126.00'), ventas: V, compras: C })
    expect(r.cabecera).toMatchObject({ periodo: '2026-07-01', secuencia: 1, debito_fiscal_c: 22050, credito_fiscal_c: 12600, compras_no_fiscal_c: 5000 })
    expect(r.control).toMatchObject({ debito_c: 22050, credito_c: 12600, cuadra: true, percepciones_iva_c: 1000, repetidos: [] })
    expect(r.filas).toHaveLength(5)
    const nc = r.filas.find((f) => f.libro === 'ventas' && f.tipo === 3)!
    expect([nc.neto_c, nc.iva_c, nc.total_c]).toEqual([-10000, -2100, -12100])
    expect(r.filas.find((f) => f.tipo === 11)!.exento_c).toBe(30000)
    expect(r.filas[0].alicuotas).toEqual([{ alicuota: 21, neto_c: 100000, iva_c: 21000 }])
  })
  it('no deja CUIT ni denominaciones en claro cuando el servidor pasa huella y cifrado', () => {
    const r = leerLibroIva({ xml: xml('220.50', '126.00'), ventas: V, compras: C }, { huella: (c) => `h:${c.length}`, cifrar: () => 'cifrado' })
    expect(JSON.stringify(r.filas)).not.toMatch(/PROVEEDOR|CLIENTE|30000000002/)
    expect(r.filas.find((f) => f.libro === 'compras')!.clave).toBe('1|2|7|h:11')
  })
  it('si no cuadra con el XML lo informa; si un comprobante está dos veces, lo marca', () => {
    const r = leerLibroIva({ xml: xml('999.00', '126.00'), ventas: V, compras: C + '\n' + C.split('\n')[1] })
    expect(r.control.cuadra).toBe(false)
    expect(r.control.repetidos).toEqual(['compras 1-2-7'])
  })
  it('rechaza un XML que no es Libro IVA', () => {
    expect(() => leerLibroIva({ xml: '<otro/>', ventas: V, compras: C })).toThrow(/no es un Libro IVA/)
  })
})

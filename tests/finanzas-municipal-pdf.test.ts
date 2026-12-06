// Finanzas — lector del resumen mensual en PDF del Banco Municipal.
// TODOS los datos son ficticios: ningún nombre, CUIT, cuenta ni importe real.
import { describe, expect, it } from 'vitest'
import { leerMunicipalPdfTexto } from '@/lib/finanzas/lectores'
import { bloqueantes } from '@/lib/finanzas/importacion'

const CAB = (anterior: string) => `Resumen de Cuenta Corriente
Sucursal Nro: 1,Sucursal Ficticia
EMPRESA FICTICIA SA
Clasificación Asignada al:
31/12/2025: NO APLICA
CUIT : 30000000007
N° Cuenta: 1111/1
N°CBU: 0000000000000000000000
${anterior}HOJA Nro: 1
Fecha Comprobante Concepto Débitos Créditos Saldos`
const PIE = (p: number, de: number) => `C.U.I.T.: 30-00000000-7 - IVA: Responsable Inscripto Página ${p} / ${de}`

const RESUMEN = `${CAB('Saldo resumen anterior al: 31/12/2025 1.000,00\n')}
05/01/2026 111
8060-8060-Créd.Transf. IBK - O-L mismo titular-CUIT - 30000000007 - EMPRESA FICTICIA
EMPRESA FICTICIA - Ref. Univ.: SIN REF.
500,00 1.500,00
05/01/2026 1 815-815-Imp. a los Débitos Ley 25413- 0,30 1.499,70
06/01/2026 222
652-652- DB Transf Inmediata (IDYC: Grav SIRCREB: Exenta) - O-L-DOC - 20000000001 -
PERSONA FICTICIA - Dest:BCO -
2.000,00 -500,30
07/01/2026 333
281-281-Créd. Pago a Proveedores Municipales-
${PIE(1, 2)}
${CAB('')}
1.200,50 700,20
08/01/2026 0 145-145-Comis. p/Mantenim. Cta.-35,20 665,00
09/01/2026 444 11000-11000-Pago Electrónico Servicios- Ente: -Nro.Ref.: 165,00 500,00
Saldo: 500,00
Débitos Créditos
Importe Cantidad Importe Cantidad
2.200,50 4 1.700,50 2
Acuerdos
Acuerdo Fecha Desde Fecha Hasta Tipo de Acuerdo Importe
24 28/01/2026 29/01/2027 Aval 1000.000
${PIE(2, 2)}`

describe('leerMunicipalPdfTexto', () => {
  it('lee movimientos de 1 y de varios renglones, cortes de hoja, saldo negativo e importe pegado', () => {
    const l = leerMunicipalPdfTexto(RESUMEN)
    expect(l.errores).toEqual([])
    expect(l.movimientos.map((m) => [m.fecha, m.importe, m.saldo, m.codigo, m.comprobante])).toEqual([
      ['2026-01-05', 50000, 150000, '8060', '111'],
      ['2026-01-05', -30, 149970, '815', '1'],
      ['2026-01-06', -200000, -50030, '652', '222'],
      ['2026-01-07', 120050, 70020, '281', '333'],
      ['2026-01-08', -3520, 66500, '145', '0'],
      ['2026-01-09', -16500, 50000, '11000', '444'],
    ])
    expect(l.control).toMatchObject({ n: 6, okSaldo: 6, saldoInicial: 100000, saldoFinal: 50000, creditos: 170050, debitos: -220050 })
    expect(l.control.totalesDelBanco).toEqual({ creditos: 170050, debitos: -220050, saldo: 50000 })
    // El período es el mes entero aunque el primer movimiento sea del día 5: decide la cobertura.
    expect(l.control.periodo).toEqual({ desde: '2026-01-01', hasta: '2026-01-31' })
  })

  it('arma la descripción como el CSV (código - concepto | renglones) sin el encabezado ni el pie', () => {
    const [a, , c, d] = leerMunicipalPdfTexto(RESUMEN).movimientos
    expect(a.descripcion).toBe('8060 - Créd.Transf. IBK - O-L mismo titular-CUIT - 30000000007 - EMPRESA FICTICIA | EMPRESA FICTICIA - Ref. Univ.: SIN REF.')
    expect(c.descripcion).toMatch(/^652 - DB Transf Inmediata .* \| PERSONA FICTICIA - Dest:BCO$/)
    expect(d.descripcion).toBe('281 - Créd. Pago a Proveedores Municipales')
    expect(d.tipo).toBe('Créd. Pago a Proveedores Municipales')
    expect(leerMunicipalPdfTexto(RESUMEN).movimientos.every((m) => m.origenArchivo === 'municipal_pdf')).toBe(true)
  })

  it('bloquea si el saldo no encadena (falta un movimiento)', () => {
    const l = leerMunicipalPdfTexto(RESUMEN.replace('05/01/2026 1 815-815-Imp. a los Débitos Ley 25413- 0,30 1.499,70\n', ''))
    expect(bloqueantes(l).some((e) => /saldo no cierra/.test(e))).toBe(true)
    expect(bloqueantes(l).some((e) => /débitos no coincide/.test(e))).toBe(true)
  })

  it('bloquea si la cantidad del pie no coincide aunque el saldo cierre', () => {
    const l = leerMunicipalPdfTexto(RESUMEN.replace('2.200,50 4 1.700,50 2', '2.200,50 5 1.700,50 2'))
    expect(bloqueantes(l)).toEqual([expect.stringMatching(/débitos no coincide.*4 leídos, el banco dice 5/)])
  })

  it('sin el cuadro del pie alcanza con el saldo de punta a punta', () => {
    const l = leerMunicipalPdfTexto(RESUMEN.replace(/Débitos Créditos\nImporte Cantidad Importe Cantidad\n[^\n]+\n/, ''))
    expect(l.errores).toEqual([])
    expect(l.control.totalesDelBanco).toBeNull()
    const mal = leerMunicipalPdfTexto(RESUMEN.replace('Saldo: 500,00', 'Saldo: 501,00').replace(/Débitos Créditos\nImporte Cantidad Importe Cantidad\n[^\n]+\n/, ''))
    expect(bloqueantes(mal)).toEqual(['El saldo final no coincide con el del resumen'])
  })

  it('un «Saldo:» intermedio seguido de «Saldo resumen anterior al» es continuación, no fin', () => {
    const corte = (anterior: string) => RESUMEN.replace('08/01/2026 0 145', `Saldo: 700,20\n${anterior}\n08/01/2026 0 145`)
    // Sin fecha y sin el resto del encabezado (como en el resumen real) y con el encabezado completo.
    for (const t of [corte('Saldo resumen anterior al: 700,20\nHOJA Nro: 2\nFecha Comprobante Concepto Débitos Créditos Saldos'),
      corte(`${PIE(1, 2)}\n${CAB('Saldo resumen anterior al: 07/01/2026 700,20\n')}`),
      // Orden de pdf.js: «Saldo:» pegado al renglón anterior y el encabezado parcial en otro orden.
      RESUMEN.replace('1.200,50 700,20\n08/01/2026 0 145', '1.200,50 700,20 Saldo: 700,20 HOJA Nro: 2 Fecha Comprobante Concepto Débitos Créditos Saldos Saldo resumen anterior al: 700,20\n08/01/2026 0 145')]) {
      const l = leerMunicipalPdfTexto(t)
      expect(l.errores).toEqual([])
      expect(l.control).toMatchObject({ n: 6, okSaldo: 6, saldoFinal: 50000 })
    }
    const mal = leerMunicipalPdfTexto(corte('Saldo resumen anterior al: 800,20\nHOJA Nro: 2\nFecha Comprobante Concepto Débitos Créditos Saldos'))
    expect(bloqueantes(mal).some((e) => /corte intermedio/.test(e))).toBe(true)
  })

  it('rechaza lo que no es un resumen del Municipal', () => {
    expect(bloqueantes(leerMunicipalPdfTexto('Movimientos\n01/10/26 ALGO 1,00 2,00'))[0]).toMatch(/No parece un resumen/)
  })
})

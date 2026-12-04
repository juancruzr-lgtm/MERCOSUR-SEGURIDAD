import { describe, it, expect } from 'vitest'
import * as XLSX from 'xlsx'
import { cbuValido, bancoDeCbu, esCuentaGalicia } from '@/lib/cuenta-banco'
import { partirOtrosBancos, escribirOtrosBancosXLSX, type FilaBanco } from '@/lib/pagos-banco'

// CBU/CVU ficticios con dígitos verificadores correctos (no son cuentas reales).
const MACRO = '2850001000000000000017'
const NACION = '0110002000000000000024'
const MP = '0000003110000000000038'

describe('CBU / CVU', () => {
  it('valida los dos dígitos verificadores', () => {
    expect(cbuValido(MACRO)).toBe(true)
    expect(cbuValido(NACION)).toBe(true)
    expect(cbuValido(MP)).toBe(true)
    expect(cbuValido(MACRO.slice(0, 21) + '9')).toBe(false)   // DV2 mal
    expect(cbuValido('2850001100000000000017')).toBe(false)   // DV1 mal
    expect(cbuValido('123')).toBe(false)
  })

  it('banco o billetera según el CBU', () => {
    expect(bancoDeCbu(MACRO)).toBe('Banco Macro')
    expect(bancoDeCbu(NACION)).toBe('Banco Nación')
    expect(bancoDeCbu(MP)).toBe('Mercado Pago (CVU)')
    expect(bancoDeCbu('9990001000000000000010')).toBe('Banco cód. 999')
  })

  it('un CBU nunca entra al archivo Galicia', () => {
    expect(esCuentaGalicia(MACRO)).toBe(false)
  })
})

describe('partirOtrosBancos', () => {
  const excluidos: FilaBanco[] = [
    { cuenta: MACRO, nombre: 'SCHABERGER', importe: 900000, motivo: `cuenta de otro banco (${MACRO}): pagar aparte` },
    { cuenta: MP, nombre: 'VIVAS', importe: 800000 },
    { cuenta: '', nombre: 'SIN CUENTA', importe: 500000 },
    { cuenta: MACRO.slice(0, 21) + '9', nombre: 'MAL ESCRITO', importe: 100 },
    { cuenta: NACION, nombre: 'DE BAJA', importe: 300, motivo: 'baja: no se deposita' },
    { cuenta: NACION, nombre: 'CERO', importe: 0 },
  ]
  const o = partirOtrosBancos(excluidos)

  it('transfiere sólo a CBU/CVU válidos, ordenados por nombre, con su banco', () => {
    expect(o.transferir.map(t => [t.nombre, t.banco])).toEqual([
      ['SCHABERGER', 'Banco Macro'], ['VIVAS', 'Mercado Pago (CVU)'],
    ])
    expect(o.total).toBe(1700000)
  })

  it('los que no se pueden transferir quedan con el motivo; importe 0 no aparece', () => {
    const m = Object.fromEntries(o.noTransferibles.map(n => [n.nombre, n.motivo]))
    expect(m['SIN CUENTA']).toMatch(/sin cuenta/)
    expect(m['MAL ESCRITO']).toMatch(/dígito verificador/)
    expect(m['DE BAJA']).toBe('baja: no se deposita')
    expect(m['CERO']).toBeUndefined()
  })

  it('planilla: hoja Transferencias con CBU como texto y total, y hoja No transferibles', async () => {
    const wb = XLSX.read(new Uint8Array(await escribirOtrosBancosXLSX(o, 'Sueldo 2026-11')), { type: 'array' })
    expect(wb.SheetNames).toEqual(['Transferencias', 'No transferibles'])
    const ws = wb.Sheets['Transferencias']
    const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true }) as any[][]
    expect(aoa[0]).toEqual(['Nombre', 'CBU/CVU', 'Banco', 'Importe', 'Concepto'])
    expect(aoa[1]).toEqual(['SCHABERGER', MACRO, 'Banco Macro', 900000, 'Sueldo 2026-11'])
    expect(ws['B2'].t).toBe('s')
    expect(aoa[aoa.length - 1][0]).toBe('TOTAL')
    expect(aoa[aoa.length - 1][3]).toBe(1700000)
  })
})

// Planilla por objetivo del 26 al 25 (como la factura de los contratos con corte).
import { describe, it, expect } from 'vitest'
import { periodoConCorte } from '@/lib/periodo-planilla'

describe('periodoConCorte', () => {
  it('noviembre = 26/10 al 25/11', () => {
    expect(periodoConCorte('2026-11')).toEqual({ desde: '2026-10-26', hasta: '2026-11-25', etiqueta: '26/10/2026 al 25/11/2026' })
  })
  it('enero cruza el año', () => {
    expect(periodoConCorte('2027-01')).toEqual({ desde: '2026-12-26', hasta: '2027-01-25', etiqueta: '26/12/2026 al 25/01/2027' })
  })
})

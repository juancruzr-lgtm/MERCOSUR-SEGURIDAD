// Mes de servicio de un comprobante con período: se toma el centro del período.
import { describe, expect, it } from 'vitest'
import { centroPeriodo } from '@/lib/finanzas/tablero'

describe('centroPeriodo', () => {
  it('un período del 26/10 al 25/11 es de noviembre', () => {
    expect(centroPeriodo('2026-10-26', '2026-11-25')).toBe('2026-11-10')
  })
  it('mes calendario completo queda en su mes', () => {
    expect(centroPeriodo('2026-11-01', '2026-11-30').slice(0, 7)).toBe('2026-11')
  })
  it('sin fecha de fin (o inválida) usa el inicio', () => {
    expect(centroPeriodo('2026-11-01')).toBe('2026-11-01')
    expect(centroPeriodo('2026-11-10', '2026-11-01')).toBe('2026-11-10')
  })
})

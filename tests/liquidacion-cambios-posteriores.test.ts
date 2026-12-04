import { describe, it, expect } from 'vitest'
import { compararEnviadoVsActual, descartarYaEnVisual, type LineaComparable } from '@/lib/liquidacion-cambios'

// Comparador PURO del banner "cambios operativos posteriores al archivo enviado a
// Visual". No toca DB: se le pasan las líneas enviadas (congeladas) y las que se
// enviarían hoy (vivo). Read-only: sólo describe diferencias.

const L = (cuil: string, codigo: string, cantidad: number | null, importe: number | null): LineaComparable =>
  ({ cuil, codigo, cantidad, importe })

describe('compararEnviadoVsActual', () => {
  it('sin cambios → no hay banner', () => {
    const base = [L('20111111111', '001', 1, 1000), L('20111111111', '000', 20, null)]
    const r = compararEnviadoVsActual(base, base.map(x => ({ ...x })))
    expect(r.hayCambios).toBe(false)
    expect(r.cantidad).toBe(0)
    expect(r.personas).toBe(0)
  })

  it('importe modificado → detecta el cambio con antes/ahora', () => {
    const enviado = [L('20111111111', '001', 1, 1000)]
    const actual = [L('20111111111', '001', 1, 1500)]
    const r = compararEnviadoVsActual(enviado, actual)
    expect(r.hayCambios).toBe(true)
    expect(r.cantidad).toBe(1)
    expect(r.personas).toBe(1)
    const d = r.detalle[0]
    expect(d.tipo).toBe('modificado')
    expect(d.campo).toBe('importe')
    expect(d.antes).toBe(1000)
    expect(d.ahora).toBe(1500)
  })

  it('línea nueva que hoy aparecería → agregado', () => {
    const enviado = [L('20111111111', '001', 1, 1000)]
    const actual = [L('20111111111', '001', 1, 1000), L('20111111111', '006', 2, 800)]
    const r = compararEnviadoVsActual(enviado, actual)
    expect(r.hayCambios).toBe(true)
    expect(r.detalle.some(d => d.tipo === 'agregado' && d.codigo === '006')).toBe(true)
  })

  it('línea que ya no saldría → quitado', () => {
    const enviado = [L('20111111111', '001', 1, 1000), L('20111111111', '006', 2, 800)]
    const actual = [L('20111111111', '001', 1, 1000)]
    const r = compararEnviadoVsActual(enviado, actual)
    expect(r.hayCambios).toBe(true)
    expect(r.detalle.some(d => d.tipo === 'quitado' && d.codigo === '006')).toBe(true)
  })

  it('cuenta personas afectadas (por CUIL), no líneas', () => {
    const enviado = [L('20111111111', '001', 1, 1000), L('20222222222', '001', 1, 1000)]
    const actual = [L('20111111111', '001', 1, 1100), L('20222222222', '001', 1, 1200)]
    const r = compararEnviadoVsActual(enviado, actual)
    expect(r.personas).toBe(2)
    expect(r.cantidad).toBe(2)
  })

  it('diferencia menor a un centavo no cuenta como cambio', () => {
    const enviado = [L('20111111111', '001', 1, 1000.00)]
    const actual = [L('20111111111', '001', 1, 1000.004)]
    const r = compararEnviadoVsActual(enviado, actual)
    expect(r.hayCambios).toBe(false)
  })
})

describe('descartarYaEnVisual: lo que volvió de Visual deja de ser pendiente', () => {
  // Caso real nov-2026: se envió 1 feriado (1 × $40.812); después se agregó el
  // feriado del 9/11 → hoy van 2 × $40.812 (unitario). El archivo de cambios se
  // importó en Visual y la planilla volvió con 2 / $81.624 (total).
  const enviado = [L('20111111111', '006', 1, 40812)]
  const actual = [L('20111111111', '006', 2, 40812)]

  it('feriado ya importado en Visual (total = cantidad × unitario) → no queda pendiente', () => {
    const r = descartarYaEnVisual(compararEnviadoVsActual(enviado, actual), actual, [L('20-11111111-1', '006', 2, 81624)])
    expect(r.hayCambios).toBe(false)
    expect(r.yaEnVisual).toBe(1)
  })

  it('sin resultado importado → el aviso queda igual', () => {
    const diff = compararEnviadoVsActual(enviado, actual)
    const r = descartarYaEnVisual(diff, actual, null)
    expect(r.cantidad).toBe(diff.cantidad)
    expect(r.yaEnVisual).toBe(0)
  })

  it('Visual todavía tiene el valor viejo → sigue pendiente', () => {
    const r = descartarYaEnVisual(compararEnviadoVsActual(enviado, actual), actual, [L('20111111111', '006', 1, 40812)])
    expect(r.hayCambios).toBe(true)
    expect(r.personas).toBe(1)
  })

  it('concepto agregado (vacaciones 205) ya cargado en Visual → no queda pendiente', () => {
    const act = [L('20222222222', '205', 1, 571368)]
    const r = descartarYaEnVisual(compararEnviadoVsActual([], act), act, [L('20222222222', '205', 14, 571368)])
    expect(r.hayCambios).toBe(false)
  })

  it('concepto quitado: pendiente sólo mientras Visual lo siga teniendo', () => {
    const env = [L('20111111111', '010', 1, 5000)]
    const diff = compararEnviadoVsActual(env, [])
    expect(descartarYaEnVisual(diff, [], [L('20111111111', '010', 1, 5000)]).hayCambios).toBe(true)
    expect(descartarYaEnVisual(diff, [], []).hayCambios).toBe(false)
  })

  it('000 DÍAS sin importe se compara por cantidad', () => {
    const env = [L('20111111111', '000', 19, null)]
    const act = [L('20111111111', '000', 20, null)]
    const diff = compararEnviadoVsActual(env, act)
    expect(descartarYaEnVisual(diff, act, [L('20111111111', '000', 20, 20)]).hayCambios).toBe(false)
    expect(descartarYaEnVisual(diff, act, [L('20111111111', '000', 19, 19)]).hayCambios).toBe(true)
  })
})

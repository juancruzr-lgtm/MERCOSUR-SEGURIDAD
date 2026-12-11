import { describe, expect, it } from 'vitest'
import { seisIndicadores } from '@/lib/finanzas/indicadores'
import type { ModeloMes } from '@/lib/finanzas/modelo'

const mm = (mes: string, horas: number, ingresos: number, costo: number, conf = 1): ModeloMes =>
  ({ mes, horas, ingresos, ingresosConfirmados: ingresos * conf, costo, costoConfirmado: costo * conf, resultado: ingresos - costo } as unknown as ModeloMes)

describe('seis indicadores de Mis finanzas', () => {
  const ms = [mm('2026-09-01', 100, 1000, 900), mm('2026-10-01', 100, 1200, 1000), mm('2026-11-01', 110, 1320, 1100, 0.9)]
  it('compara contra el mes anterior, con el margen en puntos y lo no confirmado aparte', () => {
    const k = Object.fromEntries(seisIndicadores(ms, '2026-11-01', 'anterior')!.map((x) => [x.clave, x]))
    expect(k.horas.valor).toBe(110)
    expect(k.horas.variacion).toBeCloseTo(0.1)
    expect(k.precio.valor).toBe(12)
    expect(k.costos.subirEsBueno).toBe(false)
    expect(k.margen.variacion).toBeCloseTo(220 / 1320 - 200 / 1200)
    expect(k.facturacion.noReal).toBeCloseTo(132)
    expect(k.horas.noReal).toBe(0)
  })
  it('promedio de los meses anteriores y sin base cuando no hay mes comparable', () => {
    const p = Object.fromEntries(seisIndicadores(ms, '2026-11-01', 'promedio')!.map((x) => [x.clave, x]))
    expect(p.facturacion.base).toBe(1100)
    const a = seisIndicadores(ms, '2026-11-01', 'anio')!
    expect(a.every((x) => x.variacion == null)).toBe(true)
  })
})

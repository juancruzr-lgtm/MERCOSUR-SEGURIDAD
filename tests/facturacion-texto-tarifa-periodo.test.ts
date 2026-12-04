// Texto de la factura copiado del mes anterior → con las fechas y el mes del período nuevo.
// Corte 26–25 → la tarifa es la del mes en que termina el período.
import { describe, it, expect } from 'vitest'
import { fechaTarifa, textoAlPeriodo } from '@/lib/facturacion/prefacturacion'

const oct = { mes: '2026-10', desde: '2026-10-01', hastaExclusivo: '2026-11-01' }
const nov = { mes: '2026-11', desde: '2026-11-01', hastaExclusivo: '2026-12-01' }

describe('texto de la factura al período', () => {
  it('cambia el rango de fechas', () => {
    expect(textoAlPeriodo('Servicio de vigilancia.\nPeríodo: 01/10/2026 al 31/10/2026.', oct, nov))
      .toBe('Servicio de vigilancia.\nPeríodo: 01/11/2026 al 30/11/2026.')
  })
  it('cambia el mes escrito, con mayúsculas y año, y mm/aaaa', () => {
    expect(textoAlPeriodo('Servicio OCTUBRE 2026 · Mes de octubre de 2026 · Octubre · 10/2026', oct, nov))
      .toBe('Servicio NOVIEMBRE 2026 · Mes de noviembre de 2026 · Noviembre · 11/2026')
  })
  it('cambio de año y corte 26–25', () => {
    const c1 = { mes: '2026-12', desde: '2026-11-26', hastaExclusivo: '2026-12-26' }
    const c2 = { mes: '2027-01', desde: '2026-12-26', hastaExclusivo: '2027-01-26' }
    expect(textoAlPeriodo('Del 26/11/2026 al 25/12/2026 (diciembre 2026)', c1, c2)).toBe('Del 26/12/2026 al 25/01/2027 (enero 2027)')
  })
  it('el mismo período no cambia nada; otras fechas quedan igual', () => {
    expect(textoAlPeriodo('Período: 01/10/2026 al 31/10/2026', oct, oct)).toBe('Período: 01/10/2026 al 31/10/2026')
    expect(textoAlPeriodo('OC 15/03/2026', oct, nov)).toBe('OC 15/03/2026')
  })
})

describe('tarifa del período', () => {
  it('corte 26–25: la del mes en que termina', () => {
    expect(fechaTarifa({ desde: '2026-10-26', hastaExclusivo: '2026-11-26' }, '2026-11')).toBe('2026-11-01')
  })
  it('mes calendario: el primer día', () => {
    expect(fechaTarifa({ desde: '2026-11-01', hastaExclusivo: '2026-12-01' }, '2026-11')).toBe('2026-11-01')
  })
})

describe('renglón con mes en mayúscula y orden fijo', () => {
  it('{Mes} va con mayúscula y {mes} en minúscula', async () => {
    const { textoRenglon } = await import('@/lib/facturacion/prefacturacion')
    const ctx = { mes: '2026-11', periodo: { desde: '2026-11-01', hastaExclusivo: '2026-12-01' }, objetivo: 'SRT' }
    expect(textoRenglon('Servicio de seguridad SRT {Mes} {año} - Rosario', ctx)).toBe('Servicio de seguridad SRT Noviembre 2026 - Rosario')
    expect(textoRenglon('Servicio {mes}', ctx)).toBe('Servicio noviembre')
  })
  it('los renglones por objetivo salen ordenados por su texto', async () => {
    const { renglonesPorObjetivo } = await import('@/lib/facturacion/prefacturacion')
    const tar = (o: string, p: number) => ({ id: o, concepto: 'abono', precio: p, tratamiento_iva: 'incluido' as const, alicuota_iva: 21, objetivo_id: o })
    const r = renglonesPorObjetivo([
      { objetivo_id: 'vt', nombre: 'SRT VENADO TUERTO', texto: 'SRT {Mes} - Venado Tuerto' },
      { objetivo_id: 'ro', nombre: 'SRT', texto: 'SRT {Mes} - Rosario' },
    ], [tar('vt', 1), tar('ro', 2)], 'abono', () => null)
    expect(r?.map(x => x.nombre)).toEqual(['SRT', 'SRT VENADO TUERTO'])
  })
})

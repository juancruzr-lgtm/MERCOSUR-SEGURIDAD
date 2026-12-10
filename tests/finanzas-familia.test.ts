import { describe, expect, it } from 'vitest'
import { cuotasFuturas, partidasFamilia, rubroDe, totales, SIN_GRUPO, type TarjetaFam } from '@/lib/finanzas/familia'

const tj = (x: Partial<TarjetaFam>): TarjetaFam => ({ id: 'c', mes: '2026-10-01', resumen_id: 'r', tarjeta: '1111', titular: 'Titular', fecha: '2026-10-05', comercio: 'COMERCIO', base: 'COMERCIO',
  cuota: null, cuotas: null, pesos_c: 1000, usd_c: 0, tipo: 'consumo', categoria: null, detalle: null, tratamiento: 'personal', socio_id: 'g1', ...x })

describe('informe familiar', () => {
  const e = {
    meses: ['2026-10-01', '2026-11-01'], mesEnCurso: '2026-12-01', grupos: [{ id: 'g1', nombre: 'Uno' }],
    sueldos: [{ mes: '2026-10-01', socio_id: 'g1', integrante: 'A', sueldo_c: 50000, extras_c: 1000 }],
    banco: [
      { id: 'b1', fecha: '2026-10-03', mes: '2026-10-01', importe_c: -20000, categoria: 'X', detalle: null, texto: 'transferencia', tratamiento: 'socio', socio_id: 'g1' },
      { id: 'b2', fecha: '2026-11-03', mes: '2026-11-01', importe_c: -3000, categoria: 'X', detalle: null, texto: 'SUPERMERCADO', tratamiento: 'personal', socio_id: null },
    ],
    efectivo: [],
    tarjeta: [tj({ id: 't1' }), tj({ id: 't2', tratamiento: 'operativo' }), tj({ id: 't3', tratamiento: 'bandeja' }), tj({ id: 't4', tipo: 'impuesto' })],
  }
  it('cada importe una sola vez: personales cuentan, empresa y pendientes aparte, el impuesto no', () => {
    const r = partidasFamilia(e)
    const t = totales(r.partidas)
    expect(t.sueldos).toBe(50000)
    expect(t.extras).toBe(1000)
    expect(t.retiros).toBe(20000)
    expect(t.gastos).toBe(3000)
    expect(t.tarjeta).toBe(1000)
    expect(t.familiar).toBe(24000)
    expect(t.total).toBe(75000)
    expect(r.tarjetaEmpresa.map((p) => p.id)).toEqual(['t2'])
    expect(r.pendientes.map((p) => p.id)).toEqual(['t3'])
    expect(r.partidas.find((p) => p.id === 'b2')!.grupo).toBe(SIN_GRUPO)
  })
  it('cuotas futuras desde la última cuota informada', () => {
    const f = cuotasFuturas([tj({ id: 'a', cuota: 1, cuotas: 3, mes: '2026-10-01' }), tj({ id: 'b', cuota: 2, cuotas: 3, mes: '2026-11-01' })])
    expect(f).toEqual([{ grupo: 'g1', mes: '2026-12-01', importe_c: 1000, partidas: [{ comercio: 'COMERCIO', cuota: '3/3', importe_c: 1000, tarjeta: '1111', tratamiento: 'personal' }] }])
  })
  it('rubro descriptivo', () => {
    expect(rubroDe('SMILES')).toBe('Viajes')
    expect(rubroDe(null, 'NETFLIX.COM')).toBe('Suscripciones')
    expect(rubroDe('ALGO RARO')).toBe('Otros gastos familiares')
  })
})

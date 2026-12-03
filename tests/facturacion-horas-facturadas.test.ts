// Gráfico de horas trabajadas: planilla histórica y, para los meses cerrados posteriores, horas de Reportes.
import { describe, it, expect, vi } from 'vitest'
vi.mock('@supabase/supabase-js', async (orig) => ({ ...(await orig<any>()), createClient: () => ({ auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) } }) }))
import { horasReportesDelMes, mesesDeReportes, serieHorasTrabajadas } from '@/lib/facturacion/horas-facturadas'

describe('horas trabajadas por mes', () => {
  it('planilla hasta su último mes y Reportes en los meses cerrados posteriores', () => {
    const s = serieHorasTrabajadas([{ mes: '2026-08', horas_total: 11385 }, { mes: '2026-09', horas_total: '10188.5' }],
      { '2026-10': 13227.3, '2026-11': 10950 }, '2026-12')
    expect(s.map(p => [p.mes, p.horas, p.fuente])).toEqual([
      ['2026-08', 11385, 'planilla'], ['2026-09', 10188.5, 'planilla'], ['2026-10', 13227.3, 'reportes'], ['2026-11', 10950, 'reportes'],
    ])
  })
  it('meses a calcular: los cerrados después de la planilla, sin el mes en curso', () => {
    expect(mesesDeReportes('2026-09', '2026-12')).toEqual(['2026-10', '2026-11'])
    expect(mesesDeReportes('2026-11', '2026-12')).toEqual([])
    expect(mesesDeReportes('2026-11', '2027-02')).toEqual(['2026-12', '2027-01'])
  })
  it('un mes sin dato queda como hueco', () => {
    const s = serieHorasTrabajadas([{ mes: '2015-01', horas_total: 3195 }, { mes: '2015-03', horas_total: 4056 }], {}, '2015-03')
    expect(s.map(p => p.horas)).toEqual([3195, null, 4056])
  })
  it('suma las horas liquidables de todos los objetivos; un turno anulado no suma', () => {
    const t = (id: string, obj: string, estado = 'cubierto') => ({ id, objetivo_id: obj, fecha: '2026-11-02', hora_inicio: '08:00', hora_fin: '20:00', estado, guardia_id: 'g' } as any)
    const r = (id: string, turno: string) => ({ id, turno_id: turno, guardia_id: 'g', hora_entrada_real: '2026-11-02T11:00:00Z', hora_salida_real: '2026-11-02T23:00:00Z', horas_trabajadas: 12 } as any)
    const h = horasReportesDelMes([t('t1', 'A'), t('t2', 'B'), t('t3', 'B', 'anulado')], [r('r1', 't1'), r('r2', 't2'), r('r3', 't3')])
    expect(h).toBe(24)
  })
})

import { describe, expect, it } from 'vitest'
import { recortarAlPeriodo, resumenMes, type PeriodoObj } from '@/lib/facturacion/resumen-mes'
import { periodoFacturacion } from '@/lib/facturacion/periodos'

// Objetivo con contrato por corte el 26: la prefactura de noviembre cubre del 26/10 al 25/11.
const p = periodoFacturacion({ tipo: 'corte', diaInicio: 26 }, '2026-11')
const periodos = new Map<string, PeriodoObj>([['corte', { desde: p.desde, hastaExcl: p.hastaExclusivo }]])
const objetivos = [
  { id: 'corte', nombre: 'Objetivo con corte', cliente_id: 'c1', cliente: 'Cliente con corte' },
  { id: 'calendario', nombre: 'Objetivo calendario', cliente_id: 'c2', cliente: 'Cliente calendario' },
]

// 20 turnos de 8 h del 26/10 al 14/11 (160 h) en el objetivo con corte; uno del 27/11, que va a diciembre.
const dias = Array.from({ length: 20 }, (_, i) => new Date(Date.UTC(2026, 9, 26 + i)).toISOString().slice(0, 10))
const turnosTodos = [
  ...dias.map((fecha) => ({ objetivo_id: 'corte', fecha, horas: 8 })),
  { objetivo_id: 'corte', fecha: '2026-11-27', horas: 8 },
  { objetivo_id: 'calendario', fecha: '2026-10-30', horas: 8 },
  { objetivo_id: 'calendario', fecha: '2026-11-10', horas: 8 },
]
const aprobTodas = [{ id: 'a1', objetivo_id: 'corte', periodo_desde: '2026-10-26', horas: 160 }]
const prefs = [{ id: 'f1', estado: 'emitida', cliente_id: 'c1', objetivo_id: 'corte', neto_c: 1, total_c: 1, horas_aprobacion_ids: ['a1'] }]

describe('control de horas sin facturar con contratos por corte', () => {
  it('toma el período de la prefactura para el objetivo con corte y el mes calendario para el resto', () => {
    const turnos = recortarAlPeriodo(turnosTodos, (t) => t.fecha, '2026-11', periodos)
    expect(turnos.filter((t) => t.objetivo_id === 'corte').reduce((s, t) => s + t.horas, 0)).toBe(160)
    expect(turnos.filter((t) => t.objetivo_id === 'calendario').map((t) => t.fecha)).toEqual(['2026-11-10'])
  })

  it('las horas facturadas en la prefactura del período por corte no figuran sin facturar', () => {
    const turnos = recortarAlPeriodo(turnosTodos, (t) => t.fecha, '2026-11', periodos)
    const aprob = recortarAlPeriodo(aprobTodas, (a) => a.periodo_desde, '2026-11', periodos)
    const r = resumenMes(turnos, aprob, prefs, objetivos)
    expect(r.pendientes.find((x) => x.objetivo_id === 'corte')).toBeUndefined()
    expect(r.facturadas).toBe(160)
    expect(r.pendientes.map((x) => x.objetivo_id)).toEqual(['calendario'])
  })

  it('con el mes calendario (como antes) la aprobación del 26/10 quedaba afuera', () => {
    const turnos = recortarAlPeriodo(turnosTodos, (t) => t.fecha, '2026-11', new Map())
    const aprob = recortarAlPeriodo(aprobTodas, (a) => a.periodo_desde, '2026-11', new Map())
    const r = resumenMes(turnos, aprob, prefs, objetivos)
    expect(r.pendientes.find((x) => x.objetivo_id === 'corte')?.motivo).toBe('sin horas aprobadas ni prefactura')
  })
})

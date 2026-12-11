import { describe, expect, it } from 'vitest'
import { resumenMes } from '@/lib/facturacion/resumen-mes'

const objetivos = [
  { id: 'o1', nombre: 'Por hora', cliente_id: 'c1', cliente: 'Cliente 1' },
  { id: 'o2', nombre: 'Abono emitido', cliente_id: 'c2', cliente: 'Cliente 2' },
  { id: 'o3', nombre: 'Abono sin emitir', cliente_id: 'c3', cliente: 'Cliente 3' },
  { id: 'o4', nombre: 'Sin aprobar', cliente_id: 'c4', cliente: 'Cliente 4' },
]

describe('resumen del mes en Facturación', () => {
  it('separa horas facturadas y sin facturar con su motivo, e importes con y sin IVA', () => {
    const r = resumenMes(
      [{ objetivo_id: 'o1', horas: 100 }, { objetivo_id: 'o2', horas: 50 }, { objetivo_id: 'o3', horas: 30 }, { objetivo_id: 'o4', horas: 20 }],
      [{ id: 'a1', objetivo_id: 'o1', horas: 90 }],
      [
        { id: 'p1', estado: 'emitida', cliente_id: 'c1', objetivo_id: 'o1', neto_c: 1000, total_c: 1210, horas_aprobacion_ids: ['a1'] },
        { id: 'p2', estado: 'emitida', cliente_id: 'c2', objetivo_id: null, neto_c: 500, total_c: 605, horas_aprobacion_ids: [] },
        { id: 'p3', estado: 'lista_revision', cliente_id: 'c3', objetivo_id: null, neto_c: 300, total_c: 363, horas_aprobacion_ids: null },
        { id: 'p4', estado: 'descartada', cliente_id: 'c1', objetivo_id: 'o1', neto_c: 99, total_c: 99, horas_aprobacion_ids: [] },
      ],
      objetivos,
    )
    expect(r.trabajadas).toBe(200)
    expect(r.facturadas).toBe(140)
    expect(r.sinFacturar).toBe(60)
    expect(r.pendientes.map((p) => [p.objetivo, p.horas, p.destino])).toEqual([['Abono sin emitir', 30, 'bandeja'], ['Sin aprobar', 20, 'horas'], ['Por hora', 10, 'horas']])
    expect(r.netoEmitido).toBe(1500)
    expect(r.totalEmitido).toBe(1815)
    expect(r.netoPendiente).toBe(300)
    expect(r.totalPendiente).toBe(363)
  })
})

// Efectivo bajo custodia del titular: libro (ingresos y aplicaciones), saldo y candidatos desde el
// banco. Escritura sólo por RPC (fin_efectivo_registrar / fin_efectivo_anular), con la sesión del
// titular. No toca comprobantes ni registros fiscales.
import type { NextRequest } from 'next/server'
import { randomUUID } from 'node:crypto'
import { clienteTitular, errorBase, responder } from '../_comun'
import { fetchPaginado } from '@/lib/fetch-paginado'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const DESTINOS = new Set(['gasto_empresa', 'retiro_personal', 'deposito_banco'])
// Mensajes de validación propios de la RPC (no contienen datos): se muestran tal cual.
const mensaje = (e: { code?: string; message?: string }) => (e.code === 'P0001' && e.message && e.message.length < 120 ? e.message : null)

export async function GET(req: NextRequest) {
  const c = await clienteTitular(req, 'ver_efectivo')
  if ('respuesta' in c) return c.respuesta
  try {
    const libro = await fetchPaginado<any>((a, b) => c.db.from('fin_efectivo').select('id, fecha, tipo, destino, importe_c, movimiento_id, categoria, detalle, socio_id, created_at, anulado_at, motivo_anulacion').order('fecha').order('created_at').range(a, b))
    const vinculados = new Set(libro.filter((x: any) => !x.anulado_at && x.movimiento_id).map((x: any) => x.movimiento_id))
    // Candidatos: egresos pasados a efectivo (categoría EFECTIVO) e ingresos que pueden ser depósitos.
    const { data: movs, error } = await c.db.from('fin_movimientos').select('id, fecha, importe_c, categoria, detalle, tratamiento')
      .or('categoria.eq.EFECTIVO,detalle.ilike.%deposito%,detalle.ilike.%depósito%').gte('fecha', '2026-01-01').order('fecha', { ascending: false }).limit(300)
    if (error) return errorBase(error)
    const candidatos = (movs ?? []).filter((m: any) => !vinculados.has(m.id))
      .map((m: any) => ({ id: m.id, fecha: m.fecha, importe_c: Number(m.importe_c), categoria: m.categoria, detalle: m.detalle, tipo: Number(m.importe_c) < 0 ? 'ingreso' : 'deposito_banco' }))
    const vig = libro.filter((x: any) => !x.anulado_at)
    const saldo = vig.reduce((a: number, x: any) => a + (x.tipo === 'ingreso' ? 1 : -1) * Number(x.importe_c), 0)
    return responder({ libro, candidatos, saldo_c: saldo })
  } catch (e: any) { return errorBase(e) }
}

export async function POST(req: NextRequest) {
  const c = await clienteTitular(req, 'registrar_efectivo')
  if ('respuesta' in c) return c.respuesta
  const b = await req.json().catch(() => null) as any
  if (!b || !['ingreso', 'aplicacion'].includes(b.tipo) || !/^\d{4}-\d{2}-\d{2}$/.test(String(b.fecha ?? '')) || !(Number(b.importe_c) > 0)) return responder({ error: 'Faltan tipo, fecha o importe' }, 400)
  if (b.tipo === 'aplicacion' && !DESTINOS.has(b.destino)) return responder({ error: 'Elegí el destino' }, 400)
  const p = {
    clave: typeof b.clave === 'string' && /^[0-9a-f-]{36}$/i.test(b.clave) ? b.clave : randomUUID(),
    fecha: b.fecha, tipo: b.tipo, destino: b.tipo === 'aplicacion' ? b.destino : null, importe_c: Math.round(Number(b.importe_c)),
    movimiento_id: b.movimiento_id ?? null, categoria: b.categoria ?? null, detalle: typeof b.detalle === 'string' ? b.detalle.slice(0, 300) : null, socio_id: b.socio_id ?? null,
  }
  const { data, error } = await c.db.rpc('fin_efectivo_registrar', { p })
  if (error) { const msg = mensaje(error); return msg ? responder({ error: msg }, 400) : errorBase(error) }
  return responder(data)
}

export async function DELETE(req: NextRequest) {
  const c = await clienteTitular(req, 'anular_efectivo')
  if ('respuesta' in c) return c.respuesta
  const b = await req.json().catch(() => null) as { id?: string; motivo?: string } | null
  if (!b?.id || !b.motivo?.trim()) return responder({ error: 'Indicá el motivo' }, 400)
  const { error } = await c.db.rpc('fin_efectivo_anular', { p_id: b.id, p_motivo: b.motivo })
  if (error) { const msg = mensaje(error); return msg ? responder({ error: msg }, 400) : errorBase(error) }
  return responder({ ok: true })
}

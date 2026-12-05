// Confirma la clasificación de un movimiento (bandeja o cambio) y, si se pide, crea la regla.
import type { NextRequest } from 'next/server'
import { clienteTitular, errorBase, responder } from '../_comun'
import { condicionDesdeMovimiento } from '@/lib/finanzas/clasificador'
import { cifrador } from '@/lib/finanzas/servidor'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const TRAT = new Set(['operativo', 'deuda_vieja', 'reverso', 'inversion', 'traspaso_propio', 'socio', 'personal'])

export async function POST(req: NextRequest) {
  const c = await clienteTitular(req, 'clasificar')
  if ('respuesta' in c) return c.respuesta
  const b = await req.json().catch(() => null) as { id?: string; categoria?: string; detalle?: string; tratamiento?: string; motivo?: string; crear_regla?: 'cuit' | 'nombre' | 'comercio' | 'texto' | null } | null
  if (!b?.id || !b.categoria || !b.tratamiento || !TRAT.has(b.tratamiento)) return responder({ error: 'Faltan categoría o tratamiento' }, 400)
  let regla: Record<string, unknown> | null = null
  if (b.crear_regla) {
    const k = cifrador()
    const { data: m, error } = await c.db.from('fin_movimientos').select('fecha, importe_c, codigo, descripcion_cifrada, cuenta_id, fin_cuentas(banco)').eq('id', b.id).maybeSingle()
    if (error || !m) return errorBase(error ?? { code: 'P0002' })
    const cond = condicionDesdeMovimiento({ fecha: m.fecha, importe: Number(m.importe_c), descripcion: k.descifrar(m.descripcion_cifrada), codigo: m.codigo }, b.crear_regla)
    if (!cond) return responder({ error: 'Ese movimiento no tiene el dato para crear la regla (p. ej. no trae CUIT)' }, 400)
    regla = { tipo: b.crear_regla === 'texto' ? 'texto' : b.crear_regla, condicion_cifrada: k.cifrar(JSON.stringify(cond)), condicion_hmac: cond.cuit ? k.huella(cond.cuit) : null,
      banco: (m as any).fin_cuentas?.banco ?? 'todos', signo: Number(m.importe_c) > 0 ? '+' : '-', prioridad: 15 }
  }
  const { data, error } = await c.db.rpc('fin_movimiento_confirmar', { p_id: b.id, p_categoria: b.categoria, p_detalle: b.detalle ?? null, p_tratamiento: b.tratamiento, p_motivo: b.motivo ?? null, p_regla: regla })
  if (error) return errorBase(error)
  return responder(data)
}

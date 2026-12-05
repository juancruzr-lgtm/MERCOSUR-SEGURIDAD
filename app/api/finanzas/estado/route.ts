// Estado del espacio privado al abrirlo: pendientes de la bandeja y cuentas propias.
import type { NextRequest } from 'next/server'
import { clienteTitular, errorBase, responder } from '../_comun'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const c = await clienteTitular(req, 'abrir_finanzas')
  if ('respuesta' in c) return c.respuesta
  const [{ count }, { data: cuentas, error }] = await Promise.all([
    c.db.from('fin_movimientos').select('id', { count: 'exact', head: true }).eq('estado', 'bandeja'),
    c.db.from('fin_cuentas').select('id, banco, alias, moneda, tipo, activa').order('banco').order('alias'),
  ])
  if (error) return errorBase(error)
  return responder({ titular: true, bandeja: count ?? 0, cuentas: cuentas ?? [] })
}

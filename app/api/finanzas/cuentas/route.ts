// Alta de una cuenta propia. El número de cuenta se guarda cifrado (y su HMAC para buscarla).
import type { NextRequest } from 'next/server'
import { clienteTitular, errorBase, responder } from '../_comun'
import { cifrador } from '@/lib/finanzas/servidor'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const c = await clienteTitular(req, 'crear_cuenta')
  if ('respuesta' in c) return c.respuesta
  const b = await req.json().catch(() => null) as { banco?: string; alias?: string; moneda?: string; tipo?: string; numero?: string } | null
  if (!b?.banco || !['galicia', 'municipal', 'otro'].includes(b.banco) || !b.alias?.trim()) return responder({ error: 'Faltan banco o alias' }, 400)
  const k = cifrador()
  const numero = b.numero?.replace(/\D/g, '') || null
  const { data, error } = await c.db.from('fin_cuentas').insert({ banco: b.banco, alias: b.alias.trim(), moneda: b.moneda === 'USD' ? 'USD' : 'ARS', tipo: b.tipo ?? 'corriente',
    numero_cifrado: numero ? k.cifrar(numero) : null, numero_hmac: numero ? k.huella(numero) : null }).select('id').single()
  if (error) return errorBase(error)
  return responder(data)
}

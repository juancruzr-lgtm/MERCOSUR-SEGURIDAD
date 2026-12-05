// Parámetros mensuales que carga el titular: aguinaldo (importe manual), F.931, saldos FIMA, MEP…
import type { NextRequest } from 'next/server'
import { clienteTitular, errorBase, responder } from '../_comun'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const CLAVES = new Set(['aguinaldo', 'f931', 'extras', 'otros_haberes', 'facturado_neto', 'sueldo_neto', 'estructura', 'drei', 'iibb', 'horas', 'fima_ars', 'fima_usd', 'cuenta_usd', 'mep'])
const NAT = new Set(['real', 'estimado', 'provisionado', 'proyectado'])

export async function POST(req: NextRequest) {
  const c = await clienteTitular(req, 'cargar_parametro')
  if ('respuesta' in c) return c.respuesta
  const b = await req.json().catch(() => null) as { mes?: string; clave?: string; valor?: number; naturaleza?: string; nota?: string } | null
  if (!b?.mes || !/^\d{4}-\d{2}-01$/.test(b.mes) || !b.clave || !CLAVES.has(b.clave) || typeof b.valor !== 'number' || !NAT.has(b.naturaleza ?? '')) return responder({ error: 'Datos inválidos' }, 400)
  const { error } = await c.db.from('fin_parametros_mes').upsert({ mes: b.mes, clave: b.clave, valor: b.valor, naturaleza: b.naturaleza, origen: 'titular', nota: b.nota ?? null, updated_at: new Date().toISOString() }, { onConflict: 'mes,clave' })
  if (error) return errorBase(error)
  return responder({ ok: true })
}

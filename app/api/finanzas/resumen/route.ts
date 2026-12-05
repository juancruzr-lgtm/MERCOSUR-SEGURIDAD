// Resumen por mes, cuenta, categoría y tratamiento (vista security_invoker) + parámetros del mes.
import type { NextRequest } from 'next/server'
import { clienteTitular, errorBase, responder } from '../_comun'
import { todas } from '@/lib/finanzas/servidor'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const c = await clienteTitular(req, 'ver_resumen')
  if ('respuesta' in c) return c.respuesta
  const desde = req.nextUrl.searchParams.get('desde') ?? '2026-01-01'
  try {
    const filas = await todas<any>((a, b) => c.db.from('fin_resumen_mes').select('*').gte('mes', desde).order('mes').range(a, b))
    const { data: parametros } = await c.db.from('fin_parametros_mes').select('mes, clave, valor, naturaleza, origen').gte('mes', desde).order('mes')
    return responder({ filas, parametros: parametros ?? [] })
  } catch (e: any) { return errorBase(e) }
}

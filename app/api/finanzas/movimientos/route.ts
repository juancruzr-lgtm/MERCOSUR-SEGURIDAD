// Movimientos del espacio privado, descifrados para el titular. ?estado=bandeja|clasificado ?desde ?hasta ?cuenta_id ?tratamiento
import type { NextRequest } from 'next/server'
import { clienteTitular, errorBase, responder } from '../_comun'
import { cifrador } from '@/lib/finanzas/servidor'
import { fetchPaginado } from '@/lib/fetch-paginado'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const c = await clienteTitular(req, 'ver_movimientos')
  if ('respuesta' in c) return c.respuesta
  const p = req.nextUrl.searchParams
  const k = cifrador()
  try {
    const filas = await fetchPaginado<any>((a, b) => {
      let q = c.db.from('fin_movimientos').select('id, cuenta_id, fecha, importe_c, n, saldo_c, codigo, descripcion_cifrada, contraparte_cifrada, categoria, detalle, tratamiento, estado, origen, motivo_bandeja, sugerencia, par_id, naturaleza')
      if (p.get('estado')) q = q.eq('estado', p.get('estado')!)
      if (p.get('cuenta_id')) q = q.eq('cuenta_id', p.get('cuenta_id')!)
      if (p.get('tratamiento')) q = q.eq('tratamiento', p.get('tratamiento')!)
      if (p.get('desde')) q = q.gte('fecha', p.get('desde')!)
      if (p.get('hasta')) q = q.lte('fecha', p.get('hasta')!)
      return q.order('fecha').order('n').range(a, b)
    }, 1000, 20_000)
    return responder({ movimientos: filas.map(({ descripcion_cifrada, contraparte_cifrada, ...m }) => ({ ...m, descripcion: k.descifrar(descripcion_cifrada), contraparte: contraparte_cifrada ? k.descifrar(contraparte_cifrada) : null })) })
  } catch (e: any) { return errorBase(e) }
}

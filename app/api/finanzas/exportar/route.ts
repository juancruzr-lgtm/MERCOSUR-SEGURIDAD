// Exportación CSV de los movimientos de un período, generada en el servidor después del control,
// sin caché y con constancia en fin_accesos. No se guarda copia en ningún lado.
import type { NextRequest } from 'next/server'
import { clienteTitular, errorBase, SIN_CACHE } from '../_comun'
import { cifrador } from '@/lib/finanzas/servidor'
import { fetchPaginado } from '@/lib/fetch-paginado'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const csv = (v: unknown) => { const s = v == null ? '' : String(v); return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }

export async function GET(req: NextRequest) {
  const desde = req.nextUrl.searchParams.get('desde'), hasta = req.nextUrl.searchParams.get('hasta')
  const c = await clienteTitular(req, 'exportar', desde && hasta ? `${desde}..${hasta}` : undefined)
  if ('respuesta' in c) return c.respuesta
  if (!desde || !hasta) return new Response('Faltan fechas', { status: 400, headers: SIN_CACHE })
  const k = cifrador()
  try {
    const filas = await fetchPaginado<any>((a, b) => c.db.from('fin_movimientos').select('fecha, importe_c, saldo_c, descripcion_cifrada, categoria, detalle, tratamiento, estado, origen, fin_cuentas(alias)')
      .gte('fecha', desde).lte('fecha', hasta).order('fecha').order('n').range(a, b))
    const lineas = ['Cuenta;Fecha;Importe;Saldo;Descripción;Categoría;Detalle;Tratamiento;Estado;Origen',
      ...filas.map((m) => [m.fin_cuentas?.alias, m.fecha, (Number(m.importe_c) / 100).toFixed(2).replace('.', ','), m.saldo_c == null ? '' : (Number(m.saldo_c) / 100).toFixed(2).replace('.', ','),
        k.descifrar(m.descripcion_cifrada), m.categoria, m.detalle, m.tratamiento, m.estado, m.origen].map(csv).join(';'))]
    return new Response('﻿' + lineas.join('\n'), { headers: { ...SIN_CACHE, 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="finanzas_${desde}_${hasta}.csv"` } })
  } catch (e: any) { return errorBase(e) }
}

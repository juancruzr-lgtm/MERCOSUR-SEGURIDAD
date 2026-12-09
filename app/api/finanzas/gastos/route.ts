// Gastos: líneas de gasto de los extractos y de los resúmenes de tarjeta, sin duplicar (el débito
// que pagó un resumen importado queda como «pago de tarjeta» y el costo son sus consumos).
// Siempre con la SESIÓN DEL TITULAR (RLS + fin_puede_actual). Descifra sólo para responder.
// ?desde=YYYY-MM&hasta=YYYY-MM (por defecto, el año en curso).
import type { NextRequest } from 'next/server'
import { clienteTitular, errorBase, responder } from '../_comun'
import { cargarTarjetas, cifrador } from '@/lib/finanzas/servidor'
import { SinClave } from '@/lib/finanzas/cifrado'
import { fetchPaginado } from '@/lib/fetch-paginado'
import { hoyArgentina, quienGasto } from '@/lib/finanzas/gerente'
import { cuotasPendientes } from '@/lib/finanzas/tarjetas'
import { lineaDeConsumo, lineaDeMovimiento, marcarRecurrentes, type LineaGasto } from '@/lib/finanzas/gastos'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

const mesDe = (d: string) => `${d.slice(0, 7)}-01`
export async function GET(req: NextRequest) {
  const c = await clienteTitular(req, 'ver_gastos')
  if ('respuesta' in c) return c.respuesta
  let k: ReturnType<typeof cifrador>
  try { k = cifrador() } catch (e) { return responder({ error: e instanceof SinClave ? e.message : 'Clave de cifrado inválida' }, 503) }
  const p = req.nextUrl.searchParams
  const hoy = hoyArgentina()
  const desde = `${(p.get('desde') ?? hoy.slice(0, 4) + '-01').slice(0, 7)}-01`
  const hasta = `${(p.get('hasta') ?? hoy.slice(0, 7)).slice(0, 7)}-01`
  if (!/^\d{4}-\d{2}-01$/.test(desde) || !/^\d{4}-\d{2}-01$/.test(hasta) || desde > hasta) return responder({ error: 'Período inválido' }, 400)
  const finHasta = new Date(Date.parse(hasta) + 32 * 864e5).toISOString().slice(0, 8) + '01'
  const db = c.db
  const avisos: string[] = []
  try {
    const [movs, asignados, socios] = await Promise.all([
      fetchPaginado<any>((a, b) => db.from('fin_movimientos').select('id, fecha, importe_c, categoria, detalle, tratamiento, estado, descripcion_cifrada, contraparte_cifrada')
        .not('tratamiento', 'in', '(inversion,traspaso_propio,reverso)').gte('fecha', desde).lt('fecha', finHasta).order('fecha').order('n').range(a, b), 1000, 30_000),
      fetchPaginado<any>((a, b) => db.from('fin_movimiento_socio').select('movimiento_id, socio_id').order('movimiento_id').range(a, b)),
      fetchPaginado<any>((a, b) => db.from('fin_socios').select('id, nombre').order('orden').range(a, b)),
    ])
    const nombreSocio = new Map(socios.map((s: any) => [s.id, s.nombre as string]))
    const socioDe = new Map(asignados.map((x: any) => [x.movimiento_id, nombreSocio.get(x.socio_id) ?? null]))

    let tj: Awaited<ReturnType<typeof cargarTarjetas>> | null = null
    try { tj = await cargarTarjetas(db, k) } catch { avisos.push('No se pudieron leer los resúmenes de tarjeta') }
    const pagosTarjeta = new Set((tj?.pv ?? []).map((x) => x.movimiento_id))

    const lineas: LineaGasto[] = []
    for (const m of movs) {
      const descripcion = k.descifrar(m.descripcion_cifrada)
      const contraparte = m.contraparte_cifrada ? k.descifrar(m.contraparte_cifrada) : null
      const l = lineaDeMovimiento({ id: m.id, fecha: m.fecha, importe_c: Number(m.importe_c), categoria: m.categoria, detalle: m.detalle, tratamiento: m.tratamiento, estado: m.estado,
        quien: quienGasto({ contraparte, detalle: m.detalle, descripcion }), socio: socioDe.get(m.id) ?? null, descripcion }, pagosTarjeta)
      if (l) lineas.push(l)
    }
    if (tj) {
      const pago = new Map(Array.from(tj.conc, ([id, x]) => [id, x.fechaPago ? mesDe(x.fechaPago) : null]))
      for (const x of tj.valuados) {
        if (x.mes < desde || x.mes >= finHasta) continue
        lineas.push(lineaDeConsumo({ ...x, socio: x.socio_id ? nombreSocio.get(x.socio_id) ?? null : null, mesPago: pago.get(x.resumen_id) ?? null }))
      }
    }
    const ultimo = tj?.rs[tj.rs.length - 1]?.id ?? null
    return responder({
      desde, hasta, hoy, avisos,
      lineas: marcarRecurrentes(lineas),
      socios: socios.map((s: any) => ({ id: s.id, nombre: s.nombre })),
      cuotasPendientes: tj ? cuotasPendientes(tj.valuados, ultimo) : [],
      // Débitos de tarjeta sin resumen: su detalle está pendiente de descomposición.
      tarjetaSinResumen: lineas.filter((l) => l.origen === 'banco' && l.clase === 'empresa' && l.rubro === 'tarjeta').length,
    })
  } catch (e: any) { return errorBase(e) }
}

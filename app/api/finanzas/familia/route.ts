// Mis finanzas — informe de economía familiar (sólo el titular, con su sesión y RLS).
// Devuelve las partidas de cada grupo familiar desde julio de 2026: sueldos de la planilla de los
// integrantes (informativo), movimientos personales y retiros del banco, retiros en efectivo y
// consumos de tarjeta descifrados, más la variación de disponibilidades bancarias por mes.
import type { NextRequest } from 'next/server'
import { clienteTitular, errorBase, responder } from '../_comun'
import { cargarTarjetas, cifrador } from '@/lib/finanzas/servidor'
import { fetchPaginado } from '@/lib/fetch-paginado'
import { SinClave } from '@/lib/finanzas/cifrado'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

const DESDE = '2026-07-01'
const mesDe = (f: string) => `${f.slice(0, 7)}-01`

export async function GET(req: NextRequest) {
  const c = await clienteTitular(req, 'ver_familia')
  if ('respuesta' in c) return c.respuesta
  let k: ReturnType<typeof cifrador>
  try { k = cifrador() } catch (e) { return responder({ error: e instanceof SinClave ? e.message : 'Clave de cifrado inválida' }, 503) }
  const db = c.db
  try {
    const [socios, personal, costos, movs, asignados, efectivo, cuentas, t] = await Promise.all([
      fetchPaginado<any>((a, b) => db.from('fin_socios').select('id, nombre, orden, activo').order('orden').range(a, b)),
      fetchPaginado<any>((a, b) => db.from('fin_socio_personal').select('usuario_id, socio_id').order('usuario_id').range(a, b)),
      fetchPaginado<any>((a, b) => db.from('fin_costo_persona_mes').select('mes, usuario_id, sueldo_c, extras_c').gte('mes', DESDE).order('mes').range(a, b)),
      fetchPaginado<any>((a, b) => db.from('fin_movimientos').select('id, fecha, importe_c, categoria, detalle, descripcion_cifrada, contraparte_cifrada, tratamiento, estado, cuenta_id')
        .gte('fecha', DESDE).order('id').range(a, b), 1000, 50_000),
      fetchPaginado<any>((a, b) => db.from('fin_movimiento_socio').select('movimiento_id, socio_id').order('movimiento_id').range(a, b)),
      fetchPaginado<any>((a, b) => db.from('fin_efectivo').select('id, fecha, tipo, destino, importe_c, detalle, socio_id, anulado_at').gte('fecha', DESDE).order('fecha').range(a, b)),
      fetchPaginado<any>((a, b) => db.from('fin_cuentas').select('id, moneda').order('id').range(a, b)),
      cargarTarjetas(db, k),
    ])
    const integrantes = new Map(personal.map((p: any) => [p.usuario_id, p.socio_id]))
    const ids = Array.from(integrantes.keys())
    const { data: us, error } = ids.length ? await db.from('usuarios').select('id, nombre, apellido').in('id', ids) : { data: [], error: null }
    if (error) return errorBase(error)
    const nombreDe = new Map((us ?? []).map((u: any) => [u.id, `${u.nombre ?? ''} ${u.apellido ?? ''}`.trim()]))
    const socioDe = new Map(asignados.map((a: any) => [a.movimiento_id, a.socio_id]))
    const ars = new Set(cuentas.filter((x: any) => x.moneda === 'ARS').map((x: any) => x.id))
    const titular = new Map(t.titulares.map((x: any) => [x.tarjeta, { nombre: x.titular_cifrado ? k.descifrar(x.titular_cifrado) : null, socio: x.socio_id }]))
    const des = (x: string | null) => { if (!x) return null; try { return k.descifrar(x) } catch { return null } }
    const texto = (m: any) => [des(m.contraparte_cifrada), m.detalle, des(m.descripcion_cifrada)].filter(Boolean).join(' · ').replace(/\s+/g, ' ').slice(0, 160)

    // Variación de disponibilidades bancarias en pesos (suma de todos los movimientos del mes) y
    // movimientos sin identificar (bandeja), aparte.
    const variacion = new Map<string, number>()
    for (const m of movs) if (ars.has(m.cuenta_id)) variacion.set(mesDe(m.fecha), (variacion.get(mesDe(m.fecha)) ?? 0) + Number(m.importe_c))
    const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' })

    return responder({
      hoy, mesEnCurso: mesDe(hoy),
      grupos: socios.filter((s: any) => s.activo).map((s: any) => ({ id: s.id, nombre: s.nombre })),
      sueldos: costos.filter((x: any) => integrantes.has(x.usuario_id)).map((x: any) => ({ mes: x.mes, socio_id: integrantes.get(x.usuario_id), integrante: nombreDe.get(x.usuario_id) ?? 'Integrante', sueldo_c: Number(x.sueldo_c ?? 0), extras_c: Number(x.extras_c ?? 0) })),
      mesesConPlanilla: Array.from(new Set(costos.map((x: any) => x.mes))).sort(),
      banco: movs.filter((m: any) => (m.tratamiento === 'personal' || m.tratamiento === 'socio') && m.estado !== 'bandeja')
        .map((m: any) => ({ id: m.id, fecha: m.fecha, mes: mesDe(m.fecha), importe_c: Number(m.importe_c), categoria: m.categoria, detalle: m.detalle, texto: texto(m), tratamiento: m.tratamiento, socio_id: socioDe.get(m.id) ?? null })),
      sinIdentificar: movs.filter((m: any) => m.estado === 'bandeja').map((m: any) => ({ id: m.id, fecha: m.fecha, mes: mesDe(m.fecha), importe_c: Number(m.importe_c), texto: texto(m), categoria: m.categoria })),
      efectivo: efectivo.filter((x: any) => !x.anulado_at && x.destino === 'retiro_personal').map((x: any) => ({ id: x.id, fecha: x.fecha, mes: mesDe(x.fecha), importe_c: Number(x.importe_c), socio_id: x.socio_id, detalle: x.detalle })),
      tarjeta: t.valuados.filter((x) => x.mes >= DESDE).map((x) => {
        const tit = x.tarjeta ? titular.get(x.tarjeta) : undefined
        return { id: x.id, mes: x.mes, resumen_id: x.resumen_id, tarjeta: x.tarjeta, titular: tit?.nombre ?? null, fecha: x.fecha, comercio: x.comercio, base: x.base, cuota: x.cuota, cuotas: x.cuotas,
          pesos_c: x.pesos_c, usd_c: x.usd_c, tipo: x.tipo, categoria: x.categoria, detalle: x.detalle, tratamiento: x.tratamiento, socio_id: x.socio_id ?? tit?.socio ?? null }
      }),
      resumenes: t.rs.map((r) => ({ id: r.id, cierre: (r as any).cierre, mes: t.valuados.find((v) => v.resumen_id === r.id)?.mes ?? null })),
      variacion: Array.from(variacion, ([mes, v]) => ({ mes, variacion_c: v })),
    })
  } catch (e: any) { return errorBase(e) }
}

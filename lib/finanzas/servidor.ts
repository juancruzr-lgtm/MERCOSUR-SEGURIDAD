/** Finanzas — lecturas del servidor con la sesión del titular (reglas descifradas, etc.). */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Regla, Condicion } from './clasificador'
import { cifrar, clavesDesde, descifrar, huella } from './cifrado'
import { fetchPaginado } from '@/lib/fetch-paginado'
import { comercioBase, conciliar, enPesos, mesDelResumen, tcDeResumenes, type ConsumoValuado, type PagoVinculado, type ResumenBase } from './tarjetas'

export function cifrador() {
  const c = clavesDesde()
  return { cifrar: (t: string) => cifrar(t, c), descifrar: (t: string) => descifrar(t, c), huella: (t: string) => huella(t, c) }
}

export async function reglasActivas(db: SupabaseClient, k = cifrador()): Promise<Regla[]> {
  const { data, error } = await db.from('fin_reglas')
    .select('id, prioridad, banco, condicion_cifrada, signo, categoria, detalle, tratamiento, a_bandeja, motivo_bandeja, activa')
    .eq('activa', true).order('prioridad').limit(5000)
  if (error) throw error
  return (data ?? []).map((r: any) => ({
    id: r.id, prioridad: r.prioridad, banco: r.banco, signo: r.signo, categoria: r.categoria, detalle: r.detalle, tratamiento: r.tratamiento,
    aBandeja: r.a_bandeja, motivoBandeja: r.motivo_bandeja, activa: r.activa,
    condicion: JSON.parse(k.descifrar(r.condicion_cifrada)) as Condicion,
  }))
}


/** Resúmenes, consumos valuados en pesos (TC efectivo del pago), conciliación y titulares. Sin k, el comercio no se descifra. */
export async function cargarTarjetas(db: SupabaseClient, k: ReturnType<typeof cifrador> | null) {
  const [resumenes, consumos, titulares, pagos, socios] = await Promise.all([
    fetchPaginado<any>((a, b) => db.from('fin_tarjeta_resumenes').select('id, emisor, cierre, vencimiento, cierre_anterior, vencimiento_anterior, proximo_cierre, proximo_vencimiento, saldo_anterior_ars_c, saldo_anterior_usd_c, pagos_ars_c, pagos_usd_c, total_ars_c, total_usd_c, cuotas_a_vencer, controles').order('cierre').range(a, b)),
    fetchPaginado<any>((a, b) => db.from('fin_tarjeta_consumos').select('id, resumen_id, n, tipo, tarjeta, fecha, comercio_cifrado, cuota, cuotas, comprobante, ars_c, usd_c, moneda_origen, categoria, detalle, tratamiento, estado, origen, socio_id, motivo_bandeja').order('id').range(a, b), 1000, 50_000),
    fetchPaginado<any>((a, b) => db.from('fin_tarjeta_titulares').select('tarjeta, titular_cifrado, socio_id').order('tarjeta').range(a, b)),
    fetchPaginado<any>((a, b) => db.from('fin_tarjeta_pagos').select('movimiento_id, resumen_id, parte, origen, fin_movimientos(fecha, importe_c)').order('movimiento_id').range(a, b)),
    fetchPaginado<any>((a, b) => db.from('fin_socios').select('id, nombre, activo').order('orden').range(a, b)),
  ])
  const rs: ResumenBase[] = resumenes.map((r: any) => ({ ...r, total_ars_c: Number(r.total_ars_c), total_usd_c: Number(r.total_usd_c) }))
  const pv: PagoVinculado[] = pagos.map((p: any) => ({ movimiento_id: p.movimiento_id, resumen_id: p.resumen_id, parte: p.parte, importe_c: Number(p.fin_movimientos?.importe_c ?? 0), fecha: p.fin_movimientos?.fecha ?? '' }))
  const conc = new Map(rs.map((r) => [r.id, conciliar(r, pv)]))
  const tcs = tcDeResumenes(rs, conc)
  const mesDe = new Map(rs.map((r) => [r.id, mesDelResumen(r)]))
  const valuados: ConsumoValuado[] = consumos.map((c: any) => {
    const comercio = k ? k.descifrar(c.comercio_cifrado) : ''
    const tc = tcs.get(c.resumen_id)
    const x = { ars_c: Number(c.ars_c), usd_c: Number(c.usd_c) }
    return { id: c.id, resumen_id: c.resumen_id, mes: mesDe.get(c.resumen_id)!, tipo: c.tipo, tarjeta: c.tarjeta, fecha: c.fecha, comercio, base: comercioBase(comercio),
      cuota: c.cuota, cuotas: c.cuotas, ...x, moneda_origen: c.moneda_origen, pesos_c: enPesos(x, tc?.tc ?? null), tcEstimado: Boolean(x.usd_c && tc?.estimado),
      categoria: c.categoria, detalle: c.detalle, tratamiento: c.tratamiento, estado: c.estado, origen: c.origen, socio_id: c.socio_id }
  })
  return { resumenes, rs, pv, pagos, conc, tcs, valuados, titulares, socios }
}

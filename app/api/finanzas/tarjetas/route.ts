// Resúmenes de tarjeta de crédito del espacio privado del titular.
// GET: resúmenes, consumos (descifrados), conciliación con los pagos bancarios y análisis.
// POST multipart: importa un resumen (el PDF lo pasa a texto el navegador). Si no cierra, no guarda nada.
// POST JSON: clasificar (uno o varios, con regla opcional), socio por tarjeta, vincular pagos,
// reaplicar reglas, reglas base. Siempre con la sesión del titular (RLS + fin_puede_actual).
import type { NextRequest } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createHash } from 'node:crypto'
import { clienteTitular, errorBase, responder } from '../_comun'
import { cargarTarjetas, cifrador, reglasActivas } from '@/lib/finanzas/servidor'
import { cifrarBytes, SinClave } from '@/lib/finanzas/cifrado'
import { clasificar } from '@/lib/finanzas/clasificador'
import { fetchPaginado } from '@/lib/fetch-paginado'
import {
  bloqueantesTarjeta, comercioBase, condicionComercio, conciliar, cuotasPendientes, enPesos, leerResumenTarjeta, mesDelResumen, proponerPagos,
  REGLAS_BASE_TARJETA, suscripciones, tarjetaPorMes, tcDeResumenes, type ConsumoValuado, type PagoVinculado, type ResumenBase,
} from '@/lib/finanzas/tarjetas'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

const CAT_TARJETA = 'TARJETA DE CRÉDITO'
type K = ReturnType<typeof cifrador>


export async function GET(req: NextRequest) {
  const c = await clienteTitular(req, 'ver_tarjetas')
  if ('respuesta' in c) return c.respuesta
  let k: K
  try { k = cifrador() } catch (e) { return responder({ error: e instanceof SinClave ? e.message : 'Clave de cifrado inválida' }, 503) }
  try {
    const t = await cargarTarjetas(c.db, k)
    // Débitos de tarjeta del banco que no están vinculados a ningún resumen importado:
    // quedan «pendientes de descomposición» (el pago está, el detalle de consumos no).
    const vinculados = new Set(t.pv.map((p) => p.movimiento_id))
    const debitos = await fetchPaginado<any>((a, b) => c.db.from('fin_movimientos').select('id, fecha, importe_c, detalle, cuenta_id').eq('categoria', CAT_TARJETA).lt('importe_c', 0).order('fecha').range(a, b))
    const ultimo = t.rs[t.rs.length - 1]?.id ?? null
    return responder({
      resumenes: t.resumenes.map((r: any) => ({ ...r, mes: mesDelResumen(r), conciliacion: t.conc.get(r.id), tc: t.tcs.get(r.id) })),
      consumos: t.valuados,
      titulares: t.titulares.map((x: any) => ({ tarjeta: x.tarjeta, titular: x.titular_cifrado ? k.descifrar(x.titular_cifrado) : null, socio_id: x.socio_id })),
      socios: t.socios.filter((s: any) => s.activo).map((s: any) => ({ id: s.id, nombre: s.nombre })),
      pagos: t.pagos.map((p: any) => ({ movimiento_id: p.movimiento_id, resumen_id: p.resumen_id, parte: p.parte, origen: p.origen, fecha: p.fin_movimientos?.fecha, importe_c: Number(p.fin_movimientos?.importe_c ?? 0) })),
      sinDetalle: debitos.filter((m: any) => !vinculados.has(m.id)).map((m: any) => ({ id: m.id, fecha: m.fecha, importe_c: Number(m.importe_c), detalle: m.detalle })),
      porMes: tarjetaPorMes(t.valuados),
      suscripciones: suscripciones(t.valuados),
      cuotasPendientes: cuotasPendientes(t.valuados, ultimo),
    })
  } catch (e: any) { return errorBase(e) }
}

/** Vincula automáticamente los pagos bancarios con los resúmenes que todavía no los tienen. */
async function autoConciliar(db: SupabaseClient) {
  const [resumenes, pagos] = await Promise.all([
    fetchPaginado<any>((a, b) => db.from('fin_tarjeta_resumenes').select('id, emisor, cierre, vencimiento, cierre_anterior, total_ars_c, total_usd_c').order('cierre').range(a, b)),
    fetchPaginado<any>((a, b) => db.from('fin_tarjeta_pagos').select('movimiento_id, resumen_id, parte').order('movimiento_id').range(a, b)),
  ])
  if (!resumenes.length) return 0
  const tiene = new Set(pagos.map((p: any) => `${p.resumen_id}:${p.parte}`))
  // Falta la parte en pesos, o la parte en dólares de un resumen con saldo en dólares.
  const pendientes = resumenes.filter((r: any) => !tiene.has(`${r.id}:pesos`) || (Number(r.total_usd_c) > 0 && !tiene.has(`${r.id}:dolares`))).map((r: any) => ({ ...r, total_ars_c: Number(r.total_ars_c), total_usd_c: Number(r.total_usd_c) }))
  if (!pendientes.length) return 0
  const desde = pendientes[0].cierre
  const hasta = new Date(Date.parse(pendientes[pendientes.length - 1].vencimiento) + 12 * 864e5).toISOString().slice(0, 10)
  const movs = await fetchPaginado<any>((a, b) => db.from('fin_movimientos').select('id, fecha, importe_c, categoria, detalle').eq('categoria', CAT_TARJETA).lt('importe_c', 0).gte('fecha', desde).lte('fecha', hasta).order('fecha').range(a, b))
  const propuestos = proponerPagos(pendientes, movs.map((m: any) => ({ id: m.id, fecha: m.fecha, importe_c: Number(m.importe_c), categoria: m.categoria, detalle: m.detalle })), new Set(pagos.map((p: any) => p.movimiento_id)))
  let n = 0
  for (const p of propuestos.filter((x) => !tiene.has(`${x.resumen_id}:${x.parte}`))) {
    const { error } = await db.rpc('fin_tarjeta_pago_vincular', { p_movimiento_id: p.movimiento_id, p_resumen_id: p.resumen_id, p_parte: p.parte, p_origen: 'auto', p_quitar: false })
    if (!error) n++
  }
  return n
}

/** Aplica las reglas de tarjeta a los consumos que siguen en la bandeja (no pisa lo clasificado). */
async function reaplicar(db: SupabaseClient, k: K) {
  const reglas = (await reglasActivas(db, k)).filter((r) => r.banco === 'tarjeta')
  const pend = await fetchPaginado<any>((a, b) => db.from('fin_tarjeta_consumos').select('id, fecha, ars_c, usd_c, comercio_cifrado').eq('estado', 'bandeja').order('id').range(a, b), 1000, 50_000)
  const filas = pend.map((m: any) => ({ id: m.id, r: clasificar({ fecha: m.fecha, importe: Number(m.ars_c) + Number(m.usd_c), descripcion: k.descifrar(m.comercio_cifrado) }, reglas, 'tarjeta') }))
    .filter((x) => x.r.estado === 'clasificado')
    .map((x) => ({ id: x.id, categoria: x.r.categoria, detalle: x.r.detalle, tratamiento: x.r.tratamiento, regla_id: x.r.reglaId }))
  let n = 0
  for (let i = 0; i < filas.length; i += 500) {
    const { data, error } = await db.rpc('fin_tarjeta_aplicar_reglas', { p_filas: filas.slice(i, i + 500) })
    if (error) throw error
    n += Number((data as any)?.actualizados ?? 0)
  }
  return n
}

const TRAT = new Set(['operativo', 'personal', 'socio'])

export async function POST(req: NextRequest) {
  const esForm = (req.headers.get('content-type') ?? '').includes('multipart/form-data')
  const form = esForm ? await req.formData().catch(() => null) : null
  const b = esForm ? null : await req.json().catch(() => null) as any
  const c = await clienteTitular(req, esForm ? 'importar_tarjeta' : `tarjeta_${String(b?.accion ?? 'x').slice(0, 20)}`)
  if ('respuesta' in c) return c.respuesta
  const db = c.db
  let k: K
  try { k = cifrador() } catch (e) { return responder({ error: e instanceof SinClave ? e.message : 'Clave de cifrado inválida' }, 503) }

  try {
    if (esForm) {
      const archivo = form?.get('archivo')
      const texto = String(form?.get('texto') ?? '')
      if (!(archivo instanceof File)) return responder({ error: 'Falta el archivo' }, 400)
      if (archivo.size > 20 * 1024 * 1024) return responder({ error: 'El archivo supera 20 MB' }, 400)
      if (!texto) return responder({ error: 'No llegó el texto del PDF (lo extrae el navegador)' }, 400)
      const l = leerResumenTarjeta(texto)
      const malos = bloqueantesTarjeta(l)
      if (!l.resumen || malos.length) return responder({ error: 'El resumen no pasó los controles de lectura: no se importó nada', errores: malos.length ? malos : l.errores }, 400)
      const r = l.resumen
      const { data: ya } = await db.from('fin_tarjeta_resumenes').select('id').eq('emisor', r.emisor).eq('cierre', r.cierre).maybeSingle()
      if (ya) return responder({ duplicado: true, mensaje: 'Ese resumen ya estaba importado' })

      const bytes = new Uint8Array(await archivo.arrayBuffer())
      const sha = createHash('sha256').update(bytes).digest('hex')
      const { data: imp, error: e1 } = await db.from('fin_importaciones').insert({
        tipo: 'resumen_tarjeta', formato: 'pdf', sha256: sha, nombre_cifrado: k.cifrar(archivo.name), desde: r.cierre_anterior, hasta: r.cierre,
        leidos: l.consumos.length, controles: l.control,
      }).select('id').single()
      if (e1?.code === '23505') return responder({ duplicado: true, mensaje: 'Este archivo ya estaba importado' })
      if (e1) return errorBase(e1)
      const ruta = `importaciones/${imp.id}.bin`
      const subida = await db.storage.from('finanzas-privado').upload(ruta, cifrarBytes(bytes), { contentType: 'application/octet-stream', upsert: false })
      if (!subida.error) await db.from('fin_importaciones').update({ archivo_path: ruta }).eq('id', imp.id)

      const reglas = (await reglasActivas(db, k)).filter((x) => x.banco === 'tarjeta')
      const filas = l.consumos.map((x) => {
        const cl = clasificar({ fecha: x.fecha, importe: x.ars_c + x.usd_c, descripcion: x.comercio }, reglas, 'tarjeta')
        const ok = cl.estado === 'clasificado' && TRAT.has(cl.tratamiento)
        return {
          n: x.n, tipo: x.tipo, tarjeta: x.tarjeta, fecha: x.fecha, comercio_cifrado: k.cifrar(x.comercio), comercio_hmac: k.huella(comercioBase(x.comercio)),
          cuota: x.cuota, cuotas: x.cuotas, comprobante: x.comprobante, ars_c: x.ars_c, usd_c: x.usd_c, moneda_origen: x.moneda_origen,
          categoria: ok ? cl.categoria : null, detalle: ok ? cl.detalle : null, tratamiento: ok ? cl.tratamiento : 'bandeja', estado: ok ? 'clasificado' : 'bandeja',
          origen: ok ? 'regla' : null, regla_id: ok ? cl.reglaId : null, motivo_bandeja: ok ? null : 'sin_regla',
        }
      })
      const { data, error } = await db.rpc('fin_tarjeta_resumen_guardar', {
        p_importacion_id: imp.id,
        p_resumen: { ...r, controles: l.control, titulares: l.titulares.map((t) => ({ tarjeta: t.tarjeta, titular_cifrado: k.cifrar(t.titular) })) },
        p_consumos: filas,
      })
      if (error) return errorBase(error)
      const pagos = await autoConciliar(db)
      return responder({ ...(data as object), cierre: r.cierre, vencimiento: r.vencimiento, clasificados: filas.filter((f) => f.estado === 'clasificado').length, bandeja: filas.filter((f) => f.estado === 'bandeja').length, pagos_vinculados: pagos })
    }

    if (b?.accion === 'clasificar') {
      const ids = Array.isArray(b.ids) ? b.ids.filter((x: unknown) => typeof x === 'string') : []
      if (!ids.length || !b.categoria || !TRAT.has(b.tratamiento)) return responder({ error: 'Faltan consumos, categoría o tratamiento' }, 400)
      let regla: Record<string, unknown> | null = null
      if (b.crear_regla) {
        const { data: m, error } = await db.from('fin_tarjeta_consumos').select('comercio_cifrado').eq('id', ids[0]).maybeSingle()
        if (error || !m) return errorBase(error ?? { code: 'P0002' })
        const comercio = k.descifrar(m.comercio_cifrado)
        regla = { tipo: 'comercio', condicion_cifrada: k.cifrar(JSON.stringify(condicionComercio(comercio))), condicion_hmac: k.huella(comercioBase(comercio)), prioridad: 15 }
      }
      const { data, error } = await db.rpc('fin_tarjeta_clasificar', { p_ids: ids, p_categoria: String(b.categoria).slice(0, 80), p_detalle: b.detalle ? String(b.detalle).slice(0, 120) : null,
        p_tratamiento: b.tratamiento, p_socio_id: b.socio_id || null, p_motivo: b.motivo ? String(b.motivo).slice(0, 200) : null, p_regla: regla })
      if (error) return errorBase(error)
      const extra = regla ? await reaplicar(db, k) : 0
      return responder({ ...(data as object), por_regla: extra })
    }
    if (b?.accion === 'titular_socio') {
      if (!/^\d{4}$/.test(b.tarjeta ?? '')) return responder({ error: 'Tarjeta inválida' }, 400)
      const { data, error } = await db.rpc('fin_tarjeta_titular_socio', { p_tarjeta: b.tarjeta, p_socio_id: b.socio_id || null })
      if (error) return errorBase(error)
      return responder(data)
    }
    if (b?.accion === 'vincular') {
      const { error } = await db.rpc('fin_tarjeta_pago_vincular', { p_movimiento_id: b.movimiento_id, p_resumen_id: b.resumen_id ?? b.movimiento_id, p_parte: b.parte ?? 'pesos', p_origen: 'manual', p_quitar: Boolean(b.quitar) })
      if (error) return errorBase(error)
      return responder({ ok: true })
    }
    if (b?.accion === 'conciliar') return responder({ vinculados: await autoConciliar(db) })
    if (b?.accion === 'reaplicar') return responder({ actualizados: await reaplicar(db, k) })
    if (b?.accion === 'reglas_base') {
      // Idempotente: crea sólo las reglas base que falten (se reconocen por categoría + detalle).
      const { data: ex, error } = await db.from('fin_reglas').select('categoria, detalle').eq('banco', 'tarjeta')
      if (error) return errorBase(error)
      const hay = new Set((ex ?? []).map((r: any) => `${r.categoria}|${r.detalle}`))
      const nuevas = REGLAS_BASE_TARJETA.filter((r) => !hay.has(`${r.categoria}|${r.detalle}`)).map((r) => ({
        prioridad: 5, banco: 'tarjeta', tipo: 'texto', condicion_cifrada: k.cifrar(JSON.stringify(r.condicion)), categoria: r.categoria, detalle: r.detalle, tratamiento: r.tratamiento, origen: 'f0',
      }))
      if (nuevas.length) { const { error: e2 } = await db.from('fin_reglas').insert(nuevas); if (e2) return errorBase(e2) }
      return responder({ creadas: nuevas.length, actualizados: await reaplicar(db, k) })
    }
    return responder({ error: 'Acción desconocida' }, 400)
  } catch (e: any) { return errorBase(e) }
}

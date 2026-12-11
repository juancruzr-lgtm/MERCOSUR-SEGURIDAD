// Impuestos (Mis finanzas, sólo el titular). Primera etapa: IVA.
//   GET  → libros IVA (preliminar), declaraciones (real), cancelaciones y pagos a ARCA del banco,
//          por período. Con ?periodo=AAAA-MM-01 devuelve además los comprobantes del libro vigente.
//   POST → importa un Libro IVA Digital (.zip de ARCA). El original queda cifrado en el bucket
//          privado; los CUIT se guardan como HMAC y las denominaciones cifradas. Idempotente por
//          archivo (sha256) y bloqueante si los comprobantes no suman lo que dice el XML.
//          Con tipo=ddjj importa la declaración jurada de IVA (PDF de ARCA; el texto lo extrae el
//          navegador): sólo se guarda si la determinación y la posición mensual cierran al centavo.
// No modifica facturación, cobranzas ni movimientos: sólo los lee para vincular e informar.
import type { NextRequest } from 'next/server'
import { createHash } from 'node:crypto'
import { clienteTitular, errorBase, responder } from '../_comun'
import { cifrador } from '@/lib/finanzas/servidor'
import { cifrarBytes, SinClave } from '@/lib/finanzas/cifrado'
import { leerLibroIva } from '@/lib/finanzas/libro-iva'
import { leerZip } from '@/lib/finanzas/zip'
import { leerDdjjIva } from '@/lib/finanzas/ddjj'
import { fetchPaginado } from '@/lib/fetch-paginado'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

const PERIODO = /^\d{4}-\d{2}-01$/
// Mensajes de validación propios de la base (no contienen datos de terceros): se muestran tal cual.
const mensaje = (e: { code?: string; message?: string }) => (e.code === 'P0001' && e.message && e.message.length < 200 ? e.message : null)

export async function GET(req: NextRequest) {
  const c = await clienteTitular(req, 'ver_impuestos')
  if ('respuesta' in c) return c.respuesta
  const { db } = c
  const periodo = req.nextUrl.searchParams.get('periodo')
  try {
    const [libros, conceptos, declaraciones, cancelaciones] = await Promise.all([
      db.from('fin_iva_libros').select('id, importacion_id, periodo, secuencia, debito_fiscal_c, credito_fiscal_c, created_at').order('periodo').order('secuencia'),
      db.from('fin_impuesto_conceptos').select('impuesto, periodo, concepto, importe_c, naturaleza, libro_id, declaracion_id'),
      db.from('fin_impuesto_declaraciones').select('id, impuesto, formulario, periodo, secuencia, presentada_el, created_at').order('periodo').order('secuencia'),
      db.from('fin_impuesto_cancelaciones').select('id, impuesto, periodo, concepto, medio, fecha, importe_c, estado, movimiento_id, declaracion_id, importacion_id, anulado_at, anulado_motivo').order('fecha'),
    ])
    for (const r of [libros, conceptos, declaraciones, cancelaciones]) if (r.error) return errorBase(r.error)
    // Totales de ventas por libro (neto e IVA, con el signo de ARCA) para el % de la facturación.
    const todos = await fetchPaginado<any>((a, b) => db.from('fin_iva_comprobantes').select('id, libro_id, libro, fecha, cuit_hmac, total_c, neto_c, iva_c, credito_computable_c, perc_iva_c, no_gravado_c, exento_c, fact_comprobante_id').order('id').range(a, b))
    const ventas = todos.filter((v: any) => v.libro === 'ventas')
    const porLibro: Record<string, { neto_c: number; iva_c: number; otros_c: number; n: number; vinculadas: number }> = {}
    for (const v of ventas) {
      const t = (porLibro[v.libro_id] ??= { neto_c: 0, iva_c: 0, otros_c: 0, n: 0, vinculadas: 0 })
      t.neto_c += Number(v.neto_c); t.iva_c += Number(v.iva_c); t.otros_c += Number(v.no_gravado_c) + Number(v.exento_c); t.n++
      if (v.fact_comprobante_id) t.vinculadas++
    }
    // Cómo se forma el débito y el crédito de cada libro (mismo criterio que el control de la base).
    const desglose: Record<string, { iva_facturas_c: number; nc_recibidas_c: number; iva_compras_c: number; nc_emitidas_c: number; percepciones_c: number }> = {}
    for (const x of todos) {
      const t = (desglose[x.libro_id] ??= { iva_facturas_c: 0, nc_recibidas_c: 0, iva_compras_c: 0, nc_emitidas_c: 0, percepciones_c: 0 })
      const iva = Number(x.iva_c), comp = Number(x.credito_computable_c ?? 0)
      if (x.libro === 'ventas') { if (iva > 0) t.iva_facturas_c += iva; else t.nc_emitidas_c -= iva }
      else { if (comp > 0) t.iva_compras_c += comp; if (iva < 0) t.nc_recibidas_c -= iva; t.percepciones_c += Number(x.perc_iva_c) }
    }
    // ¿La compra tiene un pago registrado en Mis finanzas? (banco o cheque al mismo CUIT, o el mismo
    // importe en el banco o la tarjeta en fechas cercanas). Sólo informa: no crea gastos ni pareos.
    const pagoDe = await registroDeCompras(db, todos.filter((x: any) => x.libro === 'compras'))
    const registro: Record<string, { registradas_c: number; registradas_n: number; sin_registro_c: number; sin_registro_n: number }> = {}
    for (const x of todos) {
      if (x.libro !== 'compras') continue
      const t = (registro[x.libro_id] ??= { registradas_c: 0, registradas_n: 0, sin_registro_c: 0, sin_registro_n: 0 })
      const comp = Number(x.credito_computable_c ?? 0)
      if (pagoDe.get(x.id)) { t.registradas_c += comp; t.registradas_n++ } else { t.sin_registro_c += comp; t.sin_registro_n++ }
    }
    // Retenciones de IVA sufridas (cargadas en Facturación), por la fecha de la retención. Sólo lectura.
    let retenciones: { id: string; fecha: string; importe_c: number }[] = []
    const ret = await db.from('fact_retenciones').select('id, fecha, importe_c').eq('impuesto', 'iva').is('anulado_at', null).gte('fecha', '2026-01-01').order('fecha').limit(2000)
    if (!ret.error) retenciones = (ret.data ?? []).map((r: any) => ({ id: r.id, fecha: r.fecha, importe_c: Number(r.importe_c) }))
    // Diferencias con Facturación (sólo se informan; no se corrige nada).
    const vinc = ventas.filter((v: any) => v.fact_comprobante_id)
    const fact = new Map<string, any>()
    for (let i = 0; i < vinc.length; i += 200) {
      const { data, error } = await db.from('fact_comprobantes').select('id, tipo, punto_venta, numero, neto_c, iva_c').in('id', vinc.slice(i, i + 200).map((v: any) => v.fact_comprobante_id))
      if (error) return errorBase(error)
      for (const f of data ?? []) fact.set(f.id, f)
    }
    const diferencias = vinc.map((v: any) => ({ v, f: fact.get(v.fact_comprobante_id) }))
      .filter(({ v, f }: any) => f && (Math.abs(Number(v.neto_c)) !== Number(f.neto_c) || Math.abs(Number(v.iva_c)) !== Number(f.iva_c)))
      .map(({ v, f }: any) => ({ libro_id: v.libro_id, comprobante: `${f.tipo === 6 ? 'B' : f.tipo === 1 ? 'A' : f.tipo}-${String(f.punto_venta).padStart(4, '0')}-${String(f.numero).padStart(8, '0')}`,
        libro_neto_c: Math.abs(Number(v.neto_c)), libro_iva_c: Math.abs(Number(v.iva_c)), fact_neto_c: Number(f.neto_c), fact_iva_c: Number(f.iva_c) }))
    // Pagos a ARCA que salieron del banco: se muestran aparte, sin suponer a qué impuesto corresponden.
    const { data: veps, error: ev } = await db.from('fin_movimientos').select('id, fecha, importe_c, categoria, detalle')
      .or('categoria.eq.IMPUESTOS Y CARGAS,categoria.eq.IMPUESTOS A CUENTA').lt('importe_c', 0).gte('fecha', '2026-01-01').order('fecha').limit(1000)
    if (ev) return errorBase(ev)
    let comprobantes: any[] | undefined
    if (periodo && PERIODO.test(periodo)) {
      const vig = (libros.data ?? []).filter((l: any) => l.periodo === periodo).sort((a: any, b: any) => b.secuencia - a.secuencia)[0]
      if (vig) {
        let k: ReturnType<typeof cifrador> | null = null
        try { k = cifrador() } catch { k = null }
        const filas = await fetchPaginado<any>((a, b) => db.from('fin_iva_comprobantes').select('id, libro, n, fecha, tipo, punto_venta, numero, contraparte_cifrada, neto_c, iva_c, credito_computable_c, perc_iva_c, total_c, fact_comprobante_id').eq('libro_id', vig.id).order('libro').order('n').range(a, b))
        comprobantes = filas.map(({ contraparte_cifrada, ...f }: any) => ({ ...f, pago: f.libro === 'compras' ? pagoDe.get(f.id) ?? null : null, contraparte: contraparte_cifrada && k ? k.descifrar(contraparte_cifrada) : null }))
      }
    }
    return responder({ libros: libros.data, conceptos: conceptos.data, declaraciones: declaraciones.data, cancelaciones: cancelaciones.data,
      ventas_por_libro: porLibro, desglose, registro, retenciones, retenciones_disponibles: !ret.error, diferencias_facturacion: diferencias, pagos_arca: veps ?? [], comprobantes })
  } catch (e: any) { return errorBase(e) }
}

/** Para cada compra del libro: 'banco' | 'cheque' | 'tarjeta' si hay un pago registrado que la explique. */
async function registroDeCompras(db: any, compras: any[]): Promise<Map<string, 'banco' | 'cheque' | 'tarjeta'>> {
  const out = new Map<string, 'banco' | 'cheque' | 'tarjeta'>()
  if (!compras.length) return out
  const desde = compras.reduce((a, x) => (x.fecha < a ? x.fecha : a), compras[0].fecha)
  const menos = (f: string, d: number) => new Date(Date.parse(f) - d * 864e5).toISOString().slice(0, 10)
  const [movs, cheques, tarjeta] = await Promise.all([
    fetchPaginado<any>((a, b) => db.from('fin_movimientos').select('fecha, importe_c, cuit_hmac').lt('importe_c', 0).order('id').range(a, b)),
    fetchPaginado<any>((a, b) => db.from('fin_cheques').select('cuit_hmac').eq('sentido', 'emitido').not('cuit_hmac', 'is', null).order('id').range(a, b)),
    fetchPaginado<any>((a, b) => db.from('fin_tarjeta_consumos').select('fecha, ars_c').gte('fecha', menos(desde, 10)).order('id').range(a, b)),
  ])
  const cuitBanco = new Set(movs.filter((m) => m.cuit_hmac).map((m) => m.cuit_hmac))
  const cuitCheque = new Set(cheques.map((c) => c.cuit_hmac))
  const porImporte = (filas: any[], campo: string) => { const m = new Map<number, string[]>(); for (const x of filas) { const v = Math.abs(Number(x[campo])); (m.get(v) ?? m.set(v, []).get(v)!).push(x.fecha) } return m }
  const banco = porImporte(movs, 'importe_c'), tarj = porImporte(tarjeta, 'ars_c')
  const cerca = (fechas: string[] | undefined, f: string, antes: number, despues: number) => (fechas ?? []).some((x) => x >= menos(f, antes) && x <= menos(f, -despues))
  for (const c of compras) {
    const total = Math.abs(Number(c.total_c))
    if (c.cuit_hmac && cuitBanco.has(c.cuit_hmac)) out.set(c.id, 'banco')
    else if (c.cuit_hmac && cuitCheque.has(c.cuit_hmac)) out.set(c.id, 'cheque')
    else if (cerca(banco.get(total), c.fecha, 15, 75)) out.set(c.id, 'banco')
    else if (cerca(tarj.get(total), c.fecha, 5, 5)) out.set(c.id, 'tarjeta')
  }
  return out
}

export async function POST(req: NextRequest) {
  const form = await req.formData().catch(() => null)
  const esDdjj = form?.get('tipo') === 'ddjj'
  const c = await clienteTitular(req, esDdjj ? 'importar_ddjj' : 'importar_libro_iva')
  if ('respuesta' in c) return c.respuesta
  const { db } = c
  let k
  try { k = cifrador() } catch (e) { return responder({ error: e instanceof SinClave ? e.message : 'Clave de cifrado inválida' }, 503) }
  const archivo = form?.get('archivo')
  if (!(archivo instanceof File)) return responder({ error: 'Falta el archivo' }, 400)
  if (archivo.size > 20 * 1024 * 1024) return responder({ error: 'El archivo supera 20 MB' }, 400)
  const bytes = new Uint8Array(await archivo.arrayBuffer())
  const sha = createHash('sha256').update(bytes).digest('hex')
  if (esDdjj) return importarDdjj(db, k, archivo.name, bytes, sha, String(form?.get('texto') ?? ''))

  let lectura
  try {
    const zip = leerZip(bytes)
    const buscar = (re: RegExp) => Array.from(zip.entries()).find(([n]) => re.test(n.toLowerCase()))?.[1]
    const xml = buscar(/\.xml$/), ventas = buscar(/ventas.*\.csv$/), compras = buscar(/compras.*\.csv$/)
    if (!xml || !ventas || !compras) return responder({ error: 'El .zip no es un Libro IVA Digital: faltan el XML o los CSV de ventas y compras' }, 400)
    const latin1 = (b: Uint8Array) => new TextDecoder('latin1').decode(b)
    lectura = leerLibroIva({ xml: new TextDecoder('utf-8').decode(xml), ventas: latin1(ventas), compras: latin1(compras) }, { huella: k.huella, cifrar: k.cifrar })
  } catch (e: any) { return responder({ error: `No se pudo leer el libro: ${String(e?.message ?? e).slice(0, 160)}` }, 400) }
  if (!lectura.control.cuadra) return responder({ error: 'Los comprobantes no suman el débito y el crédito fiscal del libro: no se importó nada' }, 400)

  // Idempotente: si el archivo ya estaba, se reutiliza su importación (y la base devuelve lo guardado).
  let impId: string
  const ins = await db.from('fin_importaciones').insert({ tipo: 'libro_iva', formato: 'zip', sha256: sha, nombre_cifrado: k.cifrar(archivo.name), leidos: lectura.filas.length,
    controles: { periodo: lectura.cabecera.periodo, secuencia: lectura.cabecera.secuencia, cuadra: true } }).select('id').single()
  if (ins.error?.code === '23505') {
    const ya = await db.from('fin_importaciones').select('id').eq('tipo', 'libro_iva').eq('sha256', sha).single()
    if (ya.error) return errorBase(ya.error)
    impId = ya.data.id
  } else if (ins.error) return errorBase(ins.error)
  else {
    impId = ins.data.id
    const ruta = `importaciones/${impId}.bin`
    const subida = await db.storage.from('finanzas-privado').upload(ruta, cifrarBytes(bytes), { contentType: 'application/octet-stream', upsert: false })
    if (!subida.error) await db.from('fin_importaciones').update({ archivo_path: ruta }).eq('id', impId)
  }
  const { data, error } = await db.rpc('fin_iva_libro_guardar', { p_importacion_id: impId, p_libro: lectura.cabecera, p_filas: lectura.filas })
  if (error) { const m = mensaje(error); return m ? responder({ error: m }, 400) : errorBase(error) }
  return responder({ importacion_id: impId, periodo: lectura.cabecera.periodo, secuencia: lectura.cabecera.secuencia, comprobantes: data.comprobantes,
    ventas_vinculadas: data.ventas_vinculadas, diferencias_facturacion: (data.diferencias_facturacion ?? []).length,
    debito_c: lectura.control.debito_c, credito_c: lectura.control.credito_c, repetidos: lectura.control.repetidos })
}

/** Declaración jurada de IVA: idempotente por archivo; una rectificativa se suma como secuencia nueva. */
async function importarDdjj(db: any, k: ReturnType<typeof cifrador>, nombre: string, bytes: Uint8Array, sha: string, texto: string) {
  if (!texto) return responder({ error: 'No llegó el texto del PDF (lo extrae el navegador)' }, 400)
  const l = leerDdjjIva(texto)
  if (!l.cabecera) return responder({ error: 'La declaración no pasó los controles de lectura: no se importó nada', errores: l.errores }, 400)
  const cab = l.cabecera
  let impId: string
  const ins = await db.from('fin_importaciones').insert({ tipo: 'ddjj', formato: 'pdf', sha256: sha, nombre_cifrado: k.cifrar(nombre), leidos: l.conceptos.length,
    controles: { impuesto: cab.impuesto, periodo: cab.periodo, secuencia: cab.secuencia, cuadra: true } }).select('id').single()
  if (ins.error?.code === '23505') {
    const ya = await db.from('fin_importaciones').select('id').eq('tipo', 'ddjj').eq('sha256', sha).single()
    if (ya.error) return errorBase(ya.error)
    impId = ya.data.id
  } else if (ins.error) return errorBase(ins.error)
  else {
    impId = ins.data.id
    const ruta = `importaciones/${impId}.bin`
    const subida = await db.storage.from('finanzas-privado').upload(ruta, cifrarBytes(bytes), { contentType: 'application/octet-stream', upsert: false })
    if (!subida.error) await db.from('fin_importaciones').update({ archivo_path: ruta }).eq('id', impId)
  }
  const { data, error } = await db.rpc('fin_impuesto_declaracion_guardar', { p_importacion_id: impId, p_ddjj: cab, p_conceptos: l.conceptos })
  if (error) { const m = mensaje(error); return m ? responder({ error: m }, 400) : errorBase(error) }
  // Cotejo informativo con el Libro IVA vigente del mismo período (no bloquea: la DDJJ es la real).
  const v = Object.fromEntries(l.conceptos.map((x) => [x.concepto, x.importe_c]))
  const { data: lib } = await db.from('fin_iva_libros').select('debito_fiscal_c, credito_fiscal_c, secuencia').eq('periodo', cab.periodo).order('secuencia', { ascending: false }).limit(1)
  const libro = lib?.[0]
  const coincideLibro = libro ? Number(libro.debito_fiscal_c) === v.debito_fiscal && Number(libro.credito_fiscal_c) === v.credito_fiscal : null
  return responder({ ddjj: true, declaracion_id: data.declaracion_id, ya_cargada: data.ya_cargada, periodo: cab.periodo, secuencia: cab.secuencia, coincide_libro: coincideLibro })
}

// Importa un extracto (PDF o CSV, Galicia o Municipal) o un listado de eCheqs al espacio privado.
// El PDF lo convierte a texto el navegador (pdf.js) y manda ambos: el archivo (para el hash y el
// resguardo cifrado) y el texto. Si el saldo o los totales no cierran, no se guarda nada.
import type { NextRequest } from 'next/server'
import { createHash } from 'node:crypto'
import { clienteTitular, errorBase, responder } from '../_comun'
import { leerGaliciaCsv, leerGaliciaPdfTexto, leerListadoEcheqs, leerMunicipalBee, leerMunicipalPdfTexto, numeroChequeEnDescripcion, type Lectura } from '@/lib/finanzas/lectores'
import { bloqueantes, prepararLote, metricas } from '@/lib/finanzas/importacion'
import { proponerPares, MOTIVOS_PAREABLES, clasificar } from '@/lib/finanzas/clasificador'
import { cifrador, reglasActivas } from '@/lib/finanzas/servidor'
import { fetchPaginado } from '@/lib/fetch-paginado'
import { cifrarBytes, SinClave } from '@/lib/finanzas/cifrado'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

const decodificar = (b: Uint8Array, latin1 = false) => {
  if (latin1) return new TextDecoder('latin1').decode(b)
  const u = new TextDecoder('utf-8').decode(b)
  return u.includes('�') ? new TextDecoder('windows-1252').decode(b) : u
}
const masDias = (iso: string, d: number) => new Date(Date.parse(iso) + d * 864e5).toISOString().slice(0, 10)

export async function POST(req: NextRequest) {
  const c = await clienteTitular(req, 'importar')
  if ('respuesta' in c) return c.respuesta
  const { db } = c
  let k
  try { k = cifrador() } catch (e) { return responder({ error: e instanceof SinClave ? e.message : 'Clave de cifrado inválida' }, 503) }

  const form = await req.formData().catch(() => null)
  const archivo = form?.get('archivo')
  const tipo = String(form?.get('tipo') ?? 'extracto')
  const cuentaId = String(form?.get('cuenta_id') ?? '')
  if (!(archivo instanceof File)) return responder({ error: 'Falta el archivo' }, 400)
  if (archivo.size > 20 * 1024 * 1024) return responder({ error: 'El archivo supera 20 MB' }, 400)
  const bytes = new Uint8Array(await archivo.arrayBuffer())
  const sha = createHash('sha256').update(bytes).digest('hex')
  const esPdf = /\.pdf$/i.test(archivo.name) || archivo.type === 'application/pdf'

  // ---- Listados de eCheqs ----
  if (tipo === 'echeqs_recibidos' || tipo === 'echeqs_emitidos') {
    const l = leerListadoEcheqs(decodificar(bytes))
    if (!l.cheques.length) return responder({ error: 'No se leyó ningún cheque', errores: l.errores }, 400)
    const { data: imp, error: e1 } = await db.from('fin_importaciones').insert({ tipo, formato: 'csv', sha256: sha, nombre_cifrado: k.cifrar(archivo.name), leidos: l.cheques.length }).select('id').single()
    if (e1?.code === '23505') return responder({ duplicado: true, mensaje: 'Este archivo ya estaba importado' })
    if (e1) return errorBase(e1)
    const sentido = tipo === 'echeqs_recibidos' ? 'recibido' : 'emitido'
    const filas = l.cheques.map((ch) => ({ sentido, numero: ch.numero, fecha_pago: ch.fechaPago, importe_c: ch.importe, estado: ch.estado, importacion_id: imp.id,
      contraparte_cifrada: k.cifrar(JSON.stringify({ nombre: ch.contraparte, cuit: ch.cuit })), cuit_hmac: ch.cuit ? k.huella(ch.cuit) : null }))
    const { error: e2 } = await db.from('fin_cheques').upsert(filas, { onConflict: 'sentido,numero' })
    if (e2) return errorBase(e2)
    const cruzados = await cruzarCheques(db, k)
    return responder({ importacion_id: imp.id, cheques: filas.length, cruzados, errores: l.errores })
  }

  // ---- Extractos ----
  const { data: cuenta } = await db.from('fin_cuentas').select('id, banco').eq('id', cuentaId).maybeSingle()
  if (!cuenta) return responder({ error: 'Elegí la cuenta' }, 400)
  const banco = cuenta.banco === 'municipal' ? 'municipal' : 'galicia'
  let lectura: Lectura
  if (esPdf) {
    const texto = String(form?.get('texto') ?? '')
    if (!texto) return responder({ error: 'No llegó el texto del PDF (lo extrae el navegador)' }, 400)
    lectura = banco === 'municipal' ? leerMunicipalPdfTexto(texto) : leerGaliciaPdfTexto(texto)
  } else lectura = banco === 'municipal' ? leerMunicipalBee(decodificar(bytes, true)) : leerGaliciaCsv(decodificar(bytes))
  const malos = bloqueantes(lectura)
  if (!lectura.movimientos.length || malos.length) return responder({ error: 'El archivo no pasó los controles de lectura: no se importó nada', errores: malos.length ? malos : lectura.errores }, 400)

  // El período que declara el resumen manda sobre el primer y último movimiento: así un mes cuyo
  // primer movimiento es el día 6 igual queda cubierto.
  const primero = lectura.movimientos[0].fecha, ultimo = lectura.movimientos[lectura.movimientos.length - 1].fecha
  const per = lectura.control.periodo
  const desde = per && per.desde < primero ? per.desde : primero
  const hasta = per && per.hasta > ultimo ? per.hasta : ultimo
  const ya = await fetchPaginado<{ fecha: string }>((a, b) => db.from('fin_movimientos').select('fecha').eq('cuenta_id', cuenta.id).gte('fecha', desde).lte('fecha', hasta).order('fecha').range(a, b))
  const enBase = Object.entries(ya.reduce<Record<string, number>>((acc, r) => ((acc[r.fecha] = (acc[r.fecha] ?? 0) + 1), acc), {})).map(([fecha, cantidad]) => ({ fecha, cantidad }))
  const reglas = await reglasActivas(db, k)
  const lote = prepararLote(lectura, banco, reglas, k, enBase)

  const { data: imp, error: e1 } = await db.from('fin_importaciones').insert({
    cuenta_id: cuenta.id, tipo: 'extracto', formato: esPdf ? 'pdf' : 'csv', sha256: sha, nombre_cifrado: k.cifrar(archivo.name), desde, hasta,
    leidos: lote.filas.length, dias_distintos: lote.diasDistintos.length,
    controles: { saldo_verificado: lectura.control.okSaldo, n: lectura.control.n, totales_banco: Boolean(lectura.control.totalesDelBanco), acuerdo: lectura.control.acuerdo ? 'leido' : null },
  }).select('id').single()
  if (e1?.code === '23505') return responder({ duplicado: true, mensaje: 'Este archivo ya estaba importado' })
  if (e1) return errorBase(e1)

  // Resguardo del original, CIFRADO, en el bucket privado (Storage nunca ve el texto en claro).
  const ruta = `importaciones/${imp.id}.bin`
  const subida = await db.storage.from('finanzas-privado').upload(ruta, cifrarBytes(bytes), { contentType: 'application/octet-stream', upsert: false })
  if (!subida.error) await db.from('fin_importaciones').update({ archivo_path: ruta }).eq('id', imp.id)

  let nuevos = 0, yaCargados = 0, conflictos = 0
  for (let i = 0; i < lote.filas.length; i += 500) {
    const { data, error } = await db.rpc('fin_movimientos_guardar', { p_importacion_id: imp.id, p_filas: lote.filas.slice(i, i + 500) })
    if (error) return errorBase(error)
    nuevos += data.nuevos; yaCargados += data.ya_cargados; conflictos += data.conflictos.length
  }
  const pares = await parearCuentas(db, masDias(desde, -5), masDias(hasta, 5))
  const cruzados = await cruzarCheques(db, k)
  return responder({
    importacion_id: imp.id, leidos: lote.filas.length, nuevos, ya_cargados: yaCargados, conflictos, dias_distintos: lote.diasDistintos,
    pares, cruzados, resumen: lote.resumen, metricas: metricas(lote.filas, lectura.control.okSaldo), avisos: lectura.errores.filter((e) => !malos.includes(e)),
  })
}

/** Pareo automático de traspasos entre cuentas propias en una ventana de fechas. */
async function parearCuentas(db: import('@supabase/supabase-js').SupabaseClient, desde: string, hasta: string) {
  const data = await fetchPaginado<any>((a, b) => db.from('fin_movimientos').select('id, cuenta_id, fecha, importe_c, tratamiento, motivo_bandeja, par_id')
    .is('par_id', null).gte('fecha', desde).lte('fecha', hasta)
    .or(`tratamiento.eq.traspaso_propio,motivo_bandeja.in.(${Array.from(MOTIVOS_PAREABLES).join(',')})`).order('id').range(a, b))
  const pares = proponerPares((data ?? []).map((m: any) => ({ id: m.id, cuentaId: m.cuenta_id, fecha: m.fecha, importe: Number(m.importe_c), tratamiento: m.tratamiento ?? 'bandeja', motivoBandeja: m.motivo_bandeja, parId: m.par_id })))
  let hechos = 0
  for (const [a, b] of pares) { const { error } = await db.rpc('fin_parear', { p_a: a, p_b: b, p_origen: 'pareo' }); if (!error) hechos++ }
  return hechos
}

/** Cruce de eCheqs: depósito sin librador ↔ listado de recibidos; débito de cheque ↔ listado de emitidos. */
async function cruzarCheques(db: import('@supabase/supabase-js').SupabaseClient, k: ReturnType<typeof cifrador>) {
  const pend = await fetchPaginado<any>((a, b) => db.from('fin_movimientos').select('id, fecha, importe_c, descripcion_cifrada, motivo_bandeja')
    .eq('estado', 'bandeja').in('motivo_bandeja', ['echeq_sin_librador', 'cheque_sin_beneficiario']).order('id').range(a, b))
  if (!pend?.length) return 0
  const cheques = await fetchPaginado<any>((a, b) => db.from('fin_cheques').select('id, sentido, numero, importe_c, contraparte_cifrada, movimiento_id').is('movimiento_id', null).order('id').range(a, b))
  const porNumero = new Map((cheques ?? []).map((ch: any) => [`${ch.sentido}|${ch.numero}`, ch]))
  const reglas = await reglasActivas(db, k)
  let n = 0
  for (const m of pend as any[]) {
    const desc = k.descifrar(m.descripcion_cifrada)
    const num = numeroChequeEnDescripcion(desc)
    const sentido = m.motivo_bandeja === 'echeq_sin_librador' ? 'recibido' : 'emitido'
    const ch: any = num ? porNumero.get(`${sentido}|${num}`) : null
    if (!ch || Number(ch.importe_c) !== Math.abs(Number(m.importe_c))) continue
    const quien = JSON.parse(k.descifrar(ch.contraparte_cifrada)) as { nombre: string; cuit: string | null }
    let upd: Record<string, unknown>
    if (sentido === 'recibido') {
      // El librador se clasifica con las mismas reglas de cobro (por CUIT o por nombre).
      const r = clasificar({ fecha: m.fecha, importe: Number(m.importe_c), descripcion: `ECHEQ | ${quien.nombre}${quien.cuit ? ' | ' + quien.cuit : ''}` }, reglas, 'galicia')
      if (r.estado !== 'clasificado') continue
      upd = { categoria: r.categoria, detalle: r.detalle, tratamiento: r.tratamiento, regla_id: r.reglaId }
    } else upd = { categoria: 'PROVEEDORES', detalle: quien.nombre || 'Beneficiario sin nombre', tratamiento: 'operativo' }
    const { error } = await db.from('fin_movimientos').update({ ...upd, estado: 'clasificado', origen: 'cruce_echeq', motivo_bandeja: null, motivo_cambio: 'cruce con el listado de cheques' }).eq('id', m.id)
    if (!error) { await db.from('fin_cheques').update({ movimiento_id: m.id }).eq('id', ch.id); n++ }
  }
  return n
}

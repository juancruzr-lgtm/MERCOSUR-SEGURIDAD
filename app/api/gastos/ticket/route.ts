/**
 * /api/gastos/ticket — foto del ticket de un gasto de supervisor.
 *
 *   POST multipart { clientId, foto } → sube la foto al bucket privado y la IA
 *        propone fecha, monto, tipo, litros y comercio. NO registra el gasto:
 *        el supervisor revisa y confirma con la RPC gasto_supervisor_registrar.
 *   GET  ?gasto=<id> → enlace firmado de 60 s (el propio supervisor o
 *        Gerencia/Administración).
 *
 * Quién puede lo decide la base con la identidad de quien llama
 * (gasto_supervisor_destino_ticket / gasto_supervisor_ver_ticket); esta ruta
 * sólo sube o firma con la clave de servicio lo que la base ya autorizó.
 * Si la IA falla, la foto igual queda subida y el gasto se completa a mano.
 */
import { NextRequest, NextResponse } from 'next/server'
import { SIN_CACHE, clientesDelPedido } from '@/app/api/documentacion/_clientes'
import { firmaImagenValida } from '@/app/api/_lib/validar-foto'
import { GeminiVision, MODELO_GEMINI_DEFECTO } from '@/lib/ia/gemini'
import { ErrorProveedor } from '@/lib/ia/proveedor'
import { PROMPT_TICKET, SCHEMA_TICKET, interpretarTicket, type LecturaTicket } from '@/lib/gastos-ticket-lectura'
import { fechaArgentina } from '@/lib/periodo-argentina'

export const runtime = 'nodejs'
export const maxDuration = 45
export const fetchCache = 'force-no-store'
export const dynamic = 'force-dynamic'

const MAX_BYTES = 6 * 1024 * 1024
const MIME_PERMITIDOS = new Set(['image/jpeg', 'image/png', 'image/webp'])
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MODELOS: [string, number][] = [[MODELO_GEMINI_DEFECTO, 15_000], ['gemini-3.5-flash-lite', 12_000], ['gemini-2.5-flash', 10_000]]
const responder = (cuerpo: unknown, status = 200) => NextResponse.json(cuerpo, { status, headers: SIN_CACHE })

export async function POST(req: NextRequest) {
  const c = await clientesDelPedido(req)
  if ('error' in c) return responder({ error: c.error }, c.status)

  let form: FormData
  try { form = await req.formData() } catch { return responder({ error: 'Se espera multipart/form-data' }, 400) }
  const clientId = form.get('clientId')
  const foto = form.get('foto')
  if (typeof clientId !== 'string' || !UUID_RE.test(clientId)) return responder({ error: 'Gasto inválido' }, 400)
  if (!(foto instanceof Blob) || foto.size <= 0) return responder({ error: 'Foto requerida' }, 400)
  if (foto.size > MAX_BYTES) return responder({ error: 'La foto supera el límite de 6 MB' }, 413)
  if (!MIME_PERMITIDOS.has(foto.type)) return responder({ error: 'Formato de imagen no permitido' }, 415)

  const destino = await c.usuario.rpc('gasto_supervisor_destino_ticket', { p_client_id: clientId })
  if (destino.error || !destino.data) {
    return responder({ error: destino.error?.message ?? 'No autorizado' }, destino.error?.code === '42501' ? 403 : 409)
  }
  const { bucket, storage_path: storagePath } = destino.data as { bucket: string; storage_path: string }

  const bytes = Buffer.from(await foto.arrayBuffer())
  if (!firmaImagenValida(bytes, foto.type)) return responder({ error: 'El archivo no es una imagen válida' }, 415)

  const subida = await c.admin.storage.from(bucket).upload(storagePath, bytes, { upsert: true, contentType: foto.type, cacheControl: '0' })
  if (subida.error) return responder({ error: subida.error.message }, 500)

  // Lectura con IA: ayuda, no requisito.
  let lectura: LecturaTicket | null = null
  let avisoIA: string | null = null
  try {
    const ia = new GeminiVision()
    let ultimo: unknown = null
    for (const [modelo, timeoutMs] of MODELOS) {
      try {
        const r = await ia.analizar({ imagen: { bytes, mime: foto.type }, prompt: PROMPT_TICKET, schema: SCHEMA_TICKET, modelo, timeoutMs })
        lectura = interpretarTicket(r.json, fechaArgentina())
        ultimo = null
        break
      } catch (e) {
        ultimo = e
        if (!(e instanceof ErrorProveedor) || e.clase !== 'transitorio') break
      }
    }
    if (ultimo) throw ultimo
    if (!lectura || !lectura.es_ticket) avisoIA = 'No se pudo leer el ticket: completá los datos a mano.'
  } catch (e) {
    avisoIA = 'La lectura automática no está disponible: completá los datos a mano.'
    if (e instanceof ErrorProveedor) console.warn('[gastos/ticket] IA:', e.message.slice(0, 200))
  }

  return responder({ comprobante_path: storagePath, lectura, aviso: avisoIA })
}

export async function GET(req: NextRequest) {
  const c = await clientesDelPedido(req)
  if ('error' in c) return responder({ error: c.error }, c.status)
  const gastoId = req.nextUrl.searchParams.get('gasto') ?? ''
  if (!UUID_RE.test(gastoId)) return responder({ error: 'Gasto inválido' }, 400)

  const ver = await c.usuario.rpc('gasto_supervisor_ver_ticket', { p_id: gastoId })
  if (ver.error) return responder({ error: ver.error.message }, ver.error.code === '42501' ? 403 : 500)
  if (!ver.data) return responder({ error: 'El gasto no tiene foto' }, 404)
  const { bucket, storage_path: storagePath } = ver.data as { bucket: string; storage_path: string }
  const firma = await c.admin.storage.from(bucket).createSignedUrl(storagePath, 60)
  if (firma.error || !firma.data?.signedUrl) return responder({ error: firma.error?.message ?? 'No se pudo abrir la foto' }, 500)
  return responder({ url: firma.data.signedUrl })
}

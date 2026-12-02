/**
 * /api/cron/documentacion-alertas — alertas diarias de documentación del legajo.
 *
 * La dispara pg_cron (Bearer push_cron_secret, mismo secreto que el resto de
 * los crons; tarea 'documentacion-alertas', migración 20270105140000).
 *
 * Con el interruptor apagado no hace nada. Prendido:
 *   1. REGISTRA las alertas nuevas (vencidos, por vencer, solicitados, «para
 *      confirmar» y, si se pidió, faltantes) sin duplicar. Se ven en la app.
 *   2. Si «avisar a la persona» está prendido, manda UN push por persona con
 *      los documentos que tiene para confirmar y todavía no se le avisaron por
 *      push (mecanismo existente: web push + notificaciones_enviadas, una fila
 *      por documento, así nunca se repite). Sólo personas activas.
 * No manda WhatsApp ni mails. No cambia ningún documento.
 */

import { createClient } from '@supabase/supabase-js'
import { NextRequest, NextResponse } from 'next/server'
import { sendWebPush, type PushSubscriptionRow } from '../../_lib/web-push'
import { cuerpoParaConfirmar } from '@/lib/documentacion-avisos'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const fetchCache = 'force-no-store'
export const maxDuration = 60

const TITULO = 'Mercosur · Tu documentación'

function autorizado(req: NextRequest): { ok: boolean; status?: number; error?: string } {
  const secretos = [process.env.push_cron_secret, process.env.CRON_SECRET].filter(Boolean) as string[]
  if (secretos.length === 0) return { ok: false, status: 500, error: 'Falta push_cron_secret' }
  const header = req.headers.get('authorization') || ''
  return secretos.some(s => header === `Bearer ${s}`) ? { ok: true } : { ok: false, status: 401, error: 'Cron no autorizado' }
}

export async function GET(req: NextRequest) {
  const a = autorizado(req)
  if (!a.ok) return NextResponse.json({ error: a.error }, { status: a.status })
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const clave = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !clave) return NextResponse.json({ error: 'Configuración incompleta' }, { status: 500 })

  const admin = createClient(url, clave, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: (u, i) => fetch(u, { ...i, cache: 'no-store' }) },
  })
  const { data, error } = await admin.rpc('documentacion_alertas_generar')
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  const gen = (data ?? {}) as { activo?: boolean }
  if (!gen.activo) return NextResponse.json(data)

  // ── Push de «para confirmar» ──────────────────────────────────────────────
  const cfg = await admin.from('documentacion_alertas_config').select('avisar_persona').eq('id', 1).maybeSingle()
  if (cfg.error || !(cfg.data as { avisar_persona?: boolean } | null)?.avisar_persona) {
    return NextResponse.json({ ...gen, push: { enviado: false, motivo: 'avisar_persona apagado' } })
  }
  const alertas = await admin.from('documentacion_alertas')
    .select('empleado_id, documento_id, tipo, documentacion_tipos(nombre), documentacion_documentos(estado, anulado_at, reemplazado_at), usuarios(estado)')
    .eq('motivo', 'para_confirmar').range(0, 4999)
  if (alertas.error) return NextResponse.json({ ...gen, push: { error: alertas.error.message } }, { status: 500 })
  const pendientes = ((alertas.data ?? []) as any[]).filter(x =>
    x.documentacion_documentos?.estado === 'pendiente_aceptacion' && !x.documentacion_documentos?.anulado_at
    && !x.documentacion_documentos?.reemplazado_at && x.usuarios?.estado === 'activo')
  const ids = Array.from(new Set(pendientes.map(x => String(x.empleado_id))))
  const resumen = { personas: ids.length, enviadas: 0, sinSuscripcion: 0, yaAvisadas: 0, fallidas: 0 }
  if (ids.length === 0) return NextResponse.json({ ...gen, push: resumen })

  const [subsR, previosR] = await Promise.all([
    admin.from('push_subscriptions').select('id, usuario_id, endpoint, p256dh, auth').eq('activo', true).in('usuario_id', ids),
    admin.from('notificaciones_enviadas').select('tipo').like('tipo', 'documentacion_para_confirmar:%').in('usuario_id', ids),
  ])
  if (subsR.error || previosR.error) return NextResponse.json({ ...gen, push: { error: (subsR.error ?? previosR.error)!.message } }, { status: 500 })
  const yaPush = new Set(((previosR.data ?? []) as Array<{ tipo: string }>).map(p => p.tipo))
  const subs = (subsR.data ?? []) as PushSubscriptionRow[]

  for (const id of ids) {
    const docs = pendientes.filter(x => String(x.empleado_id) === id && !yaPush.has(`documentacion_para_confirmar:${x.documento_id}`))
    if (docs.length === 0) { resumen.yaAvisadas++; continue }
    const suyas = subs.filter(s => s.usuario_id === id)
    if (suyas.length === 0) { resumen.sinSuscripcion++; continue }
    const cuerpo = cuerpoParaConfirmar(docs.map(x => x.documentacion_tipos?.nombre ?? x.tipo))
    let entregado = false
    for (const s of suyas) {
      try {
        const r = await sendWebPush(s, { title: TITULO, body: cuerpo, url: `/guardias/${id}?seccion=documentacion`, tag: 'documentacion_para_confirmar' })
        if (r.status === 404 || r.status === 410) await admin.from('push_subscriptions').update({ activo: false }).eq('id', s.id)
        else entregado = true
      } catch (err) {
        console.error('[documentacion-alertas] suscripción', s.id, err instanceof Error ? err.message : err)
      }
    }
    if (!entregado) { resumen.fallidas++; continue }
    // Se registra DESPUÉS de entregar: si no llegó, la próxima corrida reintenta.
    await admin.from('notificaciones_enviadas').insert(docs.map(x => ({
      usuario_id: id, turno_id: null, objetivo_id: null,
      tipo: `documentacion_para_confirmar:${x.documento_id}`, titulo: TITULO, mensaje: cuerpo,
    })))
    resumen.enviadas++
  }
  return NextResponse.json({ ...gen, push: resumen })
}

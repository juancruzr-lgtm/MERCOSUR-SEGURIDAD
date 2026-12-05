// Reglas de clasificación (condición cifrada). GET lista descifrada; POST crea; PATCH activa/desactiva o cambia prioridad.
import type { NextRequest } from 'next/server'
import { clienteTitular, errorBase, responder } from '../_comun'
import { cifrador, reglasActivas } from '@/lib/finanzas/servidor'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const c = await clienteTitular(req, 'ver_reglas')
  if ('respuesta' in c) return c.respuesta
  try { return responder({ reglas: await reglasActivas(c.db) }) } catch (e: any) { return errorBase(e) }
}

export async function POST(req: NextRequest) {
  const c = await clienteTitular(req, 'crear_regla')
  if ('respuesta' in c) return c.respuesta
  const b = await req.json().catch(() => null) as any
  if (!b?.condicion || !b.categoria || !b.tratamiento || typeof b.prioridad !== 'number') return responder({ error: 'Faltan datos de la regla' }, 400)
  try { for (const v of [b.condicion.re, b.condicion.tipos, b.condicion.comercio].filter(Boolean)) new RegExp(v) } catch { return responder({ error: 'Expresión inválida' }, 400) }
  const k = cifrador()
  const { data, error } = await c.db.from('fin_reglas').insert({
    prioridad: b.prioridad, banco: b.banco ?? 'todos', tipo: b.tipo ?? 'texto', condicion_cifrada: k.cifrar(JSON.stringify(b.condicion)),
    condicion_hmac: b.condicion.cuit ? k.huella(b.condicion.cuit) : null, signo: b.signo ?? null, categoria: b.categoria, detalle: b.detalle ?? null,
    tratamiento: b.tratamiento, a_bandeja: Boolean(b.a_bandeja), motivo_bandeja: b.motivo_bandeja ?? null, origen: 'manual',
  }).select('id').single()
  if (error) return errorBase(error)
  return responder(data)
}

export async function PATCH(req: NextRequest) {
  const c = await clienteTitular(req, 'editar_regla')
  if ('respuesta' in c) return c.respuesta
  const b = await req.json().catch(() => null) as { id?: string; activa?: boolean; prioridad?: number } | null
  if (!b?.id) return responder({ error: 'Falta la regla' }, 400)
  const cambios: Record<string, unknown> = {}
  if (typeof b.activa === 'boolean') cambios.activa = b.activa
  if (typeof b.prioridad === 'number') cambios.prioridad = b.prioridad
  const { error } = await c.db.from('fin_reglas').update(cambios).eq('id', b.id)
  if (error) return errorBase(error)
  return responder({ ok: true })
}

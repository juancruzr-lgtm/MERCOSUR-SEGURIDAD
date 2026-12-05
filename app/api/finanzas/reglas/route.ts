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

const TIPOS = new Set(['texto', 'cuit', 'codigo', 'comercio', 'nombre'])
const tipoDe = (c: any) => (c.cuit ? 'cuit' : c.codigo ? 'codigo' : c.comercio ? 'comercio' : c.nombre ? 'nombre' : 'texto')

/** POST: una regla, o { reglas: [...] } (hasta 500) para restaurar un juego de reglas (origen «f0» = análisis previo). */
export async function POST(req: NextRequest) {
  const c = await clienteTitular(req, 'crear_regla')
  if ('respuesta' in c) return c.respuesta
  const b = await req.json().catch(() => null) as any
  const lista: any[] = Array.isArray(b?.reglas) ? b.reglas : b ? [b] : []
  if (!lista.length || lista.length > 500) return responder({ error: 'Faltan datos de la regla' }, 400)
  for (const r of lista) {
    if (!r?.condicion || typeof r.condicion !== 'object' || !r.categoria || !r.tratamiento || typeof r.prioridad !== 'number') return responder({ error: 'Faltan datos de la regla' }, 400)
    try { for (const v of [r.condicion.re, r.condicion.tipos, r.condicion.comercio].filter(Boolean)) new RegExp(v) } catch { return responder({ error: 'Expresión inválida' }, 400) }
  }
  const k = cifrador()
  const filas = lista.map((r) => ({
    prioridad: r.prioridad, banco: r.banco ?? 'todos', tipo: TIPOS.has(r.tipo) ? r.tipo : tipoDe(r.condicion), condicion_cifrada: k.cifrar(JSON.stringify(r.condicion)),
    condicion_hmac: r.condicion.cuit ? k.huella(r.condicion.cuit) : null, signo: r.signo ?? null, categoria: r.categoria, detalle: r.detalle ?? null,
    tratamiento: r.tratamiento, a_bandeja: Boolean(r.a_bandeja ?? r.aBandeja), motivo_bandeja: r.motivo_bandeja ?? r.motivoBandeja ?? null, origen: r.origen === 'f0' ? 'f0' : 'manual',
  }))
  const { data, error } = await c.db.from('fin_reglas').insert(filas).select('id')
  if (error) return errorBase(error)
  return responder(Array.isArray(b?.reglas) ? { creadas: data?.length ?? 0 } : data?.[0])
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

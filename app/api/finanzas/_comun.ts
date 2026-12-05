/**
 * Rutas de Finanzas (espacio privado del titular).
 * - SIEMPRE con la sesión de quien llama (RLS + fin_puede_actual); nunca con service_role:
 *   sin auth.uid() el control no puede decidir.
 * - Quien no es titular recibe 404 (no se revela que la sección existe) y el intento queda
 *   registrado en fin_accesos.
 * - Sin caché en ningún nivel (Next, navegador, service worker: ver public/sw.js).
 * - Nada de importes, descripciones ni CUIT en logs.
 */
import { NextResponse, type NextRequest } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { getBearerToken } from '@/app/api/_lib/employee-auth'
import { clienteDelUsuario } from '@/app/api/_lib/cliente-usuario'

export const SIN_CACHE = { 'Cache-Control': 'private, no-store, max-age=0', 'X-Robots-Tag': 'noindex', Vary: 'Authorization' }

export function responder(cuerpo: unknown, status = 200) {
  return NextResponse.json(cuerpo, { status, headers: SIN_CACHE })
}
export const noEncontrado = () => responder({ error: 'No encontrado' }, 404)

/** Cliente del titular, o la respuesta 404/401. Registra el acceso (permitido o no). */
export async function clienteTitular(req: NextRequest, accion: string, objeto?: string): Promise<{ db: SupabaseClient } | { respuesta: NextResponse }> {
  const token = getBearerToken(req)
  if (!token) return { respuesta: noEncontrado() }
  const db = clienteDelUsuario(token)
  if (!db) return { respuesta: responder({ error: 'Configuración incompleta' }, 500) }
  const { data: ok, error } = await db.rpc('fin_registrar_acceso', { p_accion: accion, p_objeto: objeto ?? null })
  if (error || ok !== true) return { respuesta: noEncontrado() }
  return { db }
}

/** Errores de la base sin filtrar datos: «no encontrado» → 404; el resto, mensaje genérico. */
export function errorBase(error: { code?: string; message?: string } | null | undefined) {
  if (error?.code === 'P0002') return noEncontrado()
  console.error('[finanzas] error de base', error?.code ?? 'sin código') // sólo el código, nunca datos
  return responder({ error: 'No se pudo completar la operación' }, 400)
}

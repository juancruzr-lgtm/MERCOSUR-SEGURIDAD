/**
 * Servidor de la evaluación integral: acceso y contexto compartido por las rutas.
 *
 * El ROL se lo pregunta a la base con la sesión del usuario
 * (`eval_integral_rol_actual()`, incluye delegaciones de Gerencia). Si la
 * migración todavía no está aplicada, usa el espejo por puesto de
 * lib/evaluacion-integral/acceso.ts.
 */
import { NextRequest, NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createHash } from 'node:crypto'
import { getBearerToken, getSupabaseAdmin, resolverPerfil, type PerfilAcceso } from '@/app/api/_lib/employee-auth'
import { clienteDelUsuario } from '@/app/api/_lib/cliente-usuario'
import { rolEvaluacionIntegral, type RolEvaluacion } from '@/lib/evaluacion-integral/acceso'
import { cargarDatosMotor, type DatosMotor } from '@/lib/evaluacion-integral/motor'

export type Acceso = { admin: SupabaseClient; perfil: PerfilAcceso; rol: RolEvaluacion | null }

export async function acceso(req: NextRequest): Promise<Acceso | { respuesta: NextResponse }> {
  const a = getSupabaseAdmin()
  if ('error' in a) return { respuesta: NextResponse.json({ error: a.error }, { status: 500 }) }
  const admin = a.client
  const r = await resolverPerfil(req, admin)
  if ('respuesta' in r) return r
  let rol: RolEvaluacion | null = rolEvaluacionIntegral(r.perfil)
  const token = getBearerToken(req)
  const cli = token ? clienteDelUsuario(token) : null
  if (cli) {
    const { data, error } = await cli.rpc('eval_integral_rol_actual')
    if (!error) rol = (data as RolEvaluacion | null) ?? null
  }
  return { admin, perfil: r.perfil, rol }
}

/** Autorización de cron (mismo secreto que el resto). */
export function esCron(req: NextRequest): boolean {
  const secretos = [process.env.push_cron_secret, process.env.CRON_SECRET].filter(Boolean) as string[]
  const header = req.headers.get('authorization') || ''
  return secretos.length > 0 && secretos.some(s => header === `Bearer ${s}`)
}

/** Semilla del sorteo de controles: secreta, nunca sale del servidor. */
export function semillaControles(): string {
  const base = process.env.EVAL_INTEGRAL_SEMILLA || process.env.SUPABASE_SERVICE_ROLE_KEY || 'mercosur'
  return createHash('sha256').update(`controles|${base}`).digest('hex').slice(0, 24)
}

export function hoyArgentina(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date())
}

export interface Contexto {
  datos: DatosMotor
  vigiladores: Array<{ id: string; nombre: string }>
  objetivos: Array<{ id: string; nombre: string; zona_id: string | null }>
  supervisorDeObjetivo: (objetivoId: string) => { id: string; nombre: string } | null
  zonasDeSupervisor: (supervisorId: string) => Set<string>
  zonaDeObjetivo: (objetivoId: string) => string | null
}

function nombreDe(u: { nombre?: string | null; apellido?: string | null }): string {
  return `${u.apellido || ''}, ${u.nombre || ''}`.replace(/^, |, $/g, '').trim() || 'Sin nombre'
}

export async function cargarContexto(admin: SupabaseClient, fechaIso: string): Promise<Contexto> {
  const periodo = fechaIso.slice(0, 7)
  const [datos, us, obs, sz] = await Promise.all([
    cargarDatosMotor(admin, { periodo, fechaIso }),
    admin.from('usuarios').select('id, nombre, apellido, rol, puesto_organizacional, estado, es_prueba').eq('estado', 'activo').range(0, 4999),
    admin.from('objetivos').select('id, nombre, zona_id, estado, es_prueba').range(0, 4999),
    admin.from('supervisor_zonas').select('supervisor_id, zona_id').range(0, 4999),
  ])
  if (us.error) throw new Error(us.error.message)
  if (obs.error) throw new Error(obs.error.message)
  const usuarios = (us.data || []) as Array<{ id: string; nombre: string; apellido: string; rol: string | null; puesto_organizacional: string | null; es_prueba: boolean | null }>
  const nombres: Record<string, string> = {}
  for (const u of usuarios) nombres[u.id] = nombreDe(u)
  const vigiladores = usuarios
    .filter(u => !u.es_prueba && (u.puesto_organizacional === 'vigilador' || (!u.puesto_organizacional && String(u.rol || '').toLowerCase() === 'guardia')))
    .map(u => ({ id: u.id, nombre: nombres[u.id] }))
    .sort((a, b) => a.nombre.localeCompare(b.nombre))
  const objetivos = ((obs.data || []) as Array<{ id: string; nombre: string; zona_id: string | null; estado: string | null; es_prueba: boolean | null }>)
    .filter(o => !o.es_prueba && (o.estado || 'activo') === 'activo')
    .map(o => ({ id: o.id, nombre: o.nombre, zona_id: o.zona_id }))
  const zonaObj: Record<string, string | null> = {}
  for (const o of objetivos) zonaObj[o.id] = o.zona_id
  const supPorZona: Record<string, string[]> = {}
  const zonasPorSup: Record<string, Set<string>> = {}
  for (const r of (sz.data || []) as Array<{ supervisor_id: string; zona_id: string }>) {
    if (!nombres[r.supervisor_id]) continue // inactivo
    ;(supPorZona[r.zona_id] = supPorZona[r.zona_id] || []).push(r.supervisor_id)
    ;(zonasPorSup[r.supervisor_id] = zonasPorSup[r.supervisor_id] || new Set()).add(r.zona_id)
  }
  return {
    datos,
    vigiladores,
    objetivos,
    supervisorDeObjetivo: (id: string) => {
      const z = zonaObj[id]
      const s = z ? (supPorZona[z] || []).slice().sort()[0] : null
      return s ? { id: s, nombre: nombres[s] } : null
    },
    zonasDeSupervisor: (id: string) => zonasPorSup[id] || new Set<string>(),
    zonaDeObjetivo: (id: string) => zonaObj[id] ?? null,
  }
}

/** Turnos de un rango que generan obligación (los reemplazados/anulados/cancelados no). */
export async function turnosDelRango(admin: SupabaseClient, desde: string, hasta: string) {
  const filas: Array<{ id: string; guardia_id: string | null; objetivo_id: string; puesto_id: string | null; fecha: string; hora_inicio: string | null; hora_fin: string | null; estado: string | null }> = []
  for (let a = 0; a < 100_000; a += 1000) {
    const { data, error } = await admin.from('turnos')
      .select('id, guardia_id, objetivo_id, puesto_id, fecha, hora_inicio, hora_fin, estado')
      .gte('fecha', desde).lte('fecha', hasta)
      .not('estado', 'in', '(reemplazado,anulado,cancelado)')
      .order('id').range(a, a + 999)
    if (error) throw new Error(error.message)
    filas.push(...((data || []) as typeof filas))
    if (!data || data.length < 1000) break
  }
  return filas
}

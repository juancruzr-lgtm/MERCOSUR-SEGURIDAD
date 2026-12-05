// Acceso a datos de gastos de supervisores desde el navegador.
// Quién puede qué lo decide la base (RPC con auth.uid()); acá sólo se llama.

import { supabase } from '@/lib/supabase'
import type { LecturaTicket } from '@/lib/gastos-ticket-lectura'

export type GastoSupervisor = {
  id: string
  supervisor_id: string
  fecha: string
  monto: number
  categoria: string
  litros: number | null
  comercio: string | null
  descripcion: string | null
  origen: 'planilla' | 'app'
  comprobante_path: string | null
  ticket_fisico: 'no_aplica' | 'pendiente' | 'recibido'
  estado: 'registrado' | 'anulado'
  anulado_motivo: string | null
  created_at: string
  cargado_lat: number | null
}

const COLUMNAS = 'id, supervisor_id, fecha, monto, categoria, litros, comercio, descripcion, origen, comprobante_path, ticket_fisico, estado, anulado_motivo, created_at, cargado_lat'

async function token(): Promise<string | null> {
  const { data } = await supabase.auth.getSession()
  return data.session?.access_token ?? null
}

const normalizar = (x: any): GastoSupervisor => ({
  ...x, monto: Number(x.monto), litros: x.litros == null ? null : Number(x.litros),
  cargado_lat: x.cargado_lat == null ? null : Number(x.cargado_lat),
})

/** Gastos propios desde una fecha (la RLS sólo devuelve los del que llama, o todos a Gerencia). */
export async function cargarMisGastos(supervisorId: string, desde: string): Promise<{ data: GastoSupervisor[]; error: string | null }> {
  const { data, error } = await supabase.from('gastos_supervisores').select(COLUMNAS)
    .eq('supervisor_id', supervisorId).gte('fecha', desde)
    .order('fecha', { ascending: false }).order('created_at', { ascending: false })
  return { data: (data ?? []).map(normalizar), error: error?.message ?? null }
}

/** Sube la foto del ticket y devuelve lo que leyó la IA (si pudo). */
export async function subirTicket(clientId: string, foto: Blob): Promise<{
  comprobante_path: string | null; lectura: LecturaTicket | null; aviso: string | null; error: string | null
}> {
  const t = await token()
  if (!t) return { comprobante_path: null, lectura: null, aviso: null, error: 'Sesión vencida: volvé a ingresar.' }
  const form = new FormData()
  form.append('clientId', clientId)
  form.append('foto', foto, 'ticket.jpg')
  try {
    const r = await fetch('/api/gastos/ticket', { method: 'POST', headers: { Authorization: `Bearer ${t}` }, body: form })
    const d = await r.json().catch(() => null)
    if (!r.ok) return { comprobante_path: null, lectura: null, aviso: null, error: d?.error ?? `No se pudo subir (${r.status})` }
    return { comprobante_path: d?.comprobante_path ?? null, lectura: d?.lectura ?? null, aviso: d?.aviso ?? null, error: null }
  } catch {
    return { comprobante_path: null, lectura: null, aviso: null, error: 'Sin conexión: probá de nuevo cuando vuelva la señal.' }
  }
}

export type NuevoGasto = {
  clientId: string
  fecha: string
  monto: number
  categoria: string
  litros: number | null
  comercio: string | null
  descripcion: string | null
  comprobantePath: string | null
  ubicacion: { lat: number; lng: number; precision: number | null } | null
}

export async function registrarGasto(g: NuevoGasto): Promise<{ id: string | null; error: string | null }> {
  const { data, error } = await supabase.rpc('gasto_supervisor_registrar', {
    p_client_id: g.clientId, p_fecha: g.fecha, p_monto: g.monto, p_categoria: g.categoria,
    p_litros: g.litros, p_comercio: g.comercio, p_descripcion: g.descripcion, p_comprobante_path: g.comprobantePath,
    p_lat: g.ubicacion?.lat ?? null, p_lng: g.ubicacion?.lng ?? null,
    p_precision_m: g.ubicacion?.precision == null ? null : Math.round(g.ubicacion.precision),
  })
  if (error) return { id: null, error: error.message }
  return { id: (data as { id?: string } | null)?.id ?? null, error: null }
}

export async function anularGasto(id: string, motivo: string): Promise<{ error: string | null }> {
  const { error } = await supabase.rpc('gasto_supervisor_anular', { p_id: id, p_motivo: motivo })
  return { error: error?.message ?? null }
}

export async function marcarTicketsRecibidos(ids: string[]): Promise<{ n: number; error: string | null }> {
  const { data, error } = await supabase.rpc('gastos_supervisor_ticket_recibido', { p_ids: ids })
  return { n: Number(data ?? 0), error: error?.message ?? null }
}

export async function urlTicket(gastoId: string): Promise<{ url: string | null; error: string | null }> {
  const t = await token()
  if (!t) return { url: null, error: 'Sesión vencida' }
  try {
    const r = await fetch(`/api/gastos/ticket?gasto=${encodeURIComponent(gastoId)}`, { headers: { Authorization: `Bearer ${t}` } })
    const d = await r.json().catch(() => null)
    if (!r.ok) return { url: null, error: d?.error ?? 'No se pudo abrir la foto' }
    return { url: d?.url ?? null, error: null }
  } catch {
    return { url: null, error: 'Sin conexión' }
  }
}

/** Ubicación del celular en el momento de cargar. Opcional: si no hay permiso o señal, null. */
export function ubicacionActual(timeoutMs = 8000): Promise<{ lat: number; lng: number; precision: number | null } | null> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) return Promise.resolve(null)
  return new Promise(resolve => {
    let listo = false
    const fin = (v: { lat: number; lng: number; precision: number | null } | null) => { if (!listo) { listo = true; resolve(v) } }
    const timer = setTimeout(() => fin(null), timeoutMs + 500)
    navigator.geolocation.getCurrentPosition(
      p => { clearTimeout(timer); fin({ lat: p.coords.latitude, lng: p.coords.longitude, precision: Number.isFinite(p.coords.accuracy) ? p.coords.accuracy : null }) },
      () => { clearTimeout(timer); fin(null) },
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 60_000 },
    )
  })
}

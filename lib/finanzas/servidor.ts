/** Finanzas — lecturas del servidor con la sesión del titular (reglas descifradas, etc.). */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Regla, Condicion } from './clasificador'
import { cifrar, clavesDesde, descifrar, huella } from './cifrado'

export function cifrador() {
  const c = clavesDesde()
  return { cifrar: (t: string) => cifrar(t, c), descifrar: (t: string) => descifrar(t, c), huella: (t: string) => huella(t, c) }
}

export async function reglasActivas(db: SupabaseClient, k = cifrador()): Promise<Regla[]> {
  const { data, error } = await db.from('fin_reglas')
    .select('id, prioridad, banco, condicion_cifrada, signo, categoria, detalle, tratamiento, a_bandeja, motivo_bandeja, activa')
    .eq('activa', true).order('prioridad').limit(5000)
  if (error) throw error
  return (data ?? []).map((r: any) => ({
    id: r.id, prioridad: r.prioridad, banco: r.banco, signo: r.signo, categoria: r.categoria, detalle: r.detalle, tratamiento: r.tratamiento,
    aBandeja: r.a_bandeja, motivoBandeja: r.motivo_bandeja, activa: r.activa,
    condicion: JSON.parse(k.descifrar(r.condicion_cifrada)) as Condicion,
  }))
}

/** Movimientos por página (PostgREST corta en 1000 filas sin avisar). */
export async function todas<T>(consulta: (desde: number, hasta: number) => PromiseLike<{ data: T[] | null; error: any }>, tope = 50_000): Promise<T[]> {
  const out: T[] = []
  for (let i = 0; i < tope; i += 1000) {
    const { data, error } = await consulta(i, i + 999)
    if (error) throw error
    out.push(...(data ?? []))
    if (!data || data.length < 1000) break
  }
  return out
}

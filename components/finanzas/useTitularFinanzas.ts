'use client'
/**
 * ¿La persona es titular del espacio privado de Finanzas? Lo responde la base
 * (fin_puede_actual, sin registrar nada): ningún puesto ni capacidad alcanza. Mientras
 * consulta, o si falla, devuelve false: nunca se muestra de más.
 */
import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'

export function useTitularFinanzas(usuarioId: string | null | undefined): boolean {
  const [ok, setOk] = useState(false)
  useEffect(() => {
    let vivo = true
    setOk(false)
    if (!usuarioId) return
    void supabase.rpc('fin_puede_actual').then(({ data, error }) => { if (vivo) setOk(!error && data === true) })
    return () => { vivo = false }
  }, [usuarioId])
  return ok
}

/**
 * GET /api/evaluacion-integral/simulacion?dias=14
 *
 * Simulación con datos reales (§22): categorías, cobertura, faltantes,
 * asignaciones que generarían alertas en los próximos `dias`, controles
 * estimados y carga por supervisor. Sólo lectura. Administración, Operaciones
 * y Gerencia.
 */
import { NextRequest, NextResponse } from 'next/server'
import { acceso, cargarContexto, hoyArgentina, semillaControles, turnosDelRango } from '../_servidor'
import { veTodo } from '@/lib/evaluacion-integral/acceso'
import { simular } from '@/lib/evaluacion-integral/simulacion'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const fetchCache = 'force-no-store'

function sumarDias(fecha: string, n: number): string {
  const d = new Date(`${fecha}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

export async function GET(req: NextRequest) {
  const a = await acceso(req)
  if ('respuesta' in a) return a.respuesta
  if (!veTodo(a.rol)) return NextResponse.json({ error: 'No autorizado' }, { status: 403 })
  const dias = Math.max(1, Math.min(31, Number(req.nextUrl.searchParams.get('dias')) || 14))
  try {
    const hoy = hoyArgentina()
    const ctx = await cargarContexto(a.admin, hoy)
    const turnos = await turnosDelRango(a.admin, hoy, sumarDias(hoy, dias - 1))
    const r = simular({
      datos: ctx.datos,
      vigiladores: ctx.vigiladores,
      objetivos: ctx.objetivos,
      turnos,
      supervisorDeObjetivo: ctx.supervisorDeObjetivo,
      fechaIso: hoy,
      semilla: semillaControles(),
    })
    return NextResponse.json({ desde: hoy, dias, ...r })
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || 'Error' }, { status: 500 })
  }
}

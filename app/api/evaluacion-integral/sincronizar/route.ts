/**
 * POST /api/evaluacion-integral/sincronizar[?aplicar=1]
 *
 * Revisa las asignaciones FUTURAS (próximos 14 días) cuando cambia algo
 * (evaluación, categoría, antecedente, necesidades del objetivo, turnos).
 * Nunca bloquea asignaciones (decisión de Gerencia): sólo calcula alertas y controles.
 *   1. recalcula el riesgo de cada asignación → eval_asignacion_riesgo;
 *   2. propone los controles obligatorios (idempotentes por clave);
 *   3. verifica el estado de los controles existentes (cumplido / vencido /
 *      no aplica / a verificar).
 *
 * Por defecto es DRY-RUN: devuelve lo que haría y no escribe. Con
 * `?aplicar=1` escribe el riesgo y llama a las RPC; aun así la base NO crea
 * obligaciones mientras la configuración vigente tenga reglasActivas = false.
 * Nunca envía avisos.
 *
 * La disparan Operaciones/Gerencia desde la app o el cron (Bearer secreto).
 */
import { NextRequest, NextResponse } from 'next/server'
import { acceso, cargarContexto, esCron, hoyArgentina, semillaControles, turnosDelRango } from '../_servidor'
import { getSupabaseAdmin } from '@/app/api/_lib/employee-auth'
import { indexar, riesgoDeTurno } from '@/lib/evaluacion-integral/motor'
import { generarObligaciones, type TurnoRiesgoso } from '@/lib/evaluacion-integral/controles'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const fetchCache = 'force-no-store'

const HORIZONTE_DIAS = 14

function sumarDias(fecha: string, n: number): string {
  const d = new Date(`${fecha}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

export async function POST(req: NextRequest) {
  let admin
  if (esCron(req)) {
    const a = getSupabaseAdmin()
    if ('error' in a) return NextResponse.json({ error: a.error }, { status: 500 })
    admin = a.client
  } else {
    const a = await acceso(req)
    if ('respuesta' in a) return a.respuesta
    if (a.rol !== 'gerencia' && a.rol !== 'operaciones') return NextResponse.json({ error: 'No autorizado' }, { status: 403 })
    admin = a.admin
  }
  const aplicar = req.nextUrl.searchParams.get('aplicar') === '1'

  try {
    const hoy = hoyArgentina()
    const ctx = await cargarContexto(admin, hoy)
    const i = indexar(ctx.datos, hoyArgentina())
    const turnos = (await turnosDelRango(admin, hoy, sumarDias(hoy, HORIZONTE_DIAS - 1))).filter(t => t.guardia_id)
    const cache = {}
    const filasRiesgo: any[] = []
    const riesgosos: TurnoRiesgoso[] = []

    // Excepciones vigentes (el turno con excepción siempre lleva control).
    const { data: exc } = await admin.from('eval_asignacion_excepciones').select('id, turno_id, vigilador_id').is('anulada_at', null).range(0, 9999)
    const excPor: Record<string, string> = {}
    for (const x of (exc || []) as Array<{ id: string; turno_id: string; vigilador_id: string }>) excPor[`${x.turno_id}|${x.vigilador_id}`] = x.id

    for (const t of turnos) {
      const { riesgo } = riesgoDeTurno(ctx.datos, i, t, t.guardia_id as string, { cache })
      filasRiesgo.push({
        turno_id: t.id, vigilador_id: t.guardia_id, objetivo_id: t.objetivo_id, puesto_id: t.puesto_id, fecha: t.fecha,
        nivel: riesgo.nivel, bloqueada: false, motivos: riesgo.advertenciasGraves.concat(riesgo.motivos),
        problemas: riesgo.problemas, compatibilidad: riesgo.compatibilidad.porcentaje, definitivo: riesgo.compatibilidad.definitivo,
        config_version: ctx.datos.config.version, calculado_at: new Date().toISOString(),
      })
      const excepcionId = excPor[`${t.id}|${t.guardia_id}`] || null
      if (riesgo.nivelControl !== 'normal' || excepcionId) {
        const sup = ctx.supervisorDeObjetivo(t.objetivo_id)
        riesgosos.push({
          turno_id: t.id, vigilador_id: t.guardia_id as string, objetivo_id: t.objetivo_id, puesto_id: t.puesto_id, fecha: t.fecha,
          inicio: new Date(`${t.fecha}T${(t.hora_inicio || '00:00').slice(0, 5)}:00-03:00`).toISOString(),
          fin: finTurno(t.fecha, t.hora_inicio, t.hora_fin),
          nivel: riesgo.nivelControl === 'normal' ? 'reforzado' : riesgo.nivelControl,
          problemas: riesgo.problemas, motivos: riesgo.motivos, supervisor_responsable_id: sup?.id ?? null, excepcion_id: excepcionId,
        })
      }
    }

    const { data: existentes } = await admin.from('control_preventivo_obligaciones').select('clave').gte('plazo_hasta', `${hoy}T00:00:00-03:00`).range(0, 49999)
    const ya = new Set(((existentes || []) as Array<{ clave: string }>).map(x => x.clave))
    const propuestas = generarObligaciones({ turnos: riesgosos, cfg: ctx.datos.config, semilla: semillaControles(), yaExistentes: ya })

    const resumen = {
      aplicar,
      simulacion: !ctx.datos.config.reglasActivas,
      migracionPendiente: ctx.datos.migracionPendiente,
      turnos: turnos.length,
      conRiesgo: filasRiesgo.filter(f => f.nivel !== 'normal').length,
      controlesPropuestos: propuestas.length,
    }
    if (!aplicar || ctx.datos.migracionPendiente) return NextResponse.json({ ...resumen, escrito: false })

    // Riesgo: reemplaza el cálculo del horizonte (la tabla es derivada, no historial).
    const corrida = new Date(Date.now() - 1000).toISOString()
    for (let k = 0; k < filasRiesgo.length; k += 500) {
      const { error } = await admin.from('eval_asignacion_riesgo').upsert(filasRiesgo.slice(k, k + 500), { onConflict: 'turno_id,vigilador_id' })
      if (error) throw new Error(error.message)
    }
    // Asignaciones que ya no existen (reasignadas, anuladas): fuera, para no mostrar riesgo de un vigilador que ya no está.
    const limpieza = await admin.from('eval_asignacion_riesgo').delete()
      .gte('fecha', hoy).lte('fecha', sumarDias(hoy, HORIZONTE_DIAS - 1)).lt('calculado_at', corrida)
    if (limpieza.error) throw new Error(limpieza.error.message)
    const sinc = await admin.rpc('control_preventivo_sincronizar', { p_obligaciones: propuestas })
    if (sinc.error) throw new Error(sinc.error.message)
    // Cambió una evaluación, categoría, antecedente o requisito del objetivo: los controles
    // futuros cuya asignación ya no es riesgosa pasan a «no aplica» (idempotente, sin borrar).
    const ret = await admin.rpc('control_preventivo_retirar', {
      p_vigentes: riesgosos.map(r => ({ turno_id: r.turno_id, vigilador_id: r.vigilador_id })),
      p_hasta: `${sumarDias(hoy, HORIZONTE_DIAS)}T00:00:00-03:00`,
    })
    if (ret.error) throw new Error(ret.error.message)
    const ver = await admin.rpc('control_preventivo_verificar')
    if (ver.error) throw new Error(ver.error.message)
    return NextResponse.json({ ...resumen, escrito: true, sincronizacion: sinc.data, retirados: ret.data, verificacion: ver.data })
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || 'Error' }, { status: 500 })
  }
}

function finTurno(fecha: string, ini: string | null, fin: string | null): string {
  const i = (ini || '00:00').slice(0, 5)
  const f = (fin || '23:59').slice(0, 5)
  const dia = f <= i ? sumarDias(fecha, 1) : fecha
  return new Date(`${dia}T${f}:00-03:00`).toISOString()
}

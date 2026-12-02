/**
 * POST /api/evaluacion-integral/riesgo
 *
 * Riesgo de asignar un vigilador a uno o más turnos, ANTES de confirmar
 * (Programación, reemplazos y coberturas). Devuelve, por turno: nivel,
 * motivos, advertencias graves, compatibilidad, medidas sugeridas y alternativas.
 *
 * Sólo lectura: no asigna ni bloquea nada. La asignación sigue por su RPC de
 * siempre; si el riesgo exige excepción, la interfaz la registra aparte.
 *
 * Cuerpo: { guardia_id, turno_ids?: string[], turnos?: [{objetivo_id, puesto_id, fecha, hora_inicio, hora_fin}], urgente?: boolean, alternativas?: boolean }
 */
import { NextRequest, NextResponse } from 'next/server'
import { acceso, cargarContexto, hoyArgentina } from '../_servidor'
import { alternativas, indexar, riesgoDeTurno, type TurnoParaRiesgo } from '@/lib/evaluacion-integral/motor'
import { medidasPara, ETIQUETA_CONTROL } from '@/lib/evaluacion-integral/controles'
import { requiereAdvertencia } from '@/lib/evaluacion-integral/compatibilidad'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const fetchCache = 'force-no-store'

const UUID = /^[0-9a-f-]{36}$/i

export async function POST(req: NextRequest) {
  const a = await acceso(req)
  if ('respuesta' in a) return a.respuesta
  if (!a.rol) return NextResponse.json({ error: 'No autorizado' }, { status: 403 })

  let body: any
  try { body = await req.json() } catch { return NextResponse.json({ error: 'Cuerpo inválido' }, { status: 400 }) }
  const guardiaId = String(body?.guardia_id || '')
  if (!UUID.test(guardiaId)) return NextResponse.json({ error: 'guardia_id inválido' }, { status: 400 })

  let turnos: TurnoParaRiesgo[] = []
  const ids = Array.isArray(body?.turno_ids) ? body.turno_ids.filter((x: unknown) => typeof x === 'string' && UUID.test(x)).slice(0, 62) : []
  if (ids.length) {
    const { data, error } = await a.admin.from('turnos').select('id, guardia_id, objetivo_id, puesto_id, fecha, hora_inicio, hora_fin, estado').in('id', ids)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    turnos = (data || []) as TurnoParaRiesgo[]
  } else if (Array.isArray(body?.turnos)) {
    turnos = body.turnos.slice(0, 62).filter((t: any) => UUID.test(String(t?.objetivo_id || '')) && /^\d{4}-\d{2}-\d{2}$/.test(String(t?.fecha || '')))
      .map((t: any, n: number) => ({ id: `nuevo-${n}`, guardia_id: null, objetivo_id: t.objetivo_id, puesto_id: t.puesto_id || null, fecha: t.fecha, hora_inicio: t.hora_inicio || null, hora_fin: t.hora_fin || null }))
  }
  if (!turnos.length) return NextResponse.json({ error: 'Sin turnos para evaluar' }, { status: 400 })

  try {
    const ctx = await cargarContexto(a.admin, hoyArgentina())
    // Supervisor: sólo objetivos de sus zonas (alcance).
    if (a.rol === 'supervisor') {
      const zonas = ctx.zonasDeSupervisor(a.perfil.id)
      if (turnos.some(t => !zonas.has(ctx.zonaDeObjetivo(t.objetivo_id) || ''))) {
        return NextResponse.json({ error: 'Turno fuera de tu alcance' }, { status: 403 })
      }
    }
    const i = indexar(ctx.datos, hoyArgentina())
    const cache = {}
    // Alternativas: sólo quien no tiene otro turno ese día (disponible de verdad).
    const fechas = Array.from(new Set(turnos.map(t => t.fecha)))
    const ocupados: Record<string, Set<string>> = {}
    const { data: ocup } = await a.admin.from('turnos').select('guardia_id, fecha')
      .in('fecha', fechas).not('estado', 'in', '(reemplazado,anulado,cancelado)').not('guardia_id', 'is', null).range(0, 9999)
    for (const o of (ocup || []) as Array<{ guardia_id: string; fecha: string }>) (ocupados[o.fecha] = ocupados[o.fecha] || new Set()).add(o.guardia_id)
    const conAlternativas = body?.alternativas !== false
    const resultado = turnos.map(t => {
      const { riesgo, integral, objetivo } = riesgoDeTurno(ctx.datos, i, t, guardiaId, { cache, urgente: Boolean(body?.urgente) })
      const medidas = medidasPara(riesgo.problemas, riesgo.nivelControl).map(m => ({ tipo: m, etiqueta: ETIQUETA_CONTROL[m] }))
      return {
        turno_id: t.id,
        fecha: t.fecha,
        objetivo_id: t.objetivo_id,
        advertir: requiereAdvertencia(riesgo),
        riesgo,
        medidas,
        vigilador: { categoria: integral.categoria, categoriaCalculada: integral.categoriaCalculada, puntaje: integral.puntaje, cobertura: integral.cobertura, provisional: integral.provisional, motivosAjuste: integral.motivosAjuste },
        objetivo: { categoria: objetivo.categoria, puntaje: objetivo.puntaje, provisional: objetivo.provisional },
        alternativas: conAlternativas && requiereAdvertencia(riesgo)
          ? alternativas(ctx.datos, i, t, ctx.vigiladores.filter(v => !ocupados[t.fecha]?.has(v.id))).map(c => ({ vigilador_id: c.vigilador_id, nombre: c.nombre, nivel: c.riesgo.nivel, advertenciasGraves: c.riesgo.advertenciasGraves, compatibilidad: c.riesgo.compatibilidad.porcentaje, definitivo: c.riesgo.compatibilidad.definitivo }))
          : [],
      }
    })
    return NextResponse.json({ configVersion: ctx.datos.config.version, simulacion: !ctx.datos.config.reglasActivas, migracionPendiente: ctx.datos.migracionPendiente, turnos: resultado })
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || 'Error' }, { status: 500 })
  }
}

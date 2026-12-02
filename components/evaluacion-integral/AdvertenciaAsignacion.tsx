'use client'

/**
 * Advertencia de la evaluación integral al asignar un vigilador a un turno
 * (§15). Se muestra en la programación junto a la decisión de conflictos.
 *
 *  · NO bloquea sólo por la categoría ABC: advierte, muestra el porqué, las
 *    medidas que se generarían y alternativas.
 *  · Si el riesgo es excepcional o crítico pide una EXCEPCIÓN justificada
 *    (motivo + justificación), que se registra después de asignar.
 *  · Restricción expresa o habilitación legal faltante: requisito, no puntaje.
 *    Ninguna excepción lo levanta.
 *  · Con las reglas en simulación (config vigente reglasActivas = false) todo
 *    es informativo: no bloquea ni exige excepción.
 *  · Si la consulta falla o la migración no está, no estorba: la asignación
 *    sigue como siempre.
 */

import { useEffect, useState } from 'react'
import { ETIQUETA_MOTIVO_EXCEPCION, JUSTIFICACION_MIN, type MotivoExcepcion } from '@/lib/evaluacion-integral/compatibilidad'
import { registrarExcepcion, riesgo as consultarRiesgo } from '@/lib/evaluacion-integral/cliente'
import { C, ChipCategoria, ChipRiesgo, input, numero, sub } from './comun'

export interface EstadoAdvertencia {
  /** Se puede guardar la asignación. */
  puedeGuardar: boolean
  bloqueo: string | null
  /** Datos para registrar la excepción después de asignar (o null). */
  excepcion: null | { motivo: MotivoExcepcion; justificacion: string; nivel: string; motivosRiesgo: string[]; medidas: string[] }
}

export const ESTADO_LIBRE: EstadoAdvertencia = { puedeGuardar: true, bloqueo: null, excepcion: null }

/** Registra la excepción de un turno ya asignado. Devuelve el error, si lo hubo. */
export async function registrarExcepcionAsignacion(turnoId: string, vigiladorId: string, e: EstadoAdvertencia['excepcion']): Promise<string | null> {
  if (!e) return null
  try {
    await registrarExcepcion({ turnoId, vigiladorId, motivo: e.motivo, justificacion: e.justificacion, nivel: e.nivel, motivosRiesgo: e.motivosRiesgo, medidas: e.medidas })
    return null
  } catch (err) {
    return (err as Error)?.message || 'No se pudo registrar la excepción.'
  }
}

export default function AdvertenciaAsignacion({ turnoId, guardiaId, onEstado, onElegirAlternativa }: {
  turnoId: string
  guardiaId: string
  onEstado: (e: EstadoAdvertencia) => void
  onElegirAlternativa?: (vigiladorId: string) => void
}) {
  const [r, setR] = useState<any | null>(null)
  const [simulacion, setSimulacion] = useState(true)
  const [cargando, setCargando] = useState(false)
  const [motivo, setMotivo] = useState<MotivoExcepcion | ''>('')
  const [just, setJust] = useState('')

  useEffect(() => {
    let vigente = true
    setR(null); setMotivo(''); setJust('')
    onEstado(ESTADO_LIBRE)
    if (!turnoId || !guardiaId) return
    setCargando(true)
    consultarRiesgo({ guardia_id: guardiaId, turno_ids: [turnoId] })
      .then(res => { if (!vigente) return; setSimulacion(Boolean(res?.simulacion) || Boolean(res?.migracionPendiente)); setR(res?.turnos?.[0] ?? null) })
      .catch(() => { if (vigente) setR(null) })
      .finally(() => { if (vigente) setCargando(false) })
    return () => { vigente = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turnoId, guardiaId])

  // Decisión que se informa al formulario de asignación.
  useEffect(() => {
    if (!r || simulacion) { onEstado(ESTADO_LIBRE); return }
    const rr = r.riesgo
    if (rr.bloqueada) { onEstado({ puedeGuardar: false, bloqueo: rr.motivosBloqueo.join(' '), excepcion: null }); return }
    if (rr.requiereExcepcion) {
      const ok = motivo !== '' && just.trim().length >= JUSTIFICACION_MIN
      onEstado({
        puedeGuardar: ok,
        bloqueo: ok ? null : `Riesgo ${rr.nivel}: hace falta una excepción con motivo y justificación (mínimo ${JUSTIFICACION_MIN} caracteres).`,
        excepcion: ok ? { motivo: motivo as MotivoExcepcion, justificacion: just.trim(), nivel: rr.nivel, motivosRiesgo: rr.motivos, medidas: (r.medidas || []).map((m: any) => m.tipo) } : null,
      })
      return
    }
    onEstado(ESTADO_LIBRE)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [r, simulacion, motivo, just])

  if (cargando) return <div style={{ ...sub, margin: '6px 0' }}>Evaluación integral: calculando…</div>
  if (!r || !r.advertir) return null
  const rr = r.riesgo

  return (
    <div style={{ border: `1px solid ${rr.bloqueada ? C.rojo : C.ambar}66`, background: `${rr.bloqueada ? C.rojo : C.ambar}10`, borderRadius: 10, padding: 10, margin: '8px 0', fontSize: 12.5, color: C.texto }}>
      <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', fontWeight: 800 }}>
        Evaluación integral {rr.bloqueada ? '· requisito no cumplido' : <ChipRiesgo n={rr.nivel} />}
        <span style={{ fontWeight: 600, color: C.suave }}>vigilador <ChipCategoria c={r.vigilador.categoria} provisional={r.vigilador.provisional} /> · objetivo <ChipCategoria c={r.objetivo.categoria} provisional={r.objetivo.provisional} /> · compatibilidad {rr.compatibilidad.porcentaje === null ? '—' : `${numero(rr.compatibilidad.porcentaje, 0)} %`}{rr.compatibilidad.definitivo ? '' : ' (no definitiva)'}</span>
      </div>
      {simulacion && <div style={{ ...sub, marginTop: 4 }}>Reglas en simulación: es sólo informativo, no bloquea ni pide excepción.</div>}
      {rr.motivosBloqueo.length > 0 && <ul style={{ margin: '6px 0 0 16px', color: C.rojo }}>{rr.motivosBloqueo.map((m: string) => <li key={m}>{m} {simulacion ? '' : 'Ninguna excepción lo autoriza.'}</li>)}</ul>}
      {rr.motivos.length > 0 && <ul style={{ margin: '6px 0 0 16px' }}>{rr.motivos.map((m: string) => <li key={m}>{m}</li>)}</ul>}
      {rr.advertenciasDisponibilidad.length > 0 && <div style={{ marginTop: 4 }}>{rr.advertenciasDisponibilidad.join(' ')}</div>}
      {rr.informacionInsuficiente && <div style={{ marginTop: 4, color: C.ambar, fontWeight: 600 }}>{rr.informacionInsuficiente}</div>}
      {rr.advertenciasDocumentales?.length > 0 && <div style={{ marginTop: 4, color: C.ambar }}>Documentación: {rr.advertenciasDocumentales.join(' ')}</div>}
      {r.medidas?.length > 0 && !rr.bloqueada && <div style={{ marginTop: 4 }}>Controles que se generarían: {r.medidas.map((m: any) => m.etiqueta).join(', ')}.</div>}
      {r.alternativas?.length > 0 && (
        <div style={{ marginTop: 6 }}>
          Alternativas libres ese día:{' '}
          {r.alternativas.slice(0, 5).map((a: any) => (
            <button key={a.vigilador_id} type="button" disabled={!onElegirAlternativa} onClick={() => onElegirAlternativa?.(a.vigilador_id)}
              style={{ background: 'transparent', border: `1px solid ${C.borde}`, color: C.texto, borderRadius: 999, padding: '2px 8px', margin: '2px 4px 2px 0', fontSize: 11.5, cursor: onElegirAlternativa ? 'pointer' : 'default' }}>
              {a.nombre} · {a.bloqueada ? 'bloqueada' : a.nivel}{a.compatibilidad !== null ? ` · ${a.compatibilidad} %` : ''}
            </button>
          ))}
        </div>
      )}
      {!simulacion && !rr.bloqueada && rr.requiereExcepcion && (
        <div style={{ marginTop: 8, display: 'grid', gap: 6 }}>
          <b>Excepción justificada</b>
          <select value={motivo} onChange={e => setMotivo(e.target.value as MotivoExcepcion | '')} style={input}>
            <option value="">Motivo…</option>
            {Object.entries(ETIQUETA_MOTIVO_EXCEPCION).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <textarea value={just} onChange={e => setJust(e.target.value)} rows={2} placeholder="Justificación (queda registrada con tu usuario y genera controles obligatorios)" style={{ ...input, resize: 'vertical' }} />
        </div>
      )}
    </div>
  )
}

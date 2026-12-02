'use client'

/**
 * Valoración rápida en cada supervisión (§8), en la app del supervisor.
 *
 * Aparece después de guardar la supervisión: por cada vigilador que está DE
 * TURNO en el objetivo en el momento de la supervisión (no todos los del día),
 * cinco ítems Bueno / Regular / Malo / No observado.
 * «Malo» exige una explicación (la base vuelve a validarlo). No es una quinta
 * fuente: alimenta la fuente Supervisión sólo en lo que la mensual no cubre.
 * Se puede cargar hasta 24 h después; omitirla no bloquea nada.
 */

import { useEffect, useState, type CSSProperties } from 'react'
import { VALORACIONES_RAPIDAS, requiereExplicacion, validarValoracionRapida, type ValorRapido } from '@/lib/evaluacion-integral/fuentes'
import { guardarValoracion, mensajeError } from '@/lib/evaluacion-integral/cliente'
import { supabase } from '@/lib/supabase'

const OPCIONES: Array<[ValorRapido, string, string]> = [['bueno', 'Bueno', '#10b981'], ['regular', 'Regular', '#f59e0b'], ['malo', 'Malo', '#f87171'], ['no_observado', 'No obs.', '#64748b']]

export default function ValoracionRapida({ supervisionId, objetivoNombre, onCerrar }: { supervisionId: string; objetivoId: string; objetivoNombre?: string; onCerrar: () => void }) {
  const [vigiladores, setVigiladores] = useState<Array<{ id: string; nombre: string }>>([])
  const [actual, setActual] = useState<string | null>(null)
  const [v, setV] = useState<Record<string, ValorRapido | null>>({})
  const [explicacion, setExplicacion] = useState('')
  const [hechos, setHechos] = useState<Set<string>>(new Set())
  const [error, setError] = useState<string | null>(null)
  const [guardando, setGuardando] = useState(false)

  // Sólo quienes estaban de turno en el objetivo en el momento de la supervisión
  // (lo calcula la base: horario del turno, reemplazos y coberturas registradas).
  useEffect(() => {
    void supabase.rpc('supervision_vigiladores_presentes', { p_supervision_id: supervisionId })
      .then(({ data, error: err }) => {
        if (err) { setError(mensajeError(err)); return }
        const lista = ((data as Array<{ vigilador_id: string; nombre: string | null; apellido: string | null }>) || [])
          .map(x => ({ id: x.vigilador_id, nombre: `${x.apellido || ''}, ${x.nombre || ''}`.replace(/^, |, $/g, '') || 'Vigilador' }))
        setVigiladores(lista)
        if (lista.length === 1) setActual(lista[0].id)
      })
  }, [supervisionId])

  const guardar = async () => {
    if (!actual) return
    const errores = validarValoracionRapida({ ...v, explicacion } as never)
    if (errores.length) { setError(errores.join(' ')); return }
    setGuardando(true); setError(null)
    try {
      await guardarValoracion(supervisionId, actual, v, requiereExplicacion(v as never) ? explicacion.trim() : (explicacion.trim() || null))
      setHechos(h => new Set(h).add(actual))
      setV({}); setExplicacion(''); setActual(null)
    } catch (e) { setError(mensajeError(e)) }
    setGuardando(false)
  }

  const card: CSSProperties = { background: '#1e293b', border: '1px solid #334155', borderRadius: 12, padding: 12, margin: '10px 0', color: '#e2e8f0' }
  const pendientes = vigiladores.filter(x => !hechos.has(x.id))

  return (
    <div style={card}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <b>Valoración rápida{objetivoNombre ? ` · ${objetivoNombre}` : ''}</b>
        <button type="button" onClick={onCerrar} style={{ background: 'transparent', border: 'none', color: '#94a3b8', fontSize: 13 }}>Cerrar</button>
      </div>
      <div style={{ fontSize: 12, color: '#94a3b8', margin: '4px 0 8px' }}>Opcional. Bueno / Regular / Malo / No observado. «Malo» pide explicación.</div>
      {vigiladores.length === 0 && <div style={{ fontSize: 13, color: '#94a3b8' }}>No hay vigiladores de turno en este objetivo en el momento de la supervisión.</div>}
      {!actual && pendientes.map(x => (
        <button key={x.id} type="button" onClick={() => setActual(x.id)} style={{ display: 'block', width: '100%', textAlign: 'left', background: '#0b1220', border: '1px solid #334155', color: '#e2e8f0', borderRadius: 8, padding: 10, marginBottom: 6, fontSize: 14 }}>{x.nombre}</button>
      ))}
      {!actual && vigiladores.length > 0 && pendientes.length === 0 && <div style={{ fontSize: 13, color: '#10b981' }}>Listo: valoraste a todos.</div>}
      {actual && (
        <>
          <div style={{ fontWeight: 700, marginBottom: 6 }}>{vigiladores.find(x => x.id === actual)?.nombre}</div>
          {VALORACIONES_RAPIDAS.map(item => (
            <div key={item.clave} style={{ marginBottom: 8 }}>
              <div style={{ fontSize: 13 }}>{item.etiqueta}</div>
              <div style={{ display: 'flex', gap: 4, marginTop: 4 }}>
                {OPCIONES.map(([val, txt, color]) => {
                  const sel = (v[item.clave] ?? null) === val
                  return (
                    <button key={txt} type="button" onClick={() => setV(p => ({ ...p, [item.clave]: val }))}
                      style={{ flex: 1, padding: '8px 0', borderRadius: 8, fontSize: 12.5, fontWeight: 700, border: `1px solid ${sel ? color : '#334155'}`, background: sel ? `${color}22` : '#0b1220', color: sel ? color : '#e2e8f0' }}>{txt}</button>
                  )
                })}
              </div>
            </div>
          ))}
          <textarea value={explicacion} onChange={e => setExplicacion(e.target.value)} rows={2} placeholder={requiereExplicacion(v as never) ? 'Explicá qué observaste (obligatorio si hay «Malo»)' : 'Comentario (opcional)'}
            style={{ width: '100%', background: '#0b1220', border: '1px solid #334155', color: '#e2e8f0', borderRadius: 8, padding: 8, fontSize: 13 }} />
          {error && <div style={{ color: '#f87171', fontSize: 13, marginTop: 6 }}>{error}</div>}
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <button type="button" onClick={() => { setActual(null); setV({}); setExplicacion('') }} style={{ flex: 1, padding: 10, borderRadius: 8, background: '#0b1220', border: '1px solid #334155', color: '#e2e8f0' }}>Volver</button>
            <button type="button" disabled={guardando} onClick={() => void guardar()} style={{ flex: 2, padding: 10, borderRadius: 8, background: '#0369a1', border: 'none', color: '#fff', fontWeight: 700 }}>{guardando ? 'Guardando…' : 'Guardar valoración'}</button>
          </div>
        </>
      )}
    </div>
  )
}

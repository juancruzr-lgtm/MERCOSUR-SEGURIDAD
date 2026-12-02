'use client'
/**
 * components/documentacion/SeguimientoConformidades.tsx
 *
 * Para Administración: documentos que cargó la empresa y esperan la
 * constancia de la persona. Muestra quién recibió el aviso (en la app y por
 * push), quién abrió el documento, quién respondió y quién sigue pendiente.
 * Sólo lectura: nadie responde por otro.
 */
import { useEffect, useMemo, useState } from 'react'
import { fechaHora } from '@/lib/documentacion'
import { cargarSeguimientoConformidades, type SeguimientoConformidad } from '@/lib/documentacion-alertas'

const ETIQUETA: Record<SeguimientoConformidad['situacion'], string> = {
  pendiente: 'Avisado, sin respuesta',
  respondio: 'Respondió',
  sin_aviso: 'Sin aviso todavía',
  persona_inactiva: 'Persona inactiva (no se avisa)',
}
const COLOR: Record<SeguimientoConformidad['situacion'], string> = {
  pendiente: '#fbbf24', respondio: '#86efac', sin_aviso: '#93c5fd', persona_inactiva: '#94a3b8',
}
const RESPUESTA: Record<string, string> = { conformidad: 'Conforme', recepcion: 'Recibido', conocimiento: 'Tomó conocimiento', observacion: 'Avisó un error' }

export default function SeguimientoConformidades() {
  const [filas, setFilas] = useState<SeguimientoConformidad[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [filtro, setFiltro] = useState<SeguimientoConformidad['situacion'] | 'todas'>('pendiente')
  useEffect(() => { void cargarSeguimientoConformidades().then(r => { setFilas(r.filas); setError(r.error) }) }, [])
  const cuenta = useMemo(() => {
    const c: Record<string, number> = { pendiente: 0, respondio: 0, sin_aviso: 0, persona_inactiva: 0 }
    for (const f of filas ?? []) c[f.situacion]++
    return c
  }, [filas])
  if (error) return <div style={{ color: '#fca5a5', fontSize: 13, margin: '0 2px 10px' }}>{error}</div>
  if (!filas || filas.length === 0) return null
  const visibles = filtro === 'todas' ? filas : filas.filter(f => f.situacion === filtro)
  const chip = (on: boolean) => ({ background: on ? '#1e3a5f' : '#0f172a', border: `1px solid ${on ? '#38bdf8' : '#334155'}`, color: '#e2e8f0', borderRadius: 999, padding: '4px 10px', fontSize: 12.5, cursor: 'pointer' })
  return (
    <div style={{ background: '#111c2e', border: '1px solid #1e2d42', borderRadius: 10, padding: 12, marginBottom: 14 }}>
      <div style={{ fontWeight: 800, color: '#e2e8f0', fontSize: 14.5 }}>Documentos para confirmar por la persona</div>
      <div style={{ fontSize: 12.5, color: '#94a3b8', margin: '4px 0 8px' }}>
        El plazo de cada persona corre desde que recibió el aviso, no desde la carga. Nadie puede responder por otro.
      </div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
        {(['pendiente', 'sin_aviso', 'respondio', 'persona_inactiva', 'todas'] as const).map(k => (
          <button key={k} type="button" style={chip(filtro === k)} onClick={() => setFiltro(k)}>
            {k === 'todas' ? `Todas (${filas.length})` : `${ETIQUETA[k]} (${cuenta[k]})`}
          </button>
        ))}
      </div>
      {visibles.map(f => (
        <div key={f.documento_id} style={{ borderTop: '1px solid #1e2d42', padding: '8px 2px', fontSize: 13 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
            <a href={`/guardias/${f.empleado_id}?seccion=documentacion`} style={{ color: '#e2e8f0', fontWeight: 700 }}>{f.apellido}, {f.nombre}{f.legajo ? ` · ${f.legajo}` : ''}</a>
            <span style={{ color: COLOR[f.situacion], fontWeight: 700 }}>{ETIQUETA[f.situacion]}</span>
          </div>
          <div style={{ color: '#cbd5e1', marginTop: 2 }}>{f.tipo_nombre}</div>
          <div style={{ color: '#94a3b8', marginTop: 2 }}>
            Aviso en la app: {f.aviso_at ? fechaHora(f.aviso_at) : '—'} · push: {f.push_at ? fechaHora(f.push_at) : 'no llegó (sin notificaciones activas en su teléfono)'}
            {' · '}abrió: {f.abierto_at ? fechaHora(f.abierto_at) : '—'}
            {f.respondido_at ? ` · respondió: ${fechaHora(f.respondido_at)} (${RESPUESTA[f.respuesta ?? ''] ?? f.respuesta})` : ''}
          </div>
        </div>
      ))}
    </div>
  )
}

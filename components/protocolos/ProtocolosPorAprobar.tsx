'use client'

/**
 * Protocolos enviados a aprobación desde el formulario guiado del supervisor.
 * Aprobar → queda vigente (reemplaza al que regía en ese objetivo y puesto) y
 * le llega al vigilador. Devolver → vuelve al supervisor con el motivo.
 *
 * Se usa en Supervisión → Protocolos y en Configurar objetivos (pedido de
 * Gerencia del 30/11/2026: «está muy escondido»). Sin pendientes no ocupa lugar.
 * Los permisos los valida el servidor (hacerVigente / protocolo_guiado_devolver).
 *
 * Al aprobar, la IA lee el protocolo y deja propuestos los puntos del
 * checklist del supervisor (no agrega nada: eso es un clic por punto en la
 * ficha del protocolo).
 */

import { useCallback, useEffect, useState, type CSSProperties } from 'react'
import { supabase } from '@/lib/supabase'
import { hacerVigente } from '@/lib/protocolos-datos'
import { proponerConIA } from '@/lib/protocolo-controles-datos'
import { PEDIDOS_AUTOMATICOS } from '@/components/protocolos/ControlesProtocoloPanel'

interface Version { id: string; objetivo_id: string; puesto_id: string | null; estado: string; texto: string }

const C = { panel: '#0b1220', fondo: '#0f172a', borde: '#1e293b', texto: '#e2e8f0', azul: '#2563eb', verde: '#22c55e', ambar: '#f59e0b', rojo: '#f87171' }
const card: CSSProperties = { background: C.panel, border: `1px solid ${C.ambar}`, borderRadius: 10, padding: 14, marginBottom: 12, color: C.texto }
const btn: CSSProperties = { background: C.azul, color: '#fff', border: 'none', borderRadius: 8, padding: '8px 12px', fontSize: 14, cursor: 'pointer' }
const btn2: CSSProperties = { ...btn, background: C.fondo, border: `1px solid ${C.borde}`, color: C.texto }
const input: CSSProperties = { width: '100%', boxSizing: 'border-box', background: C.fondo, color: C.texto, border: `1px solid ${C.borde}`, borderRadius: 8, padding: 10, fontSize: 14, fontFamily: 'inherit' }
const item: CSSProperties = { border: `1px solid ${C.borde}`, borderRadius: 8, padding: 10, display: 'flex', gap: 10, flexDirection: 'column' }

export default function ProtocolosPorAprobar({ nombreObjetivo, onCambio }: {
  nombreObjetivo: (id: string) => string
  /** Después de aprobar o devolver (para refrescar la pantalla que lo contiene). */
  onCambio?: () => void
}) {
  const [versiones, setVersiones] = useState<Version[]>([])
  const [mensaje, setMensaje] = useState<{ ok: boolean; texto: string } | null>(null)
  const [motivo, setMotivo] = useState<{ id: string; texto: string } | null>(null)
  const [ocupado, setOcupado] = useState(false)

  const cargar = useCallback(async () => {
    const { data } = await supabase.from('protocolo_versiones')
      .select('id, objetivo_id, puesto_id, estado, texto')
      .in('estado', ['pendiente_aprobacion', 'vigente'])
    setVersiones((data ?? []) as Version[])
  }, [])
  useEffect(() => { void cargar() }, [cargar])

  const porAprobar = versiones.filter(v => v.estado === 'pendiente_aprobacion')

  const terminar = (ok: boolean, texto: string) => {
    setMensaje({ ok, texto })
    setOcupado(false)
    void cargar()
    onCambio?.()
  }
  const aprobar = async (v: Version) => {
    setOcupado(true)
    const vigente = versiones.find(x => x.objetivo_id === v.objetivo_id && x.puesto_id === v.puesto_id && x.estado === 'vigente')
    const r = await hacerVigente(v.id, vigente?.id ?? null, true)
    const nombre = nombreObjetivo(v.objetivo_id)
    if (r.error) { terminar(false, r.error); return }
    const aprobado = `Protocolo de ${nombre} aprobado. Los vigiladores lo van a ver al entrar al turno y deberán confirmar que lo leyeron.`
    terminar(true, `${aprobado} La IA está proponiendo los puntos del checklist…`)
    const idVigente = r.data?.id ?? v.id
    PEDIDOS_AUTOMATICOS.add(idVigente)
    const ia = await proponerConIA(idVigente)
    const n = ia.data?.creadas ?? 0
    setMensaje({
      ok: !ia.error,
      texto: ia.error
        ? `${aprobado} No se pudieron proponer los puntos del checklist (${ia.error}): se pueden pedir desde el protocolo.`
        : n
          ? `${aprobado} La IA propuso ${n} punto${n === 1 ? '' : 's'} para el checklist: revisalos en el protocolo de ${nombre} y agregá los que correspondan.`
          : `${aprobado} La IA no encontró puntos nuevos para el checklist.`,
    })
  }
  const devolver = async () => {
    if (!motivo || !motivo.texto.trim()) return
    setOcupado(true)
    const { error } = await supabase.rpc('protocolo_guiado_devolver', { p_version_id: motivo.id, p_motivo: motivo.texto.trim() })
    setMotivo(null)
    terminar(!error, error?.message ?? 'Protocolo devuelto al supervisor con el motivo.')
  }

  if (porAprobar.length === 0 && !mensaje) return null

  return (
    <div style={card}>
      <h3 style={{ margin: '0 0 8px', fontSize: 16 }}>⏳ Protocolos por aprobar · {porAprobar.length}</h3>
      {mensaje && <div style={{ marginBottom: 8, fontSize: 14, color: mensaje.ok ? C.verde : C.rojo }}>{mensaje.texto}</div>}
      <div style={{ display: 'grid', gap: 10 }}>
        {porAprobar.map(v => (
          <div key={v.id} style={item}>
            <div style={{ fontWeight: 600 }}>{nombreObjetivo(v.objetivo_id)}</div>
            <pre style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', fontSize: 13, background: C.fondo, borderRadius: 8, padding: 10, margin: 0, maxHeight: 220, overflow: 'auto' }}>{v.texto}</pre>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button style={btn} disabled={ocupado} onClick={() => aprobar(v)}>Aprobar</button>
              {motivo?.id === v.id ? (
                <div style={{ flexBasis: '100%', display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <input autoFocus style={{ ...input, flex: '1 1 220px' }} placeholder="¿Qué hay que corregir?" value={motivo.texto} onChange={e => setMotivo({ ...motivo, texto: e.target.value })} />
                  <button style={btn} disabled={ocupado || !motivo.texto.trim()} onClick={devolver}>Confirmar</button>
                  <button style={btn2} onClick={() => setMotivo(null)}>Cancelar</button>
                </div>
              ) : <button style={btn2} disabled={ocupado} onClick={() => setMotivo({ id: v.id, texto: '' })}>Devolver</button>}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

'use client'

/**
 * components/protocolos/ControlProtocolos.tsx
 *
 * Control general de protocolos para Administración y Gerencia: por objetivo,
 * si rige un protocolo, si sólo hay borrador, y cuántos vigiladores
 * confirmaron la lectura. Cada fila abre el mismo panel de la ficha del
 * objetivo (texto, edición, historial, lecturas).
 *
 * Cada fila muestra también el estado de las rondas del objetivo y, para
 * quien puede administrarlas, da acceso directo a su configuración y a sus
 * registros (el mismo panel de rondas de la ficha del objetivo).
 *
 * La lista la arma protocolo_resumen_general: sólo objetivos activos, no de
 * prueba, dentro del alcance de quien mira.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import ProtocoloObjetivoPanel from '@/components/protocolos/ProtocoloObjetivoPanel'
import ProtocolosPorAprobar from '@/components/protocolos/ProtocolosPorAprobar'
import RondasSupervisionPanel from '@/components/rondas/RondasSupervisionPanel'
import type { SeccionRondasPanel } from '@/components/rondas/RondasSupervisionPanel'
import type { ResumenObjetivo } from '@/lib/protocolos'
import { cargarResumenGeneral } from '@/lib/protocolos-datos'
import { obtenerResumenRondasPorObjetivo, type ResumenRondasObjetivo } from '@/lib/rondas'

type Filtro = 'todos' | 'sin_vigente'

type Abierto =
  | { id: string; vista: 'protocolo' }
  | { id: string; vista: 'rondas'; pedido: { seccion: SeccionRondasPanel; vez: number } }

const MENSAJE_RONDAS_SIN_GUARDAR = 'Hay cambios de rondas sin guardar. Si continuás podrían perderse. ¿Querés continuar?'

const card: React.CSSProperties = {
  background: '#111827', border: '1px solid #1e2d42', borderRadius: 10, padding: 16, marginBottom: 14,
}
const chip = (activo: boolean): React.CSSProperties => ({
  border: `1px solid ${activo ? '#f59e0b' : '#334155'}`, background: activo ? 'rgba(245,158,11,.12)' : 'transparent',
  color: activo ? '#fbbf24' : '#94a3b8', borderRadius: 99, padding: '5px 12px', fontSize: 12.5, cursor: 'pointer',
})
const botonFila = (activo: boolean): React.CSSProperties => ({
  textAlign: 'left', cursor: 'pointer', background: activo ? 'rgba(245,158,11,.10)' : 'transparent',
  border: `1px solid ${activo ? '#f59e0b' : '#334155'}`, borderRadius: 8, padding: '6px 10px',
  fontFamily: 'inherit', fontSize: 12.5, lineHeight: 1.35, display: 'grid', gap: 2,
})

const COLOR_GRIS = '#94a3b8'
const COLOR_VERDE = '#4ade80'
const COLOR_AMARILLO = '#fbbf24'

const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`

/** Texto y color del estado de rondas de un objetivo. */
export function textoRondas(r: ResumenRondasObjetivo | undefined): { t: string; c: string } {
  if (!r || r.total <= 0) return { t: 'Sin rondas', c: COLOR_GRIS }
  const inactivas = r.total - r.activas
  if (r.activas > 0) {
    const activas = plural(r.activas, 'ronda activa', 'rondas activas')
    return { t: inactivas > 0 ? `${activas} · ${plural(inactivas, 'inactiva', 'inactivas')}` : activas, c: COLOR_VERDE }
  }
  return { t: plural(inactivas, 'ronda inactiva', 'rondas inactivas'), c: COLOR_AMARILLO }
}

export default function ControlProtocolos({ puedeAdministrarRondas = false, puedeAprobarProtocolos = false }: {
  puedeAdministrarRondas?: boolean
  /** Jefe de supervisores, Dirección operativa, Gerencia o Administración: ve los protocolos por aprobar arriba de todo. */
  puedeAprobarProtocolos?: boolean
}) {
  const [filas, setFilas] = useState<ResumenObjetivo[]>([])
  const [rondas, setRondas] = useState<Record<string, ResumenRondasObjetivo>>({})
  const [error, setError] = useState<string | null>(null)
  const [errorRondas, setErrorRondas] = useState<string | null>(null)
  const [cargando, setCargando] = useState(true)
  const [filtro, setFiltro] = useState<Filtro>('todos')
  const [abierto, setAbierto] = useState<Abierto | null>(null)
  const [rondasDirty, setRondasDirty] = useState(false)
  const vez = useRef(0)

  const cargar = useCallback(async () => {
    setCargando(true)
    const [r, rr] = await Promise.all([cargarResumenGeneral(), obtenerResumenRondasPorObjetivo()])
    setCargando(false)
    setErrorRondas(rr.error)
    if (!rr.error) setRondas(rr.data)
    if (r.error) { setError(r.error); return }
    setError(null)
    setFilas(r.data ?? [])
  }, [])
  useEffect(() => { void cargar() }, [cargar])

  // Antes de cambiar o cerrar el panel de rondas con cambios sin guardar, se pregunta.
  const cambiarAbierto = (siguiente: Abierto | null) => {
    if (abierto?.vista === 'rondas' && rondasDirty && !window.confirm(MENSAJE_RONDAS_SIN_GUARDAR)) return
    if (abierto?.vista === 'rondas' && (siguiente?.vista !== 'rondas' || siguiente.id !== abierto.id)) setRondasDirty(false)
    setAbierto(siguiente)
  }
  const alternarProtocolo = (id: string) => {
    cambiarAbierto(abierto?.id === id && abierto.vista === 'protocolo' ? null : { id, vista: 'protocolo' })
  }
  const pedirRondas = (id: string, seccion: SeccionRondasPanel) => {
    if (abierto?.id === id && abierto.vista === 'rondas' && abierto.pedido.seccion === seccion) {
      cambiarAbierto(null)
      return
    }
    vez.current += 1
    cambiarAbierto({ id, vista: 'rondas', pedido: { seccion, vez: vez.current } })
  }

  const totales = useMemo(() => ({
    conVigente: filas.filter(f => f.vigentes > 0).length,
    soloBorrador: filas.filter(f => f.vigentes === 0 && f.borradores + f.pendientes_aprobacion > 0).length,
    sinNada: filas.filter(f => f.vigentes + f.borradores + f.pendientes_aprobacion === 0).length,
  }), [filas])

  const visibles = filas.filter(f => filtro === 'todos' || f.vigentes === 0)

  return (
    <div style={{ maxWidth: 1100 }}>
      <div style={card}>
        <div style={{ fontSize: 18, fontWeight: 800, color: '#e2e8f0' }}>📋 Protocolos por objetivo</div>
        <div style={{ fontSize: 13, color: '#94a3b8', marginTop: 4, lineHeight: 1.5 }}>
          Lo que cada vigilador lee desde la tarjeta de su turno. La última versión guardada en la ficha del objetivo es la que rige.
          La confirmación de lectura no acredita cumplimiento ni cuenta para Mi Desempeño.
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 150px), 1fr))', gap: 10, marginTop: 14 }}>
          {[
            ['Con protocolo que rige', `${totales.conVigente} de ${filas.length}`],
            ['Sólo borrador', String(totales.soloBorrador)],
            ['Sin protocolo', String(totales.sinNada)],
          ].map(([e, v]) => (
            <div key={e} style={{ border: '1px solid #1e2d42', borderRadius: 8, padding: '10px 12px' }}>
              <div style={{ fontSize: 10.5, color: '#64748b', textTransform: 'uppercase', letterSpacing: '.05em' }}>{e}</div>
              <div style={{ fontSize: 20, fontWeight: 800, color: '#e2e8f0', fontVariantNumeric: 'tabular-nums' }}>{v}</div>
            </div>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 14 }}>
          {([['todos', 'Todos'], ['sin_vigente', 'Sin protocolo que rija']] as [Filtro, string][]).map(([k, t]) => (
            <button key={k} type="button" style={chip(filtro === k)} onClick={() => setFiltro(k)}>{t}</button>
          ))}
          <button type="button" style={{ ...chip(false), marginLeft: 'auto' }} onClick={() => void cargar()}>Actualizar</button>
        </div>
      </div>

      {puedeAprobarProtocolos && (
        <ProtocolosPorAprobar
          nombreObjetivo={id => filas.find(f => f.objetivo_id === id)?.objetivo_nombre ?? 'Objetivo'}
          onCambio={() => void cargar()}
        />
      )}

      {error && <div style={{ ...card, color: '#f87171', fontSize: 13 }}>No se pudo cargar: {error}</div>}
      {errorRondas && <div style={{ ...card, color: '#fbbf24', fontSize: 13 }}>No se pudo cargar el estado de las rondas: {errorRondas}</div>}
      {cargando && filas.length === 0 && <div style={{ ...card, color: '#64748b', fontSize: 13 }}>Cargando…</div>}

      <div style={{ display: 'grid', gap: 8 }}>
        {visibles.map(f => {
          const id = f.objetivo_id
          const esAbierto = abierto?.id === id
          const resumen = rondas[id]
          const estadoRondas = textoRondas(resumen)
          const tieneRondas = (resumen?.total ?? 0) > 0
          const hayProtocolo = f.vigentes > 0 || f.borradores + f.pendientes_aprobacion > 0
          const protocoloAbierto = esAbierto && abierto?.vista === 'protocolo'
          const configAbierta = esAbierto && abierto?.vista === 'rondas' && abierto.pedido.seccion === 'config'
          const registrosAbiertos = esAbierto && abierto?.vista === 'rondas' && abierto.pedido.seccion === 'historial'
          return (
            <div key={id}>
              <div
                style={{
                  background: '#0f172a', color: '#e2e8f0',
                  border: `1px solid ${esAbierto ? '#f59e0b' : '#1e2d42'}`, borderRadius: 8, padding: '10px 12px',
                  display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 170px), 1fr))', gap: '8px 12px', alignItems: 'center',
                }}
              >
                <span style={{ fontWeight: 700, overflowWrap: 'anywhere' }}>{f.objetivo_nombre}</span>

                <button type="button" style={botonFila(protocoloAbierto)} aria-expanded={protocoloAbierto} onClick={() => alternarProtocolo(id)}>
                  {f.vigentes > 0 ? (
                    <>
                      <span style={{ color: COLOR_VERDE, fontWeight: 600 }}>📋 Protocolo · Rige</span>
                      <span style={{ color: '#cbd5e1', fontVariantNumeric: 'tabular-nums' }}>
                        Confirmaron {f.vigiladores_confirmaron} de {f.vigiladores_esperados}
                      </span>
                    </>
                  ) : hayProtocolo ? (
                    <span style={{ color: COLOR_AMARILLO, fontWeight: 600 }}>📋 Protocolo · Sólo borrador</span>
                  ) : (
                    <span style={{ color: COLOR_GRIS, fontWeight: 600 }}>📋 Sin protocolo · Crear</span>
                  )}
                </button>

                {puedeAdministrarRondas ? (
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <button type="button" style={botonFila(configAbierta)} aria-expanded={configAbierta} onClick={() => pedirRondas(id, 'config')}>
                      <span style={{ color: estadoRondas.c, fontWeight: 600 }}>
                        🔁 {tieneRondas ? estadoRondas.t : 'Sin rondas · Crear'}
                      </span>
                    </button>
                    {tieneRondas && (
                      <button type="button" style={botonFila(registrosAbiertos)} aria-expanded={registrosAbiertos} onClick={() => pedirRondas(id, 'historial')}>
                        <span style={{ color: '#cbd5e1', fontWeight: 600 }}>Registros</span>
                      </button>
                    )}
                  </div>
                ) : (
                  <span style={{ fontSize: 12.5, color: estadoRondas.c }}>🔁 {estadoRondas.t}</span>
                )}
              </div>

              {esAbierto && abierto?.vista === 'protocolo' && (
                <div style={{ marginTop: 8 }}>
                  <ProtocoloObjetivoPanel objetivoId={id} />
                </div>
              )}
              {esAbierto && abierto?.vista === 'rondas' && puedeAdministrarRondas && (
                <div style={{ marginTop: 8 }}>
                  <RondasSupervisionPanel
                    objetivoId={id}
                    onRondasDirtyChange={setRondasDirty}
                    seccionSolicitada={abierto.pedido}
                  />
                </div>
              )}
            </div>
          )
        })}
        {!cargando && !error && visibles.length === 0 && <div style={{ ...card, color: '#64748b', fontSize: 13 }}>Nada para mostrar con este filtro.</div>}
      </div>
    </div>
  )
}

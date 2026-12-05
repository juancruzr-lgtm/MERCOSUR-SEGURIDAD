'use client'

/**
 * components/gerencia/CostosSupervisionPanel.tsx
 *
 * Costos de supervisión (Gerencia): por supervisor y mes, cuánto se gastó
 * (gastos_supervisores) contra lo que se hizo (supervisiones, km por GPS del
 * celular y horas activas), con $/km, $/supervisión y $/hora.
 *
 * Sólo lectura. La base decide quién puede verlo (`costos_supervision_mes`
 * y la RLS de gastos_supervisores: Gerencia o admin pleno). Los km son un
 * piso porque el celular graba de a ratos; por eso $/km es un techo.
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { etiquetaMes, mesesDisponibles } from '@/lib/desempeno-datos'
import {
  PRIMER_MES_COSTOS, alertas, indicadores, normalizarFila, numero, pesos, totalEmpresa,
  type FilaCostoSupervision,
} from '@/lib/costos-supervision'
import { marcarTicketsRecibidos, urlTicket } from '@/lib/gastos-supervisor-datos'

const C = {
  bg: '#0f172a', borde: '#1e293b', texto: '#e2e8f0', tenue: '#94a3b8', apagado: '#64748b',
  amarillo: '#f59e0b', rojo: '#ef4444', verde: '#10b981', celeste: '#38bdf8',
}
const caja: React.CSSProperties = {
  minWidth: 0, boxSizing: 'border-box', background: C.bg, border: `1px solid ${C.borde}`, borderRadius: 12, padding: 14,
}
const th: React.CSSProperties = { textAlign: 'right', padding: '8px 10px', color: C.tenue, fontWeight: 600, fontSize: 12, whiteSpace: 'nowrap', borderBottom: `1px solid ${C.borde}` }
const td: React.CSSProperties = { textAlign: 'right', padding: '8px 10px', fontSize: 13, color: C.texto, whiteSpace: 'nowrap', borderBottom: `1px solid ${C.borde}` }

type Gasto = {
  id: string, fecha: string, monto: number, categoria: string, origen: string, ticket_fisico: string,
  comprobante_path: string | null, comercio: string | null, created_at: string, cargado_lat: number | null,
}

const ETIQUETA_CATEGORIA: Record<string, string> = {
  combustible: 'Combustible', peaje: 'Peaje', estacionamiento: 'Estacionamiento', lavado: 'Lavado',
  reparacion: 'Reparación', otro: 'Otro', sin_clasificar: 'Sin clasificar',
}

export default function CostosSupervisionPanel() {
  const meses = useMemo(() => mesesDisponibles(PRIMER_MES_COSTOS), [])
  // Por defecto el último mes cerrado (el actual todavía no tiene la planilla).
  const [mes, setMes] = useState(meses[1] ?? meses[0])
  const [filas, setFilas] = useState<FilaCostoSupervision[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [abierto, setAbierto] = useState<string | null>(null)
  const [gastos, setGastos] = useState<Record<string, Gasto[] | 'cargando' | { error: string }>>({})

  const cargar = useCallback(async () => {
    setFilas(null); setError(null); setAbierto(null); setGastos({})
    const { data, error } = await supabase.rpc('costos_supervision_mes', { p_periodo: mes })
    if (error) { setError(error.message); return }
    setFilas((data ?? []).map(normalizarFila))
  }, [mes])

  useEffect(() => { void cargar() }, [cargar])

  const abrir = async (id: string) => {
    if (abierto === id) { setAbierto(null); return }
    setAbierto(id)
    if (gastos[id]) return
    setGastos(g => ({ ...g, [id]: 'cargando' }))
    const desde = `${mes}-01`
    const [y, m] = mes.split('-').map(Number)
    const hasta = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`
    const { data, error } = await supabase
      .from('gastos_supervisores')
      .select('id, fecha, monto, categoria, origen, ticket_fisico, comprobante_path, comercio, created_at, cargado_lat')
      .eq('supervisor_id', id).eq('estado', 'registrado')
      .gte('fecha', desde).lt('fecha', hasta)
      .order('fecha').order('created_at')
    setGastos(g => ({ ...g, [id]: error ? { error: error.message } : (data ?? []).map((x: any) => ({ ...x, monto: Number(x.monto) })) }))
  }

  const [avisoTicket, setAvisoTicket] = useState<string | null>(null)

  const recibir = async (supervisorId: string, id: string) => {
    setAvisoTicket(null)
    const r = await marcarTicketsRecibidos([id])
    if (r.error) { setAvisoTicket(r.error); return }
    setGastos(g => {
      const lista = g[supervisorId]
      if (!Array.isArray(lista)) return g
      return { ...g, [supervisorId]: lista.map(x => (x.id === id ? { ...x, ticket_fisico: 'recibido' } : x)) }
    })
  }

  const verFoto = async (id: string) => {
    const r = await urlTicket(id)
    if (r.url) window.open(r.url, '_blank', 'noopener')
    else setAvisoTicket(r.error)
  }

  const empresa = useMemo(() => (filas ? totalEmpresa(filas) : null), [filas])

  return (
    <div style={{ display: 'grid', gap: 14, minWidth: 0 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', justifyContent: 'space-between' }}>
        <div>
          <div style={{ fontSize: 20, fontWeight: 700, color: C.texto }}>💰 Costos de supervisión</div>
          <div style={{ fontSize: 12, color: C.tenue, marginTop: 4 }}>
            Gastos de los supervisores contra supervisiones, km y horas del mes.
          </div>
        </div>
        <select value={mes} onChange={e => setMes(e.target.value)} aria-label="Mes"
          style={{ background: '#1e293b', border: '1px solid #334155', borderRadius: 8, color: C.texto, padding: '8px 10px', fontSize: 13 }}>
          {meses.map(m => <option key={m} value={m}>{etiquetaMes(m)}</option>)}
        </select>
      </div>

      {error && <div style={{ ...caja, borderColor: C.rojo, color: C.rojo }}>No se pudieron cargar los costos: {error}</div>}
      {avisoTicket && <div style={{ ...caja, borderColor: C.amarillo, color: C.amarillo }}>{avisoTicket}</div>}
      {!error && !filas && <div style={{ ...caja, color: C.tenue }}>Cargando…</div>}

      {filas && empresa && (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10 }}>
            {[
              { t: 'Gastos del mes', v: pesos(empresa.gastos_total), s: `${empresa.gastos_cantidad} tickets` },
              { t: '$ por km (máx.)', v: pesos(empresa.porKm), s: `${numero(empresa.km_gps)} km por GPS (mínimo)` },
              { t: '$ por supervisión', v: pesos(empresa.porSupervision), s: `${numero(empresa.supervisiones)} supervisiones` },
              { t: '$ por hora activa', v: pesos(empresa.porHora), s: `${numero(empresa.horas_activas, 1)} h activas` },
            ].map(k => (
              <div key={k.t} style={caja}>
                <div style={{ fontSize: 12, color: C.tenue }}>{k.t}</div>
                <div style={{ fontSize: 22, fontWeight: 700, color: C.texto, marginTop: 4 }}>{k.v}</div>
                <div style={{ fontSize: 11, color: C.apagado, marginTop: 2 }}>{k.s}</div>
              </div>
            ))}
          </div>

          {filas.length === 0 ? (
            <div style={{ ...caja, color: C.tenue }}>No hay gastos ni actividad de supervisores en {etiquetaMes(mes)}.</div>
          ) : (
            <div style={{ ...caja, padding: 0, overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead>
                  <tr>
                    <th style={{ ...th, textAlign: 'left' }}>Supervisor</th>
                    <th style={th}>Gastos</th><th style={th}>Tickets</th>
                    <th style={th}>Supervisiones</th><th style={th}>Km GPS (mín.)</th><th style={th}>Horas activas</th>
                    <th style={th}>$/km (máx.)</th><th style={th}>$/supervisión</th><th style={th}>$/hora</th>
                  </tr>
                </thead>
                <tbody>
                  {filas.map(f => {
                    const ind = indicadores(f)
                    const av = alertas(f, empresa)
                    const det = gastos[f.supervisor_id]
                    return [
                      <tr key={f.supervisor_id} onClick={() => abrir(f.supervisor_id)} style={{ cursor: 'pointer', background: abierto === f.supervisor_id ? '#111c33' : undefined }}>
                        <td style={{ ...td, textAlign: 'left', whiteSpace: 'normal' }}>
                          <div style={{ fontWeight: 600 }}>{abierto === f.supervisor_id ? '▾' : '▸'} {f.supervisor}</div>
                          {av.map(a => (
                            <div key={a.tipo} style={{ fontSize: 11, color: a.tipo === 'gps_escaso' || a.tipo === 'sin_gastos' ? C.amarillo : C.rojo, marginTop: 2 }}>⚠ {a.texto}</div>
                          ))}
                        </td>
                        <td style={td}>{pesos(f.gastos_total)}</td>
                        <td style={td}>{f.gastos_cantidad}</td>
                        <td style={td}>{f.supervisiones}<div style={{ fontSize: 11, color: C.apagado }}>{f.objetivos} objetivos</div></td>
                        <td style={td}>{numero(f.km_gps)}<div style={{ fontSize: 11, color: C.apagado }}>GPS {f.dias_gps}/{f.dias_actividad} días</div></td>
                        <td style={td}>{numero(f.horas_activas, 1)}</td>
                        <td style={td}>{pesos(ind.porKm)}</td>
                        <td style={td}>{pesos(ind.porSupervision)}</td>
                        <td style={td}>{pesos(ind.porHora)}</td>
                      </tr>,
                      abierto === f.supervisor_id && (
                        <tr key={f.supervisor_id + ':det'}>
                          <td colSpan={9} style={{ ...td, textAlign: 'left', background: '#0b1324' }}>
                            {det === 'cargando' || det === undefined ? <span style={{ color: C.tenue }}>Cargando gastos…</span>
                              : 'error' in (det as any) ? <span style={{ color: C.rojo }}>No se pudieron cargar: {(det as any).error}</span>
                              : (det as Gasto[]).length === 0 ? <span style={{ color: C.tenue }}>Sin gastos cargados en el mes.</span>
                              : (
                                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))', gap: 6 }}>
                                  {(det as Gasto[]).map(g => (
                                    <div key={g.id} style={{ border: `1px solid ${C.borde}`, borderRadius: 8, padding: '6px 8px', fontSize: 12 }}>
                                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                                        <span style={{ color: C.tenue }}>{g.fecha.slice(8, 10)}/{g.fecha.slice(5, 7)}</span>
                                        <span style={{ fontWeight: 600 }}>{pesos(g.monto, 2)}</span>
                                      </div>
                                      <div style={{ color: C.apagado, fontSize: 11 }}>
                                        {ETIQUETA_CATEGORIA[g.categoria] ?? g.categoria}{g.comercio ? ` · ${g.comercio}` : ''} · {g.origen === 'planilla' ? 'planilla' : `app ${new Date(g.created_at).toLocaleString('es-AR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'America/Argentina/Buenos_Aires' })}${g.cargado_lat == null ? ' · sin GPS' : ''}`}
                                      </div>
                                      {g.origen === 'app' && (
                                        <div style={{ display: 'flex', gap: 6, marginTop: 4, alignItems: 'center', flexWrap: 'wrap' }}>
                                          {g.comprobante_path && (
                                            <button onClick={e => { e.stopPropagation(); void verFoto(g.id) }} style={{ background: 'none', border: `1px solid ${C.borde}`, color: C.celeste, borderRadius: 6, padding: '2px 6px', fontSize: 11, cursor: 'pointer' }}>Ver foto</button>
                                          )}
                                          {g.ticket_fisico === 'pendiente' ? (
                                            <button onClick={e => { e.stopPropagation(); void recibir(f.supervisor_id, g.id) }} style={{ background: 'none', border: `1px solid ${C.amarillo}`, color: C.amarillo, borderRadius: 6, padding: '2px 6px', fontSize: 11, cursor: 'pointer' }}>Ticket recibido</button>
                                          ) : g.ticket_fisico === 'recibido' ? <span style={{ fontSize: 11, color: C.verde }}>✓ ticket en oficina</span> : null}
                                        </div>
                                      )}
                                    </div>
                                  ))}
                                </div>
                              )}
                          </td>
                        </tr>
                      ),
                    ]
                  })}
                </tbody>
              </table>
            </div>
          )}

          <div style={{ fontSize: 11, color: C.apagado, lineHeight: 1.5 }}>
            Km: suma en línea recta entre puntos del GPS del celular, que graba de a ratos; es lo mínimo recorrido, así que $/km es un máximo.
            Horas activas: de la primera a la última actividad de cada día (GPS o supervisión); no son horas de turno.
            Los totales de $/km, $/supervisión y $/hora sólo cuentan a quienes tienen gastos y esa medida.
          </div>
        </>
      )}
    </div>
  )
}

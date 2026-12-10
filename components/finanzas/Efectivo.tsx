'use client'
// Mis finanzas — Efectivo bajo custodia del titular. Libro de efectivo de la empresa: de dónde vino
// (un egreso bancario pasado a efectivo o un ingreso manual), cuánto queda y en qué se aplicó (gasto
// de la empresa, retiro personal de un socio o depósito en el banco). Cada movimiento bancario se
// vincula una sola vez. No toca comprobantes ni registros fiscales.
import { useEffect, useState } from 'react'
import { Nota, TablaScroll, Tarjeta, api, mpesos, pesos0 } from './comun'

interface Fila { id: string; fecha: string; tipo: 'ingreso' | 'aplicacion'; destino: string | null; importe_c: number; movimiento_id: string | null; categoria: string | null; detalle: string | null; socio_id: string | null; anulado_at: string | null; motivo_anulacion: string | null }
interface Candidato { id: string; fecha: string; importe_c: number; categoria: string | null; detalle: string | null; tipo: 'ingreso' | 'deposito_banco' }
const CATEGORIAS = ['COMBUSTIBLE', 'VEHÍCULOS', 'MANTENIMIENTO', 'UNIFORMES', 'EQUIPAMIENTO', 'GASTOS DE SUPERVISIÓN', 'OFICINA', 'HONORARIOS', 'COSTO FISCAL', 'PROVEEDORES', 'SUELDOS']
const DEST: Record<string, string> = { gasto_empresa: 'Gasto de la empresa', retiro_personal: 'Retiro personal', deposito_banco: 'Depósito en el banco' }
const R = { textAlign: 'right' as const }
const hoy = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10)

export default function Efectivo({ socios }: { socios: { id: string; nombre: string }[] }) {
  const [d, setD] = useState<{ libro: Fila[]; candidatos: Candidato[]; saldo_c: number } | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [v, setV] = useState(0)
  const [f, setF] = useState({ tipo: 'aplicacion', destino: 'gasto_empresa', fecha: hoy(), importe: '', categoria: 'COMBUSTIBLE', detalle: '', socio_id: '', movimiento_id: '' })
  const [clave, setClave] = useState(() => crypto.randomUUID())
  useEffect(() => { let vivo = true; api('efectivo').then((x) => { if (vivo) setD(x) }).catch((e) => { if (vivo) setMsg(e.message) }); return () => { vivo = false } }, [v])
  const enviar = async (cuerpo: Record<string, unknown>) => {
    setMsg(null)
    try { await api('efectivo', { method: 'POST', body: JSON.stringify(cuerpo) }); setClave(crypto.randomUUID()); setV((x) => x + 1) } catch (e: any) { setMsg(e.message) }
  }
  const anular = async (id: string) => {
    const motivo = window.prompt('Motivo de la anulación (el registro se conserva):')
    if (!motivo) return
    setMsg(null)
    try { await api('efectivo', { method: 'DELETE', body: JSON.stringify({ id, motivo }) }); setV((x) => x + 1) } catch (e: any) { setMsg(e.message) }
  }
  if (!d) return <Tarjeta><b>Efectivo bajo custodia</b><Nota>{msg ?? 'Cargando…'}</Nota></Tarjeta>
  const vig = d.libro.filter((x) => !x.anulado_at)
  const tot = (fn: (x: Fila) => boolean) => vig.filter(fn).reduce((a, x) => a + x.importe_c, 0)
  const nombreSocio = (id: string | null) => socios.find((s) => s.id === id)?.nombre ?? ''
  const depositos = d.candidatos.filter((c) => c.tipo === 'deposito_banco')
  return (
    <Tarjeta>
      <b>Efectivo bajo custodia del titular</b>
      <Nota>Fondos de la empresa en efectivo. No son gasto: el gasto aparece cuando el efectivo se aplica (y entra en el costo de ese mes con su categoría). Los retiros personales van a los socios, fuera del costo. Los sueldos pagados en efectivo ya están en la planilla: no suman otra vez. No modifica comprobantes ni registros fiscales.</Nota>
      <div style={{ display: 'grid', gap: 8, gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', margin: '8px 0' }}>
        <div className="card" style={{ padding: 10 }}><div style={{ fontSize: 12, opacity: 0.75 }}>Saldo en efectivo</div><b style={{ fontSize: 20 }}>{mpesos(d.saldo_c)}</b></div>
        <div className="card" style={{ padding: 10 }}><div style={{ fontSize: 12, opacity: 0.75 }}>Ingresos</div><b>{mpesos(tot((x) => x.tipo === 'ingreso'))}</b></div>
        <div className="card" style={{ padding: 10 }}><div style={{ fontSize: 12, opacity: 0.75 }}>Gastos de la empresa</div><b>{mpesos(tot((x) => x.destino === 'gasto_empresa'))}</b></div>
        <div className="card" style={{ padding: 10 }}><div style={{ fontSize: 12, opacity: 0.75 }}>Retiros personales</div><b>{mpesos(tot((x) => x.destino === 'retiro_personal'))}</b></div>
        <div className="card" style={{ padding: 10 }}><div style={{ fontSize: 12, opacity: 0.75 }}>Depositado en el banco</div><b>{mpesos(tot((x) => x.destino === 'deposito_banco'))}</b></div>
      </div>
      {d.candidatos.some((c) => c.tipo === 'ingreso') && <>
        <b style={{ fontSize: 13 }}>Egresos del banco pasados a efectivo, sin registrar</b>
        <TablaScroll><table className="table" style={{ fontSize: 12 }}><tbody>
          {d.candidatos.filter((c) => c.tipo === 'ingreso').slice(0, 20).map((c) => <tr key={c.id}><td>{c.fecha}</td><td>{c.detalle ?? c.categoria}</td><td style={R}>{pesos0(-c.importe_c)}</td>
            <td><button className="btn" onClick={() => enviar({ clave: crypto.randomUUID(), tipo: 'ingreso', fecha: c.fecha, importe_c: -c.importe_c, movimiento_id: c.id, detalle: c.detalle ?? 'Egreso bancario pasado a efectivo' })}>Ingresar al efectivo</button></td></tr>)}
        </tbody></table></TablaScroll>
      </>}
      <b style={{ fontSize: 13 }}>Registrar</b>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'end', fontSize: 12 }}>
        <label>Tipo <select value={f.tipo} onChange={(e) => setF({ ...f, tipo: e.target.value })}><option value="aplicacion">Aplicación</option><option value="ingreso">Ingreso manual</option></select></label>
        {f.tipo === 'aplicacion' && <label>Destino <select value={f.destino} onChange={(e) => setF({ ...f, destino: e.target.value })}>{Object.entries(DEST).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></label>}
        <label>Fecha <input type="date" value={f.fecha} onChange={(e) => setF({ ...f, fecha: e.target.value })} /></label>
        <label>Importe $ <input type="number" min={0} step="0.01" value={f.importe} onChange={(e) => setF({ ...f, importe: e.target.value })} style={{ width: 120 }} /></label>
        {f.tipo === 'aplicacion' && f.destino === 'gasto_empresa' && <label>Categoría <select value={f.categoria} onChange={(e) => setF({ ...f, categoria: e.target.value })}>{CATEGORIAS.map((c) => <option key={c} value={c}>{c === 'SUELDOS' ? 'SUELDOS (ya en la planilla)' : c}</option>)}</select></label>}
        {f.tipo === 'aplicacion' && f.destino === 'retiro_personal' && <label>Socio <select value={f.socio_id} onChange={(e) => setF({ ...f, socio_id: e.target.value })}><option value="">—</option>{socios.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}</select></label>}
        {f.tipo === 'aplicacion' && f.destino === 'deposito_banco' && <label>Depósito en el banco <select value={f.movimiento_id} onChange={(e) => setF({ ...f, movimiento_id: e.target.value })}><option value="">— elegir —</option>{depositos.map((c) => <option key={c.id} value={c.id}>{c.fecha} · {pesos0(c.importe_c)}</option>)}</select></label>}
        <label>Detalle <input value={f.detalle} maxLength={300} onChange={(e) => setF({ ...f, detalle: e.target.value })} style={{ width: 220 }} /></label>
        <button className="btn btn-primary" disabled={!(Number(f.importe) > 0)} onClick={() => enviar({ clave, tipo: f.tipo, destino: f.tipo === 'aplicacion' ? f.destino : null, fecha: f.fecha, importe_c: Math.round(Number(f.importe) * 100),
          categoria: f.destino === 'gasto_empresa' ? f.categoria : null, detalle: f.detalle || null, socio_id: f.destino === 'retiro_personal' ? f.socio_id || null : null, movimiento_id: f.destino === 'deposito_banco' ? f.movimiento_id || null : null })}>Guardar</button>
      </div>
      {msg && <Nota>{msg}</Nota>}
      <TablaScroll>
        <table className="table" style={{ fontSize: 12, marginTop: 8 }}>
          <thead><tr><th>Fecha</th><th>Movimiento</th><th>Detalle</th><th style={R}>Entra</th><th style={R}>Sale</th><th /></tr></thead>
          <tbody>{d.libro.map((x) => <tr key={x.id} style={x.anulado_at ? { opacity: 0.5, textDecoration: 'line-through' } : undefined}>
            <td>{x.fecha}</td><td>{x.tipo === 'ingreso' ? (x.movimiento_id ? 'Ingreso desde el banco' : 'Ingreso manual') : `${DEST[x.destino ?? ''] ?? ''}${x.categoria ? ` · ${x.categoria}` : ''}${x.socio_id ? ` · ${nombreSocio(x.socio_id)}` : ''}`}</td>
            <td>{x.detalle}{x.anulado_at ? ` (anulado: ${x.motivo_anulacion})` : ''}</td>
            <td style={R}>{x.tipo === 'ingreso' ? pesos0(x.importe_c) : ''}</td><td style={R}>{x.tipo === 'aplicacion' ? pesos0(x.importe_c) : ''}</td>
            <td>{!x.anulado_at && <button className="btn" onClick={() => anular(x.id)}>Anular</button>}</td></tr>)}</tbody>
        </table>
      </TablaScroll>
    </Tarjeta>
  )
}

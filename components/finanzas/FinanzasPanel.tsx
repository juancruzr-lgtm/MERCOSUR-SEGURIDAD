'use client'
/**
 * Mis finanzas — espacio privado del titular (F1).
 *
 * Todo pasa por /api/finanzas/* (sesión del titular, sin caché, con constancia de acceso).
 * Nada se guarda en el navegador: ni localStorage, ni caché del service worker, ni el HTML
 * de la página (los datos llegan sólo por API). El PDF se convierte a texto acá mismo.
 *
 * Sin alertas ni evaluaciones sobre gastos personales, socios, aguinaldo ni DReI: se
 * clasifican y nada más (decisión del titular).
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { textoDePdf } from '@/lib/pdf-imagen'

type Cuenta = { id: string; banco: string; alias: string; moneda: string; tipo: string; activa: boolean }
type Mov = { id: string; cuenta_id: string; fecha: string; importe_c: number; descripcion: string; contraparte: string | null; categoria: string | null; detalle: string | null; tratamiento: string; estado: string; origen: string | null; motivo_bandeja: string | null; sugerencia: string | null; par_id: string | null }
type Regla = { id: string; prioridad: number; banco: string; categoria: string; detalle?: string | null; tratamiento: string; aBandeja?: boolean; condicion: Record<string, unknown> }
type FilaResumen = { cuenta_id: string; mes: string; categoria: string | null; tratamiento: string; estado: string; cantidad: number; total_c: number; total_abs_c: number }

const TRATAMIENTOS: [string, string][] = [
  ['operativo', 'Operativo (empresa)'], ['personal', 'Gasto personal'], ['socio', 'Transferencia a socio'], ['traspaso_propio', 'Entre cuentas propias'],
  ['inversion', 'Inversión'], ['deuda_vieja', 'Deuda anterior'], ['reverso', 'Reverso / devolución'],
]
const MOTIVOS: Record<string, string> = {
  sin_regla: 'Sin regla', credito_sin_ordenante: 'Crédito sin ordenante', transferencia_sin_destino: 'Transferencia sin destino',
  echeq_sin_librador: 'eCheq sin librador', cheque_sin_beneficiario: 'Cheque sin beneficiario', comercio_ambiguo: 'Comercio ambiguo', revisar: 'A revisar',
}
const pesos = (c: number) => (c / 100).toLocaleString('es-AR', { style: 'currency', currency: 'ARS', minimumFractionDigits: 2 })
const hoy = () => new Date().toISOString().slice(0, 10)

async function api<T = any>(ruta: string, init: RequestInit = {}): Promise<T> {
  const { data } = await supabase.auth.getSession()
  const token = data.session?.access_token
  if (!token) throw new Error('Sesión vencida')
  const r = await fetch(`/api/finanzas/${ruta}`, { ...init, cache: 'no-store', headers: { ...(init.headers ?? {}), Authorization: `Bearer ${token}` } })
  if (r.headers.get('content-type')?.includes('text/csv')) return (await r.blob()) as T
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw Object.assign(new Error(j.error ?? 'No se pudo completar'), { detalle: j })
  return j as T
}

export default function FinanzasPanel() {
  const [tab, setTab] = useState<'bandeja' | 'movimientos' | 'importar' | 'reglas' | 'resumen' | 'parametros'>('bandeja')
  const [estado, setEstado] = useState<{ bandeja: number; cuentas: Cuenta[] } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const recargar = useCallback(() => { api('estado').then(setEstado).catch((e) => setError(e.message)) }, [])
  useEffect(recargar, [recargar])

  if (error) return <div className="card" style={{ padding: 16 }}>{error}</div>
  if (!estado) return <div className="card" style={{ padding: 16 }}>Cargando…</div>
  const alias = new Map(estado.cuentas.map((c) => [c.id, c.alias]))
  const tabs: [typeof tab, string][] = [['bandeja', `Pendientes (${estado.bandeja})`], ['movimientos', 'Movimientos'], ['importar', 'Importar'], ['reglas', 'Reglas'], ['resumen', 'Resumen'], ['parametros', 'Parámetros del mes']]
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, flexWrap: 'wrap' }}>
        <h2 style={{ margin: 0 }}>🔒 Mis finanzas</h2>
        <span style={{ fontSize: 12, opacity: 0.7 }}>Sólo vos lo ves. Cada apertura queda registrada.</span>
      </div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {tabs.map(([k, t]) => <button key={k} className={tab === k ? 'btn btn-primary' : 'btn'} onClick={() => setTab(k)}>{t}</button>)}
      </div>
      {estado.cuentas.length === 0 && <AltaCuenta onListo={recargar} />}
      {tab === 'bandeja' && <Lista estadoFiltro="bandeja" alias={alias} onCambio={recargar} />}
      {tab === 'movimientos' && <Lista alias={alias} onCambio={recargar} />}
      {tab === 'importar' && <Importar cuentas={estado.cuentas} onListo={recargar} />}
      {tab === 'reglas' && <Reglas />}
      {tab === 'resumen' && <Resumen />}
      {tab === 'parametros' && <Parametros />}
    </div>
  )
}

function AltaCuenta({ onListo }: { onListo: () => void }) {
  const [f, setF] = useState({ banco: 'galicia', alias: '', moneda: 'ARS', tipo: 'corriente', numero: '' })
  const [msg, setMsg] = useState('')
  return (
    <div className="card" style={{ padding: 12, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'end' }}>
      <b style={{ width: '100%' }}>Cuentas propias</b>
      <select value={f.banco} onChange={(e) => setF({ ...f, banco: e.target.value })}><option value="galicia">Galicia</option><option value="municipal">Municipal</option><option value="otro">Otro</option></select>
      <input placeholder="Alias (ej.: Galicia CC)" value={f.alias} onChange={(e) => setF({ ...f, alias: e.target.value })} />
      <select value={f.moneda} onChange={(e) => setF({ ...f, moneda: e.target.value })}><option>ARS</option><option>USD</option></select>
      <select value={f.tipo} onChange={(e) => setF({ ...f, tipo: e.target.value })}><option value="corriente">Cuenta corriente</option><option value="caja_ahorro">Caja de ahorro</option><option value="inversion">Inversión</option></select>
      <input placeholder="Número (se guarda cifrado)" value={f.numero} onChange={(e) => setF({ ...f, numero: e.target.value })} />
      <button className="btn btn-primary" onClick={() => api('cuentas', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(f) }).then(onListo).catch((e) => setMsg(e.message))}>Agregar</button>
      {msg && <span>{msg}</span>}
    </div>
  )
}

function Lista({ estadoFiltro, alias, onCambio }: { estadoFiltro?: 'bandeja'; alias: Map<string, string>; onCambio: () => void }) {
  const [filtro, setFiltro] = useState({ desde: `${hoy().slice(0, 7)}-01`, hasta: hoy(), tratamiento: '', texto: '' })
  const [movs, setMovs] = useState<Mov[] | null>(null)
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [msg, setMsg] = useState('')
  const cargar = useCallback(() => {
    const q = new URLSearchParams(estadoFiltro ? { estado: 'bandeja' } : { desde: filtro.desde, hasta: filtro.hasta, ...(filtro.tratamiento ? { tratamiento: filtro.tratamiento } : {}) })
    setMovs(null); setSel(new Set())
    api<{ movimientos: Mov[] }>(`movimientos?${q}`).then((r) => setMovs(r.movimientos)).catch((e) => setMsg(e.message))
  }, [estadoFiltro, filtro.desde, filtro.hasta, filtro.tratamiento])
  useEffect(cargar, [cargar])
  const visibles = useMemo(() => (movs ?? []).filter((m) => !filtro.texto || `${m.descripcion} ${m.categoria ?? ''} ${m.detalle ?? ''}`.toLowerCase().includes(filtro.texto.toLowerCase())), [movs, filtro.texto])
  const categorias = useMemo(() => Array.from(new Set((movs ?? []).map((m) => m.categoria).filter(Boolean) as string[])).sort(), [movs])

  const confirmar = async (ids: string[], d: { categoria: string; detalle: string; tratamiento: string; crear_regla: string; motivo?: string }) => {
    let ok = 0
    for (const id of ids) {
      try { await api('confirmar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, ...d, crear_regla: d.crear_regla || null }) }); ok++ }
      catch (e: any) { setMsg(e.message) }
      d = { ...d, crear_regla: '' } // la regla se crea una sola vez (desde el primero)
    }
    setMsg(`${ok} de ${ids.length} confirmados`); cargar(); onCambio()
  }

  return (
    <div className="card" style={{ padding: 12, display: 'grid', gap: 8 }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        {!estadoFiltro && <>
          <input type="date" value={filtro.desde} onChange={(e) => setFiltro({ ...filtro, desde: e.target.value })} />
          <input type="date" value={filtro.hasta} onChange={(e) => setFiltro({ ...filtro, hasta: e.target.value })} />
          <select value={filtro.tratamiento} onChange={(e) => setFiltro({ ...filtro, tratamiento: e.target.value })}><option value="">Todos</option><option value="bandeja">Pendientes</option>{TRATAMIENTOS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>
          <button className="btn" onClick={() => api<Blob>(`exportar?desde=${filtro.desde}&hasta=${filtro.hasta}`).then((b) => { const u = URL.createObjectURL(b); const a = document.createElement('a'); a.href = u; a.download = `finanzas_${filtro.desde}_${filtro.hasta}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(u), 1000) }).catch((e) => setMsg(e.message))}>Exportar CSV</button>
        </>}
        <input placeholder="Buscar" value={filtro.texto} onChange={(e) => setFiltro({ ...filtro, texto: e.target.value })} />
        {msg && <span style={{ fontSize: 13 }}>{msg}</span>}
      </div>
      {sel.size > 0 && <Clasificador categorias={categorias} cantidad={sel.size} pideMotivo={!estadoFiltro} onAplicar={(d) => confirmar(Array.from(sel), d)} />}
      {!movs ? <div>Cargando…</div> : visibles.length === 0 ? <div>{estadoFiltro ? 'No hay pendientes.' : 'Sin movimientos en el período.'}</div> : (
        <div style={{ overflowX: 'auto' }}>
          <table className="table" style={{ fontSize: 13 }}>
            <thead><tr><th><input type="checkbox" checked={sel.size === visibles.length} onChange={(e) => setSel(e.target.checked ? new Set(visibles.map((m) => m.id)) : new Set())} /></th><th>Fecha</th><th>Cuenta</th><th style={{ textAlign: 'right' }}>Importe</th><th>Descripción</th><th>{estadoFiltro ? 'Motivo / sugerencia' : 'Clasificación'}</th></tr></thead>
            <tbody>{visibles.map((m) => (
              <tr key={m.id}>
                <td><input type="checkbox" checked={sel.has(m.id)} onChange={(e) => { const s = new Set(sel); e.target.checked ? s.add(m.id) : s.delete(m.id); setSel(s) }} /></td>
                <td>{m.fecha}</td><td>{alias.get(m.cuenta_id) ?? '—'}</td>
                <td style={{ textAlign: 'right', color: m.importe_c < 0 ? 'var(--danger, #b42318)' : undefined }}>{pesos(m.importe_c)}</td>
                <td style={{ maxWidth: 420 }}>{m.descripcion.split(' | ').map((p, i) => <div key={i} style={i ? { opacity: 0.7 } : undefined}>{p}</div>)}</td>
                <td>{m.estado === 'bandeja'
                  ? <>{MOTIVOS[m.motivo_bandeja ?? ''] ?? m.motivo_bandeja}{m.sugerencia && <div style={{ opacity: 0.7 }}>Sugerido: {m.sugerencia}</div>}</>
                  : <>{m.categoria}{m.detalle && ` › ${m.detalle}`}<div style={{ opacity: 0.7 }}>{TRATAMIENTOS.find(([k]) => k === m.tratamiento)?.[1] ?? m.tratamiento}{m.par_id && ' · pareado'}{m.origen && ` · ${m.origen}`}</div></>}</td>
              </tr>))}</tbody>
          </table>
        </div>
      )}
    </div>
  )
}

function Clasificador({ categorias, cantidad, pideMotivo, onAplicar }: { categorias: string[]; cantidad: number; pideMotivo: boolean; onAplicar: (d: { categoria: string; detalle: string; tratamiento: string; crear_regla: string; motivo?: string }) => void }) {
  const [d, setD] = useState({ categoria: '', detalle: '', tratamiento: 'operativo', crear_regla: '', motivo: '' })
  return (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', background: 'var(--surface-2, #f5f5f5)', padding: 8, borderRadius: 8 }}>
      <b>{cantidad} seleccionado{cantidad > 1 ? 's' : ''}:</b>
      <input list="fin-categorias" placeholder="Categoría" value={d.categoria} onChange={(e) => setD({ ...d, categoria: e.target.value.toUpperCase() })} />
      <datalist id="fin-categorias">{categorias.map((c) => <option key={c} value={c} />)}</datalist>
      <input placeholder="Detalle" value={d.detalle} onChange={(e) => setD({ ...d, detalle: e.target.value })} />
      <select value={d.tratamiento} onChange={(e) => setD({ ...d, tratamiento: e.target.value })}>{TRATAMIENTOS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>
      <select value={d.crear_regla} onChange={(e) => setD({ ...d, crear_regla: e.target.value })} title="Los próximos iguales se clasifican solos">
        <option value="">Sin regla nueva</option><option value="cuit">Regla: mismo CUIT</option><option value="nombre">Regla: mismo nombre</option><option value="comercio">Regla: mismo comercio</option><option value="texto">Regla: mismo tipo de operación</option>
      </select>
      {pideMotivo && <input placeholder="Motivo del cambio" value={d.motivo} onChange={(e) => setD({ ...d, motivo: e.target.value })} />}
      <button className="btn btn-primary" disabled={!d.categoria || (pideMotivo && !d.motivo)} onClick={() => onAplicar(d)}>Confirmar</button>
    </div>
  )
}

function Importar({ cuentas, onListo }: { cuentas: Cuenta[]; onListo: () => void }) {
  const [tipo, setTipo] = useState('extracto')
  const [cuenta, setCuenta] = useState(cuentas[0]?.id ?? '')
  const [archivo, setArchivo] = useState<File | null>(null)
  const [r, setR] = useState<any>(null)
  const [ocupado, setOcupado] = useState(false)
  const subir = async () => {
    if (!archivo) return
    setOcupado(true); setR(null)
    try {
      const fd = new FormData()
      fd.set('tipo', tipo); fd.set('cuenta_id', cuenta); fd.set('archivo', archivo)
      if (/\.pdf$/i.test(archivo.name)) fd.set('texto', await textoDePdf(archivo))
      setR(await api('importar', { method: 'POST', body: fd })); onListo()
    } catch (e: any) { setR({ error: e.message, errores: e.detalle?.errores }) } finally { setOcupado(false) }
  }
  return (
    <div className="card" style={{ padding: 12, display: 'grid', gap: 8 }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <select value={tipo} onChange={(e) => setTipo(e.target.value)}><option value="extracto">Extracto (PDF o CSV)</option><option value="echeqs_recibidos">eCheqs recibidos</option><option value="echeqs_emitidos">eCheqs emitidos</option></select>
        {tipo === 'extracto' && <select value={cuenta} onChange={(e) => setCuenta(e.target.value)}>{cuentas.map((c) => <option key={c.id} value={c.id}>{c.alias}</option>)}</select>}
        <input type="file" accept=".pdf,.csv,.txt" onChange={(e) => setArchivo(e.target.files?.[0] ?? null)} />
        <button className="btn btn-primary" disabled={!archivo || ocupado || (tipo === 'extracto' && !cuenta)} onClick={subir}>{ocupado ? 'Importando…' : 'Importar'}</button>
      </div>
      <div style={{ fontSize: 12, opacity: 0.7 }}>Se puede subir el mismo período más de una vez (PDF y CSV, superpuestos): lo repetido no se duplica. Si el saldo o los totales del banco no cierran, no se guarda nada.</div>
      {r && (r.error ? <div style={{ color: 'var(--danger, #b42318)' }}>{r.error}{r.errores?.length ? <ul>{r.errores.slice(0, 8).map((e: string, i: number) => <li key={i}>{e}</li>)}</ul> : null}</div>
        : r.duplicado ? <div>{r.mensaje}</div>
        : <div style={{ fontSize: 14 }}>
            {r.cheques != null ? <>Cheques leídos: {r.cheques} · cruzados con movimientos: {r.cruzados}</> : <>
              Leídos {r.leidos} · nuevos {r.nuevos} · ya cargados {r.ya_cargados} · conflictos de saldo {r.conflictos} · pareos entre cuentas {r.pares} · cheques cruzados {r.cruzados}
              <div>Clasificados solos: {r.metricas?.automatizacion?.n} % de los movimientos ({r.metricas?.automatizacion?.importe} % del importe) · pendientes: {r.metricas?.pendientes?.n}</div>
              {r.dias_distintos?.length > 0 && <div>Días donde la base ya tenía más movimientos que este archivo: {r.dias_distintos.map((d: any) => d.dia).join(', ')}</div>}
            </>}
          </div>)}
    </div>
  )
}

function Reglas() {
  const [reglas, setReglas] = useState<Regla[] | null>(null)
  const cargar = useCallback(() => { api<{ reglas: Regla[] }>('reglas').then((r) => setReglas(r.reglas)).catch(() => setReglas([])) }, [])
  useEffect(cargar, [cargar])
  if (!reglas) return <div className="card" style={{ padding: 12 }}>Cargando…</div>
  return (
    <div className="card" style={{ padding: 12, overflowX: 'auto' }}>
      <table className="table" style={{ fontSize: 13 }}>
        <thead><tr><th>Prioridad</th><th>Banco</th><th>Condición</th><th>Clasifica como</th><th /></tr></thead>
        <tbody>{reglas.map((r) => (
          <tr key={r.id}><td>{r.prioridad}</td><td>{r.banco}</td><td><code style={{ fontSize: 12 }}>{JSON.stringify(r.condicion)}</code></td>
            <td>{r.aBandeja ? 'Pendiente (sugiere ' : ''}{r.categoria}{r.detalle ? ` › ${r.detalle}` : ''}{r.aBandeja ? ')' : ''} · {TRATAMIENTOS.find(([k]) => k === r.tratamiento)?.[1] ?? r.tratamiento}</td>
            <td><button className="btn" onClick={() => api('reglas', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: r.id, activa: false }) }).then(cargar)}>Desactivar</button></td></tr>))}</tbody>
      </table>
    </div>
  )
}

function Resumen() {
  const [filas, setFilas] = useState<FilaResumen[] | null>(null)
  useEffect(() => { api<{ filas: FilaResumen[] }>(`resumen?desde=${new Date().getFullYear()}-01-01`).then((r) => setFilas(r.filas)).catch(() => setFilas([])) }, [])
  const tabla = useMemo(() => {
    const meses = Array.from(new Set((filas ?? []).map((f) => f.mes))).sort()
    const porCat = new Map<string, Map<string, number>>()
    for (const f of filas ?? []) {
      if (f.tratamiento === 'traspaso_propio') continue // entre cuentas propias no es ingreso ni gasto
      const k = f.estado === 'bandeja' ? '⏳ PENDIENTES' : `${f.categoria ?? '—'}`
      if (!porCat.has(k)) porCat.set(k, new Map())
      porCat.get(k)!.set(f.mes, (porCat.get(k)!.get(f.mes) ?? 0) + Number(f.total_c))
    }
    return { meses, filas: Array.from(porCat).sort(([a], [b]) => a.localeCompare(b)) }
  }, [filas])
  if (!filas) return <div className="card" style={{ padding: 12 }}>Cargando…</div>
  return (
    <div className="card" style={{ padding: 12, overflowX: 'auto' }}>
      <div style={{ fontSize: 12, opacity: 0.7, marginBottom: 6 }}>Movimientos reales de las cuentas importadas, por categoría y mes. No incluye traspasos entre cuentas propias.</div>
      <table className="table" style={{ fontSize: 13 }}>
        <thead><tr><th>Categoría</th>{tabla.meses.map((m) => <th key={m} style={{ textAlign: 'right' }}>{m.slice(0, 7)}</th>)}</tr></thead>
        <tbody>{tabla.filas.map(([cat, porMes]) => <tr key={cat}><td>{cat}</td>{tabla.meses.map((m) => <td key={m} style={{ textAlign: 'right' }}>{porMes.has(m) ? pesos(porMes.get(m)!) : ''}</td>)}</tr>)}</tbody>
      </table>
    </div>
  )
}

function Parametros() {
  const [f, setF] = useState({ mes: `${hoy().slice(0, 7)}-01`, clave: 'aguinaldo', valor: '', naturaleza: 'real', nota: '' })
  const [msg, setMsg] = useState('')
  return (
    <div className="card" style={{ padding: 12, display: 'grid', gap: 8 }}>
      <div style={{ fontSize: 12, opacity: 0.7 }}>Importes que no salen de los extractos. El aguinaldo se carga como importe (no se calcula). Las cargas usan el F.931 real; si falta, se muestran como estimadas.</div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <input type="month" value={f.mes.slice(0, 7)} onChange={(e) => setF({ ...f, mes: `${e.target.value}-01` })} />
        <select value={f.clave} onChange={(e) => setF({ ...f, clave: e.target.value })}>
          <option value="aguinaldo">Aguinaldo</option><option value="f931">F.931 (cargas sociales)</option><option value="fima_ars">FIMA $</option><option value="fima_usd">FIMA US$</option><option value="cuenta_usd">Cuenta US$</option><option value="mep">Dólar MEP</option><option value="otros_haberes">Otros haberes</option>
        </select>
        <input type="number" step="0.01" placeholder="Importe" value={f.valor} onChange={(e) => setF({ ...f, valor: e.target.value })} />
        <select value={f.naturaleza} onChange={(e) => setF({ ...f, naturaleza: e.target.value })}><option value="real">Real</option><option value="estimado">Estimado</option><option value="provisionado">Provisionado</option><option value="proyectado">Proyectado</option></select>
        <input placeholder="Nota" value={f.nota} onChange={(e) => setF({ ...f, nota: e.target.value })} />
        <button className="btn btn-primary" disabled={!f.valor} onClick={() => api('parametros', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...f, valor: Number(f.valor) }) }).then(() => setMsg('Guardado')).catch((e) => setMsg(e.message))}>Guardar</button>
        {msg && <span>{msg}</span>}
      </div>
    </div>
  )
}

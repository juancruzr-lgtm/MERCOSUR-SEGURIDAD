'use client'
// Mis finanzas — solapas de trabajo: alta de cuentas, Pendientes/Movimientos (selección
// múltiple, clasificar, crear regla, exportar), Importar, Reglas y Parámetros (grilla por mes).
import { useCallback, useEffect, useMemo, useState } from 'react'
import { textoDePdf } from '@/lib/pdf-imagen'
import { Nota, Sello, TablaScroll, api, mesCorto, pesos, type Cuenta, type Naturaleza, type ParametroFila } from './comun'

type Mov = { id: string; cuenta_id: string; fecha: string; importe_c: number; descripcion: string; contraparte: string | null; categoria: string | null; detalle: string | null; tratamiento: string; estado: string; origen: string | null; motivo_bandeja: string | null; sugerencia: string | null; par_id: string | null }
type Regla = { id: string; prioridad: number; banco: string; categoria: string; detalle?: string | null; tratamiento: string; aBandeja?: boolean; condicion: Record<string, unknown> }

export const TRATAMIENTOS: [string, string][] = [
  ['operativo', 'Operativo (empresa)'], ['personal', 'Gasto personal'], ['socio', 'Transferencia a socio'], ['traspaso_propio', 'Entre cuentas propias'],
  ['inversion', 'Inversión'], ['deuda_vieja', 'Deuda anterior'], ['reverso', 'Reverso / devolución'],
]
const MOTIVOS: Record<string, string> = {
  sin_regla: 'Sin regla', credito_sin_ordenante: 'Crédito sin ordenante', transferencia_sin_destino: 'Transferencia sin destino',
  echeq_sin_librador: 'eCheq sin librador', cheque_sin_beneficiario: 'Cheque sin beneficiario', comercio_ambiguo: 'Comercio ambiguo', revisar: 'A revisar',
}
const hoy = () => new Date().toISOString().slice(0, 10)

export function AltaCuenta({ onListo }: { onListo: () => void }) {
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

/** Lista de movimientos. `inicial` llega del drill-down del Flujo (mes + categoría o tratamiento). */
export function Lista({ estadoFiltro, alias, onCambio, inicial }: { estadoFiltro?: 'bandeja'; alias: Map<string, string>; onCambio: () => void; inicial?: { desde: string; hasta: string; tratamiento?: string; categoria?: string } }) {
  const [filtro, setFiltro] = useState({ desde: inicial?.desde ?? `${hoy().slice(0, 7)}-01`, hasta: inicial?.hasta ?? hoy(), tratamiento: inicial?.tratamiento ?? '', texto: '' })
  const [categoria, setCategoria] = useState(inicial?.categoria ?? '')
  const [movs, setMovs] = useState<Mov[] | null>(null)
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [msg, setMsg] = useState('')
  const cargar = useCallback(() => {
    const q = new URLSearchParams(estadoFiltro ? { estado: 'bandeja' } : { desde: filtro.desde, hasta: filtro.hasta, ...(filtro.tratamiento ? { tratamiento: filtro.tratamiento } : {}) })
    setMovs(null); setSel(new Set())
    api<{ movimientos: Mov[] }>(`movimientos?${q}`).then((r) => setMovs(r.movimientos)).catch((e) => setMsg(e.message))
  }, [estadoFiltro, filtro.desde, filtro.hasta, filtro.tratamiento])
  useEffect(cargar, [cargar])
  const visibles = useMemo(() => (movs ?? []).filter((m) => (!categoria || (m.estado !== 'bandeja' && (m.categoria ?? 'SIN CATEGORÍA') === categoria))
    && (!filtro.texto || `${m.descripcion} ${m.categoria ?? ''} ${m.detalle ?? ''}`.toLowerCase().includes(filtro.texto.toLowerCase()))), [movs, filtro.texto, categoria])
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
        {categoria && <button className="btn" title="Quitar el filtro de categoría" onClick={() => setCategoria('')}>Categoría: {categoria} ✕</button>}
        <input placeholder="Buscar" value={filtro.texto} onChange={(e) => setFiltro({ ...filtro, texto: e.target.value })} />
        {msg && <span style={{ fontSize: 13 }}>{msg}</span>}
      </div>
      {sel.size > 0 && <Clasificador categorias={categorias} cantidad={sel.size} pideMotivo={!estadoFiltro} onAplicar={(d) => confirmar(Array.from(sel), d)} />}
      {!movs ? <div>Cargando…</div> : visibles.length === 0 ? <div>{estadoFiltro ? 'No hay pendientes.' : 'Sin movimientos en el período.'}</div> : (
        <TablaScroll>
          <table className="table" style={{ fontSize: 13 }}>
            <thead><tr><th><input type="checkbox" aria-label="Seleccionar todos" checked={sel.size === visibles.length} onChange={(e) => setSel(e.target.checked ? new Set(visibles.map((m) => m.id)) : new Set())} /></th><th>Fecha</th><th>Cuenta</th><th style={{ textAlign: 'right' }}>Importe</th><th>Descripción</th><th>{estadoFiltro ? 'Motivo / sugerencia' : 'Clasificación'}</th></tr></thead>
            <tbody>{visibles.map((m) => (
              <tr key={m.id}>
                <td><input type="checkbox" checked={sel.has(m.id)} onChange={(e) => { const s = new Set(sel); e.target.checked ? s.add(m.id) : s.delete(m.id); setSel(s) }} /></td>
                <td style={{ whiteSpace: 'nowrap' }}>{m.fecha}</td><td>{alias.get(m.cuenta_id) ?? '—'}</td>
                <td style={{ textAlign: 'right', whiteSpace: 'nowrap', color: m.importe_c < 0 ? 'var(--danger, #b42318)' : undefined }}>{pesos(m.importe_c)}</td>
                <td style={{ maxWidth: 420, minWidth: 180 }}>{m.descripcion.split(' | ').map((p, i) => <div key={i} style={i ? { opacity: 0.7 } : undefined}>{p}</div>)}</td>
                <td>{m.estado === 'bandeja'
                  ? <>{MOTIVOS[m.motivo_bandeja ?? ''] ?? m.motivo_bandeja}{m.sugerencia && <div style={{ opacity: 0.7 }}>Sugerido: {m.sugerencia}</div>}</>
                  : <>{m.categoria}{m.detalle && ` › ${m.detalle}`}<div style={{ opacity: 0.7 }}>{TRATAMIENTOS.find(([k]) => k === m.tratamiento)?.[1] ?? m.tratamiento}{m.par_id && ' · pareado'}{m.origen && ` · ${m.origen}`}</div></>}</td>
              </tr>))}</tbody>
          </table>
        </TablaScroll>
      )}
    </div>
  )
}

export function Clasificador({ categorias, cantidad, pideMotivo, onAplicar }: { categorias: string[]; cantidad: number; pideMotivo: boolean; onAplicar: (d: { categoria: string; detalle: string; tratamiento: string; crear_regla: string; motivo?: string }) => void }) {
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

export function Importar({ cuentas, onListo }: { cuentas: Cuenta[]; onListo: () => void }) {
  const [tipo, setTipo] = useState('extracto')
  const [cuenta, setCuenta] = useState('auto')
  const [archivos, setArchivos] = useState<File[]>([])
  const [res, setRes] = useState<{ nombre: string; cuenta?: string; r: any }[]>([])
  const [ocupado, setOcupado] = useState<string | null>(null)
  // Cuenta automática por el nombre que pone cada banco a sus archivos (si no se reconoce, hay que elegirla).
  const cuentaDe = (f: File): Cuenta | undefined => {
    if (cuenta !== 'auto') return cuentas.find((c) => c.id === cuenta)
    const n = f.name.toLowerCase()
    const banco = /^\d{6,}_rc_me_|bee|^[0-9a-f]{16}\.(csv|txt)$/.test(n) ? 'municipal' : /galicia|extracto/.test(n) ? 'galicia' : null
    const deBanco = cuentas.filter((c) => c.banco === banco && c.activa !== false)
    return deBanco.length === 1 ? deBanco[0] : undefined
  }
  // Uno por uno, en orden de nombre (los bancos ponen la fecha en el nombre); si uno falla, sigue.
  const subir = async () => {
    const lista = [...archivos].sort((a, b) => a.name.localeCompare(b.name, 'es', { numeric: true }))
    setRes([])
    let alguno = false
    for (const archivo of lista) {
      setOcupado(archivo.name)
      const c = tipo === 'extracto' ? cuentaDe(archivo) : undefined
      let r: any
      if (tipo === 'extracto' && !c) r = { error: 'No se reconoce el banco por el nombre del archivo: elegí la cuenta y subilo aparte' }
      else {
        try {
          const fd = new FormData()
          fd.set('tipo', tipo); fd.set('cuenta_id', c?.id ?? ''); fd.set('archivo', archivo)
          if (/\.pdf$/i.test(archivo.name)) fd.set('texto', await textoDePdf(archivo))
          r = await api(tipo === 'libro_iva' || tipo === 'ddjj' ? 'impuestos' : 'importar', { method: 'POST', body: fd }); alguno = true
        } catch (e: any) { r = { error: e.message, errores: e.detalle?.errores } }
      }
      setRes((x) => [...x, { nombre: archivo.name, cuenta: c?.alias, r }])
    }
    setOcupado(null)
    if (alguno) onListo()
  }
  const ok = res.filter((x) => !x.r.error).length
  return (
    <div className="card" style={{ padding: 12, display: 'grid', gap: 8 }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <select value={tipo} onChange={(e) => setTipo(e.target.value)}><option value="extracto">Extracto (PDF o CSV)</option><option value="echeqs_recibidos">eCheqs recibidos</option><option value="echeqs_emitidos">eCheqs emitidos</option><option value="libro_iva">Libro IVA Digital (.zip de ARCA)</option><option value="ddjj">Declaración jurada de IVA (PDF de ARCA)</option></select>
        {tipo === 'extracto' && <select value={cuenta} onChange={(e) => setCuenta(e.target.value)}><option value="auto">Cuenta: automática por archivo</option>{cuentas.map((c) => <option key={c.id} value={c.id}>{c.alias}</option>)}</select>}
        <input type="file" multiple accept={tipo === 'libro_iva' ? '.zip' : tipo === 'ddjj' ? '.pdf' : '.pdf,.csv,.txt'} onChange={(e) => { setArchivos(Array.from(e.target.files ?? [])); setRes([]) }} />
        <button className="btn btn-primary" disabled={!archivos.length || Boolean(ocupado)} onClick={subir}>
          {ocupado ? `Importando ${res.length + 1} de ${archivos.length}…` : archivos.length > 1 ? `Importar ${archivos.length} archivos` : 'Importar'}</button>
      </div>
      <Nota>Podés elegir varios archivos juntos: se importan de a uno, en orden, y si uno falla siguen los demás. Se puede subir el mismo período más de una vez (PDF y CSV, superpuestos): lo repetido no se duplica. Si el saldo o los totales del banco no cierran, ese archivo no se guarda.</Nota>
      {ocupado && <div style={{ fontSize: 13 }}>Procesando {ocupado}…</div>}
      {res.length > 0 && (
        <TablaScroll>
          <table style={{ fontSize: 13, width: '100%' }}>
            <thead><tr><th style={{ textAlign: 'left' }}>Archivo</th><th style={{ textAlign: 'left' }}>Cuenta</th><th>Leídos</th><th>Nuevos</th><th>Ya cargados</th><th>Bandeja</th><th>Conflictos</th><th style={{ textAlign: 'left' }}>Resultado</th></tr></thead>
            <tbody>{res.map(({ nombre, cuenta: al, r }, i) => (
              <tr key={i}>
                <td>{nombre}</td><td>{al ?? '—'}</td>
                {r.error || r.duplicado || r.ddjj ? <td colSpan={5} /> : r.periodo != null
                  ? <><td style={{ textAlign: 'right' }}>{r.comprobantes}</td><td colSpan={4} /></>
                  : r.cheques != null
                  ? <><td style={{ textAlign: 'right' }}>{r.cheques}</td><td colSpan={4} /></>
                  : <><td style={{ textAlign: 'right' }}>{r.leidos}</td><td style={{ textAlign: 'right' }}>{r.nuevos}</td><td style={{ textAlign: 'right' }}>{r.ya_cargados}</td>
                    <td style={{ textAlign: 'right' }}>{r.metricas?.pendientes?.n ?? '—'}</td><td style={{ textAlign: 'right' }}>{r.conflictos}</td></>}
                <td style={r.error ? { color: 'var(--danger, #f87171)' } : undefined}>
                  {r.error ? <>{r.error}{r.errores?.length ? <ul style={{ margin: '2px 0 0 16px' }}>{r.errores.slice(0, 5).map((e: string, k: number) => <li key={k}>{e}</li>)}</ul> : null}</>
                    : r.duplicado ? r.mensaje
                    : r.ddjj ? `OK · DDJJ de IVA ${r.periodo.slice(5, 7)}/${r.periodo.slice(0, 4)} (${r.secuencia ? `rectificativa ${r.secuencia}` : 'original'})${r.ya_cargada ? ' · ya estaba cargada' : ''} · cierra al centavo${r.coincide_libro === true ? ' · débito y crédito iguales al Libro IVA' : r.coincide_libro === false ? ' · débito o crédito distintos del Libro IVA (se informa en Impuestos)' : ' · sin Libro IVA del mes para cotejar'}`
                    : r.periodo != null ? `OK · Libro IVA ${r.periodo.slice(5, 7)}/${r.periodo.slice(0, 4)} (secuencia ${r.secuencia}) · cuadra con el XML · ventas vinculadas a Facturación: ${r.ventas_vinculadas}${r.diferencias_facturacion ? ` · ${r.diferencias_facturacion} con diferencias (se informan en Impuestos)` : ''}`
                    : r.cheques != null ? `OK · cruzados con movimientos: ${r.cruzados}`
                    : `OK · pareos ${r.pares ?? 0} · clasificados solos ${r.metricas?.automatizacion?.n ?? '—'} %${r.dias_distintos?.length ? ` · días con más movimientos en la base: ${r.dias_distintos.map((d: any) => d.dia).join(', ')}` : ''}${r.avisos?.length ? ` · ${r.avisos.join(' · ')}` : ''}`}
                </td>
              </tr>))}</tbody>
          </table>
          {!ocupado && <div style={{ fontSize: 13, marginTop: 6 }}>{ok} de {res.length} archivo(s) sin error.</div>}
        </TablaScroll>)}
    </div>
  )
}

export function Reglas() {
  const [reglas, setReglas] = useState<Regla[] | null>(null)
  const cargar = useCallback(() => { api<{ reglas: Regla[] }>('reglas').then((r) => setReglas(r.reglas)).catch(() => setReglas([])) }, [])
  useEffect(cargar, [cargar])
  if (!reglas) return <div className="card" style={{ padding: 12 }}>Cargando…</div>
  return (
    <div className="card" style={{ padding: 12 }}>
      <TablaScroll>
        <table className="table" style={{ fontSize: 13 }}>
          <thead><tr><th>Prioridad</th><th>Banco</th><th>Condición</th><th>Clasifica como</th><th /></tr></thead>
          <tbody>{reglas.map((r) => (
            <tr key={r.id}><td>{r.prioridad}</td><td>{r.banco}</td><td><code style={{ fontSize: 12 }}>{JSON.stringify(r.condicion)}</code></td>
              <td>{r.aBandeja ? 'Pendiente (sugiere ' : ''}{r.categoria}{r.detalle ? ` › ${r.detalle}` : ''}{r.aBandeja ? ')' : ''} · {TRATAMIENTOS.find(([k]) => k === r.tratamiento)?.[1] ?? r.tratamiento}</td>
              <td><button className="btn" onClick={() => api('reglas', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: r.id, activa: false }) }).then(cargar)}>Desactivar</button></td></tr>))}</tbody>
        </table>
      </TablaScroll>
    </div>
  )
}

// ---------- Parámetros ----------
export const CLAVES: { k: string; t: string; u: 'ars' | 'usd' | 'h' }[] = [
  { k: 'facturado_neto', t: 'Facturado neto', u: 'ars' }, { k: 'sueldo_neto', t: 'Sueldo neto', u: 'ars' }, { k: 'extras', t: 'Horas extras', u: 'ars' },
  { k: 'f931', t: 'F.931 (cargas sociales)', u: 'ars' }, { k: 'aguinaldo', t: 'Aguinaldo', u: 'ars' }, { k: 'otros_haberes', t: 'Otros haberes', u: 'ars' },
  { k: 'estructura', t: 'Estructura', u: 'ars' }, { k: 'drei', t: 'DReI', u: 'ars' }, { k: 'iibb', t: 'Ingresos Brutos', u: 'ars' }, { k: 'horas', t: 'Horas', u: 'h' },
  { k: 'fima_ars', t: 'FIMA $', u: 'ars' }, { k: 'fima_usd', t: 'FIMA US$', u: 'usd' }, { k: 'cuenta_usd', t: 'Cuenta US$', u: 'usd' }, { k: 'mep', t: 'Dólar MEP', u: 'ars' },
]
const NATS: Naturaleza[] = ['real', 'estimado', 'provisionado', 'proyectado']
const fmtParam = (u: 'ars' | 'usd' | 'h', v: number) => u === 'h' ? `${v.toLocaleString('es-AR', { maximumFractionDigits: 1 })} h`
  : `${u === 'usd' ? 'US$ ' : '$ '}${v.toLocaleString('es-AR', { maximumFractionDigits: 2 })}`

export function Parametros({ meses, precarga, onGuardado }: { meses: string[]; precarga?: { mes: string; clave: string } | null; onGuardado?: () => void }) {
  const [f, setF] = useState({ mes: precarga?.mes ?? `${hoy().slice(0, 7)}-01`, clave: precarga?.clave ?? 'aguinaldo', valor: '', naturaleza: 'real', nota: '' })
  const [msg, setMsg] = useState('')
  const [params, setParams] = useState<ParametroFila[] | null>(null)
  const desde = meses[0]?.slice(0, 10) ?? `${hoy().slice(0, 7)}-01`
  const cargar = useCallback(() => { api<{ parametros: ParametroFila[] }>(`resumen?desde=${desde}`).then((r) => setParams(r.parametros ?? [])).catch((e) => { setParams([]); setMsg(e.message) }) }, [desde])
  useEffect(cargar, [cargar])
  const celda = (clave: string, mes: string) => params?.find((p) => p.clave === clave && p.mes.slice(0, 7) === mes.slice(0, 7))
  const natOk = (n: string): Naturaleza => (NATS.includes(n as Naturaleza) ? (n as Naturaleza) : 'estimado')
  return (
    <div className="card" style={{ padding: 12, display: 'grid', gap: 8 }}>
      <Nota>Importes que no salen de los extractos. El aguinaldo se carga como importe (no se calcula). Las cargas usan el F.931 real; si falta, se muestran como estimadas. Tocá una celda para cargarla o corregirla.</Nota>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <input type="month" aria-label="Mes" value={f.mes.slice(0, 7)} onChange={(e) => setF({ ...f, mes: `${e.target.value}-01` })} />
        <select aria-label="Parámetro" value={f.clave} onChange={(e) => setF({ ...f, clave: e.target.value })}>{CLAVES.map((c) => <option key={c.k} value={c.k}>{c.t}</option>)}</select>
        <input type="number" step="0.01" placeholder={f.clave === 'horas' ? 'Horas' : 'Importe en pesos'} value={f.valor} onChange={(e) => setF({ ...f, valor: e.target.value })} />
        <select aria-label="Naturaleza" value={f.naturaleza} onChange={(e) => setF({ ...f, naturaleza: e.target.value })}>{NATS.map((n) => <option key={n} value={n}>{n[0].toUpperCase() + n.slice(1)}</option>)}</select>
        <input placeholder="Nota" value={f.nota} onChange={(e) => setF({ ...f, nota: e.target.value })} />
        <button className="btn btn-primary" disabled={!f.valor} onClick={() => api('parametros', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...f, valor: Number(f.valor) }) }).then(() => { setMsg('Guardado'); cargar(); onGuardado?.() }).catch((e) => setMsg(e.message))}>Guardar</button>
        {msg && <span>{msg}</span>}
      </div>
      {!params ? <div>Cargando…</div> : (
        <TablaScroll>
          <table className="table" style={{ fontSize: 12 }}>
            <thead><tr><th>Parámetro</th>{meses.map((m) => <th key={m} style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{mesCorto(m)}</th>)}</tr></thead>
            <tbody>{CLAVES.map((c) => (
              <tr key={c.k}><td style={{ whiteSpace: 'nowrap' }}>{c.t}</td>{meses.map((m) => {
                const p = celda(c.k, m)
                const elegido = f.clave === c.k && f.mes.slice(0, 7) === m.slice(0, 7)
                return (
                  <td key={m} style={{ textAlign: 'right', whiteSpace: 'nowrap', outline: elegido ? '2px solid var(--accent, #fdba12)' : undefined }}>
                    <button className="btn" style={{ background: 'transparent', border: 'none', padding: 0, color: 'inherit', fontSize: 12, cursor: 'pointer', display: 'grid', justifyItems: 'end', gap: 1, width: '100%' }}
                      title={p ? `Corregir ${c.t} de ${mesCorto(m)}` : `Cargar ${c.t} de ${mesCorto(m)}`}
                      onClick={() => setF({ ...f, mes: m.slice(0, 10), clave: c.k, valor: p ? String(p.valor) : '', naturaleza: p ? natOk(p.naturaleza) : 'real' })}>
                      {p ? <><span>{fmtParam(c.u, Number(p.valor))}</span><span><Sello nat={natOk(p.naturaleza)} /> <span style={{ opacity: 0.6 }}>{p.origen ?? ''}</span></span></> : <span style={{ opacity: 0.4 }}>—</span>}
                    </button>
                  </td>)
              })}</tr>))}</tbody>
          </table>
        </TablaScroll>
      )}
    </div>
  )
}

'use client'
/**
 * Mis finanzas — espacio privado del titular (contenedor y navegación propia).
 *
 * Todo pasa por /api/finanzas/* (sesión del titular, sin caché, con constancia de acceso).
 * Nada se guarda en el navegador: ni localStorage, ni sessionStorage, ni caché del service
 * worker, ni el HTML de la página (los datos llegan sólo por API). El PDF se convierte a
 * texto acá mismo. Nada se manda a servicios externos.
 *
 * Sin alertas ni evaluaciones sobre gastos personales, socios, aguinaldo ni DReI: se
 * clasifican y se muestran como cualquier categoría (decisión del titular).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { descargarExcel, hojasDeLaPagina, hojasGenerales } from '@/lib/finanzas/excel'
import { Leyenda, MesCtx, api, cargarTablero, mesLargo, periodoPorDefecto, type Cuenta, type Destino, type Tablero } from './comun'
import Resumen from './Resumen'
import Flujo from './Flujo'
import Resultado from './Resultado'
import Clientes from './Clientes'
import Simulador from './Simulador'
import Gerente, { Cierre, GerenteCtx, precargarGerente, useGerenteDatos, type Pestana } from './Gerente'
import { unificarResultado } from '@/lib/finanzas/modelo'
import Gastos from './Gastos'
import Familia from './Familia'
import { AltaCuenta, Importar, Lista, Parametros, Reglas } from './Operacion'
import { mesesEntre } from '@/lib/finanzas/tablero'
import { COMPARACIONES } from '@/lib/finanzas/indicadores'
import { ProveedorPanel } from './PanelLateral'
import CostoHoraCliente from './CostoHoraCliente'
import Impuestos from './Impuestos'

export type Seccion = 'cierre' | 'resumen' | 'horas' | 'rentabilidad' | 'familia' | 'gastos' | 'flujo' | 'resultado' | 'clientes' | 'simulador' | 'impuestos' | 'bandeja' | 'movimientos' | 'importar' | 'reglas' | 'parametros'
const ANALISIS: Seccion[] = ['cierre', 'resumen', 'horas', 'rentabilidad', 'familia', 'gastos', 'flujo', 'resultado', 'clientes', 'simulador', 'impuestos']
const TODAS: Seccion[] = [...ANALISIS, 'bandeja', 'movimientos', 'importar', 'reglas', 'parametros']
/** Sección donde quedó cada pestaña del ex Tablero del gerente (los enlaces internos siguen nombrando la pestaña). */
const SECCION_DE: Record<Pestana, Seccion> = {
  decisiones: 'cierre', horas: 'horas', composicion: 'horas', cobrado: 'flujo', caja: 'flujo', contribucion: 'rentabilidad', margen: 'rentabilidad',
  gastos: 'gastos', detalle: 'gastos', tarjetas: 'gastos', eventuales: 'resultado', costos: 'importar',
}
/** Vista y mes en la dirección de la página (`&vista=…&mes=…`): «Atrás» vuelve a la vista anterior y el enlace se puede guardar. */
const deUrl = () => {
  if (typeof window === 'undefined') return { vista: null as Seccion | null, mes: '' }
  const q = new URLSearchParams(window.location.search)
  const v = q.get('vista') as Seccion | null
  const m = q.get('mes') ?? ''
  return { vista: v && TODAS.includes(v) ? v : null, mes: /^\d{4}-\d{2}$/.test(m) ? `${m}-01` : '' }
}
const aUrl = (vista: Seccion, mes: string, empujar: boolean) => {
  try {
    const q = new URLSearchParams(window.location.search)
    if (q.get('vista') === vista && (q.get('mes') ?? '') === mes.slice(0, 7)) return
    q.set('vista', vista)
    if (mes) q.set('mes', mes.slice(0, 7)); else q.delete('mes')
    const url = `${window.location.pathname}?${q.toString()}`
    if (empujar) window.history.pushState({ vista }, '', url); else window.history.replaceState({ vista }, '', url)
  } catch { /* sin historial: la navegación sigue en memoria */ }
}

export default function FinanzasPanel({ seccionInicial = 'resumen' }: { seccionInicial?: Seccion } = {}) {
  const [seccion, setSeccion] = useState<Seccion>(() => deUrl().vista ?? seccionInicial)
  const [mes, setMes] = useState(() => deUrl().mes)
  const [comp, setComp] = useState('anterior')
  const empujar = useRef(false)
  const [estado, setEstado] = useState<{ bandeja: number; cuentas: Cuenta[] } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [periodo, setPeriodo] = useState(periodoPorDefecto)
  const [tablero, setTablero] = useState<Tablero | null>(null)
  const [errTablero, setErrTablero] = useState<string | null>(null)
  const [cargando, setCargando] = useState(false)
  const [destino, setDestino] = useState<Destino | null>(null)
  const [version, setVersion] = useState(0)

  const cargarEstado = useCallback(() => { api('estado').then(setEstado).catch((e) => setError(e.message)) }, [])
  const recargar = useCallback(() => { cargarEstado(); setVersion((v) => v + 1) }, [cargarEstado])
  // Al abrir sólo se pide el estado: antes se llamaba a «recargar», que subía la versión y volvía a pedir
  // el tablero y el gerente (dos veces cada uno, compitiendo entre sí en el servidor).
  useEffect(cargarEstado, [cargarEstado])
  useEffect(() => {
    if (periodo.desde > periodo.hasta) return
    let vivo = true
    setCargando(true); setErrTablero(null)
    precargarGerente(periodo.desde, periodo.hasta)
    cargarTablero(periodo.desde, periodo.hasta).then((t) => { if (vivo) setTablero(t) }).catch((e) => { if (vivo) setErrTablero(e.message) }).finally(() => { if (vivo) setCargando(false) })
    return () => { vivo = false }
  }, [periodo.desde, periodo.hasta, version])

  // La vista nueva agrega un paso al historial; el cambio de mes sólo actualiza la dirección.
  useEffect(() => { aUrl(seccion, mes, empujar.current); empujar.current = false }, [seccion, mes])
  useEffect(() => {
    const atras = () => { const u = deUrl(); if (!new URLSearchParams(window.location.search).get('page')?.startsWith('finanzas')) return; setDestino(null); setSeccion(u.vista ?? 'resumen'); if (u.mes) setMes(u.mes) }
    window.addEventListener('popstate', atras)
    return () => window.removeEventListener('popstate', atras)
  }, [])
  const ir = (d: Destino) => { empujar.current = true; setDestino(d); setSeccion(d.seccion === 'gerente' ? SECCION_DE[d.pestana as Pestana] ?? 'resumen' : d.seccion) }
  const elegir = (s: Seccion) => { empujar.current = true; setDestino(null); setSeccion(s) }

  if (error) return <div className="card" style={{ padding: 16 }}>{error}</div>
  if (!estado) return <div className="card" style={{ padding: 16 }}>Cargando…</div>
  const alias = new Map(estado.cuentas.map((c) => [c.id, c.alias]))
  // Análisis (mismo modelo económico) y, aparte, la carga y clasificación de datos.
  const menu: [Seccion, string][] = [
    ['resumen', 'Resumen económico'], ['resultado', 'Resultado y costos'], ['horas', 'Horas, precios y costos'], ['rentabilidad', 'Rentabilidad por cliente'], ['gastos', 'Gastos y estructura'],
    ['familia', 'Economía familiar'], ['flujo', 'Caja y respaldo'], ['impuestos', 'Impuestos'], ['simulador', 'Simulaciones'],
  ]
  const accesos: [Seccion, string, boolean][] = [
    ['cierre', `✅ Cierre del mes${estado.bandeja ? ` (${estado.bandeja} sin clasificar)` : ''}`, seccion === 'cierre' || seccion === 'bandeja'],
    ['importar', '⬆ Importar', seccion === 'importar'], ['movimientos', '☰ Movimientos', seccion === 'movimientos'],
    ['parametros', '⚙ Configuración', seccion === 'parametros' || seccion === 'reglas'],
  ]
  const menuDatos: [Seccion, string][] = [
    ['cierre', `✅ Cierre del mes${estado.bandeja ? ` (${estado.bandeja} sin clasificar)` : ''}`], ['movimientos', 'Movimientos'], ['importar', 'Importar'], ['reglas', 'Reglas'], ['parametros', 'Parámetros'],
  ]
  const analisis = ANALISIS.includes(seccion)
  const drill = destino?.seccion === 'movimientos' ? destino : null
  const precarga = destino?.seccion === 'parametros' ? destino : null

  return (
    <div className="fin-panel" style={{ display: 'grid', gap: 12, minWidth: 0, maxWidth: '100%' }}>
      <style>{'.fin-panel select,.fin-panel input:not([type=checkbox]):not([type=radio]):not([type=file]),.fin-panel textarea{background:#0f172a;color:#e2e8f0;border:1px solid #334155;border-radius:6px;padding:4px 6px;color-scheme:dark}.fin-panel option{background:#0f172a;color:#e2e8f0}'
        // Botones con aspecto de botón (borde, relleno, hover, presionado y deshabilitado). Los que llevan
        // estilo en línea (p. ej. enlaces sin borde) lo conservan: el estilo en línea manda.
        + '.fin-panel .btn,.fin-panel input[type=file]::file-selector-button{display:inline-flex;align-items:center;gap:4px;background:#1e293b;color:#e2e8f0;border:1px solid #475569;border-radius:8px;padding:6px 12px;font-weight:600;cursor:pointer;box-shadow:0 1px 2px rgba(0,0,0,.35);transition:background .12s,border-color .12s,transform .05s}'
        + '.fin-panel .btn:hover:not(:disabled),.fin-panel input[type=file]::file-selector-button:hover{background:#334155;border-color:#64748b}'
        + '.fin-panel .btn:active:not(:disabled){transform:translateY(1px);box-shadow:none}'
        + '.fin-panel .btn:focus-visible{outline:2px solid #60a5fa;outline-offset:2px}'
        + '.fin-panel .btn-primary{background:#2563eb;border-color:#3b82f6;color:#fff}'
        + '.fin-panel .btn-primary:hover:not(:disabled){background:#1d4ed8;border-color:#60a5fa}'
        + '.fin-panel .btn[aria-pressed=true]{background:#1e3a8a;border-color:#3b82f6}'
        + '.fin-panel .btn:disabled{opacity:.45;cursor:not-allowed;box-shadow:none}'
        + '.fin-panel input[type=file]::file-selector-button{margin-right:8px}'
        // Legibilidad: tablas y notas con letra de 14 px como mínimo (los tamaños chicos en línea se agrandan).
        // Sin desborde hacia los costados: una tabla o gráfico ancho se desplaza dentro de su tarjeta, no la página entera.
        + '.fin-panel .card{min-width:0;max-width:100%;overflow-x:auto}'
        + '.fin-panel{font-size:15px}.fin-panel table{font-size:14px!important}.fin-panel th,.fin-panel td{padding:5px 8px}'
        + '.fin-panel [style*="font-size: 10px"],.fin-panel [style*="font-size: 11px"],.fin-panel [style*="font-size: 12px"]{font-size:13.5px!important}'}</style>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, flexWrap: 'wrap' }}>
        <h2 style={{ margin: 0 }}>🔒 Mis finanzas</h2>
        <span style={{ fontSize: 12, opacity: 0.7 }}>Sólo vos lo ves. Cada apertura queda registrada.</span>
      </div>
      {/* Accesos fijos: cierre, carga y configuración. Debajo, las secciones de análisis. */}
      <nav aria-label="Accesos de Mis finanzas" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
        {accesos.map(([k, t, activo]) => <button key={k} className={activo ? 'btn btn-primary' : 'btn'} aria-current={activo ? 'page' : undefined} style={{ whiteSpace: 'nowrap' }} onClick={() => elegir(k)}>{t}</button>)}
      </nav>
      <nav aria-label="Secciones de Mis finanzas" style={{ display: 'flex', gap: 6, overflowX: 'auto', paddingBottom: 2, flexWrap: 'wrap' }}>
        {menu.map(([k, t]) => <button key={k} className={seccion === k ? 'btn btn-primary' : 'btn'} aria-current={seccion === k ? 'page' : undefined} style={{ whiteSpace: 'nowrap' }} onClick={() => elegir(k)}>{t}</button>)}
      </nav>
      {(seccion === 'reglas' || seccion === 'parametros') && (
        <nav aria-label="Configuración" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <span style={{ fontSize: 13, opacity: 0.8 }}>Configuración:</span>
          {([['parametros', 'Parámetros'], ['reglas', 'Reglas de clasificación']] as [Seccion, string][]).map(([k, t]) => <button key={k} className={seccion === k ? 'btn btn-primary' : 'btn'} onClick={() => elegir(k)}>{t}</button>)}
        </nav>
      )}
      {(analisis || seccion === 'parametros') && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <label style={{ fontSize: 13, display: 'flex', gap: 4, alignItems: 'center' }}>Desde <input type="month" value={periodo.desde} max={periodo.hasta} onChange={(e) => e.target.value && setPeriodo({ ...periodo, desde: e.target.value })} /></label>
          <label style={{ fontSize: 13, display: 'flex', gap: 4, alignItems: 'center' }}>Hasta <input type="month" value={periodo.hasta} min={periodo.desde} onChange={(e) => e.target.value && setPeriodo({ ...periodo, hasta: e.target.value })} /></label>
          <button className="btn" onClick={() => setPeriodo(periodoPorDefecto())}>Últimos 12 meses</button>
          {analisis && tablero && (
            <label style={{ fontSize: 13, display: 'flex', gap: 4, alignItems: 'center' }} title="El mismo mes en todas las pantallas. «Último terminado» elige solo el último mes completo.">Mes analizado
              <select value={tablero.meses.includes(mes) ? mes : ''} onChange={(e) => setMes(e.target.value)}>
                <option value="">Último terminado</option>
                {[...tablero.meses].reverse().map((m) => <option key={m} value={m}>{mesLargo(m)}</option>)}
              </select></label>
          )}
          {analisis && (
            <label style={{ fontSize: 13, display: 'flex', gap: 4, alignItems: 'center' }}>Comparar con
              <select value={comp} onChange={(e) => setComp(e.target.value)}>{COMPARACIONES.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></label>
          )}
          {cargando && <span style={{ fontSize: 13, fontWeight: 600, color: '#fbbf24' }}>⏳ Actualizando: las cifras que ves son del período anterior</span>}
          {analisis && <Leyenda />}
        </div>
      )}
      {estado.cuentas.length === 0 && <AltaCuenta onListo={recargar} />}
      <MesCtx.Provider value={{ mes, setMes, comp, setComp }}>
      {/* El análisis queda montado aunque se pase a Movimientos o Importar: al volver no se recalcula todo. */}
      {analisis && errTablero && <div className="card" style={{ padding: 12 }}>{errTablero}</div>}
      {analisis && !errTablero && !tablero && <div className="card" style={{ padding: 12 }}>Cargando…</div>}
      {seccion === 'importar' && <Importar cuentas={estado.cuentas} onListo={recargar} />}
      {!errTablero && tablero && (<div style={{ display: analisis || seccion === 'importar' ? 'grid' : 'none', gap: 12, opacity: cargando ? 0.6 : 1, transition: 'opacity .2s' }}>
            {analisis && tablero.avisos.length > 0 && <div style={{ fontSize: 12, opacity: 0.75 }}>{tablero.avisos.join(' · ')}</div>}
            <Analisis t={tablero} seccion={seccion} bandeja={estado.bandeja} ir={ir} irPendientes={() => elegir('bandeja')} pestana={destino?.seccion === 'gerente' ? destino.pestana as Pestana : undefined} titulo={[...menu, ...menuDatos].find(([k]) => k === seccion)?.[1] ?? seccion} />
          </div>)}
      {seccion === 'bandeja' && <Lista estadoFiltro="bandeja" alias={alias} onCambio={recargar} />}
      {seccion === 'movimientos' && <Lista key={drill ? JSON.stringify(drill) : 'libre'} alias={alias} onCambio={recargar} inicial={drill ?? undefined} />}
      {seccion === 'reglas' && <Reglas />}
      </MesCtx.Provider>
      {seccion === 'parametros' && <Parametros key={precarga ? `${precarga.mes}-${precarga.clave}` : 'libre'} meses={mesesEntre(`${periodo.desde}-01`, `${periodo.hasta}-01`)} precarga={precarga} onGuardado={recargar} />}
    </div>
  )
}

/** Un solo cálculo económico para todas las pantallas: el tablero del gerente manda sobre el resultado heredado. */
function Analisis({ t: tNuevo, seccion, bandeja, ir, irPendientes, pestana, titulo }: { t: Tablero; seccion: Seccion; bandeja: number; ir: (d: Destino) => void; irPendientes: () => void; pestana?: Pestana; titulo: string }) {
  const gerNuevo = useGerenteDatos(tNuevo)
  const tuNuevo = useMemo(() => (gerNuevo.g ? unificarResultado(tNuevo, gerNuevo.g.calculos) : tNuevo), [tNuevo, gerNuevo.g])
  // Mientras se recalcula (otro período o datos recargados) se sigue mostrando el último cálculo COMPLETO,
  // nunca uno a medias: el tablero nuevo con costos todavía sin cargar daba costos en cero.
  const ultimo = useRef<{ t: Tablero; tu: Tablero; ger: typeof gerNuevo } | null>(null)
  if (gerNuevo.g) ultimo.current = { t: tNuevo, tu: tuNuevo, ger: gerNuevo }
  const vigente = ultimo.current
  const recalculando = !gerNuevo.g && !!vigente
  const t = vigente?.t ?? tNuevo, tu = vigente?.tu ?? tuNuevo, ger = vigente?.ger ?? gerNuevo
  const pagina = useRef<HTMLDivElement>(null)
  const [bajando, setBajando] = useState(false)
  const periodo = `${t.desde.slice(0, 7)}_a_${t.hasta.slice(0, 7)}`
  const archivo = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '').toLowerCase()
  const bajar = async (general: boolean) => {
    setBajando(true)
    try {
      if (general) {
        const modelos = 'modelo' in tu ? Object.values((tu as typeof tu & { modelo: Record<string, import('@/lib/finanzas/modelo').ModeloMes> }).modelo) : []
        await descargarExcel(`mis_finanzas_general_${periodo}.xlsx`, hojasGenerales(modelos, ger.g?.calculos ?? [], ger.datos?.tarifas ?? []))
      } else if (pagina.current) {
        await descargarExcel(`mis_finanzas_${archivo(titulo)}_${periodo}.xlsx`, hojasDeLaPagina(pagina.current, titulo))
      }
    } finally { setBajando(false) }
  }
  if (gerNuevo.error) return <div className="card" style={{ padding: 12 }}>No se pudo calcular el modelo económico: {gerNuevo.error}</div>
  if (!ger.g) return <div className="card" style={{ padding: 12 }}>Calculando el modelo económico…</div>
  return (
    <GerenteCtx.Provider value={ger}>
      <ProveedorPanel clave={seccion}>
      {recalculando && <div className="card" style={{ padding: 10, fontWeight: 600, color: '#fbbf24' }}>⏳ Recalculando el modelo económico: hasta que termine ves el cálculo anterior completo.</div>}
      {seccion !== 'importar' && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end' }}>
        <button className="btn" disabled={bajando} onClick={() => bajar(false)} title="Cada tabla de esta página en una hoja, con los números como números">⬇ Excel de esta página</button>
        <button className="btn" disabled={bajando} onClick={() => bajar(true)} title="Resultado por mes, costos por concepto con su respaldo, clientes por mes, aumentos acordados y pendientes, con importes exactos">⬇ Excel general de Mis finanzas</button>
      </div>}
      <div ref={pagina} style={{ display: 'grid', gap: 12, minWidth: 0 }}>
      {seccion === 'resumen' && <Resumen t={tu} bandeja={bandeja} ir={ir} />}
      {seccion === 'horas' && <Gerente key={pestana} t={t} ir={ir} solo={['horas', 'composicion']} inicial={pestana} />}
      {seccion === 'rentabilidad' && <><CostoHoraCliente t={t} ir={ir} /><Gerente key={pestana} t={t} ir={ir} solo={['margen', 'contribucion']} inicial={pestana} /><Clientes t={tu} /></>}
      {seccion === 'cierre' && <Cierre t={t} ir={ir} movSinClasificar={bandeja} irPendientes={irPendientes} />}
      {seccion === 'familia' && <Familia t={t} />}
      {seccion === 'gastos' && <><Gastos t={t} /><Gerente key={pestana} t={t} ir={ir} solo={['gastos', 'detalle', 'tarjetas']} inicial={pestana} /></>}
      {seccion === 'importar' && <Gerente t={t} ir={ir} solo={['costos']} />}
      {seccion === 'flujo' && <><Flujo t={t} ir={ir} /><Gerente t={t} ir={ir} solo={['cobrado']} /><Gerente t={t} ir={ir} solo={['caja']} sinFlujo /></>}
      {seccion === 'resultado' && <><Resultado t={tu} ir={ir} /><Gerente t={t} ir={ir} solo={['eventuales']} /></>}
      {seccion === 'clientes' && <Clientes t={tu} />}
      {seccion === 'simulador' && <Simulador t={t} />}
      {seccion === 'impuestos' && <Impuestos />}
      </div>
      </ProveedorPanel>
    </GerenteCtx.Provider>
  )
}

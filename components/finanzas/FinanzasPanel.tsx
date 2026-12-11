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
import Gerente, { GerenteCtx, precargarGerente, useGerenteDatos, type Pestana } from './Gerente'
import { unificarResultado } from '@/lib/finanzas/modelo'
import Gastos from './Gastos'
import Familia from './Familia'
import { AltaCuenta, Importar, Lista, Parametros, Reglas } from './Operacion'
import { mesesEntre } from '@/lib/finanzas/tablero'
import { leerClave, pasoEnHistorial } from '@/lib/finanzas/navegacion'

export type Seccion = 'resumen' | 'horas' | 'rentabilidad' | 'gerente' | 'familia' | 'gastos' | 'flujo' | 'resultado' | 'clientes' | 'simulador' | 'bandeja' | 'movimientos' | 'importar' | 'reglas' | 'parametros'
const ANALISIS: Seccion[] = ['resumen', 'horas', 'rentabilidad', 'gerente', 'familia', 'gastos', 'flujo', 'resultado', 'clientes', 'simulador', 'bandeja']
const SECCIONES: Seccion[] = [...ANALISIS, 'movimientos', 'importar', 'reglas', 'parametros']
const seccionDeUrl = () => (typeof window === 'undefined' ? null : leerClave(window.location.search, 'fin', SECCIONES))
const destinoDeHistorial = (): Destino | null => {
  const d = typeof window === 'undefined' ? null : (window.history.state as { finDestino?: Destino } | null)?.finDestino
  return d && (d.seccion === 'movimientos' || d.seccion === 'parametros') ? d : null
}

export default function FinanzasPanel({ seccionInicial = 'resumen' }: { seccionInicial?: Seccion } = {}) {
  const [seccion, setSeccion] = useState<Seccion>(() => seccionDeUrl() ?? seccionInicial)
  const [estado, setEstado] = useState<{ bandeja: number; cuentas: Cuenta[] } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [periodo, setPeriodo] = useState(periodoPorDefecto)
  // Mes elegido en cualquier selector «Mes:»: lo comparten todas las pantallas; al cambiar el período general vuelve al mes por defecto.
  const [mesElegido, setMesElegido] = useState<string | null>(null)
  useEffect(() => { setMesElegido(null) }, [periodo.desde, periodo.hasta])
  const mesCtx = useMemo(() => ({ mes: mesElegido, setMes: setMesElegido }), [mesElegido])
  const [tablero, setTablero] = useState<Tablero | null>(null)
  const [errTablero, setErrTablero] = useState<string | null>(null)
  const [cargando, setCargando] = useState(false)
  const [destino, setDestino] = useState<Destino | null>(destinoDeHistorial)
  const [version, setVersion] = useState(0)

  const recargar = useCallback(() => { api('estado').then(setEstado).catch((e) => setError(e.message)); setVersion((v) => v + 1) }, [])
  useEffect(recargar, [recargar])
  useEffect(() => {
    if (periodo.desde > periodo.hasta) return
    let vivo = true
    setCargando(true); setErrTablero(null)
    precargarGerente(periodo.desde, periodo.hasta)
    cargarTablero(periodo.desde, periodo.hasta).then((t) => { if (vivo) setTablero(t) }).catch((e) => { if (vivo) setErrTablero(e.message) }).finally(() => { if (vivo) setCargando(false) })
    return () => { vivo = false }
  }, [periodo.desde, periodo.hasta, version])

  // Cada cambio de pantalla agrega un paso al historial: «Atrás» vuelve a la pantalla anterior de Mis
  // finanzas (con el mismo período, que vive en memoria) en vez de salir. El drill-down a Movimientos o
  // Parámetros viaja en el estado del historial, no en la URL (nada financiero en la dirección).
  const ir = (d: Destino) => { setDestino(d); setSeccion(d.seccion); pasoEnHistorial({ fin: d.seccion, sub: null }, { finDestino: d }) }
  const elegir = (s: Seccion) => { setDestino(null); setSeccion(s); pasoEnHistorial({ fin: s, sub: null }) }
  // Desde «Cierre del mes», el «Ver» de cada decisión abre su sub-pestaña del tablero del gerente.
  const irGerente = (sub: Pestana) => { setDestino(null); setSeccion('gerente'); pasoEnHistorial({ fin: 'gerente', sub }) }
  useEffect(() => {
    const alMoverse = () => { setSeccion(seccionDeUrl() ?? seccionInicial); setDestino(destinoDeHistorial()) }
    window.addEventListener('popstate', alMoverse)
    return () => window.removeEventListener('popstate', alMoverse)
  }, [seccionInicial])

  if (error) return <div className="card" style={{ padding: 16 }}>{error}</div>
  if (!estado) return <div className="card" style={{ padding: 16 }}>Cargando…</div>
  const alias = new Map(estado.cuentas.map((c) => [c.id, c.alias]))
  // Análisis (mismo modelo económico) y, aparte, la carga y clasificación de datos.
  const menu: [Seccion, string][] = [
    ['resumen', 'Resumen económico'], ['resultado', 'Resultado y costos'], ['horas', 'Horas, precios y costos'], ['rentabilidad', 'Rentabilidad por cliente'], ['gastos', 'Gastos y estructura'],
    ['familia', 'Economía familiar'], ['flujo', 'Caja y respaldo'], ['simulador', 'Simulaciones'], ['gerente', 'Tablero del gerente'],
  ]
  const menuDatos: [Seccion, string][] = [
    ['bandeja', 'Cierre del mes'], ['movimientos', 'Movimientos'], ['importar', 'Importar'], ['reglas', 'Reglas'], ['parametros', 'Parámetros'],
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
        + '.fin-panel{font-size:15px}.fin-panel table{font-size:14px!important}.fin-panel th,.fin-panel td{padding:5px 8px}'
        + '.fin-panel [style*="font-size: 10px"],.fin-panel [style*="font-size: 11px"],.fin-panel [style*="font-size: 12px"]{font-size:13.5px!important}'}</style>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, flexWrap: 'wrap' }}>
        <h2 style={{ margin: 0 }}>🔒 Mis finanzas</h2>
        <span style={{ fontSize: 12, opacity: 0.7 }}>Sólo vos lo ves. Cada apertura queda registrada.</span>
      </div>
      <nav aria-label="Secciones de Mis finanzas" style={{ display: 'flex', gap: 6, overflowX: 'auto', paddingBottom: 2, flexWrap: 'wrap' }}>
        {menu.map(([k, t]) => <button key={k} className={seccion === k ? 'btn btn-primary' : 'btn'} aria-current={seccion === k ? 'page' : undefined} style={{ whiteSpace: 'nowrap' }} onClick={() => elegir(k)}>{t}</button>)}
      </nav>
      <nav aria-label="Importación, clasificación y pendientes" style={{ display: 'flex', gap: 6, overflowX: 'auto', paddingBottom: 2, flexWrap: 'wrap', alignItems: 'center' }}>
        <span style={{ fontSize: 12, opacity: 0.7 }}>Importación, clasificación y pendientes:</span>
        {menuDatos.map(([k, t]) => <button key={k} className={seccion === k ? 'btn btn-primary' : 'btn'} aria-current={seccion === k ? 'page' : undefined} style={{ whiteSpace: 'nowrap' }} onClick={() => elegir(k)}>{t}</button>)}
      </nav>
      {(analisis || seccion === 'parametros') && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <label style={{ fontSize: 13, display: 'flex', gap: 4, alignItems: 'center' }}>Desde <input type="month" value={periodo.desde} max={periodo.hasta} onChange={(e) => e.target.value && setPeriodo({ ...periodo, desde: e.target.value })} /></label>
          <label style={{ fontSize: 13, display: 'flex', gap: 4, alignItems: 'center' }}>Hasta <input type="month" value={periodo.hasta} min={periodo.desde} onChange={(e) => e.target.value && setPeriodo({ ...periodo, hasta: e.target.value })} /></label>
          <button className="btn" onClick={() => setPeriodo(periodoPorDefecto())}>Últimos 12 meses</button>
          {mesElegido && analisis && <span style={{ fontSize: 13, display: 'inline-flex', gap: 6, alignItems: 'center' }}>Mes elegido en todas las pantallas: <b>{mesLargo(mesElegido)}</b><button className="btn" style={{ padding: '2px 8px' }} onClick={() => setMesElegido(null)} title="Volver al último mes terminado">✕</button></span>}
          {cargando && <span role="status" style={{ fontSize: 13, opacity: 0.8 }}>Actualizando…</span>}
          {analisis && <Leyenda />}
        </div>
      )}
      {estado.cuentas.length === 0 && <AltaCuenta onListo={recargar} />}
      {analisis && (errTablero ? <div className="card" style={{ padding: 12 }}>{errTablero}</div>
        : !tablero ? <div className="card" style={{ padding: 12 }}>Cargando…</div>
        : <div style={{ display: 'grid', gap: 12, opacity: cargando ? 0.6 : 1, transition: 'opacity .2s' }}>
            {tablero.avisos.length > 0 && <div style={{ fontSize: 12, opacity: 0.75 }}>{tablero.avisos.join(' · ')}</div>}
            <MesCtx.Provider value={mesCtx}><Analisis t={tablero} seccion={seccion} bandeja={estado.bandeja} ir={ir} irGerente={irGerente} titulo={menu.find(([k]) => k === seccion)?.[1] ?? seccion} /></MesCtx.Provider>
          </div>)}
      {seccion === 'bandeja' && <div className="card" style={{ padding: 12, display: 'grid', gap: 8, minWidth: 0 }}><b>2 · Movimientos bancarios sin clasificar ({estado.bandeja})</b><Lista estadoFiltro="bandeja" alias={alias} onCambio={recargar} /></div>}
      {seccion === 'movimientos' && <Lista key={drill ? JSON.stringify(drill) : 'libre'} alias={alias} onCambio={recargar} inicial={drill ?? undefined} />}
      {seccion === 'importar' && <Importar cuentas={estado.cuentas} onListo={recargar} />}
      {seccion === 'reglas' && <Reglas />}
      {seccion === 'parametros' && <Parametros key={precarga ? `${precarga.mes}-${precarga.clave}` : 'libre'} meses={mesesEntre(`${periodo.desde}-01`, `${periodo.hasta}-01`)} precarga={precarga} onGuardado={recargar} />}
    </div>
  )
}

/** Un solo cálculo económico para todas las pantallas: el tablero del gerente manda sobre el resultado heredado. */
function Analisis({ t: tPedido, seccion, bandeja, ir, irGerente, titulo }: { t: Tablero; seccion: Seccion; bandeja: number; ir: (d: Destino) => void; irGerente: (sub: Pestana) => void; titulo: string }) {
  const ger = useGerenteDatos(tPedido)
  // Todas las pantallas usan el tablero con el que se calculó el modelo: nunca se mezclan dos períodos.
  const t = ger.tablero ?? tPedido
  const tu = useMemo(() => (ger.g ? unificarResultado(t, ger.g.calculos) : t), [t, ger.g])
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
  if (ger.error) return <div className="card" style={{ padding: 12 }}>No se pudo calcular el modelo económico: {ger.error}</div>
  if (!ger.g) return <div className="card" style={{ padding: 12 }}>Calculando el modelo económico…</div>
  return (
    <GerenteCtx.Provider value={ger}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end' }}>
        <button className="btn" disabled={bajando} onClick={() => bajar(false)} title="Cada tabla de esta página en una hoja, con los números como números">⬇ Excel de esta página</button>
        <button className="btn" disabled={bajando} onClick={() => bajar(true)} title="Resultado por mes, costos por concepto con su respaldo, clientes por mes, aumentos acordados y pendientes, con importes exactos">⬇ Excel general de Mis finanzas</button>
      </div>
      {ger.actualizando && <div role="status" style={{ fontSize: 13, opacity: 0.85 }}>Actualizando al período elegido… mientras tanto se ven las cifras del período anterior ({mesLargo(t.desde)} a {mesLargo(t.hasta)}).</div>}
      <div ref={pagina} aria-busy={ger.actualizando || undefined} style={{ display: 'grid', gap: 12, minWidth: 0, opacity: ger.actualizando ? 0.6 : 1, transition: 'opacity .2s' }}>
      {seccion === 'resumen' && <Resumen t={tu} bandeja={bandeja} ir={ir} />}
      {seccion === 'horas' && <Gerente t={t} ir={ir} solo={['horas', 'composicion']} />}
      {seccion === 'rentabilidad' && <><Gerente t={t} ir={ir} solo={['margen', 'contribucion']} /><Clientes t={tu} /></>}
      {seccion === 'gerente' && <Gerente t={t} ir={ir} />}
      {seccion === 'familia' && <Familia t={t} />}
      {seccion === 'gastos' && <Gastos t={t} />}
      {seccion === 'flujo' && <Flujo t={t} ir={ir} />}
      {seccion === 'resultado' && <Resultado t={tu} ir={ir} />}
      {seccion === 'clientes' && <Clientes t={tu} />}
      {seccion === 'simulador' && <Simulador t={t} />}
      {seccion === 'bandeja' && <>
        <div className="card" style={{ padding: 12, display: 'grid', gap: 6 }}>
          <b>Pendientes para cerrar el mes</b>
          <div style={{ fontSize: 13, opacity: 0.8 }}>Todo lo que falta decidir o clasificar, en un solo lugar y separado por tipo: 1) decisiones con impacto en el resultado (costos sin grupo, ingresos estimados, F.931 o aguinaldo sin cargar, eventuales sin pago identificado…), ordenadas por impacto; 2) movimientos bancarios sin clasificar. «Ver» abre la pantalla donde se resuelve cada uno. Las cargas de datos están en Importar y Parámetros.</div>
        </div>
        <Gerente t={t} ir={ir} solo={['decisiones']} irFuera={irGerente} />
      </>}
      </div>
    </GerenteCtx.Provider>
  )
}

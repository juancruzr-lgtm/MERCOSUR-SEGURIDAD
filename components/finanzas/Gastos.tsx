'use client'
// Mis finanzas — Gastos: en qué se gasta el dinero de la empresa, mes a mes y en el año.
// Junta extractos y resúmenes de tarjeta sin duplicar (lib/finanzas/gastos.ts) y usa el cálculo
// del tablero del gerente para horas, ingresos y costo del período (sueldos, cargas, eventuales,
// supervisión y administración). Cada importe se abre hasta el movimiento o consumo original y
// desde ahí se reclasifica (uno o varios) con regla permanente opcional.
// Lo personal y los retiros se muestran por socio, sin evaluaciones.
import { useEffect, useMemo, useState } from 'react'
import { C, Nota, Sello, TablaScroll, Tarjeta, api, horasTxt, mesCorto, mesLargo, mpesos, pct, pesos0, type Tablero, type Valor, useMesGlobal } from './comun'
import { ColumnasAgrupadas, Lineas, Torta } from './graficos'
import { Clasificador } from './Operacion'
import { useGerente } from './Gerente'
import { RUBROS, auditoriaCosto, precioEquilibrio } from '@/lib/finanzas/gerente'
import AuditoriaCosto, { type FocoAuditoria } from './AuditoriaCosto'
import { usePanel } from './PanelLateral'
import {
  RUBROS_GASTO, arbol, nombreRubro, personalesPorSocio, posiblesDuplicados, resumenPorMes, variaciones,
  type Clase, type LineaGasto, type Nodo, type RubroGasto,
} from '@/lib/finanzas/gastos'

interface Datos { desde: string; hasta: string; hoy: string; avisos: string[]; lineas: LineaGasto[]; cuotasPendientes: any[]; tarjetaSinResumen: number }
const R = { textAlign: 'right' as const }
const CLASES: [Clase | 'todo', string][] = [['empresa', 'Gastos de la empresa'], ['pendiente', 'Pendientes de clasificar'], ['personal', 'Personales'], ['socio', 'Retiros de socios'],
  ['a_cuenta', 'Percepciones a cuenta'], ['otro_periodo', 'Pagos de otros períodos'], ['pago_tarjeta', 'Pagos de tarjeta (descompuestos)'], ['todo', 'Todo']]
const real = (v: number, fuente = ''): Valor => ({ v, nat: 'real', fuente })
const fecha = (d: string) => d.split('-').reverse().join('/')
const varPct = (a: number, b: number) => (b ? a / b - 1 : null)

export default function Gastos({ t }: { t: Tablero }) {
  const ger = useGerente(t)
  const inicioAnio = `${t.hasta.slice(0, 4)}-01-01`
  const desde = t.desde < inicioAnio ? t.desde : inicioAnio
  const [datos, setDatos] = useState<Datos | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [version, setVersion] = useState(0)
  useEffect(() => {
    let vivo = true
    setError(null)
    api<Datos>(`gastos?desde=${desde.slice(0, 7)}&hasta=${t.hasta.slice(0, 7)}`).then((d) => { if (vivo) setDatos(d) }).catch((e) => { if (vivo) setError(e.message) })
    return () => { vivo = false }
  }, [desde, t.hasta, version])
  const recargar = () => { setVersion((v) => v + 1); ger.recargar() }

  const todos = useMemo(() => (datos ? Array.from(new Set(datos.lineas.map((l) => l.mes))).sort() : []), [datos])
  const meses = todos.filter((m) => m >= t.desde && m <= t.hasta)
  const enCurso = datos ? `${datos.hoy.slice(0, 7)}-01` : ''
  const [mes, setMes] = useMesGlobal(meses, meses.filter((m) => m < enCurso).pop() ?? meses[meses.length - 1] ?? '')
  const res = useMemo(() => (datos ? resumenPorMes(datos.lineas, todos) : []), [datos, todos])

  if (error) return <Tarjeta>{error}</Tarjeta>
  if (!datos) return <Tarjeta>Cargando…</Tarjeta>
  if (!meses.length) return <Tarjeta><Nota>No hay gastos en el período elegido.</Nota></Tarjeta>

  const rm = (m: string) => res.find((x) => x.mes === m)!
  const cal = (m: string) => ger.g?.calculos.find((c) => c.costo.mes === m)?.costo
  const ingresos = (m: string) => cal(m)?.ingresos ?? t.resultado.find((r) => r.mes === m)?.ingresos.v ?? null
  const horas = (m: string) => cal(m)?.horas ?? t.resultado.find((r) => r.mes === m)?.horas.v ?? null
  const anterior = meses[meses.indexOf(mes) - 1]
  // Promedio histórico: los meses completos anteriores al elegido (sin el mes en curso).
  const previos = todos.filter((m) => m < mes)
  const prom = (f: (m: string) => number) => (previos.length ? previos.reduce((a, m) => a + f(m), 0) / previos.length : null)
  const anio = todos.filter((m) => m.slice(0, 4) === mes.slice(0, 4) && m <= mes)
  const acum = (f: (m: string) => number) => anio.reduce((a, m) => a + f(m), 0)

  const filasKpi: [string, (m: string) => number, string?][] = [
    ['Gastos de la empresa (confirmados)', (m) => rm(m).empresa, 'Movimientos operativos de los extractos + consumos de empresa de la tarjeta (mes del ciclo). Sin el pago de tarjeta (sería duplicar).'],
    ['  · habituales (funcionamiento)', (m) => rm(m).habitual, 'Categorías de todos los meses o mismo proveedor en 3 meses o más.'],
    ['  · extraordinarios', (m) => rm(m).extraordinario],
    ['  · de eso, consumos de tarjeta', (m) => rm(m).tarjetaEmpresa],
    ['Pendientes de clasificar (incidencia potencial)', (m) => rm(m).pendiente, 'No son costo confirmado: se muestran aparte hasta que los clasifiques.'],
    ['Percepciones a cuenta (caja, no costo)', (m) => rm(m).aCuenta],
    ['Pagos de períodos anteriores (planes de pago)', (m) => rm(m).otroPeriodo],
    ['Pago bancario de tarjetas con resumen (caja)', (m) => rm(m).pagoTarjeta],
    ['Gastos personales', (m) => rm(m).personal],
    ['Retiros de socios', (m) => rm(m).socio],
    ['Dinero que salió del banco (sin personales ni retiros)', (m) => rm(m).pagado, 'Criterio de caja: lo pagado en el mes, sea del período o no.'],
  ]

  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <Tarjeta>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 13 }}>Mes:
            <select value={mes} onChange={(e) => setMes(e.target.value)}>{meses.map((m) => <option key={m} value={m}>{mesLargo(m)}{m >= enCurso ? ' (en curso)' : ''}</option>)}</select></label>
          {datos.tarjetaSinResumen > 0 && <Nota>{datos.tarjetaSinResumen} débitos de tarjeta sin resumen importado: quedan como «tarjeta sin resumen» hasta importar su detalle.</Nota>}
        </div>
        {datos.avisos.length > 0 && <Nota>{datos.avisos.join(' · ')}</Nota>}
        <b>¿Cuánto se gastó en {mesLargo(mes)}?</b>
        <TablaScroll>
          <table className="table" style={{ fontSize: 12 }}>
            <thead><tr><th /><th style={R}>{mesCorto(mes)}</th><th style={R}>{anterior ? mesCorto(anterior) : 'Mes anterior'}</th><th style={R}>Promedio ({previos.length} meses)</th><th style={R}>Acumulado {mes.slice(0, 4)}</th><th style={R}>% de ingresos</th><th style={R}>Por hora vendida</th></tr></thead>
            <tbody>{filasKpi.map(([txt, f, ayuda]) => {
              const v = f(mes), ing = ingresos(mes), h = horas(mes)
              return <tr key={txt} title={ayuda}><td style={{ whiteSpace: 'pre' }}>{txt}</td><td style={R}>{mpesos(v)}</td><td style={R}>{anterior ? mpesos(f(anterior)) : '—'}</td><td style={R}>{mpesos(prom(f))}</td><td style={R}>{mpesos(acum(f))}</td>
                <td style={R}>{pct(ing ? v / ing : null)}</td><td style={R}>{h ? pesos0(v / h) : '—'}</td></tr>
            })}</tbody>
          </table>
        </TablaScroll>
        <Nota>Ingresos y horas vendidas (turnos) del tablero del gerente: {ingresos(mes) != null ? mpesos(ingresos(mes)) : '—'} y {horasTxt(horas(mes))}.</Nota>
      </Tarjeta>

      <Tarjeta>
        <Lineas pregunta="¿Cómo evolucionan los gastos?" x={meses.map(mesCorto)} fmt={mpesos} subtitulo="Gastos de la empresa confirmados, habituales y pendientes de clasificar (potencial)."
          series={[{ nombre: 'Empresa (confirmados)', color: C.azul, valores: meses.map((m) => real(rm(m).empresa)) },
            { nombre: 'Habituales', color: C.aqua, valores: meses.map((m) => real(rm(m).habitual)) },
            { nombre: 'Pendientes (potencial)', color: C.naranja, valores: meses.map((m) => ({ v: rm(m).pendiente, nat: 'estimado' as const, fuente: 'sin clasificar' })) }]}
          tabla={{ columnas: ['Mes', 'Empresa', 'Habituales', 'Extraordinarios', 'Pendientes', '% de ingresos'], filas: meses.map((m) => [mesLargo(m), mpesos(rm(m).empresa), mpesos(rm(m).habitual), mpesos(rm(m).extraordinario), mpesos(rm(m).pendiente), pct(ingresos(m) ? rm(m).empresa / ingresos(m)! : null)]) }} />
      </Tarjeta>

      <Rubros meses={meses} mes={mes} anterior={anterior} previos={previos} rm={rm} ingresos={ingresos} horas={horas} lineas={datos.lineas} onCambio={recargar} />
      <Desglose lineas={datos.lineas} meses={meses} mes={mes} onCambio={recargar} />
      <Variaciones lineas={datos.lineas} mes={mes} anterior={anterior} previos={previos} />
      <PagadoVsPeriodo meses={meses} rm={rm} />
      <CostoPeriodo ger={ger} meses={meses} t={t} />
      <Socios lineas={datos.lineas} meses={meses} />
      <Compromisos cuotas={datos.cuotasPendientes} />
      <Duplicados lineas={datos.lineas.filter((l) => meses.includes(l.mes))} />
    </div>
  )
}

type RM = ReturnType<typeof resumenPorMes>[number]
function Rubros({ meses, mes, anterior, previos, rm, ingresos, horas, lineas, onCambio }: { meses: string[]; mes: string; anterior?: string; previos: string[]; rm: (m: string) => RM; ingresos: (m: string) => number | null; horas: (m: string) => number | null; onCambio: () => void; lineas: LineaGasto[] }) {
  const prom = (k: RubroGasto) => (previos.length ? previos.reduce((a, m) => a + rm(m).porRubro[k], 0) / previos.length : 0)
  const activos = RUBROS_GASTO.filter((r) => meses.some((m) => rm(m).porRubro[r.k]) || prom(r.k))
  const sub = (k: RubroGasto) => {
    const xs = lineas.filter((l) => l.mes === mes && l.clase === 'empresa' && l.rubro === k)
    const g = new Map<string, number>()
    for (const l of xs) g.set(l.categoria, (g.get(l.categoria) ?? 0) + l.importe_c)
    return Array.from(g).sort((a, b) => b[1] - a[1]).slice(0, 5)
  }
  const ing = ingresos(mes), h = horas(mes)
  const panel = usePanel()
  const abrirRubro = (r: { k: RubroGasto; t: string }) => panel?.abrir(`${r.t} · ${mesLargo(mes)}`, <Desglose lineas={lineas} meses={meses} mes={mes} onCambio={onCambio} inicial={{ camino: [r.k] }} />)
  return (
    <>
      <Tarjeta>
        <Torta pregunta={`¿En qué se fueron los ${mpesos(rm(mes).empresa)} de ${mesLargo(mes)}?`} subtitulo="Gastos de la empresa confirmados, por rubro. Supervisión y administración se pagan con los haberes: su costo del período está más abajo."
          porciones={activos.map((r) => ({ etiqueta: r.t, valor: rm(mes).porRubro[r.k], tip: { titulo: r.t, alTocar: panel ? () => abrirRubro(r) : undefined, filas: [{ etiqueta: 'mes', valor: mpesos(rm(mes).porRubro[r.k]) }, ...sub(r.k).map(([c, v]) => ({ etiqueta: c.toLowerCase(), valor: mpesos(v) }))] } }))}
          tabla={{ columnas: ['Rubro', mesCorto(mes), anterior ? mesCorto(anterior) : 'Anterior', 'Promedio', 'Diferencia con el promedio', '% de ingresos', 'Por hora vendida'],
            filas: activos.map((r) => { const v = rm(mes).porRubro[r.k], p = prom(r.k); return [r.t, mpesos(v), anterior ? mpesos(rm(anterior).porRubro[r.k]) : '—', mpesos(p), `${mpesos(v - p)} (${pct(varPct(v, p))})`, pct(ing ? v / ing : null), h ? pesos0(v / h) : '—'] }) }} />
      </Tarjeta>
      <Tarjeta>
        <ColumnasAgrupadas pregunta={`¿${mesLargo(mes)} contra el promedio de los meses anteriores?`} subtitulo="Por rubro. Gastos de la empresa confirmados."
          series={[{ nombre: mesCorto(mes), color: C.azul }, { nombre: 'Promedio', color: '#94a3b8' }]}
          grupos={activos.map((r) => ({ etiqueta: r.t.split(' ')[0], barras: [real(rm(mes).porRubro[r.k]), { v: prom(r.k), nat: 'estimado', fuente: 'promedio' }],
            tip: { titulo: r.t, filas: [{ etiqueta: mesCorto(mes), valor: mpesos(rm(mes).porRubro[r.k]) }, { etiqueta: 'promedio', valor: mpesos(prom(r.k)) }] } }))}
          tabla={{ columnas: ['Rubro', mesCorto(mes), 'Promedio'], filas: activos.map((r) => [r.t, mpesos(rm(mes).porRubro[r.k]), mpesos(prom(r.k))]) }} />
      </Tarjeta>
    </>
  )
}

/** Total → rubro → categoría → subcategoría → proveedor → movimientos o consumos, con reclasificación. */
export function Desglose({ lineas, meses, mes, onCambio, inicial }: { lineas: LineaGasto[]; meses: string[]; mes: string; onCambio: () => void
  /** Nivel inicial (p. ej. al abrirlo desde un gráfico): camino rubro › categoría…, clase y una categoría fija. */
  inicial?: { camino?: string[]; clase?: Clase | 'todo'; categoria?: string } }) {
  const [alcance, setAlcance] = useState<'mes' | 'periodo'>('mes')
  const [clase, setClase] = useState<Clase | 'todo'>(inicial?.clase ?? 'empresa')
  const [camino, setCamino] = useState<string[]>(inicial?.camino ?? [])
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [msg, setMsg] = useState<string | null>(null)
  const xs = useMemo(() => lineas.filter((l) => (alcance === 'mes' ? l.mes === mes : meses.includes(l.mes)) && (clase === 'todo' || l.clase === clase) && (!inicial?.categoria || l.categoria === inicial.categoria)), [lineas, alcance, mes, meses, clase, inicial?.categoria])
  const raiz = useMemo(() => arbol(xs), [xs])
  const ruta: Nodo[] = [raiz]
  for (const k of camino) { const h = ruta[ruta.length - 1].hijos.find((x) => x.clave === k); if (!h) break; ruta.push(h) }
  const nodo = ruta[ruta.length - 1]
  const categorias = useMemo(() => Array.from(new Set(lineas.map((l) => l.categoria))).sort(), [lineas])
  const elegidas = nodo.lineas.filter((l) => sel.has(l.id))
  const reiniciar = (f: () => void) => { f(); setCamino([]); setSel(new Set()) }

  const reclasificar = async (d: { categoria: string; detalle: string; tratamiento: string; crear_regla: string; motivo?: string }) => {
    setMsg(null)
    const banco = elegidas.filter((l) => l.origen === 'banco').map((l) => l.id)
    const tarjeta = elegidas.filter((l) => l.origen === 'tarjeta').map((l) => l.id)
    let ok = 0, regla = d.crear_regla
    const errores: string[] = []
    for (const id of banco) {
      try { await api('confirmar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, ...d, crear_regla: regla || null }) }); ok++ } catch (e: any) { errores.push(e.message) }
      regla = '' // la regla se crea una sola vez
    }
    if (tarjeta.length) {
      try {
        const r = await api<{ actualizados: number }>('tarjetas', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accion: 'clasificar', ids: tarjeta, categoria: d.categoria, detalle: d.detalle, tratamiento: d.tratamiento, motivo: d.motivo, crear_regla: Boolean(d.crear_regla) }) })
        ok += Number(r.actualizados ?? 0)
      } catch (e: any) { errores.push(e.message) }
    }
    setMsg(`${ok} de ${elegidas.length} reclasificados${errores.length ? ` · ${errores[0]}` : ''}`)
    setSel(new Set()); onCambio()
  }

  return (
    <Tarjeta>
      <b>Desglose hasta el movimiento original{inicial?.categoria ? ` · ${inicial.categoria}` : ''}</b>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', fontSize: 13 }}>
        <select value={alcance} onChange={(e) => reiniciar(() => setAlcance(e.target.value as any))}><option value="mes">{mesLargo(mes)}</option><option value="periodo">Todo el período</option></select>
        <select value={clase} onChange={(e) => reiniciar(() => setClase(e.target.value as any))}>{CLASES.map(([k, txt]) => <option key={k} value={k}>{txt}</option>)}</select>
      </div>
      <nav aria-label="Nivel del desglose" style={{ display: 'flex', gap: 4, flexWrap: 'wrap', fontSize: 13 }}>
        {ruta.map((n, i) => <span key={i}>{i > 0 && ' › '}<button className="btn" style={{ fontSize: 12 }} aria-current={i === ruta.length - 1 ? 'page' : undefined} onClick={() => { setCamino(camino.slice(0, i)); setSel(new Set()) }}>{n.etiqueta} {mpesos(n.total)}</button></span>)}
      </nav>
      {nodo.hijos.length > 0 && (
        <TablaScroll>
          <table className="table" style={{ fontSize: 12 }}>
            <thead><tr><th>{['Rubro', 'Categoría', 'Subcategoría', 'Proveedor, beneficiario o comercio'][ruta.length - 1]}</th><th style={R}>Importe</th><th style={R}>%</th><th style={R}>Líneas</th></tr></thead>
            <tbody>{nodo.hijos.map((h) => <tr key={h.clave}><td><button className="btn" style={{ fontSize: 12, border: 'none', background: 'none', boxShadow: 'none', padding: 0, color: '#93c5fd', textAlign: 'left' }} onClick={() => { setCamino([...camino, h.clave]); setSel(new Set()) }}>{h.etiqueta}</button></td>
              <td style={R}>{mpesos(h.total)}</td><td style={R}>{pct(nodo.total ? h.total / nodo.total : null)}</td><td style={R}>{h.n}</td></tr>)}</tbody>
          </table>
        </TablaScroll>
      )}
      <details open={nodo.hijos.length === 0}>
        <summary style={{ cursor: 'pointer', fontSize: 13 }}>Ver las {nodo.lineas.length} líneas originales{nodo.lineas.length > 300 ? ' (las 300 mayores)' : ''}</summary>
        {elegidas.length > 0 && <Clasificador categorias={categorias} cantidad={elegidas.length} pideMotivo onAplicar={reclasificar} />}
        {msg && <Nota>{msg}</Nota>}
        <TablaScroll>
          <table className="table" style={{ fontSize: 11 }}>
            <thead><tr><th><input type="checkbox" aria-label="Elegir todas" checked={elegidas.length > 0 && elegidas.length === Math.min(300, nodo.lineas.length)} onChange={(e) => setSel(new Set(e.target.checked ? nodo.lineas.slice(0, 300).map((l) => l.id) : []))} /></th>
              <th>Fecha</th><th>Origen</th><th>Proveedor / comercio</th><th>Categoría › detalle</th><th>Clase</th><th style={R}>Importe</th></tr></thead>
            <tbody>{nodo.lineas.slice(0, 300).map((l) => <tr key={l.id}>
              <td><input type="checkbox" aria-label="Elegir" checked={sel.has(l.id)} onChange={(e) => { const s = new Set(sel); if (e.target.checked) s.add(l.id); else s.delete(l.id); setSel(s) }} /></td>
              <td>{fecha(l.fecha)}{l.origen === 'tarjeta' && l.mes.slice(0, 7) !== l.fecha.slice(0, 7) ? <div style={{ opacity: 0.6 }}>ciclo {mesCorto(l.mes)}</div> : null}</td>
              <td>{l.origen === 'banco' ? 'Banco' : `Tarjeta ${l.tarjeta ?? ''}`}{l.cuotas ? ` · cuota ${l.cuota}/${l.cuotas}` : ''}</td>
              <td>{l.quien}{l.descripcion && l.descripcion !== l.quien ? <div style={{ opacity: 0.6 }}>{l.descripcion}</div> : null}</td>
              <td>{l.categoria} › {l.subcategoria}</td>
              <td>{CLASES.find(([k]) => k === l.clase)?.[1]}{l.socio ? ` · ${l.socio}` : ''}{l.recurrente ? '' : ' · extraordinario'}</td>
              <td style={{ ...R, color: l.importe_c < 0 ? C.aqua : undefined }}>{mpesos(l.importe_c)}{l.usd_c ? <div style={{ opacity: 0.6 }}>USD {(l.usd_c / 100).toLocaleString('es-AR')}{l.tcEstimado ? ' (TC estimado)' : ''}</div> : null}</td>
            </tr>)}</tbody>
          </table>
        </TablaScroll>
      </details>
    </Tarjeta>
  )
}

/** Desglose de los gastos pagados de un mes, cargado por su cuenta: para abrirlo en el panel lateral desde cualquier pantalla. */
export function DesgloseGastos({ mes, inicial }: { mes: string; inicial?: { camino?: string[]; clase?: Clase | 'todo'; categoria?: string } }) {
  const [lineas, setLineas] = useState<LineaGasto[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [version, setVersion] = useState(0)
  useEffect(() => {
    let vivo = true
    api<Datos>(`gastos?desde=${mes.slice(0, 7)}&hasta=${mes.slice(0, 7)}`).then((d) => { if (vivo) setLineas(d.lineas) }).catch((e) => { if (vivo) setError(e.message) })
    return () => { vivo = false }
  }, [mes, version])
  if (error) return <Nota>{error}</Nota>
  if (!lineas) return <Nota>Cargando los movimientos de {mesLargo(mes)}…</Nota>
  return <>
    <Desglose lineas={lineas} meses={[mes]} mes={mes} onCambio={() => setVersion((v) => v + 1)} inicial={inicial} />
    <Nota>Gastos pagados (caja, por mes de pago). Si reclasificás algo acá, las cifras del modelo se actualizan al recargar la pantalla.</Nota>
  </>
}

function Variaciones({ lineas, mes, anterior, previos }: { lineas: LineaGasto[]; mes: string; anterior?: string; previos: string[] }) {
  const [contra, setContra] = useState<'promedio' | 'anterior'>('promedio')
  const ref = contra === 'anterior' ? (anterior ? [anterior] : []) : previos
  const vs = useMemo(() => variaciones(lineas, mes, ref), [lineas, mes, ref.join()])
  const total = vs.reduce((a, v) => a + v.diferencia, 0)
  if (!ref.length) return null
  return (
    <Tarjeta>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <b>¿Qué explica la diferencia de {mesLargo(mes)} ({mpesos(total)})?</b>
        <select value={contra} onChange={(e) => setContra(e.target.value as any)}><option value="promedio">contra el promedio de los meses anteriores</option><option value="anterior" disabled={!anterior}>contra el mes anterior</option></select>
      </div>
      <Nota>Por proveedor, beneficiario o comercio. Gastos de la empresa confirmados.</Nota>
      <TablaScroll>
        <table className="table" style={{ fontSize: 12 }}>
          <thead><tr><th>Proveedor / comercio</th><th>Rubro</th><th>Tipo</th><th style={R}>{mesCorto(mes)}</th><th style={R}>{contra === 'anterior' ? 'Mes anterior' : 'Promedio'}</th><th style={R}>Diferencia</th></tr></thead>
          <tbody>{vs.slice(0, 25).map((v) => <tr key={v.rubro + v.quien}><td>{v.quien}</td><td>{nombreRubro(v.rubro)}</td><td>{v.recurrente ? 'habitual' : 'extraordinario'}</td><td style={R}>{mpesos(v.mes)}</td><td style={R}>{mpesos(v.referencia)}</td>
            <td style={{ ...R, color: v.diferencia > 0 ? C.rojo : C.aqua }}>{mpesos(v.diferencia)}</td></tr>)}</tbody>
        </table>
      </TablaScroll>
    </Tarjeta>
  )
}

function PagadoVsPeriodo({ meses, rm }: { meses: string[]; rm: (m: string) => RM }) {
  return (
    <Tarjeta>
      <b>Dinero pagado y costo del período</b>
      <Nota>Del dinero que salió del banco se sacan el pago de tarjetas (su costo son los consumos del ciclo), los pagos de períodos anteriores y las percepciones a cuenta. Los pendientes de clasificar quedan aparte.</Nota>
      <TablaScroll>
        <table className="table" style={{ fontSize: 12 }}>
          <thead><tr><th>Mes</th><th style={R}>Pagado (banco)</th><th style={R}>− Pago de tarjetas</th><th style={R}>+ Consumos de tarjeta de la empresa</th><th style={R}>− Otros períodos</th><th style={R}>− A cuenta</th><th style={R}>− Pendientes del banco</th><th style={R}>= Costo del período</th><th style={R}>Habitual</th><th style={R}>Pendientes (potencial)</th></tr></thead>
          <tbody>{meses.map((m) => { const x = rm(m); 
            return <tr key={m}><td>{mesLargo(m)}</td><td style={R}>{mpesos(x.pagado)}</td><td style={R}>{mpesos(-x.pagoTarjeta)}</td><td style={R}>{mpesos(x.tarjetaEmpresa)}</td><td style={R}>{mpesos(-x.otroPeriodo)}</td><td style={R}>{mpesos(-x.aCuentaBanco)}</td><td style={R}>{mpesos(-x.pendienteBanco)}</td>
              <td style={{ ...R, fontWeight: 600 }}>{mpesos(x.empresa)}</td><td style={R}>{mpesos(x.habitual)}</td><td style={R}>{mpesos(x.pendiente)}</td></tr> })}</tbody>
        </table>
      </TablaScroll>
    </Tarjeta>
  )
}

/** Costo del período completo (tablero del gerente): sueldos, cargas, eventuales, supervisión, administración, estructura corregida e impuestos. */
function CostoPeriodo({ ger, meses, t }: { ger: ReturnType<typeof useGerente>; meses: string[]; t: Tablero }) {
  const [aud, setAud] = useState<{ mes: string; foco: FocoAuditoria } | null>(null)
  if (ger.error) return <Tarjeta><Nota>{ger.error}</Nota></Tarjeta>
  if (!ger.g) return <Tarjeta><Nota>Cargando el costo del período…</Nota></Tarjeta>
  const cs = ger.g.calculos.filter((c) => meses.includes(c.costo.mes))
  if (!cs.length) return null
  const directos = RUBROS.filter((r) => r.directo)
  const todos = ger.g.calculos
  const sel = aud ? todos.find((c) => c.costo.mes === aud.mes) : null
  const auditoria = sel ? auditoriaCosto(sel, todos[todos.indexOf(sel) - 1] ?? null, t.flujo.find((f) => f.mes === sel.costo.mes) ?? null) : null
  const abrir = (mes: string, foco: FocoAuditoria, txt: string) => <button type="button" title="Ver de qué se compone" onClick={() => setAud({ mes, foco })} style={{ background: 'none', border: 0, padding: 0, color: 'inherit', font: 'inherit', textDecoration: 'underline dotted', cursor: 'pointer' }}>{txt}</button>
  return (
    <Tarjeta>
      <b>Costo del período, costo por hora y equilibrio</b>
      <Nota>Del tablero del gerente: sueldos por persona importados, cargas (F.931 cuando está), eventuales sin liquidación estimados al costo directo medio, supervisión, administración, estructura sin duplicar tarjetas ni pagos a personal, aguinaldo, DReI e IIBB. Horas = turnos; facturadas como control en el tablero. El costo total por hora no es el precio de equilibrio: IIBB y DReI suben con el precio.</Nota>
      <TablaScroll>
        <table className="table" style={{ fontSize: 12 }}>
          <thead><tr><th>Rubro</th>{cs.map((c) => <th key={c.costo.mes} style={R}>{mesCorto(c.costo.mes)} <Sello nat={c.costo.nat} titulo={c.costo.fuente} /></th>)}</tr></thead>
          <tbody>
            {RUBROS.filter((r) => cs.some((c) => c.costo.rubros[r.k])).map((r) => <tr key={r.k}><td>{r.t}</td>{cs.map((c) => <td key={c.costo.mes} style={R}>{mpesos(c.costo.rubros[r.k])}</td>)}</tr>)}
            <tr style={{ fontWeight: 600 }}><td>Costo total</td>{cs.map((c) => <td key={c.costo.mes} style={R}>{mpesos(c.costo.costo)}</td>)}</tr>
            <tr><td>Estructura antes de la corrección → diferencia</td>{cs.map((c) => <td key={c.costo.mes} style={R}>{mpesos(c.costo.estructuraAnterior)} → {mpesos(c.costo.rubros.estructura - c.costo.estructuraAnterior)}</td>)}</tr>
            <tr><td>Gastos anuales: pagado en el mes → costo mensual normalizado</td>{cs.map((c) => <td key={c.costo.mes} style={R}>{mpesos(c.costo.anualPagado)} → {mpesos(c.costo.anualNormalizado)}</td>)}</tr>
            <tr><td>Horas vendidas (turnos)</td>{cs.map((c) => <td key={c.costo.mes} style={R}>{horasTxt(c.costo.horas)}</td>)}</tr>
            <tr><td>Costo directo por hora</td>{cs.map((c) => <td key={c.costo.mes} style={R}>{c.costo.horas ? abrir(c.costo.mes, 'directo', pesos0(directos.reduce((a, r) => a + c.costo.rubros[r.k], 0) / c.costo.horas)) : '—'}</td>)}</tr>
            <tr><td>Costo indirecto por hora</td>{cs.map((c) => <td key={c.costo.mes} style={R}>{c.costo.horas ? abrir(c.costo.mes, 'indirecto', pesos0((c.costo.costo - directos.reduce((a, r) => a + c.costo.rubros[r.k], 0)) / c.costo.horas)) : '—'}</td>)}</tr>
            <tr><td>Costo total por hora</td>{cs.map((c) => <td key={c.costo.mes} style={R}>{c.costo.horas ? abrir(c.costo.mes, 'total', pesos0(c.costo.costo / c.costo.horas)) : '—'}</td>)}</tr>
            <tr style={{ fontWeight: 600 }}><td>Precio de equilibrio por hora</td>{cs.map((c) => <td key={c.costo.mes} style={R}>{pesos0(precioEquilibrio(c.costo))}</td>)}</tr>
            <tr><td>Precio medio por hora</td>{cs.map((c) => <td key={c.costo.mes} style={R}>{c.costo.horas ? pesos0(c.costo.ingresos / c.costo.horas) : '—'}</td>)}</tr>
            <tr><td>Facturado por mes de servicio (documentado)</td>{cs.map((c) => <td key={c.costo.mes} style={R}>{mpesos(c.clientes.reduce((a, x) => a + x.facturado, 0))}</td>)}</tr>
            <tr><td>+ Ajustes cargados (devengado sin factura)</td>{cs.map((c) => <td key={c.costo.mes} style={R}>{mpesos(c.clientes.reduce((a, x) => a + x.ajuste, 0))}</td>)}</tr>
            <tr><td>+ A facturar (estimado: horas × precio)</td>{cs.map((c) => <td key={c.costo.mes} style={R}>{mpesos(c.clientes.reduce((a, x) => a + x.aFacturar, 0))} <Sello nat="estimado" /></td>)}</tr>
            <tr><td>= Ingresos del período</td>{cs.map((c) => <td key={c.costo.mes} style={R}>{mpesos(c.costo.ingresos)}</td>)}</tr>
            <tr><td>Ingresos en Resultado y costos (sólo facturado) → diferencia</td>{cs.map((c) => { const r = t.resultado.find((x) => x.mes === c.costo.mes)?.ingresos.v; return <td key={c.costo.mes} style={R}>{r == null ? '—' : <>{mpesos(r)} → {mpesos(c.costo.ingresos - r)}</>}</td> })}</tr>
            <tr style={{ fontWeight: 600 }}><td>Resultado</td>{cs.map((c) => <td key={c.costo.mes} style={{ ...R, color: c.costo.ingresos - c.costo.costo < 0 ? C.rojo : undefined }}>{mpesos(c.costo.ingresos - c.costo.costo)}</td>)}</tr>
          </tbody>
        </table>
      </TablaScroll>
      {auditoria && aud && <AuditoriaCosto a={auditoria} foco={aud.foco} onCerrar={() => setAud(null)} />}
      <Nota>La rentabilidad por cliente con este mismo costo está en Rentabilidad por cliente › Margen por cliente.</Nota>
    </Tarjeta>
  )
}

function Socios({ lineas, meses }: { lineas: LineaGasto[]; meses: string[] }) {
  const xs = personalesPorSocio(lineas.filter((l) => meses.includes(l.mes)))
  if (!xs.length) return null
  const socios = Array.from(new Set(xs.map((x) => x.socio)))
  const v = (s: string, m: string) => xs.find((x) => x.socio === s && x.mes === m)
  return (
    <Tarjeta>
      <b>Gastos personales y retiros, por socio</b>
      <Nota>Fuera del costo de la empresa. Incluye extractos y consumos personales de tarjeta.</Nota>
      <TablaScroll>
        <table className="table" style={{ fontSize: 12 }}>
          <thead><tr><th>Socio</th>{meses.map((m) => <th key={m} style={R}>{mesCorto(m)}</th>)}<th style={R}>Total</th></tr></thead>
          <tbody>{socios.map((s) => <tr key={s}><td>{s}</td>{meses.map((m) => { const x = v(s, m); return <td key={m} style={R}>{x ? mpesos(x.personal + x.retiros) : '—'}</td> })}
            <td style={R}>{mpesos(xs.filter((x) => x.socio === s).reduce((a, x) => a + x.personal + x.retiros, 0))}</td></tr>)}</tbody>
        </table>
      </TablaScroll>
    </Tarjeta>
  )
}

function Compromisos({ cuotas }: { cuotas: any[] }) {
  if (!cuotas.length) return null
  const total = cuotas.reduce((a, c) => a + c.pendiente_c, 0)
  const empresa = cuotas.filter((c) => c.tratamiento === 'operativo').reduce((a, c) => a + c.pendiente_c, 0)
  return (
    <Tarjeta>
      <b>Compromisos futuros de tarjeta: {mpesos(total)}</b>
      <Nota>Cuotas que faltan pagar según el último resumen importado (cuota del resumen × cuotas restantes). De la empresa: {mpesos(empresa)}; el resto es personal o sin clasificar.</Nota>
      <TablaScroll>
        <table className="table" style={{ fontSize: 12 }}>
          <thead><tr><th>Comercio</th><th>Tarjeta</th><th>Cuota</th><th style={R}>Cuota en pesos</th><th style={R}>Pendiente</th><th>Clasificación</th></tr></thead>
          <tbody>{cuotas.map((c) => <tr key={c.id}><td>{c.base || c.comercio}</td><td>{c.tarjeta}</td><td>{c.cuota}/{c.cuotas}</td><td style={R}>{mpesos(c.pesos_c)}</td><td style={R}>{mpesos(c.pendiente_c)}</td><td>{c.tratamiento === 'bandeja' ? 'sin clasificar' : `${c.categoria ?? ''} (${c.tratamiento})`}</td></tr>)}</tbody>
        </table>
      </TablaScroll>
    </Tarjeta>
  )
}

function Duplicados({ lineas }: { lineas: LineaGasto[] }) {
  const ds = useMemo(() => posiblesDuplicados(lineas), [lineas])
  return (
    <Tarjeta>
      <b>Control de duplicados</b>
      <Nota>{ds.length ? `${ds.length} grupos con la misma fecha, importe y proveedor. Revisalos: pueden ser dos pagos reales.` : 'No hay líneas repetidas (misma fecha, importe y proveedor). Los pagos de tarjeta con resumen se reemplazan por sus consumos.'}</Nota>
      {ds.length > 0 && <TablaScroll>
        <table className="table" style={{ fontSize: 12 }}>
          <thead><tr><th>Fecha</th><th>Origen</th><th>Proveedor</th><th>Categoría</th><th style={R}>Importe</th><th style={R}>Veces</th></tr></thead>
          <tbody>{ds.map((xs) => <tr key={xs[0].id}><td>{fecha(xs[0].fecha)}</td><td>{xs[0].origen}</td><td>{xs[0].quien}</td><td>{xs[0].categoria}</td><td style={R}>{mpesos(xs[0].importe_c)}</td><td style={R}>{xs.length}</td></tr>)}</tbody>
        </table>
      </TablaScroll>}
    </Tarjeta>
  )
}

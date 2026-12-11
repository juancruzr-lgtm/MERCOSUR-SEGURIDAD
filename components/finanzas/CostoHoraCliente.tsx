'use client'
// Mis finanzas — costo por hora de la empresa o de un cliente: lo propio del cliente separado de lo
// repartido, con el criterio de reparto que ya usa el modelo y la naturaleza de cada importe.
// No calcula costos (lib/finanzas/costo-cliente.ts sólo rotula los rubros de calcularMes). Cada fila
// abre su composición en el panel lateral con el mismo detalle de «Composición de la hora».
import { useMemo, useState } from 'react'
import { C, Nota, Sello, TablaScroll, Tarjeta, horasTxt, mesLargo, mpesos, pct, pesos0, type Destino, type Tablero, useMesGlobal } from './comun'
import { ColumnasAgrupadas } from './graficos'
import { useGerente } from './Gerente'
import { Detalle } from './Hora'
import { usePanel } from './PanelLateral'
import { DesgloseGastos } from './Gastos'
import { costoDelCliente, type CostoCliente, type NatParte, type ParteCosto } from '@/lib/finanzas/costo-cliente'
import { EMPRESA, sujetoDe, type Clave } from '@/lib/finanzas/composicion-hora'
import type { Rubro } from '@/lib/finanzas/gerente'

const R = { textAlign: 'right' as const }
const h0 = (v: number | null | undefined) => (v == null || !isFinite(v) ? '—' : pesos0(v))
const NAT: Record<NatParte, 'real' | 'provisionado' | 'estimado' | 'falta'> = { real: 'real', provisionado: 'provisionado', estimado: 'estimado', pendiente: 'falta' }
const NAT_TXT: Record<NatParte, string> = { real: 'real (comprobado)', provisionado: 'provisionado (obligación devengada, sin pago o sin F.931)', estimado: 'estimado (sin comprobante)', pendiente: 'pendiente de clasificar' }
/** Concepto de «Composición de la hora» que muestra el detalle de cada rubro (mismo detalle, sin duplicarlo). */
const CLAVE: Record<Rubro, Clave> = {
  sueldos_vig: 'vigiladores', extras_vig: 'extras', cargas_vig: 'cargas', eventuales_pagados: 'eventuales', sin_costo: 'eventuales',
  supervision: 'supervision', gastos_supervisores: 'supervision', sin_turnos: 'otros_ind', no_trabajadas: 'otros_ind', aguinaldo: 'otros_ind', otros: 'otros_ind',
  administracion: 'administracion', estructura: 'estructura', iibb: 'fiscal', drei: 'fiscal',
}

export default function CostoHoraCliente({ t, ir }: { t: Tablero; ir?: (d: Destino) => void }) {
  const ger = useGerente(t)
  const panel = usePanel()
  const calculos = ger.g?.calculos ?? []
  const meses = calculos.map((c) => c.costo.mes)
  const [mes, setMes] = useMesGlobal(meses, [...calculos].reverse().find((c) => c.costo.nat === 'real')?.costo.mes ?? meses[meses.length - 1] ?? '')
  const [cliente, setCliente] = useState(EMPRESA)
  const c = calculos.find((x) => x.costo.mes === mes)
  const todos = useMemo(() => (c ? c.clientes.filter((x) => x.horas > 0).sort((a, b) => b.horas - a.horas).map((x) => costoDelCliente(c, x.cliente)!).filter(Boolean) : []), [c])
  if (!ger.g) return <Tarjeta><Nota>Calculando el modelo económico…</Nota></Tarjeta>
  if (!c) return <Tarjeta><Nota>Sin meses con horas en el período.</Nota></Tarjeta>
  const x = costoDelCliente(c, cliente) ?? costoDelCliente(c, EMPRESA)!
  const datos = { costos: ger.datos?.costos ?? [], nombres: ger.datos?.nombresConciliacion ?? {} }

  const abrir = (p: ParteCosto) => {
    if (!panel) return
    const s = sujetoDe(c, cliente) ?? sujetoDe(c, EMPRESA)!
    panel.abrir(`${p.t} · ${x.nombre} · ${mesLargo(mes)}`, <>
      <table className="table" style={{ fontSize: 13 }}><tbody>
        <tr><td>En {x.nombre}</td><td style={R}><b>{mpesos(p.importe)}</b> · {h0(p.porHora)}/h</td></tr>
        <tr><td>Cómo llega a este cliente</td><td style={R}>{p.atribucion === 'propio' ? 'propio del cliente' : 'costo general repartido'}: {p.criterio}</td></tr>
        <tr><td>Naturaleza</td><td style={R}><Sello nat={NAT[p.nat]} /> {NAT_TXT[p.nat]}</td></tr>
      </tbody></table>
      <Detalle k={CLAVE[p.rubro]} c={c} s={s} datos={datos} ir={ir} />
      {p.rubro === 'estructura' && <div><button className="btn" onClick={() => panel.bajar(p.nat === 'pendiente' ? 'Pagos sin clasificar' : 'Pagos del mes', <DesgloseGastos mes={mes} inicial={p.nat === 'pendiente' ? { clase: 'pendiente' } : undefined} />)}>
        Ver los pagos del mes hasta el movimiento original ›</button></div>}
    </>)
  }

  const bloque = (titulo: string, ps: ParteCosto[], total: number, ayuda: string) => [
    <tr key={titulo} style={{ fontWeight: 700, background: 'rgba(148,163,184,.12)' }}><td colSpan={2}>{titulo}<div style={{ fontWeight: 400, fontSize: 12, opacity: 0.8 }}>{ayuda}</div></td><td /><td style={R}>{h0(x.horas ? total / x.horas : null)}</td><td style={R}>{mpesos(total)}</td><td style={R}>{pct(x.costo ? total / x.costo : null)}</td></tr>,
    ...ps.map((p) => (
      <tr key={p.clave}>
        <td style={{ paddingLeft: 18 }}>{panel ? <button className="btn" style={{ border: 'none', background: 'none', boxShadow: 'none', padding: 0, color: '#93c5fd', textAlign: 'left' }} onClick={() => abrir(p)}>{p.t}</button> : p.t}</td>
        <td style={{ fontSize: 12, opacity: 0.85 }}>{p.criterio}</td>
        <td><Sello nat={NAT[p.nat]} titulo={NAT_TXT[p.nat]} /></td>
        <td style={R}>{h0(p.porHora)}</td><td style={R}>{mpesos(p.importe)}</td><td style={R}>{pct(x.costo ? p.importe / x.costo : null)}</td>
      </tr>)),
  ]
  const propias = x.partes.filter((p) => p.atribucion === 'propio'), repartidas = x.partes.filter((p) => p.atribucion === 'repartido')
  const noComprobado = (ps: ParteCosto[]) => ps.filter((p) => p.nat !== 'real').reduce((a, p) => a + p.importe, 0)
  const kpi = (titulo: string, valor: string, pie?: string, color?: string) => (
    <div className="card" style={{ padding: 10, minWidth: 0 }}><div style={{ fontSize: 13, opacity: 0.8 }}>{titulo}</div><div style={{ fontSize: 24, fontWeight: 700, color }}>{valor}</div>{pie && <div style={{ fontSize: 12, opacity: 0.75 }}>{pie}</div>}</div>)

  return (
    <Tarjeta>
      <b style={{ fontSize: 16 }}>¿Cuánto cuesta cada hora y cuánto deja cada cliente? · {mesLargo(mes)}</b>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', fontSize: 13 }}>
        <label>Mes: <select value={mes} onChange={(e) => setMes(e.target.value)}>{meses.map((m) => <option key={m} value={m}>{mesLargo(m)}</option>)}</select></label>
        <label>Cliente: <select value={cliente} onChange={(e) => setCliente(e.target.value)}>
          <option value={EMPRESA}>Toda la empresa</option>{todos.map((y) => <option key={y.nombre} value={y.nombre}>{y.nombre}</option>)}</select></label>
        {x.estimado && <Sello nat="estimado" titulo={c.costo.fuente} />}
      </div>
      {x.estimado && <Nota>Este mes no tiene sueldos por persona importados: todos los costos son estimados ({c.costo.fuente}). No son costos comprobados.</Nota>}
      <div style={{ display: 'grid', gap: 8, gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))' }}>
        {kpi('Horas vendidas', horasTxt(x.horas), x.parteHoras != null && cliente !== EMPRESA ? `${pct(x.parteHoras)} de las horas de la empresa` : undefined)}
        {kpi('Facturación (sin IVA)', mpesos(x.ingresos), x.ingresosEstimados ? `incluye ${mpesos(x.ingresosEstimados)} estimado sin factura` : 'con comprobante')}
        {kpi('Precio promedio por hora', h0(x.precioHora))}
        {kpi('Costo directo del servicio', `${h0(x.horas ? x.propio / x.horas : null)}/h`, `${mpesos(x.propio)} en el mes`)}
        {kpi('Costos generales asignados', `${h0(x.horas ? x.repartido / x.horas : null)}/h`, `${mpesos(x.repartido)} en el mes`)}
        {kpi('Costo total por hora', `${h0(x.costoHora)}/h`, `${mpesos(x.costo)} en el mes`)}
        {kpi('Resultado por hora', `${h0(x.horas ? x.resultado / x.horas : null)}/h`, undefined, x.resultado < 0 ? C.rojo : C.aqua)}
        {kpi('Resultado del mes', mpesos(x.resultado), `margen ${pct(x.margen)}`, x.resultado < 0 ? C.rojo : C.aqua)}
      </div>
      <TablaScroll>
        <table className="table" style={{ fontSize: 13 }}>
          <thead><tr><th>Concepto</th><th>Cómo llega al cliente</th><th>Naturaleza</th><th style={R}>$/h</th><th style={R}>Importe del mes</th><th style={R}>% del costo</th></tr></thead>
          <tbody>
            <tr style={{ fontWeight: 600 }}><td colSpan={3}>Precio promedio de venta</td><td style={R}>{h0(x.precioHora)}</td><td style={R}>{mpesos(x.ingresos)}</td><td /></tr>
            {bloque('A · Costos propios del cliente', propias, x.propio, 'personal que prestó sus horas, eventuales e IIBB sobre lo que se le factura')}
            {bloque('B · Costos generales repartidos', repartidas, x.repartido, cliente === EMPRESA ? 'totales de la empresa (a cada cliente se le reparte una parte)' : 'parte del cliente en costos de toda la empresa, con el criterio de reparto del modelo')}
            <tr style={{ fontWeight: 700 }}><td colSpan={3}>= Costo total (A + B)</td><td style={R}>{h0(x.costoHora)}</td><td style={R}>{mpesos(x.costo)}</td><td style={R}>100 %</td></tr>
            <tr style={{ fontWeight: 700, color: x.resultado < 0 ? C.rojo : C.aqua }}><td colSpan={3}>Resultado económico (precio − costo total)</td><td style={R}>{h0(x.horas ? x.resultado / x.horas : null)}</td><td style={R}>{mpesos(x.resultado)}</td><td style={R}>margen {pct(x.margen)}</td></tr>
          </tbody>
        </table>
      </TablaScroll>
      <Nota>
        Del costo de {x.nombre}: {mpesos(noComprobado(x.partes))} no está comprobado todavía (provisionado, estimado o pendiente; ver la columna Naturaleza).
        Los costos generales no son del cliente: se le asigna una parte con el criterio que ya usa el modelo (por horas; DReI por lo facturado), sin cambiarlo.
        Tocá un concepto para ver su composición hasta donde llegan los datos. La comparación de dos clientes sigue en «Composición del precio» (Margen por cliente).
      </Nota>
      {todos.length > 1 && (
        <ColumnasAgrupadas pregunta={`Costo por hora de cada cliente en ${mesLargo(mes)}: propio y repartido, contra su precio`} fmt={(v) => pesos0(v)}
          subtitulo="Tocá un cliente para verlo arriba. Ordenados por horas vendidas."
          series={[{ nombre: 'Propio por hora', color: C.azul }, { nombre: 'Repartido por hora', color: C.naranja }, { nombre: 'Precio por hora', color: C.aqua }]}
          grupos={todos.map((y: CostoCliente) => ({
            etiqueta: y.nombre.length > 12 ? `${y.nombre.slice(0, 11)}…` : y.nombre,
            barras: [{ v: y.horas ? y.propio / y.horas : null, nat: y.estimado ? 'estimado' : 'real', fuente: 'costo propio ÷ horas' }, { v: y.horas ? y.repartido / y.horas : null, nat: y.estimado ? 'estimado' : 'real', fuente: 'costo repartido ÷ horas' }, { v: y.precioHora, nat: y.ingresosEstimados ? 'estimado' : 'real', fuente: 'facturación ÷ horas' }],
            tip: { titulo: y.nombre, alTocar: () => setCliente(y.nombre), filas: [{ etiqueta: 'propio', valor: `${h0(y.horas ? y.propio / y.horas : null)}/h` }, { etiqueta: 'repartido', valor: `${h0(y.horas ? y.repartido / y.horas : null)}/h` }, { etiqueta: 'precio', valor: `${h0(y.precioHora)}/h` }, { etiqueta: 'resultado del mes', valor: mpesos(y.resultado) }] },
          }))}
          tabla={{ columnas: ['Cliente', 'Horas', 'Facturación', 'Precio/h', 'Propio/h', 'Repartido/h', 'Costo total/h', 'Resultado del mes', 'Margen'],
            filas: todos.map((y) => [y.nombre, horasTxt(y.horas), mpesos(y.ingresos), h0(y.precioHora), h0(y.horas ? y.propio / y.horas : null), h0(y.horas ? y.repartido / y.horas : null), h0(y.costoHora), mpesos(y.resultado), pct(y.margen)]) }} />
      )}
    </Tarjeta>
  )
}

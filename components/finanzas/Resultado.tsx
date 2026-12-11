'use client'
// Mis finanzas — Resultado y costos: cascada del mes elegido (cada componente con su
// naturaleza y su fuente) y la serie precio por hora vs costo por hora (equilibrio).
import { useState } from 'react'
import { C, COMPONENTES, Nota, Sello, TablaScroll, Tarjeta, ValorTxt, horasTxt, mesCorto, mesLargo, natCompuesta, pct, pesos, pesos0, resultadoValor, useMesCompartido, type Destino, type Tablero, type Valor } from './comun'
import { Cascada, Lineas, type Paso } from './graficos'
import { GRUPOS_COSTO, type ModeloMes } from '@/lib/finanzas/modelo'


export default function Resultado({ t, ir }: { t: Tablero; ir: (d: Destino) => void }) {
  // Mes por defecto: el último terminado que calcula el modelo económico (el mes en curso no se muestra como resultado).
  const porDefecto = [...t.resultado].reverse().find((r) => r.modelo)?.mes ?? [...t.resultado].reverse().find((r) => resultadoValor(r) != null || r.ingresos.v != null)?.mes ?? t.meses[t.meses.length - 1]
  const [mes, setMes] = useMesCompartido(t.resultado.map((x) => x.mes), porDefecto)
  const r = t.resultado.find((x) => x.mes === mes) ?? t.resultado[t.resultado.length - 1]
  if (!r) return <Tarjeta><Nota>Sin meses en el período.</Nota></Tarjeta>
  const rv = resultadoValor(r)
  const selector = (
    <label style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', fontSize: 13 }}>Mes:
      <select value={r.mes} onChange={(e) => setMes(e.target.value)}>{t.resultado.map((x) => <option key={x.mes} value={x.mes}>{mesLargo(x.mes)}{x.modelo ? '' : ' (histórico)'}</option>)}</select>
    </label>
  )
  if (r.modelo) return <ResultadoModelo m={r.modelo} selector={selector} serie={<SeriePrecioCosto t={t} />} />
  const cargar = (clave: string) => ir({ seccion: 'parametros', mes: r.mes.slice(0, 10), clave })
  const tipDe = (et: string, v: Valor) => ({ titulo: `${et} · ${mesLargo(r.mes)}`, filas: [{ etiqueta: et.toLowerCase(), valor: v.v != null ? pesos(v.v) : 'falta', nat: v.nat, fuente: v.fuente }] })
  const resCalc: Valor = r.resultado != null ? { v: r.resultado, nat: rv!.nat, fuente: rv!.fuente } : { v: null, nat: 'falta', fuente: 'faltan componentes obligatorios (ingresos, sueldos, cargas o estructura)' }
  const pasos: Paso[] = [
    { etiqueta: 'Ingresos', valor: r.ingresos, tipo: 'sube', tip: tipDe('Ingresos', r.ingresos) },
    ...COMPONENTES.map((c) => ({ etiqueta: c.t, valor: r[c.k], tipo: 'baja' as const, tip: tipDe(c.t, r[c.k]) })),
    { etiqueta: 'Resultado', valor: resCalc, tipo: 'total', tip: tipDe('Resultado', resCalc) },
  ]
  const filasComp: { t: string; v: Valor; clave: string | null }[] = [
    { t: 'Ingresos', v: r.ingresos, clave: 'facturado_neto' }, ...COMPONENTES.map((c) => ({ t: c.t, v: r[c.k], clave: c.clave })), { t: 'Horas', v: r.horas, clave: 'horas' },
  ]


  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <Tarjeta>
        <label style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', fontSize: 13 }}>Mes:
          <select value={r.mes} onChange={(e) => setMes(e.target.value)}>{t.resultado.map((x) => <option key={x.mes} value={x.mes}>{mesLargo(x.mes)}</option>)}</select>
          {r.completo ? null : <span style={{ fontSize: 12, opacity: 0.75 }}>Faltan componentes obligatorios: el resultado no se calcula.</span>}
        </label>
        <Cascada pregunta={`¿Cómo se llega al resultado de ${mesLargo(r.mes)}?`} pasos={pasos}
          subtitulo="Ingresos devengados menos cada componente del costo. Lo que falta se ve gris y cuenta 0."
          tabla={{ columnas: ['Componente', 'Importe', 'Naturaleza'], filas: pasos.map((p) => [p.etiqueta, p.valor.v != null ? pesos(p.valor.v) : '—', <Sello key="s" nat={p.valor.nat} />]) }} />
        {rv?.informado && (
          <div className="card" style={{ padding: 10, border: `1px dashed ${C.tenue}` }}>
            <b>Resultado informado por el análisis:</b> {pesos(rv.v)} <Nota>Este mes no se puede reconstruir componente por componente; el valor es el que informó el análisis manual.</Nota>
          </div>
        )}
        <TablaScroll>
          <table className="table" style={{ fontSize: 13 }}>
            <thead><tr><th>Componente</th><th style={{ textAlign: 'right' }}>Importe</th><th>Fuente</th><th /></tr></thead>
            <tbody>
              {filasComp.map((f) => (
                <tr key={f.t}>
                  <td>{f.t}</td>
                  <td style={{ textAlign: 'right' }}>{f.v.nat === 'falta' || f.v.v == null ? <Sello nat="falta" titulo={f.v.fuente} /> : <ValorTxt v={f.v} fmt={f.t === 'Horas' ? (h) => horasTxt(h / 100) : pesos} />}</td>
                  <td style={{ fontSize: 12, opacity: 0.75 }}>{f.v.fuente}</td>
                  <td>{f.clave && (f.v.nat === 'falta'
                    ? <button className="btn btn-primary" style={{ fontSize: 12 }} onClick={() => cargar(f.clave!)}>Cargar en Parámetros</button>
                    : <button className="btn" style={{ fontSize: 12 }} onClick={() => cargar(f.clave!)}>Corregir</button>)}</td>
                </tr>
              ))}
              <tr style={{ fontWeight: 600 }}><td>Costo total</td><td style={{ textAlign: 'right' }}>{r.costo != null ? pesos(r.costo) : <Sello nat="falta" />}</td><td colSpan={2} style={{ fontSize: 12, fontWeight: 400 }}>Margen {pct(r.margen)} · precio {r.precioHora != null ? pesos0(r.precioHora) : '—'}/h · costo {r.costoHora != null ? pesos0(r.costoHora) : '—'}/h</td></tr>
              <tr style={{ fontWeight: 600 }}><td>Resultado</td><td style={{ textAlign: 'right' }}>{rv ? <ValorTxt v={rv} /> : <Sello nat="falta" />}</td><td colSpan={2} style={{ fontSize: 12, fontWeight: 400 }}>{rv?.informado ? 'resultado informado por el análisis' : rv?.fuente ?? ''}</td></tr>
            </tbody>
          </table>
        </TablaScroll>
      </Tarjeta>
      <SeriePrecioCosto t={t} />
    </div>
  )
}

function SeriePrecioCosto({ t }: { t: Tablero }) {
  const precio = t.resultado.map((x): Valor | null => x.precioHora == null ? null : { v: x.precioHora, nat: natCompuesta([x.ingresos, x.horas]), fuente: 'ingresos ÷ horas' })
  const costoH = t.resultado.map((x): Valor | null => x.costoHora == null ? null : { v: x.costoHora, nat: natCompuesta([...COMPONENTES.map((c) => x[c.k]), x.horas]), fuente: 'costo total ÷ horas (equilibrio)' })

  return (
    <Tarjeta>
      <Lineas pregunta="¿El precio por hora cubre el costo por hora?" x={t.resultado.map((x) => mesCorto(x.mes))} fmt={pesos0}
        subtitulo="Precio = ingresos ÷ horas; costo = equilibrio (costo total ÷ horas). Punto hueco y línea cortada = no es todo real."
        series={[{ nombre: 'Precio por hora', color: C.azul, valores: precio }, { nombre: 'Costo por hora (equilibrio)', color: C.naranja, valores: costoH }]}
        tabla={{ columnas: ['Mes', 'Precio por hora', 'Costo por hora', 'Horas'], filas: t.resultado.map((x, i) => [mesLargo(x.mes),
          precio[i] ? <>{pesos0(precio[i]!.v)} <Sello nat={precio[i]!.nat} /></> : <Sello nat="falta" />, costoH[i] ? <>{pesos0(costoH[i]!.v)} <Sello nat={costoH[i]!.nat} /></> : <Sello nat="falta" />,
          x.horas.v != null ? horasTxt(x.horas.v / 100) : '—']) }} />
    </Tarjeta>
  )
}

/** Resultado del modelo económico único: confirmado, estimado y pendiente, por grupo y por hora. */
function ResultadoModelo({ m, selector, serie }: { m: ModeloMes; selector: React.ReactNode; serie: React.ReactNode }) {
  const natG = (k: string): Valor['nat'] => (k === 'sin_asignar' ? 'falta' : m.nat === 'real' ? 'real' : 'estimado')
  const conTip = (p: Omit<Paso, 'tip'>): Paso => ({ ...p, tip: { titulo: `${p.etiqueta} · ${mesLargo(m.mes)}`, filas: [{ etiqueta: p.etiqueta.toLowerCase(), valor: p.valor.v != null ? pesos(p.valor.v) : 'falta', nat: p.valor.nat, fuente: p.valor.fuente }] } })
  const pasos: Paso[] = ([
    { etiqueta: 'Ingresos', valor: { v: m.ingresos, nat: m.ingresosEstimados ? 'estimado' : 'real', fuente: 'comprobantes y remitos del período de servicio' }, tipo: 'sube' },
    ...GRUPOS_COSTO.filter((g) => m.grupos[g.k]).map((g) => ({ etiqueta: g.t, valor: { v: m.grupos[g.k], nat: natG(g.k), fuente: g.t } as Valor, tipo: 'baja' as const })),
    { etiqueta: 'Resultado', valor: { v: m.resultado, nat: m.costoPendiente || m.costoEstimado || m.ingresosEstimados || m.nat !== 'real' ? 'estimado' : 'real', fuente: 'ingresos − costo del mes' }, tipo: 'total' },
  ] as Omit<Paso, 'tip'>[]).map(conTip)
  const provisional = m.nat !== 'real' || m.ingresosEstimados !== 0 || m.costoEstimado !== 0 || m.costoPendiente !== 0
  const conRango = m.rango.min !== m.rango.max
  const h = (v: number | null) => (v == null ? '—' : pesos0(v))
  const ph = m.porHora
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <Tarjeta>
        {selector}
        <Cascada pregunta={`¿Cómo se llega al resultado de ${mesLargo(m.mes)}?`} pasos={pasos}
          subtitulo="Mismo cálculo que el tablero del gerente, Gastos, Contribución y Simulador. Gris = sin grupo asignado (cuenta como costo hasta clasificarlo)."
          tabla={{ columnas: ['Concepto', 'Importe'], filas: pasos.map((p) => [p.etiqueta, p.valor.v != null ? pesos(p.valor.v) : '—']) }} />
        <TablaScroll>
          <table className="table" style={{ fontSize: 13 }}>
            <thead><tr><th>{provisional ? 'Resultado provisional' : 'Resultado confirmado'}</th><th style={{ textAlign: 'right' }}>Importe</th><th>Qué significa</th></tr></thead>
            <tbody>
              <tr><td>Ingresos con comprobante</td><td style={{ textAlign: 'right' }}>{pesos(m.ingresosConfirmados)}</td><td style={{ fontSize: 12, opacity: 0.75 }}>facturas, notas de crédito y remitos del período de servicio</td></tr>
              <tr><td>Ingresos estimados sin comprobante</td><td style={{ textAlign: 'right' }}>{pesos(m.ingresosEstimados)}</td><td style={{ fontSize: 12, opacity: 0.75 }}>servicio prestado pendiente de facturar, valuado con el abono o la tarifa vigente; se reemplaza al llegar la factura</td></tr>
              <tr><td>Costo confirmado</td><td style={{ textAlign: 'right' }}>{pesos(m.costoConfirmado)}</td><td style={{ fontSize: 12, opacity: 0.75 }}>planilla de sueldos, extractos, tarjetas y efectivo clasificados con grupo económico</td></tr>
              <tr><td>Obligaciones devengadas provisionadas</td><td style={{ textAlign: 'right' }}>{pesos(m.costoProvisionado)}</td><td style={{ fontSize: 12, opacity: 0.75 }}>cargas sociales con tasa hasta el F.931, aguinaldo devengado, Ingresos Brutos y DReI sobre lo facturado, anuales 1/12{m.nat !== 'real' ? '; el mes no tiene planilla de sueldos: costo laboral estimado con el mes más cercano' : ''}</td></tr>
              <tr><td>Costo pendiente de clasificar</td><td style={{ textAlign: 'right' }}>{pesos(m.costoPendiente)}</td><td style={{ fontSize: 12, opacity: 0.75 }}>sin grupo económico: cuenta como costo hasta clasificarlo, pero no está confirmado. Incluye {pesos(m.tarjetaSinClasificar)} de consumos de tarjeta sin clasificar; {pesos(m.dudoso)} podrían no ser de la empresa (tarjeta, efectivo sin destino, movimientos sin clasificar)</td></tr>
              {m.faltantes.total > 0 && <tr><td>Costos que faltan incorporar</td><td style={{ textAlign: 'right' }}>{pesos(m.faltantes.total)}</td><td style={{ fontSize: 12, opacity: 0.75 }}>{[m.faltantes.aguinaldo ? `aguinaldo del mes sin cargar ${pesos(m.faltantes.aguinaldo)} (los meses anteriores lo tienen)` : '', m.faltantes.embargos ? `embargos de los sueldos del mes ${pesos(m.faltantes.embargos)} (se depositan a mediados del mes siguiente; se toma el último depositado)` : ''].filter(Boolean).join(' · ')}; no está en el costo</td></tr>}
              <tr style={{ fontWeight: 600 }}><td>Resultado documentado</td><td style={{ textAlign: 'right' }}>{pesos(m.resultados.documentado)}</td><td style={{ fontSize: 12, fontWeight: 400 }}>ingresos con comprobante − costos con documento (incluye lo pagado sin grupo asignado)</td></tr>
              <tr style={{ fontWeight: 600 }}><td>Resultado {provisional ? 'provisional' : 'confirmado'}</td><td style={{ textAlign: 'right' }}>{pesos(m.resultado)}</td><td style={{ fontSize: 12, fontWeight: 400 }}>margen {pct(m.ingresos ? m.resultado / m.ingresos : null)} · conciliado: {pct(m.conciliado.ingresos)} de los ingresos y {pct(m.conciliado.costos)} de los costos</td></tr>
              {m.sinDeterminar.length > 0 && <tr><td>Resultado proyectado</td><td style={{ textAlign: 'right' }}>{pesos(m.resultados.proyectado)}</td><td style={{ fontSize: 12, opacity: 0.75 }}>si lo que falta determinar costara su referencia: {m.sinDeterminar.map((x) => `${x.concepto}${x.horas ? ` (${Math.round(x.horas).toLocaleString('es-AR')} h)` : ''} ${pesos(x.incidencia)}`).join(' · ')}. No está en el costo ni se reparte entre clientes.</td></tr>}
              {conRango && <tr><td>Rango posible</td><td style={{ textAlign: 'right' }}>{pesos(m.rango.min)} a {pesos(m.rango.max)}</td><td style={{ fontSize: 12, opacity: 0.75 }}>desfavorable: se incorporan los costos que faltan ({pesos(m.faltantes.total)}) y no se cobran los ingresos estimados sin tarifa documentada ({pesos(m.ingresosSinTarifa)}); favorable: lo que podría no ser de la empresa resulta personal ({pesos(m.dudoso)})</td></tr>}
            </tbody>
          </table>
        </TablaScroll>
      </Tarjeta>
      <Tarjeta>
        <b>¿Cuánto cuesta cada hora de servicio en {mesLargo(m.mes)}?</b> <Nota>{horasTxt(m.horas)} de turnos. Mismas cifras que Composición de la hora y Contribución.</Nota>
        <TablaScroll>
          <table className="table" style={{ fontSize: 13 }}>
            <tbody>
              <tr><td>Costo operativo (vigilancia y supervisión, grupos A y B)</td><td style={{ textAlign: 'right' }}>{h(ph.operativo)}</td></tr>
              <tr><td>Costo administrativo (C)</td><td style={{ textAlign: 'right' }}>{h(ph.administrativo)}</td></tr>
              <tr><td>Costo fiscal y financiero (D)</td><td style={{ textAlign: 'right' }}>{h(ph.fiscal)}</td></tr>
              <tr><td>Gastos extraordinarios (E)</td><td style={{ textAlign: 'right' }}>{h(ph.extraordinario)}</td></tr>
              <tr style={{ fontWeight: 600 }}><td>Costo total por hora</td><td style={{ textAlign: 'right' }}>{h(ph.total)}</td></tr>
              <tr><td>Costo habitual por hora (sin extraordinarios)</td><td style={{ textAlign: 'right' }}>{h(ph.habitual)}</td></tr>
              <tr><td>Costo incremental de una hora más (variable)</td><td style={{ textAlign: 'right' }}>{h(ph.incremental)}</td></tr>
              <tr><td>Precio de equilibrio (cubre el costo habitual)</td><td style={{ textAlign: 'right' }}>{h(ph.equilibrio)}</td></tr>
              <tr style={{ fontWeight: 600 }}><td>Precio efectivo de venta</td><td style={{ textAlign: 'right' }}>{h(ph.precio)}</td></tr>
              <tr style={{ fontWeight: 600 }}><td>Margen por hora</td><td style={{ textAlign: 'right' }}>{h(ph.margen)}</td></tr>
              <tr><td>Costo fijo del mes · equilibrio</td><td style={{ textAlign: 'right' }}>{pesos0(m.fijo)} · {m.equilibrioHoras != null ? horasTxt(m.equilibrioHoras) : '—'} ({m.equilibrioFacturacion != null ? pesos0(m.equilibrioFacturacion) : '—'}) · margen de seguridad {pct(m.margenSeguridad)}</td></tr>
            </tbody>
          </table>
        </TablaScroll>
      </Tarjeta>
      {serie}
    </div>
  )
}

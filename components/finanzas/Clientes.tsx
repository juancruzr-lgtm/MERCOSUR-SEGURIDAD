'use client'
// Mis finanzas — Clientes: ingresos, horas, precio por hora y margen ESTIMADO con el costo
// medio por hora del mes; barras divergentes de margen y concentración de los ingresos.
import { useState } from 'react'
import { C, Nota, Sello, TablaScroll, Tarjeta, horasTxt, mesLargo, pct, pesos, pesos0, useMesCompartido, type Tablero, type Valor } from './comun'
import { BarrasH, type FilaH } from './graficos'

const ROT_EST = 'estimado con el costo medio por hora'

export default function Clientes({ t }: { t: Tablero }) {
  const mesesCon = Array.from(new Set(t.clientes.map((c) => c.mes))).sort()
  // Por defecto, el último mes terminado que calcula el modelo económico (no el mes en curso).
  const ultimoModelo = [...t.resultado].reverse().find((r) => r.modelo && mesesCon.includes(r.mes))?.mes
  const [mes, setMes] = useMesCompartido(mesesCon, ultimoModelo ?? mesesCon[mesesCon.length - 1] ?? '')
  if (!mesesCon.length) return <Tarjeta><Nota>No hay comprobantes ni remitos de clientes en el período.</Nota></Tarjeta>
  const m = mesesCon.includes(mes) ? mes : mesesCon[mesesCon.length - 1]
  const cs = t.clientes.filter((c) => c.mes === m)
  const total = cs.reduce((a, c) => a + c.ingresos, 0)
  const res = t.resultado.find((r) => r.mes === m)
  const delModelo = !!res?.modelo
  const fuenteMargen = delModelo ? 'margen del modelo económico: costo laboral de las horas del cliente + su parte de la estructura (igual que Contribución)' : `${ROT_EST} del mes (${res?.costoHora != null ? pesos0(res.costoHora) + '/h' : 'sin costo por hora'})`

  const margen: FilaH[] = cs.filter((c) => c.margenEstimado != null).sort((a, b) => b.margenEstimado! - a.margenEstimado!).map((c) => {
    const v: Valor = { v: c.margenEstimado! * 10000, nat: 'estimado', fuente: fuenteMargen }
    return { etiqueta: c.cliente, valor: v, color: c.margenEstimado! < 0 ? C.rojo : C.azul, marcaTexto: c.bajoEquilibrio ? '▼ bajo equilibrio' : undefined,
      tip: { titulo: c.cliente, filas: [{ etiqueta: 'margen', valor: pct(c.margenEstimado), nat: 'estimado', fuente: fuenteMargen }, { etiqueta: 'precio por hora', valor: c.precioHora != null ? pesos0(c.precioHora) : '—' }] } }
  })
  const orden = [...cs].sort((a, b) => b.ingresos - a.ingresos)
  const top = orden.slice(0, 10), resto = orden.slice(10).reduce((a, c) => a + c.ingresos, 0)
  const conc: FilaH[] = [...top.map((c) => [c.cliente, c.ingresos] as [string, number]), ...(resto ? [[`Otros (${orden.length - 10})`, resto] as [string, number]] : [])].map(([n, v]) => {
    const sh = total ? (v / total) * 10000 : 0
    return { etiqueta: n, color: C.azul, valor: { v: sh, nat: 'real', fuente: 'ingresos del cliente ÷ ingresos del mes (facturación + remitos)' },
      tip: { titulo: n, filas: [{ etiqueta: 'de los ingresos del mes', valor: pct(sh / 10000), nat: 'real', fuente: 'facturación + remitos' }, { etiqueta: 'ingresos', valor: pesos(v) }] } }
  })
  const fmtPct = (v: number) => `${(v / 100).toLocaleString('es-AR', { maximumFractionDigits: 0 })} %`

  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <Tarjeta>
        <label style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', fontSize: 13 }}>Mes:
          <select value={m} onChange={(e) => setMes(e.target.value)}>{mesesCon.map((x) => <option key={x} value={x}>{mesLargo(x)}</option>)}</select>
        </label>
        {delModelo ? <Nota>Margen por cliente del <b>modelo económico</b>: mismo cálculo que Contribución y el tablero del gerente.</Nota> : <Nota>El margen por cliente es <b>{ROT_EST}</b> de toda la empresa: no es un costo propio de cada cliente.</Nota>}
        <TablaScroll>
          <table className="table" style={{ fontSize: 13 }}>
            <thead><tr><th>Cliente</th><th style={{ textAlign: 'right' }}>Ingresos</th><th style={{ textAlign: 'right' }}>Horas</th><th style={{ textAlign: 'right' }}>Precio por hora</th><th style={{ textAlign: 'right' }}>Margen</th><th>Equilibrio</th></tr></thead>
            <tbody>{orden.map((c) => (
              <tr key={c.cliente}>
                <td>{c.cliente}</td><td style={{ textAlign: 'right' }}>{pesos(c.ingresos)}</td><td style={{ textAlign: 'right' }}>{horasTxt(c.horas)}</td>
                <td style={{ textAlign: 'right' }}>{c.precioHora != null ? pesos0(c.precioHora) : '—'}</td>
                <td style={{ textAlign: 'right' }} title={fuenteMargen}>{c.margenEstimado != null ? <>{pct(c.margenEstimado)} <Sello nat="estimado" titulo={fuenteMargen} /></> : <Sello nat="falta" titulo="sin horas o sin costo por hora del mes" />}</td>
                <td>{c.bajoEquilibrio == null ? '—' : c.bajoEquilibrio ? '▼ bajo equilibrio' : 'cubre'}</td>
              </tr>))}</tbody>
          </table>
        </TablaScroll>
      </Tarjeta>
      <Tarjeta>
        {margen.length ? (
          <BarrasH pregunta="¿Qué clientes quedan arriba y abajo del equilibrio?" subtitulo={`Margen ${ROT_EST} (trama = estimado).`} filas={margen} fmt={fmtPct}
            tabla={{ columnas: ['Cliente', 'Margen estimado', 'Equilibrio'], filas: margen.map((f) => [f.etiqueta, `${fmtPct(f.valor.v!)}`, f.marcaTexto ?? 'cubre']) }} />
        ) : <Nota>Sin horas por cliente o sin costo por hora en {mesLargo(m)}: no se puede estimar el margen.</Nota>}
      </Tarjeta>
      <Tarjeta>
        <BarrasH pregunta="¿Cuánto depende el ingreso de cada cliente?" subtitulo={`Participación en los ingresos de ${mesLargo(m)} (${pesos0(total)}).`} filas={conc} fmt={fmtPct}
          tabla={{ columnas: ['Cliente', 'Participación'], filas: conc.map((f) => [f.etiqueta, fmtPct(f.valor.v!)]) }} />
      </Tarjeta>
    </div>
  )
}

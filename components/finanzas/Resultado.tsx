'use client'
// Mis finanzas — Resultado y costos: cascada del mes elegido (cada componente con su
// naturaleza y su fuente) y la serie precio por hora vs costo por hora (equilibrio).
import { useState } from 'react'
import { C, COMPONENTES, Nota, Sello, TablaScroll, Tarjeta, ValorTxt, horasTxt, mesCorto, mesLargo, natCompuesta, pct, pesos, pesos0, resultadoValor, type Destino, type Tablero, type Valor } from './comun'
import { Cascada, Lineas, type Paso } from './graficos'


export default function Resultado({ t, ir }: { t: Tablero; ir: (d: Destino) => void }) {
  const porDefecto = [...t.resultado].reverse().find((r) => resultadoValor(r) != null || r.ingresos.v != null)?.mes ?? t.meses[t.meses.length - 1]
  const [mes, setMes] = useState(porDefecto)
  const r = t.resultado.find((x) => x.mes === mes) ?? t.resultado[t.resultado.length - 1]
  if (!r) return <Tarjeta><Nota>Sin meses en el período.</Nota></Tarjeta>
  const rv = resultadoValor(r)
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

  const precio = t.resultado.map((x): Valor | null => x.precioHora == null ? null : { v: x.precioHora, nat: natCompuesta([x.ingresos, x.horas]), fuente: 'ingresos ÷ horas' })
  const costoH = t.resultado.map((x): Valor | null => x.costoHora == null ? null : { v: x.costoHora, nat: natCompuesta([...COMPONENTES.map((c) => x[c.k]), x.horas]), fuente: 'costo total ÷ horas (equilibrio)' })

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
      <Tarjeta>
        <Lineas pregunta="¿El precio por hora cubre el costo por hora?" x={t.resultado.map((x) => mesCorto(x.mes))} fmt={pesos0}
          subtitulo="Precio = ingresos ÷ horas; costo = equilibrio (costo total ÷ horas). Punto hueco y línea cortada = no es todo real."
          series={[{ nombre: 'Precio por hora', color: C.azul, valores: precio }, { nombre: 'Costo por hora (equilibrio)', color: C.naranja, valores: costoH }]}
          tabla={{ columnas: ['Mes', 'Precio por hora', 'Costo por hora', 'Horas'], filas: t.resultado.map((x, i) => [mesLargo(x.mes),
            precio[i] ? <>{pesos0(precio[i]!.v)} <Sello nat={precio[i]!.nat} /></> : <Sello nat="falta" />, costoH[i] ? <>{pesos0(costoH[i]!.v)} <Sello nat={costoH[i]!.nat} /></> : <Sello nat="falta" />,
            x.horas.v != null ? horasTxt(x.horas.v / 100) : '—']) }} />
      </Tarjeta>
    </div>
  )
}

'use client'
// Mis finanzas — Flujo de caja: tabla categoría × mes (con drill-down a los movimientos) y
// composición de los gastos. Traspasos propios, inversiones, socios y gastos personales de la
// familia van APARTE del operativo (decisión del titular, 05/12/2026).
import { useMemo, useState, type CSSProperties } from 'react'
import { C, FUENTE_FLUJO, Nota, SelloParcial, TablaScroll, Tarjeta, finDeMes, flujoCompleto, mesCorto, mesLargo, pesos, pesos0, valorFlujo, type Destino, type MesFlujo, type Tablero } from './comun'
import { BarrasH, type FilaH } from './graficos'

const conMovs = (f: MesFlujo) => f.fuente === 'extractos' || f.fuente === 'extractos_parcial'
const APARTE: { k: keyof Pick<MesFlujo, 'traspasos' | 'inversiones' | 'socios' | 'personales'>; t: string; trat: string }[] = [
  { k: 'traspasos', t: 'Traspasos entre cuentas propias', trat: 'traspaso_propio' }, { k: 'inversiones', t: 'Inversiones', trat: 'inversion' }, { k: 'socios', t: 'Socios', trat: 'socio' },
  { k: 'personales', t: 'Gastos personales de la familia', trat: 'personal' },
]

export default function Flujo({ t, ir }: { t: Tablero; ir: (d: Destino) => void }) {
  const [mesComp, setMesComp] = useState<string>('acumulado')
  const categorias = useMemo(() => {
    const tot = new Map<string, number>()
    for (const f of t.flujo) for (const c of f.porCategoria) tot.set(c.categoria, (tot.get(c.categoria) ?? 0) + c.total)
    return Array.from(tot).sort((a, b) => b[1] - a[1]).map(([c]) => c) // ingresos primero, después los gastos más grandes
  }, [t.flujo])
  // Detalle de los gastos personales de la familia (super, farmacia…), a la vista debajo del total.
  const detallesPersonales = useMemo(() => {
    const tot = new Map<string, number>()
    for (const f of t.flujo) for (const d of f.personalesDetalle ?? []) tot.set(d.detalle, (tot.get(d.detalle) ?? 0) + d.total)
    return Array.from(tot).sort((a, b) => a[1] - b[1]).map(([d]) => d)
  }, [t.flujo])
  const celda = (f: MesFlujo, v: number | undefined, destino: Destino | null) => {
    const est: CSSProperties = { textAlign: 'right', whiteSpace: 'nowrap', color: v != null && v < 0 ? 'var(--danger, #eb6263)' : undefined, opacity: f.fuente === 'extractos_parcial' ? 0.75 : undefined, fontStyle: f.fuente === 'extractos_parcial' ? 'italic' : undefined }
    if (v == null || v === 0) return <td style={est} />
    if (!destino || !conMovs(f)) return <td style={est} title={FUENTE_FLUJO[f.fuente]}>{pesos0(v)}</td>
    return <td style={est}><button className="btn" style={{ padding: '0 4px', fontSize: 12, background: 'transparent', border: 'none', textDecoration: 'underline dotted', color: 'inherit', cursor: 'pointer' }}
      title={`Ver los movimientos de ${mesLargo(f.mes)}`} onClick={() => ir(destino)}>{pesos0(v)}</button></td>
  }
  const mov = (f: MesFlujo, extra: { categoria?: string; tratamiento?: string }): Destino => ({ seccion: 'movimientos', desde: f.mes.slice(0, 10), hasta: finDeMes(f.mes), ...extra })

  // composición de gastos (operativo): acumulado de los meses completos o un mes elegido
  const meses = mesComp === 'acumulado' ? t.flujo.filter(flujoCompleto) : t.flujo.filter((f) => f.mes === mesComp)
  const parcial = meses.some((f) => f.fuente === 'extractos_parcial')
  const gastos = new Map<string, number>()
  for (const f of meses) for (const c of f.porCategoria) if (c.total < 0) gastos.set(c.categoria, (gastos.get(c.categoria) ?? 0) + -c.total)
  const orden = Array.from(gastos).sort((a, b) => b[1] - a[1])
  const top = orden.slice(0, 12), resto = orden.slice(12).reduce((a, [, v]) => a + v, 0)
  const total = orden.reduce((a, [, v]) => a + v, 0)
  const fuente = mesComp === 'acumulado' ? `extractos o histórico de ${meses.length} mes(es) completos` : meses[0] ? valorFlujo(meses[0], 0)?.fuente ?? 'sin datos' : 'sin datos'
  const filas: FilaH[] = [...top, ...(resto ? [['Otras categorías', resto] as [string, number]] : [])].map(([cat, v]) => ({
    etiqueta: cat, color: C.naranja, valor: { v, nat: 'real', fuente },
    tip: { titulo: cat, filas: [{ etiqueta: `del gasto operativo (${total ? ((v / total) * 100).toLocaleString('es-AR', { maximumFractionDigits: 1 }) : 0} %)`, valor: pesos(v), nat: 'real', fuente }] },
  }))

  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <Tarjeta>
        <div style={{ fontWeight: 600 }}>¿En qué entró y salió la plata cada mes?</div>
        <Nota>Importes netos por categoría. Tocá un importe de un mes con extractos para ver sus movimientos. Los meses del histórico vienen del análisis manual (sin movimientos para abrir). Un mes «parcial» tiene extractos de un solo banco: está incompleto.</Nota>
        <TablaScroll>
          <table className="table" style={{ fontSize: 12 }}>
            <thead>
              <tr><th style={{ position: 'sticky', left: 0, background: C.fondo, zIndex: 1 }}>Categoría</th>{t.flujo.map((f) => <th key={f.mes} style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{mesCorto(f.mes)}</th>)}</tr>
              <tr><th style={{ position: 'sticky', left: 0, background: C.fondo, zIndex: 1, fontWeight: 400, opacity: 0.7 }}>Fuente</th>{t.flujo.map((f) => (
                <th key={f.mes} style={{ textAlign: 'right', fontWeight: 400, fontSize: 11, whiteSpace: 'nowrap', opacity: 0.8 }}>{f.fuente === 'extractos_parcial' ? <SelloParcial /> : FUENTE_FLUJO[f.fuente]}</th>))}</tr>
            </thead>
            <tbody>
              <tr><td colSpan={t.flujo.length + 1} style={{ fontWeight: 600 }}>Operativo</td></tr>
              {categorias.map((cat) => (
                <tr key={cat}><td style={{ position: 'sticky', left: 0, background: C.fondo }}>{cat}</td>
                  {t.flujo.map((f) => <FCelda key={f.mes}>{celda(f, f.porCategoria.find((c) => c.categoria === cat)?.total, mov(f, { categoria: cat }))}</FCelda>)}</tr>
              ))}
              <tr style={{ fontWeight: 600 }}><td style={{ position: 'sticky', left: 0, background: C.fondo }}>Flujo operativo</td>{t.flujo.map((f) => <FCelda key={f.mes}>{f.fuente === 'sin_datos' ? <td /> : celda(f, f.flujoOperativo, null)}</FCelda>)}</tr>
              <tr><td colSpan={t.flujo.length + 1} style={{ fontWeight: 600, paddingTop: 12 }}>Fuera del operativo</td></tr>
              {APARTE.map((a) => (
                <tr key={a.k}><td style={{ position: 'sticky', left: 0, background: C.fondo }}>{a.t}</td>{t.flujo.map((f) => <FCelda key={f.mes}>{celda(f, f[a.k], mov(f, { tratamiento: a.trat }))}</FCelda>)}</tr>
              ))}
              {detallesPersonales.map((d) => (
                <tr key={'pers-' + d} style={{ opacity: 0.85 }}><td style={{ position: 'sticky', left: 0, background: C.fondo, paddingLeft: 20 }}>· {d}</td>
                  {t.flujo.map((f) => <FCelda key={f.mes}>{celda(f, f.personalesDetalle?.find((x) => x.detalle === d)?.total, mov(f, { tratamiento: 'personal' }))}</FCelda>)}</tr>
              ))}
              <tr><td style={{ position: 'sticky', left: 0, background: C.fondo }}>Pendientes de clasificar</td>{t.flujo.map((f) => <FCelda key={f.mes}>{celda(f, f.pendientes, null)}</FCelda>)}</tr>
            </tbody>
          </table>
        </TablaScroll>
      </Tarjeta>
      <Tarjeta>
        <label style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', fontSize: 13 }}>Período del gráfico:
          <select value={mesComp} onChange={(e) => setMesComp(e.target.value)}>
            <option value="acumulado">Acumulado (meses completos)</option>
            {t.flujo.filter((f) => f.fuente !== 'sin_datos').map((f) => <option key={f.mes} value={f.mes}>{mesLargo(f.mes)}{f.fuente === 'extractos_parcial' ? ' (parcial)' : f.fuente === 'historico' ? ' (histórico)' : ''}</option>)}
          </select>
          {parcial && <SelloParcial />}
        </label>
        {filas.length ? (
          <BarrasH pregunta="¿En qué se fue el gasto operativo?" subtitulo={`Total ${pesos0(total)}${parcial ? ' · mes incompleto (un solo banco)' : ''}`} filas={filas}
            tabla={{ columnas: ['Categoría', 'Importe', 'Participación'], filas: filas.map((f) => [f.etiqueta, pesos(f.valor.v), total ? `${(((f.valor.v ?? 0) / total) * 100).toLocaleString('es-AR', { maximumFractionDigits: 1 })} %` : '—']) }} />
        ) : <Nota>Sin gastos en el período elegido.</Nota>}
      </Tarjeta>
    </div>
  )
}
const FCelda = ({ children }: { children: JSX.Element }) => children

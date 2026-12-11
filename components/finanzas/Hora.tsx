'use client'
// Mis finanzas — Composición económica de la hora y evolución mensual.
// No calcula indicadores nuevos: reparte en conceptos los rubros que ya calculó el modelo único
// (armarGerente → CalculoMes) para la empresa o para un cliente, y los muestra por hora, por mes y
// como porcentaje del precio. Los subtotales (directo, operativo completo, costo total, contribución)
// se muestran en la tabla pero nunca se apilan en la barra (no se suman dos veces).
import { useState, type ReactNode } from 'react'
import { C, Nota, Sello, TablaScroll, horasTxt, mesCorto, mesLargo, mpesos, pct, pesos0, type Destino, useMesGlobal } from './comun'
import { ColumnasAgrupadas, ColumnasConLinea, Lineas, Torta } from './graficos'
import { RUBROS, equilibrioDelMes, totalesGrupo, type CalculoMes, type CostoPersona, type MargenCliente, type Rubro } from '@/lib/finanzas/gerente'
import { CONCEPTOS, EMPRESA, sujetoDe, valor, type Clave, type Sujeto } from '@/lib/finanzas/composicion-hora'
export { EMPRESA }
import { modeloDelMes } from '@/lib/finanzas/modelo'

const R = { textAlign: 'right' as const }
const h0 = (v: number | null | undefined) => (v == null || !isFinite(v) ? '—' : pesos0(v))
const suma = <T,>(xs: T[], f: (x: T) => number) => xs.reduce((a, x) => a + f(x), 0)

/** Barra apilada: cada concepto como parte del precio por hora. Si el costo supera al precio, la barra pasa la línea del precio. */
function BarraApilada({ s, sel, onSel }: { s: Sujeto; sel: Clave | null; onSel: (k: Clave) => void }) {
  const h = s.horas || 1
  const precio = s.ingresos / h
  const segs = CONCEPTOS.map((c) => ({ ...c, v: valor(s, c.k) / h })).filter((x) => Math.abs(x.v) >= 1)
  const costo = suma(segs, (x) => x.v)
  const res = precio - costo
  const escala = Math.max(precio, costo) || 1
  return (
    <div style={{ display: 'grid', gap: 4 }}>
      <div style={{ fontSize: 12 }}><b>{s.nombre}</b> · precio {h0(precio)}/h · costo {h0(costo)}/h · <span style={{ color: res < 0 ? C.rojo : C.aqua }}>{res < 0 ? 'pérdida' : 'resultado'} {h0(res)}/h</span></div>
      <div role="img" aria-label={`Composición del precio por hora de ${s.nombre}`} style={{ position: 'relative', display: 'flex', height: 34, borderRadius: 4, overflow: 'hidden', background: C.fondo2 }}>
        {segs.map((x) => (
          <button key={x.k} onClick={() => onSel(x.k)} title={`${x.t}: ${h0(x.v)}/h · ${pct(precio ? x.v / precio : null)} del precio`}
            style={{ width: `${(Math.max(0, x.v) / escala) * 100}%`, background: x.color, border: 'none', padding: 0, cursor: 'pointer', outline: sel === x.k ? '2px solid #fff' : 'none', outlineOffset: -2 }} />
        ))}
        {res > 0 && <div title={`Resultado: ${h0(res)}/h`} style={{ width: `${(res / escala) * 100}%`, background: C.aqua }} />}
        <div title={`Precio ${h0(precio)}/h`} style={{ position: 'absolute', top: 0, bottom: 0, left: `calc(${(precio / escala) * 100}% - 1px)`, width: 2, background: C.texto }} />
      </div>
    </div>
  )
}

export interface DatosDetalle { costos: CostoPersona[]; nombres: Record<string, string> }

/** Composición de un concepto: personas, pagos o categorías con acceso a los movimientos originales. */
export function Detalle({ k, c, s, datos, ir }: { k: Clave; c: CalculoMes; s: Sujeto; datos: DatosDetalle; ir?: (d: Destino) => void }) {
  const cc = c.costo, emp = sujetoDe(c, EMPRESA)!
  const vEmp = valor(emp, k), vS = valor(s, k)
  const share = vEmp ? vS / vEmp : 0
  const nombre = (u: string | null) => (u ? datos.nombres[u] ?? '(persona)' : '(sin identificar)')
  const fin = (m: string) => { const [a, mm] = m.slice(0, 7).split('-').map(Number); return `${m.slice(0, 7)}-${String(new Date(a, mm, 0).getDate()).padStart(2, '0')}` }
  const mov = (categoria: string) => ir && <button className="btn" style={{ fontSize: 11, padding: '0 6px' }} onClick={() => ir({ seccion: 'movimientos', desde: cc.mes.slice(0, 10), hasta: fin(cc.mes), categoria })}>Movimientos</button>
  let filas: [ReactNode, number, ReactNode?][] = []
  let nota = ''
  if (k === 'vigiladores' || k === 'extras' || k === 'cargas') {
    // Personas que prestaron las horas: su costo (sueldo + cargas + extras) en proporción a sus horas en el sujeto.
    const ps = cc.personasVig.map((p) => ({ p, h: s.nombre === emp.nombre ? p.horas : suma(p.clientes.filter((x) => x.cliente === s.nombre), (x) => x.horas) })).filter((x) => x.h > 0)
    filas = ps.map(({ p, h }) => [`${nombre(p.usuario_id)} · ${horasTxt(h)}`, p.costoHora * h] as [ReactNode, number]).sort((a, b) => b[1] - a[1])
    nota = 'Costo laboral completo de cada vigilador (sueldo de recibo + cargas + extras) por sus horas en este cliente. El concepto tocado es una parte de ese costo.'
  } else if (k === 'eventuales') {
    filas = cc.eventuales.map((e) => [`${nombre(e.usuario_id)} · ${horasTxt(e.horas)} · ${e.estado}`, e.costo] as [ReactNode, number]).sort((a, b) => b[1] - a[1])
    nota = 'Eventuales del mes en toda la empresa (pagados o estimados al costo medio). El cliente recibe los de sus horas.'
  } else if (k === 'supervision' || k === 'administracion') {
    const bloque = k === 'supervision' ? 'supervisor' : 'administrativo'
    const ps = datos.costos.filter((p) => p.mes === cc.mes && p.bloque === bloque)
    filas = ps.map((p) => [nombre(p.usuario_id), Math.round(p.sueldo_c * (1 + cc.tasaCargas)) + p.extras_c] as [ReactNode, number]).sort((a, b) => b[1] - a[1])
    if (k === 'supervision' && cc.rubros.gastos_supervisores) filas.push(['Gastos de supervisores (planilla)', cc.rubros.gastos_supervisores])
    nota = 'Sueldo + cargas + extras de cada persona (empresa). Se reparte entre clientes por horas.'
  } else if (k === 'otros_ind') {
    filas = (['sin_turnos', 'no_trabajadas', 'aguinaldo', 'otros'] as Rubro[]).map((r) => [RUBROS.find((x) => x.k === r)!.t, cc.rubros[r]] as [ReactNode, number]).filter((x) => x[1])
    nota = 'Importes de la empresa; se reparten entre clientes por horas.'
  } else if (k === 'estructura') {
    filas = cc.estructuraDetalle.map((d) => [d.categoria, d.total, mov(d.categoria)] as [ReactNode, number, ReactNode]).sort((a, b) => b[1] - a[1])
    nota = 'Pagado en el mes por categoría (antes de las correcciones: pagos a personal, tarjeta por consumos, anuales 1/12, eventuales). La estructura corregida es la del concepto. Abrí «Movimientos» para ver el proveedor y el movimiento original.'
  } else if (k === 'fiscal') {
    filas = [['Ingresos Brutos', cc.rubros.iibb], ['DReI', cc.rubros.drei]]
    nota = 'Proporcionales a lo facturado a cada cliente.'
  }
  const tot = suma(filas, (x) => x[1])
  // Costo total de la empresa en el mes: cada fila también se muestra como parte de ese total.
  const costoTotal = emp.costo
  return (
    <div style={{ border: `1px solid ${C.azul}`, borderRadius: 8, padding: 10, display: 'grid', gap: 6 }}>
      <b>{CONCEPTOS.find((x) => x.k === k)!.t}: {mpesos(vS)} en {s.nombre}{s.nombre !== emp.nombre ? ` (${pct(share)} del total de la empresa, ${mpesos(vEmp)})` : ''} · {pct(costoTotal ? vEmp / costoTotal : null)} del costo total de la empresa ({mpesos(costoTotal)})</b>
      <Nota>{nota}</Nota>
      <TablaScroll>
        <table className="table" style={{ fontSize: 12 }}>
          <thead><tr><th>Composición</th><th style={R}>Importe (empresa)</th><th style={R}>% del concepto</th><th style={R}>% del costo total</th><th /></tr></thead>
          <tbody>{filas.slice(0, 60).map((f, i) => <tr key={i}><td>{f[0]}</td><td style={R}>{mpesos(f[1])}</td><td style={R}>{pct(tot ? f[1] / tot : null)}</td><td style={R}>{pct(costoTotal ? f[1] / costoTotal : null)}</td><td>{f[2]}</td></tr>)}</tbody>
        </table>
      </TablaScroll>
    </div>
  )
}

/** Composición del precio y del costo por hora para la empresa o un cliente (y comparación con otro). */
export function ComposicionPrecio({ c, cliente, setCliente, datos, ir }: { c: CalculoMes; cliente: string; setCliente: (x: string) => void; datos: DatosDetalle; ir?: (d: Destino) => void }) {
  const [comparar, setComparar] = useState('')
  const [sel, setSel] = useState<Clave | null>(null)
  const s = sujetoDe(c, cliente) ?? sujetoDe(c, EMPRESA)!
  const s2 = comparar ? sujetoDe(c, comparar) : null
  const clientes = [...c.clientes].filter((x) => x.horas > 0).sort((a, b) => b.horas - a.horas)
  const k = c.costo
  const eq = equilibrioDelMes(k)
  const extra = totalesGrupo(k.grupos).extraordinario
  const filas = (x: Sujeto) => {
    const h = x.horas || 0, ph = (v: number) => (h ? v / h : null)
    const v = (kk: Clave) => valor(x, kk)
    const directo = v('vigiladores') + v('extras') + v('cargas') + v('eventuales')
    const operativo = directo + v('supervision') + v('otros_ind')
    const esEmp = x.nombre === 'Promedio de la empresa'
    type F = { t: string; v: number | null; h: number | null; tipo: 'precio' | 'parte' | 'subtotal' | 'resultado' | 'info'; k?: Clave }
    const out: F[] = [
      { t: 'Precio contractual normal (tarifa vigente, sin IVA)', v: x.tarifaHora != null ? x.tarifaHora * h : null, h: x.tarifaHora, tipo: 'info' },
      { t: 'Precio efectivo promedio de venta (sin IVA)', v: x.ingresos, h: ph(x.ingresos), tipo: 'precio' },
      ...CONCEPTOS.slice(0, 4).map((cc) => ({ t: cc.t, v: v(cc.k), h: ph(v(cc.k)), tipo: 'parte' as const, k: cc.k })),
      { t: 'Costo operativo directo (subtotal)', v: directo, h: ph(directo), tipo: 'subtotal' },
      ...CONCEPTOS.slice(4, 6).map((cc) => ({ t: cc.t, v: v(cc.k), h: ph(v(cc.k)), tipo: 'parte' as const, k: cc.k })),
      { t: 'Costo operativo completo (subtotal)', v: operativo, h: ph(operativo), tipo: 'subtotal' },
      ...CONCEPTOS.slice(6).map((cc) => ({ t: cc.t, v: v(cc.k), h: ph(v(cc.k)), tipo: 'parte' as const, k: cc.k })),
      ...(esEmp ? [{ t: 'de los cuales, gastos extraordinarios (dentro de la estructura)', v: extra, h: ph(extra), tipo: 'info' as const }] : []),
      { t: 'Costo total por hora', v: x.costo, h: ph(x.costo), tipo: 'subtotal' },
      ...(esEmp ? [{ t: 'Costo habitual por hora (sin extraordinarios)', v: eq.habitualHora != null ? eq.habitualHora * h : null, h: eq.habitualHora, tipo: 'info' as const }] : []),
      { t: 'Margen de contribución (precio − laboral − eventuales − impuestos)', v: x.contribucion, h: ph(x.contribucion), tipo: 'info' },
      { t: 'Resultado empresarial', v: x.ingresos - x.costo, h: ph(x.ingresos - x.costo), tipo: 'resultado' },
    ]
    return out
  }
  const fs = filas(s), fs2 = s2 ? filas(s2) : null
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      <b>¿Cómo se compone cada peso del precio de una hora en {mesLargo(k.mes)}?</b>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', fontSize: 13, alignItems: 'center' }}>
        <label>Ver: <select value={cliente} onChange={(e) => { setCliente(e.target.value); setSel(null) }}>
          <option value={EMPRESA}>Promedio de la empresa</option>{clientes.map((x) => <option key={x.cliente} value={x.cliente}>{x.cliente}</option>)}</select></label>
        <label>Comparar con: <select value={comparar} onChange={(e) => setComparar(e.target.value)}>
          <option value="">—</option><option value={EMPRESA}>Promedio de la empresa</option>{clientes.map((x) => <option key={x.cliente} value={x.cliente}>{x.cliente}</option>)}</select></label>
        <Sello nat={k.nat === 'real' ? 'real' : 'estimado'} titulo={k.fuente} />
      </div>
      <BarraApilada s={s} sel={sel} onSel={(x) => setSel(sel === x ? null : x)} />
      {s2 && <BarraApilada s={s2} sel={null} onSel={(x) => setSel(sel === x ? null : x)} />}
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', fontSize: 11 }}>
        {CONCEPTOS.map((x) => <button key={x.k} onClick={() => setSel(sel === x.k ? null : x.k)} style={{ display: 'flex', gap: 4, alignItems: 'center', background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', padding: 0, fontWeight: sel === x.k ? 700 : 400 }}>
          <span style={{ width: 10, height: 10, background: x.color, display: 'inline-block', borderRadius: 2 }} />{x.t.replace(/ \(.*\)$/, '')}</button>)}
        <span style={{ display: 'flex', gap: 4, alignItems: 'center' }}><span style={{ width: 10, height: 10, background: C.aqua, display: 'inline-block', borderRadius: 2 }} />Resultado</span>
        <span>│ línea = precio</span>
      </div>
      {sel && <Detalle k={sel} c={c} s={s} datos={datos} ir={ir} />}
      <TablaScroll>
        <table className="table" style={{ fontSize: 12 }}>
          <thead><tr><th>Concepto</th><th style={R}>$/h</th><th style={R}>Importe del mes</th><th style={R}>% del precio</th>
            {fs2 && <><th style={R}>$/h {s2!.nombre}</th><th style={R}>Diferencia $/h</th></>}</tr></thead>
          <tbody>{fs.map((f, i) => {
            const f2 = fs2?.[i]
            const peso = f.tipo === 'subtotal' || f.tipo === 'precio' || f.tipo === 'resultado' ? 600 : 400
            return (
              <tr key={f.t} style={{ fontWeight: peso, opacity: f.tipo === 'info' ? 0.85 : 1 }}>
                <td style={{ paddingLeft: f.tipo === 'parte' ? 18 : undefined }}>{f.k ? <button onClick={() => setSel(sel === f.k ? null : f.k!)} style={{ background: 'none', border: 'none', color: C.azul, cursor: 'pointer', padding: 0, textAlign: 'left' }}>{sel === f.k ? '▾' : '▸'} {f.t}</button> : f.t}</td>
                <td style={{ ...R, color: f.tipo === 'resultado' && (f.h ?? 0) < 0 ? C.rojo : undefined }}>{h0(f.h)}</td><td style={R}>{f.v == null ? '—' : mpesos(f.v)}</td>
                <td style={R}>{f.v == null || f.tipo === 'precio' ? '' : pct(s.ingresos ? f.v / s.ingresos : null)}</td>
                {f2 && <><td style={R}>{h0(f2.h)}</td><td style={R}>{f.h != null && f2.h != null ? `${f.h - f2.h > 0 ? '+' : ''}${pesos0(f.h - f2.h)}` : '—'}</td></>}
              </tr>)
          })}</tbody>
        </table>
      </TablaScroll>
      <Nota>Base: {horasTxt(s.horas)} de turnos. Las filas sangradas se apilan en la barra y suman el costo total; los subtotales, el precio contractual, el habitual y la contribución son referencias y no se vuelven a sumar. Tocá un concepto para ver su composición. Mismas cifras que Margen, Contribución y Resultado.</Nota>
    </div>
  )
}

// ---------------------------------------------------------------- Evolución mensual unificada
/** Horas, precio y costos por hora mes a mes con un mes elegido compartido y la explicación de la variación. */
export function EvolucionHora({ calculos, horasFacturadas, facturado }: { calculos: CalculoMes[]; horasFacturadas: (mes: string) => number | null; facturado?: (mes: string) => { sinIva: number; conIva: number; remitos: number } | null }) {
  const reales = calculos.filter((c) => c.costo.horas > 0)
  const meses = reales.map((c) => c.costo.mes)
  const [sel, setSel] = useMesGlobal(meses, (() => { const act = new Date().toISOString().slice(0, 7); return [...meses].reverse().find((m) => m.slice(0, 7) < act) ?? meses[meses.length - 1] })())
  const [cliente, setCliente] = useState(EMPRESA)
  if (!reales.length) return <Nota>Sin meses con horas en el período.</Nota>
  const mod = reales.map((c) => modeloDelMes(c))
  const i = Math.max(0, meses.indexOf(sel))
  const x = meses.map(mesCorto)
  const v = (n: number | null) => ({ v: n, nat: 'real' as const, fuente: 'modelo económico único' })
  const series = [
    { nombre: 'Precio promedio de venta', color: C.azul, valores: mod.map((m) => v(m.porHora.precio)) },
    { nombre: 'Costo operativo', color: C.naranja, valores: mod.map((m) => v(m.porHora.operativo)) },
    { nombre: 'Costo administrativo', color: '#a855f7', valores: mod.map((m) => v(m.porHora.administrativo)) },
    { nombre: 'Costo fijo', color: '#f59e0b', valores: mod.map((m) => v(m.horas ? m.fijo / m.horas : null)) },
    { nombre: 'Costo total', color: C.rojo, valores: mod.map((m) => v(m.porHora.total)) },
    { nombre: 'Margen', color: C.aqua, valores: mod.map((m) => v(m.porHora.margen)) },
  ]
  // Por qué cambió el costo total por hora contra el mes anterior (descomposición exacta).
  const expl = (() => {
    if (i === 0) return null
    const a = reales[i - 1].costo, b = reales[i].costo
    const lab = (k: typeof a) => k.rubros.sueldos_vig + k.rubros.cargas_vig + k.rubros.extras_vig
    const ev = (k: typeof a) => k.rubros.eventuales_pagados + k.rubros.sin_costo
    const fij = (k: typeof a) => k.costo - lab(k) - ev(k)
    const dLab = lab(b) / b.horas - lab(a) / a.horas
    const dEv = ev(b) / b.horas - ev(a) / a.horas
    const dHoras = fij(a) / b.horas - fij(a) / a.horas
    const dGastos = (fij(b) - fij(a)) / b.horas
    return { total: b.costo / b.horas - a.costo / a.horas, dLab, dEv, dHoras, dGastos, a, b }
  })()
  const sg = (n: number) => `${n > 0 ? '+' : ''}${pesos0(n)}`
  const cli = cliente === EMPRESA ? null : reales.map((c) => c.clientes.find((y) => y.cliente === cliente) ?? null)
  const clientes = Array.from(new Set(reales.flatMap((c) => c.clientes.filter((y) => y.horas > 0).map((y) => y.cliente)))).sort()
  const m = mod[i]
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', fontSize: 13 }}>
        Mes elegido (actualiza todo):
        {meses.map((mm) => <button key={mm} className={mm === sel ? 'btn btn-primary' : 'btn'} onClick={() => setSel(mm)}>{mesCorto(mm)}</button>)}
      </div>
      <div style={{ display: 'grid', gap: 8, gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', fontSize: 12 }}>
        {[['Horas trabajadas (turnos)', horasTxt(m.horas)], ['Horas facturadas', horasTxt(horasFacturadas(m.mes))],
          ...(() => { const f = facturado?.(m.mes); return f ? [['Facturado sin IVA', mpesos(f.sinIva + f.remitos)], ['Facturado con IVA', mpesos(f.conIva + Math.round(f.remitos * 1.21))]] : [] })(),
          ['Ingresos del mes (con lo que falta facturar)', mpesos(m.ingresos)], ['Precio promedio', `${h0(m.porHora.precio)}/h`],
          ['Costo total', `${h0(m.porHora.total)}/h`], ['Margen', `${h0(m.porHora.margen)}/h`], ['Resultado', mpesos(m.resultado)]].map(([t, val]) => (
          <div key={t} className="card" style={{ padding: 8 }}><div style={{ opacity: 0.75 }}>{t} · {mesCorto(m.mes)}</div><b style={{ fontSize: 16 }}>{val}</b></div>))}
      </div>
      {expl && (
        <div className="card" style={{ padding: 10, fontSize: 13 }}>
          <b>¿Por qué el costo total por hora cambió {sg(expl.total)} entre {mesLargo(expl.a.mes)} y {mesLargo(expl.b.mes)}?</b>
          <table className="table" style={{ fontSize: 12, marginTop: 6 }}><tbody>
            <tr><td>Salarios de vigiladores (sueldo, cargas y extras por hora)</td><td style={R}>{sg(expl.dLab)}</td></tr>
            <tr><td>Eventuales por hora</td><td style={R}>{sg(expl.dEv)}</td></tr>
            <tr><td>Cantidad de horas: el costo fijo y semivariable de {mesCorto(expl.a.mes)} repartido en {horasTxt(expl.b.horas)} en lugar de {horasTxt(expl.a.horas)}</td><td style={R}>{sg(expl.dHoras)}</td></tr>
            <tr><td>Gastos y estructura: cambio del importe fijo y semivariable ({mpesos(expl.b.costo - (expl.b.rubros.sueldos_vig + expl.b.rubros.cargas_vig + expl.b.rubros.extras_vig + expl.b.rubros.eventuales_pagados + expl.b.rubros.sin_costo) - (expl.a.costo - (expl.a.rubros.sueldos_vig + expl.a.rubros.cargas_vig + expl.a.rubros.extras_vig + expl.a.rubros.eventuales_pagados + expl.a.rubros.sin_costo)))})</td><td style={R}>{sg(expl.dGastos)}</td></tr>
            <tr style={{ fontWeight: 600 }}><td>Total</td><td style={R}>{sg(expl.total)}</td></tr>
          </tbody></table>
          <Nota>La composición de clientes influye a través de los salarios por hora (cada cliente tiene su dotación) y de las horas. Abrí «Composición de la hora» para el detalle de cada concepto.</Nota>
        </div>)}
      <div className="card" style={{ padding: 10 }}>
        <ColumnasConLinea pregunta="¿Cuántas horas se trabajaron y cuántas se facturaron?" nombreColumna="Horas trabajadas (turnos)" nombreLinea="Horas facturadas" fmt={(n) => Math.round(n).toLocaleString('es-AR')}
          puntos={mod.map((mm) => ({ etiqueta: mesCorto(mm.mes) + (mm.mes === sel ? ' ●' : ''), valor: v(mm.horas), linea: horasFacturadas(mm.mes), tip: { titulo: mesLargo(mm.mes), filas: [{ etiqueta: 'trabajadas', valor: horasTxt(mm.horas) }, { etiqueta: 'facturadas', valor: horasTxt(horasFacturadas(mm.mes)) }] } }))}
          tabla={{ columnas: ['Mes', 'Trabajadas', 'Facturadas'], filas: mod.map((mm) => [mesLargo(mm.mes), horasTxt(mm.horas), horasTxt(horasFacturadas(mm.mes))]) }} />
      </div>
      <div className="card" style={{ padding: 10 }}>
        <Lineas pregunta="¿Cómo evolucionan el precio y los costos por hora?" x={x} fmt={pesos0} series={series}
          tabla={{ columnas: ['Mes', ...series.map((s) => s.nombre)], filas: mod.map((mm, j) => [mesLargo(mm.mes), ...series.map((s) => h0(s.valores[j].v))]) }} />
      </div>
      <div className="card" style={{ padding: 10 }}>
        <ColumnasAgrupadas pregunta="¿Cuánto se facturó y cuánto quedó?" series={[{ nombre: 'Facturación', color: C.azul }, { nombre: 'Costo total', color: C.naranja }]} nombrePunto="Resultado"
          grupos={mod.map((mm) => ({ etiqueta: mesCorto(mm.mes), barras: [v(mm.ingresos), v(mm.costo)], punto: v(mm.resultado), tip: { titulo: mesLargo(mm.mes), filas: [{ etiqueta: 'facturación', valor: mpesos(mm.ingresos) }, { etiqueta: 'costo', valor: mpesos(mm.costo) }, { etiqueta: 'resultado', valor: mpesos(mm.resultado) }] } })) as any}
          tabla={{ columnas: ['Mes', 'Facturación', 'Costo', 'Resultado'], filas: mod.map((mm) => [mesLargo(mm.mes), mpesos(mm.ingresos), mpesos(mm.costo), mpesos(mm.resultado)]) }} />
      </div>
      <div className="card" style={{ padding: 10 }}>
        <label style={{ fontSize: 13 }}>Evolución de un cliente: <select value={cliente} onChange={(e) => setCliente(e.target.value)}><option value={EMPRESA}>—</option>{clientes.map((c) => <option key={c} value={c}>{c}</option>)}</select></label>
        {cli && (
          <Lineas pregunta={`${cliente}: precio, costo y margen por hora`} x={x} fmt={pesos0}
            series={[{ nombre: 'Precio', color: C.azul, valores: cli.map((y) => v(y?.precioHora ?? null)) }, { nombre: 'Costo', color: C.naranja, valores: cli.map((y) => v(y?.costoHora ?? null)) }, { nombre: 'Margen', color: C.aqua, valores: cli.map((y) => v(y?.margenHora ?? null)) }]}
            tabla={{ columnas: ['Mes', 'Horas', 'Precio/h', 'Costo/h', 'Margen/h'], filas: cli.map((y, j) => [mesLargo(meses[j]), horasTxt(y?.horas ?? null), h0(y?.precioHora), h0(y?.costoHora), h0(y?.margenHora)]) }} />)}
      </div>
    </div>
  )
}

/** Torta de una lista de partes (para los paneles de composición). */
export function TortaPartes({ pregunta, partes }: { pregunta: string; partes: { t: string; v: number }[] }) {
  const tot = suma(partes, (p) => p.v)
  const ps = partes.filter((p) => p.v > 0)
  return <Torta pregunta={pregunta} porciones={ps.map((p) => ({ etiqueta: p.t, valor: p.v, tip: { titulo: p.t, filas: [{ etiqueta: 'importe', valor: mpesos(p.v) }, { etiqueta: 'del total', valor: pct(tot ? p.v / tot : null) }] } }))}
    tabla={{ columnas: ['Concepto', 'Importe', '%'], filas: ps.map((p) => [p.t, mpesos(p.v), pct(tot ? p.v / tot : null)]) }} />
}
export type { MargenCliente }

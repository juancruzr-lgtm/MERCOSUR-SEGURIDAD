'use client'
// Mis finanzas — Impuestos. Primera etapa: IVA (después, Ganancias y demás).
// Cuatro importes que NO se mezclan:
//   · generado  = Libro IVA Digital (débito − crédito fiscal). PRELIMINAR: no es la declaración.
//   · declarado = DDJJ presentada (F.2002). Real. La vigente es la de mayor secuencia.
//   · compensado = cancelado sin dinero (saldo de libre disponibilidad, compensaciones, retenciones,
//     percepciones, pagos a cuenta), sólo con respaldo conciliado.
//   · pagado    = dinero que salió del banco y está conciliado con el VEP de ese impuesto y período.
// Los pagos a ARCA del banco sin imputar se muestran aparte: no se supone a qué impuesto corresponden.
// El IVA no es costo ni resultado: es dinero de terceros que pasa por la empresa y afecta la caja.
import { useEffect, useMemo, useState } from 'react'
import { C, Nota, SELLO_ESTILO, Sello, TablaScroll, Tarjeta, api, mesCorto, mesLargo, mpesos, pct, pesos } from './comun'
import { ColumnasAgrupadas } from './graficos'
import { usePanel } from './PanelLateral'

type Concepto = { impuesto: string; periodo: string; concepto: string; importe_c: number; naturaleza: 'real' | 'preliminar'; libro_id: string | null; declaracion_id: string | null }
type Libro = { id: string; periodo: string; secuencia: number; debito_fiscal_c: number; credito_fiscal_c: number; created_at: string }
type Declaracion = { id: string; impuesto: string; formulario: string; periodo: string; secuencia: number; presentada_el: string | null }
type Cancelacion = { id: string; impuesto: string; periodo: string; concepto: string; medio: string; fecha: string; importe_c: number; estado: 'pendiente' | 'conciliado'; anulado_at: string | null }
type Datos = {
  libros: Libro[]; conceptos: Concepto[]; declaraciones: Declaracion[]; cancelaciones: Cancelacion[]
  ventas_por_libro: Record<string, { neto_c: number; iva_c: number; otros_c: number; n: number; vinculadas: number }>
  desglose: Record<string, { iva_facturas_c: number; nc_recibidas_c: number; iva_compras_c: number; nc_emitidas_c: number; percepciones_c: number }>
  registro?: Record<string, { registradas_c: number; registradas_n: number; sin_registro_c: number; sin_registro_n: number }>
  retenciones: { id: string; fecha: string; importe_c: number }[]; retenciones_disponibles: boolean
  diferencias_facturacion: { libro_id: string; comprobante: string; libro_neto_c: number; libro_iva_c: number; fact_neto_c: number; fact_iva_c: number }[]
  pagos_arca: { id: string; fecha: string; importe_c: number; categoria: string; detalle: string | null }[]
  comprobantes?: { id: string; libro: string; n: number; fecha: string; tipo: number; punto_venta: number; numero: number; contraparte: string | null; neto_c: number; iva_c: number; credito_computable_c: number | null; perc_iva_c: number; total_c: number; fact_comprobante_id: string | null; pago?: 'banco' | 'cheque' | 'tarjeta' | null }[]
}
const R = { textAlign: 'right' as const }
const MEDIO: Record<string, string> = { dinero: 'Dinero (VEP)', saldo_libre_disponibilidad: 'Saldo de libre disponibilidad', compensacion: 'Compensación', retencion: 'Retenciones', percepcion: 'Percepciones', pago_a_cuenta: 'Pagos a cuenta' }
const LETRA: Record<number, string> = { 1: 'FA', 2: 'NDA', 3: 'NCA', 6: 'FB', 7: 'NDB', 8: 'NCB', 11: 'FC', 13: 'NCC', 51: 'FM' }

/** Meses de julio a diciembre del año del primer libro (o del año en curso), más los meses anteriores con DDJJ. */
function mesesDelSemestre(libros: Libro[], decl: Declaracion[]): string[] {
  const anio = libros[0]?.periodo.slice(0, 4) ?? new Date().toISOString().slice(0, 4)
  const base = ['07', '08', '09', '10', '11', '12'].map((m) => `${anio}-${m}-01`)
  return Array.from(new Set([...decl.filter((x) => x.impuesto === 'iva').map((x) => x.periodo), ...base])).sort()
}

export default function Impuestos() {
  const [d, setD] = useState<Datos | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [mes, setMes] = useState('')
  const panel = usePanel()
  useEffect(() => { let vivo = true; api<Datos>('impuestos').then((x) => { if (vivo) setD(x) }).catch((e) => { if (vivo) setError(e.message) }); return () => { vivo = false } }, [])

  const filas = useMemo(() => {
    if (!d) return []
    return mesesDelSemestre(d.libros, d.declaraciones).map((periodo) => {
      const libro = d.libros.filter((l) => l.periodo === periodo).sort((a, b) => b.secuencia - a.secuencia)[0] ?? null
      const ddjj = d.declaraciones.filter((x) => x.impuesto === 'iva' && x.periodo === periodo).sort((a, b) => b.secuencia - a.secuencia)[0] ?? null
      const del = (id: string | null, campo: 'libro_id' | 'declaracion_id', c: string) => d.conceptos.find((x) => x[campo] === id && x.concepto === c)?.importe_c ?? null
      const ventas = libro ? d.ventas_por_libro[libro.id] : undefined
      const canc = d.cancelaciones.filter((x) => x.impuesto === 'iva' && x.periodo === periodo && !x.anulado_at)
      const conc = canc.filter((x) => x.estado === 'conciliado')
      const generado = libro ? Number(libro.debito_fiscal_c) - Number(libro.credito_fiscal_c) : null
      return {
        periodo, libro, ddjj, ventas,
        debito: libro ? Number(libro.debito_fiscal_c) : null, credito: libro ? Number(libro.credito_fiscal_c) : null, generado,
        percepcionesLibro: libro ? del(libro.id, 'libro_id', 'percepciones') : null,
        declarado: ddjj ? del(ddjj.id, 'declaracion_id', 'impuesto_determinado') : null,
        aPagar: ddjj ? del(ddjj.id, 'declaracion_id', 'saldo_a_pagar') ?? (del(ddjj.id, 'declaracion_id', 'saldo_ld_siguiente') != null ? 0 : null) : null,
        dj: ddjj ? {
          debito: del(ddjj.id, 'declaracion_id', 'debito_fiscal'), credito: del(ddjj.id, 'declaracion_id', 'credito_fiscal'),
          ldAnt: del(ddjj.id, 'declaracion_id', 'saldo_ld_anterior') ?? 0, rpp: del(ddjj.id, 'declaracion_id', 'ret_perc_pagos_a_cuenta') ?? 0,
          ldSig: del(ddjj.id, 'declaracion_id', 'saldo_ld_siguiente') ?? 0,
        } : null,
        reg: libro ? d.registro?.[libro.id] ?? null : null,
        compensado: conc.filter((x) => x.medio !== 'dinero').reduce((a, x) => a + Number(x.importe_c), 0),
        pagado: conc.filter((x) => x.medio === 'dinero').reduce((a, x) => a + Number(x.importe_c), 0),
        pendientes: canc.filter((x) => x.estado === 'pendiente'),
        conciliadas: conc,
        pagosBanco: d.pagos_arca.filter((p) => p.fecha.slice(0, 7) === periodo.slice(0, 7)),
        difs: libro ? d.diferencias_facturacion.filter((x) => x.libro_id === libro.id) : [],
        desg: libro ? d.desglose?.[libro.id] ?? null : null,
        rets: (d.retenciones ?? []).filter((r) => r.fecha.slice(0, 7) === periodo.slice(0, 7)),
      }
    })
  }, [d])

  if (error) return <Tarjeta>{error}</Tarjeta>
  if (!d) return <Tarjeta>Cargando…</Tarjeta>
  const conLibro = filas.filter((f) => f.libro)
  const sel = filas.find((f) => f.periodo === mes) ?? conLibro[conLibro.length - 1] ?? filas[0]
  const verComprobantes = async (periodo: string, libro: 'ventas' | 'compras' = 'ventas', soloPerc = false, sinRegistro = false) => {
    panel?.abrir(`Libro IVA ${mesLargo(periodo.slice(0, 7))}`, <Nota>Cargando comprobantes…</Nota>)
    try {
      const x = await api<Datos>(`impuestos?periodo=${periodo}`)
      panel?.abrir(`Libro IVA ${mesLargo(periodo.slice(0, 7))}`, <Comprobantes filas={x.comprobantes ?? []} inicial={libro} soloPerc={soloPerc} sinRegistro={sinRegistro} />)
    } catch (e: any) { panel?.abrir('Libro IVA', <Nota>{e.message}</Nota>) }
  }
  const porc = (f: typeof sel) => (f.generado != null && f.ventas && f.ventas.neto_c ? f.generado / (f.ventas.neto_c + f.ventas.otros_c) : null)

  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <Tarjeta>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <strong style={{ fontSize: 16 }}>IVA</strong>
          <select value={sel.periodo} onChange={(e) => setMes(e.target.value)}>
            {filas.map((f) => <option key={f.periodo} value={f.periodo}>{mesLargo(f.periodo.slice(0, 7))}{f.libro ? '' : ' (sin libro)'}</option>)}
          </select>
          <span style={{ fontSize: 12, opacity: 0.7 }}>Ganancias y los demás impuestos se suman a esta solapa más adelante.</span>
        </div>
        <Desglose f={sel} verSinRegistro={() => verComprobantes(sel.periodo, 'compras', false, true)} retDisp={d.retenciones_disponibles !== false} porc={porc(sel)}
          abrir={(libro, soloPerc) => verComprobantes(sel.periodo, libro, soloPerc)}
          verRet={() => panel?.abrir(`Retenciones de IVA · ${mesLargo(sel.periodo.slice(0, 7))}`, <Retenciones filas={sel.rets} />)} />
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 10 }}>
          <Kpi titulo="Declarado (DDJJ de IVA)" valor={sel.declarado} sello={sel.ddjj ? <Sello nat="real" /> : <Sello nat="falta" titulo="No hay declaración jurada cargada" />}
            pie={sel.ddjj ? `${sel.ddjj.secuencia ? `Rectificativa ${sel.ddjj.secuencia}` : 'Original'}${sel.ddjj.presentada_el ? ` · presentada el ${sel.ddjj.presentada_el.split('-').reverse().join('/')}` : ''}` : 'Falta cargar la declaración jurada del mes'} />
          <Kpi titulo="Compensado (sin dinero)" valor={compensadoDe(sel)}
            sello={compensadoDe(sel) != null ? <Sello nat="real" /> : <Sello nat="falta" titulo="Sin DDJJ ni compensaciones con respaldo" />}
            pie={sel.dj ? `Según la DDJJ: retenciones, percepciones y pagos a cuenta ${mpesos(sel.dj.rpp)} · saldo a favor aplicado ${mpesos(sel.dj.ldAnt - sel.dj.ldSig)}`
              : sel.conciliadas.some((x) => x.medio !== 'dinero') ? 'Saldos, retenciones, percepciones y pagos a cuenta conciliados' : 'Falta la DDJJ: retenciones y percepciones se aplican sólo con ella'} />
          <Kpi titulo="Pagado en dinero" valor={pagadoDe(sel)}
            sello={pagadoDe(sel) != null ? <Sello nat="real" /> : <Sello nat="falta" titulo="Ningún débito bancario conciliado con un VEP de IVA de este período" />}
            pie={sel.conciliadas.some((x) => x.medio === 'dinero') ? 'Débitos bancarios conciliados con su VEP'
              : sel.aPagar === 0 ? 'La DDJJ no dejó saldo a pagar: no hubo pago en dinero'
              : sel.aPagar != null ? `La DDJJ dejó ${mpesos(sel.aPagar)} a pagar: falta el VEP` : 'Sin VEP de IVA conciliado para este período'} />
        </div>
        {sel.pendientes.length > 0 && <Nota>Hay {sel.pendientes.length} cancelación(es) pendientes de respaldo ({mpesos(sel.pendientes.reduce((a, x) => a + Number(x.importe_c), 0))}): no se cuentan como compensadas ni pagadas.</Nota>}
        <Nota>El IVA no es costo ni ganancia: es dinero que la empresa cobra y paga por cuenta del fisco. No cambia el resultado económico; sí cambia la caja disponible.</Nota>
      </Tarjeta>

      <ColumnasAgrupadas pregunta="¿Cuánto IVA genera cada mes?" subtitulo="Débito y crédito fiscal del Libro IVA Digital (preliminar); el punto es el saldo técnico del mes. Los meses sin libro aparecen en gris."
        series={[{ nombre: 'Débito fiscal', color: C.naranja }, { nombre: 'Crédito fiscal', color: C.azul }]} nombrePunto="Saldo técnico (preliminar)"
        grupos={filas.map((f) => ({
          etiqueta: mesCorto(f.periodo.slice(0, 7)),
          barras: [f.debito != null ? { v: f.debito, nat: 'estimado', fuente: 'Libro IVA Digital (preliminar)' } : null, f.credito != null ? { v: f.credito, nat: 'estimado', fuente: 'Libro IVA Digital (preliminar)' } : null],
          punto: f.generado != null ? { v: f.generado, nat: 'estimado', fuente: 'débito − crédito del libro' } : null,
          tip: { titulo: mesLargo(f.periodo.slice(0, 7)), alTocar: f.libro ? () => verComprobantes(f.periodo) : undefined, filas: f.libro
            ? [{ etiqueta: 'débito', valor: mpesos(f.debito), nat: 'estimado' }, { etiqueta: 'crédito', valor: mpesos(f.credito), nat: 'estimado' }, { etiqueta: 'saldo técnico', valor: mpesos(f.generado), nat: 'estimado' }, { etiqueta: '% de la facturación', valor: pct(porc(f)) }]
            : [{ etiqueta: 'Libro IVA', valor: 'falta', nat: 'falta' }] },
        }))}
        tabla={{ columnas: ['Mes', 'Débito', 'Crédito', 'Saldo técnico'], filas: filas.map((f) => [mesLargo(f.periodo.slice(0, 7)), mpesos(f.debito), mpesos(f.credito), mpesos(f.generado)]) }} />

      <Tarjeta>
        <strong>Mes por mes</strong>
        <TablaScroll>
          <table style={{ fontSize: 13, width: '100%' }}>
            <thead><tr><th style={{ textAlign: 'left' }}>Mes</th><th style={R}>Facturación neta</th><th style={R}>Saldo técnico</th><th style={R}>% fact.</th><th style={R}>Percepciones (libro)</th><th style={R}>Declarado</th><th style={R}>Compensado</th><th style={R}>Pagado</th><th style={R}>Saldo a favor que queda</th><th style={R}>Pagos a ARCA del banco (sin imputar)</th></tr></thead>
            <tbody>{filas.map((f) => (
              <tr key={f.periodo} style={f.periodo === sel.periodo ? { background: C.fondo2 } : undefined}>
                <td><button className="btn" style={{ padding: '0 6px' }} onClick={() => setMes(f.periodo)}>{mesLargo(f.periodo.slice(0, 7))}</button></td>
                <td style={R}>{f.ventas ? mpesos(f.ventas.neto_c + f.ventas.otros_c) : '—'}</td>
                <td style={R}>{f.generado != null ? <>{mpesos(f.generado)} <Preliminar /></> : <Sello nat="falta" />}</td>
                <td style={R}>{pct(porc(f))}</td>
                <td style={R}>{mpesos(f.percepcionesLibro)}</td>
                <td style={R}>{f.declarado != null ? mpesos(f.declarado) : <Sello nat="falta" />}</td>
                <td style={R}>{compensadoDe(f) != null ? mpesos(compensadoDe(f)) : '—'}</td>
                <td style={R}>{pagadoDe(f) != null ? mpesos(pagadoDe(f)) : '—'}</td>
                <td style={R}>{f.dj ? mpesos(f.dj.ldSig) : '—'}</td>
                <td style={R}>{f.pagosBanco.length ? <button className="btn" style={{ padding: '0 6px' }} onClick={() => panel?.abrir(`Pagos a ARCA · ${mesLargo(f.periodo.slice(0, 7))}`, <PagosBanco pagos={f.pagosBanco} />)}>{mpesos(-f.pagosBanco.reduce((a, p) => a + Number(p.importe_c), 0))}</button> : '—'}</td>
              </tr>))}</tbody>
          </table>
        </TablaScroll>
        <Nota>«Pagos a ARCA del banco» son los débitos clasificados como impuestos y cargas. Incluyen cargas sociales, planes y otros impuestos: no se atribuyen al IVA hasta conciliarlos con su VEP.</Nota>
        {filas.some((f) => f.difs.length) && (
          <Nota>Diferencias con Facturación (sólo se informan, no se corrigió nada): {filas.flatMap((f) => f.difs.map((x) => `${mesCorto(f.periodo.slice(0, 7))} ${x.comprobante}: libro neto ${pesos(x.libro_neto_c)} / IVA ${pesos(x.libro_iva_c)} contra Facturación neto ${pesos(x.fact_neto_c)} / IVA ${pesos(x.fact_iva_c)}`)).join(' · ')}</Nota>)}
      </Tarjeta>
    </div>
  )
}

function Kpi({ titulo, valor, sello, pie, onClick }: { titulo: string; valor: number | null; sello: React.ReactNode; pie: string; onClick?: () => void }) {
  return (
    <div className="card" style={{ padding: 10, display: 'grid', gap: 4, cursor: onClick ? 'pointer' : undefined }} onClick={onClick} role={onClick ? 'button' : undefined} tabIndex={onClick ? 0 : undefined}
      onKeyDown={onClick ? (e) => { if (e.key === 'Enter') onClick() } : undefined}>
      <div style={{ fontSize: 12, opacity: 0.75 }}>{titulo}</div>
      <div style={{ fontSize: 22, fontWeight: 600 }}>{valor != null ? mpesos(valor) : '—'} {sello}</div>
      <div style={{ fontSize: 12, opacity: 0.7 }}>{pie}{onClick ? ' · ver comprobantes' : ''}</div>
    </div>
  )
}

function Comprobantes({ filas, inicial = 'ventas', soloPerc = false, sinRegistro = false }: { filas: NonNullable<Datos['comprobantes']>; inicial?: 'ventas' | 'compras'; soloPerc?: boolean; sinRegistro?: boolean }) {
  const [libro, setLibro] = useState<'ventas' | 'compras'>(inicial)
  const [perc, setPerc] = useState(soloPerc)
  const [sinReg, setSinReg] = useState(sinRegistro)
  const vis = filas.filter((x) => x.libro === libro && (libro !== 'compras' || ((!perc || x.perc_iva_c) && (!sinReg || !x.pago))))
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      <div style={{ display: 'flex', gap: 6 }}>
        {(['ventas', 'compras'] as const).map((l) => <button key={l} className={libro === l ? 'btn btn-primary' : 'btn'} onClick={() => setLibro(l)}>{l === 'ventas' ? 'Ventas' : 'Compras'} ({filas.filter((x) => x.libro === l).length})</button>)}
        {libro === 'compras' && <label style={{ fontSize: 12, display: 'flex', gap: 4, alignItems: 'center' }}><input type="checkbox" checked={perc} onChange={(e) => setPerc(e.target.checked)} /> sólo con percepción de IVA</label>}
        {libro === 'compras' && <label style={{ fontSize: 12, display: 'flex', gap: 4, alignItems: 'center' }}><input type="checkbox" checked={sinReg} onChange={(e) => setSinReg(e.target.checked)} /> sólo sin pago registrado</label>}
      </div>
      <Nota>Comprobantes tal como figuran en el Libro IVA Digital presentado (las notas de crédito, en negativo).{libro === 'ventas' ? ' «Fact.» indica si está vinculado al comprobante de Facturación.' : ' «Pago» indica si hay un pago registrado en Mis finanzas que la explique (banco o cheque al mismo proveedor, o el mismo importe en el banco o la tarjeta en fechas cercanas): es una búsqueda, no un pareo confirmado.'}</Nota>
      <TablaScroll>
        <table style={{ fontSize: 12, width: '100%' }}>
          <thead><tr><th style={{ textAlign: 'left' }}>Fecha</th><th style={{ textAlign: 'left' }}>Comprobante</th><th style={{ textAlign: 'left' }}>{libro === 'ventas' ? 'Cliente' : 'Proveedor'}</th><th style={R}>Neto</th><th style={R}>IVA</th>{libro === 'compras' ? <><th style={R}>Computable</th><th style={R}>Perc. IVA</th></> : <th>Fact.</th>}<th style={R}>Total</th>{libro === 'compras' && <th>Pago</th>}</tr></thead>
          <tbody>{vis.map((x) => (
            <tr key={x.id}>
              <td>{x.fecha}</td><td>{LETRA[x.tipo] ?? x.tipo} {String(x.punto_venta).padStart(4, '0')}-{String(x.numero).padStart(8, '0')}</td><td>{x.contraparte ?? '—'}</td>
              <td style={R}>{pesos(x.neto_c)}</td><td style={R}>{pesos(x.iva_c)}</td>
              {libro === 'compras' ? <><td style={R}>{pesos(x.credito_computable_c ?? 0)}</td><td style={R}>{x.perc_iva_c ? pesos(x.perc_iva_c) : ''}</td></> : <td style={{ textAlign: 'center' }}>{x.fact_comprobante_id ? '✓' : '—'}</td>}
              <td style={R}>{pesos(x.total_c)}</td>{libro === 'compras' && <td style={{ textAlign: 'center' }}>{x.pago ?? '—'}</td>}
            </tr>))}</tbody>
        </table>
      </TablaScroll>
    </div>
  )
}

function PagosBanco({ pagos }: { pagos: Datos['pagos_arca'] }) {
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      <Nota>Débitos bancarios a ARCA del mes. Todavía no están imputados a un impuesto y período: sin el VEP, no se supone que sean IVA.</Nota>
      <TablaScroll>
        <table style={{ fontSize: 12, width: '100%' }}>
          <thead><tr><th style={{ textAlign: 'left' }}>Fecha</th><th style={{ textAlign: 'left' }}>Detalle</th><th style={R}>Importe</th></tr></thead>
          <tbody>{pagos.map((p) => <tr key={p.id}><td>{p.fecha}</td><td>{p.detalle ?? p.categoria}</td><td style={R}>{pesos(-Number(p.importe_c))}</td></tr>)}</tbody>
        </table>
      </TablaScroll>
    </div>
  )
}

/** Sello de cifra preliminar: misma trama que «estimado», con el rótulo que corresponde al Libro IVA. */
function Preliminar() {
  return <span title="Preliminar: sale del Libro IVA Digital, no de la declaración jurada" style={{ fontSize: 11, padding: '0 6px', borderRadius: 4, lineHeight: '17px', whiteSpace: 'nowrap', display: 'inline-block', verticalAlign: 'middle', ...SELLO_ESTILO.estimado }}>preliminar</span>
}

/** Cómo se llega del IVA facturado al saldo a pagar estimado del mes (todo preliminar, sin la DDJJ). */
function Desglose({ f, retDisp, porc, abrir, verRet, verSinRegistro }: {
  f: { periodo: string; libro: unknown; desg: Datos['desglose'][string] | null; debito: number | null; credito: number | null; generado: number | null; rets: Datos['retenciones']
    reg: NonNullable<Datos['registro']>[string] | null; declarado: number | null; aPagar: number | null; dj: { debito: number | null; credito: number | null; ldAnt: number; rpp: number; ldSig: number } | null }
  retDisp: boolean; porc: number | null; abrir: (libro: 'ventas' | 'compras', soloPerc?: boolean) => void; verRet: () => void; verSinRegistro: () => void
}) {
  if (!f.libro || !f.desg) return <div className="card" style={{ padding: 10 }}><strong>IVA del mes</strong> <Sello nat="falta" /> <Nota>Falta el Libro IVA de {mesLargo(f.periodo.slice(0, 7))}.</Nota></div>
  const g = f.desg
  const ret = f.rets.reduce((a, r) => a + r.importe_c, 0)
  const aPagar = (f.generado ?? 0) - ret - g.percepciones_c
  type Fila = { t: string; v: number; signo?: '+' | '−' | '='; abrir?: () => void; nota?: string; fuerte?: boolean; sub?: boolean }
  const filas: Fila[] = [
    { t: 'IVA de tus facturas de venta', v: g.iva_facturas_c, abrir: () => abrir('ventas') },
    ...(g.nc_recibidas_c ? [{ t: 'IVA de notas de crédito que te hicieron proveedores', v: g.nc_recibidas_c, signo: '+' as const, abrir: () => abrir('compras') }] : []),
    { t: 'Débito fiscal (IVA que cobraste)', v: f.debito ?? 0, signo: '=' as const, fuerte: true },
    { t: 'IVA de tus compras (crédito fiscal computable)', v: g.iva_compras_c, signo: '−' as const, abrir: () => abrir('compras') },
    ...(f.reg ? [
      { t: '   con pago registrado en Mis finanzas', v: f.reg.registradas_c, abrir: () => abrir('compras'), nota: `${f.reg.registradas_n} comprobantes`, sub: true },
      { t: '   sin pago registrado', v: f.reg.sin_registro_c, abrir: verSinRegistro, nota: `${f.reg.sin_registro_n} comprobantes`, sub: true },
    ] : []),
    ...(g.nc_emitidas_c ? [{ t: 'IVA de notas de crédito que emitiste', v: g.nc_emitidas_c, signo: '−' as const, abrir: () => abrir('ventas') }] : []),
    { t: 'Saldo técnico del mes', v: f.generado ?? 0, signo: '=' as const, fuerte: true, nota: porc != null ? `${pct(porc)} de la facturación` : undefined },
    { t: 'Retenciones de IVA que te hicieron los clientes', v: ret, signo: '−' as const, abrir: f.rets.length ? verRet : undefined, nota: retDisp ? `${f.rets.length} cargadas en Facturación` : 'no disponibles' },
    { t: 'Percepciones de IVA en tus compras', v: g.percepciones_c, signo: '−' as const, abrir: () => abrir('compras', true) },
    { t: 'Saldo a pagar estimado', v: aPagar, signo: '=' as const, fuerte: true },
  ]
  return (
    <div className="card" style={{ padding: 10, display: 'grid', gap: 6 }}>
      <div><strong>IVA del mes</strong> <Preliminar /></div>
      <table style={{ fontSize: 13, width: '100%', maxWidth: 640 }}>
        <tbody>{filas.map((x, i) => (
          <tr key={i} style={x.fuerte ? { borderTop: `1px solid ${C.grilla}`, fontWeight: 600 } : x.sub ? { fontSize: 12, opacity: 0.8 } : undefined}>
            <td style={{ width: 18, opacity: 0.7 }}>{x.signo ?? ''}</td>
            <td>{x.abrir ? <button className="btn" style={{ padding: '0 6px', textAlign: 'left' }} onClick={x.abrir}>{x.t}</button> : x.t}{x.nota ? <span style={{ fontSize: 11, opacity: 0.65 }}> · {x.nota}</span> : null}</td>
            <td style={R}>{x.sub ? <span style={{ opacity: 0.85 }}>({pesos(x.v)})</span> : pesos(x.v)}</td>
          </tr>))}</tbody>
      </table>
      {f.dj && <SegunDdjj f={f} estimadoRet={ret + g.percepciones_c} />}
      <Nota>Estimado sin la declaración jurada: la DDJJ puede sumar un saldo a favor del mes anterior o pagos a cuenta. Las retenciones se cuentan por la fecha en que te las hicieron. Tocá un renglón para ver sus comprobantes.</Nota>
    </div>
  )
}

function Retenciones({ filas }: { filas: Datos['retenciones'] }) {
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      <Nota>Retenciones de IVA cargadas en Facturación con fecha en el mes. Se aplican contra el IVA recién cuando la DDJJ las computa.</Nota>
      <TablaScroll><table style={{ fontSize: 12, width: '100%' }}>
        <thead><tr><th style={{ textAlign: 'left' }}>Fecha</th><th style={R}>Importe</th></tr></thead>
        <tbody>{filas.map((r) => <tr key={r.id}><td>{r.fecha}</td><td style={R}>{pesos(r.importe_c)}</td></tr>)}</tbody>
      </table></TablaScroll>
    </div>
  )
}

/** Lo que dice la DDJJ presentada (real) y cuánto de lo computado no está en Facturación ni en el libro. */
function SegunDdjj({ f, estimadoRet }: { f: { generado: number | null; declarado: number | null; aPagar: number | null; dj: { debito: number | null; credito: number | null; ldAnt: number; rpp: number; ldSig: number } | null }; estimadoRet: number }) {
  const dj = f.dj!
  const filas: { t: string; v: number; signo?: string; fuerte?: boolean }[] = [
    { t: 'Saldo técnico declarado', v: f.declarado ?? 0, fuerte: true },
    { t: 'Saldo a favor de libre disponibilidad que venía', v: dj.ldAnt, signo: '−' },
    { t: 'Retenciones, percepciones y pagos a cuenta', v: dj.rpp, signo: '−' },
    ...(f.aPagar ? [{ t: 'Saldo a pagar', v: f.aPagar, signo: '=', fuerte: true }] : []),
    { t: 'Saldo a favor que pasa al mes siguiente', v: dj.ldSig, signo: f.aPagar ? '' : '=', fuerte: !f.aPagar },
  ]
  const igual = dj.debito === null || f.generado === null || (dj.debito ?? 0) - (dj.credito ?? 0) === f.generado
  return (
    <div style={{ display: 'grid', gap: 4, marginTop: 6 }}>
      <div><strong>Según la declaración jurada presentada</strong> <Sello nat="real" /></div>
      <table style={{ fontSize: 13, width: '100%', maxWidth: 640 }}>
        <tbody>{filas.map((x, i) => (
          <tr key={i} style={x.fuerte ? { borderTop: `1px solid ${C.grilla}`, fontWeight: 600 } : undefined}>
            <td style={{ width: 18, opacity: 0.7 }}>{x.signo ?? ''}</td><td>{x.t}</td><td style={R}>{pesos(x.v)}</td>
          </tr>))}</tbody>
      </table>
      <Nota>{igual ? 'Débito y crédito de la DDJJ iguales al Libro IVA. ' : 'Débito o crédito de la DDJJ distintos del Libro IVA. '}
        La DDJJ computó {pesos(dj.rpp)} de retenciones, percepciones y pagos a cuenta; en Facturación y en el libro hay {pesos(estimadoRet)}
        {dj.rpp > estimadoRet ? `: faltan identificar ${pesos(dj.rpp - estimadoRet)} (para saberlo hace falta «Mis retenciones» de ARCA).` : '.'}</Nota>
    </div>
  )
}

type FilaMes = { dj: { rpp: number; ldAnt: number; ldSig: number } | null; declarado: number | null; aPagar: number | null; conciliadas: Cancelacion[]; compensado: number; pagado: number }
/** Compensado: lo que la DDJJ canceló sin dinero (saldo técnico − saldo a pagar); sin DDJJ, sólo lo conciliado. */
function compensadoDe(f: FilaMes): number | null {
  if (f.dj && f.declarado != null && f.aPagar != null) return f.declarado - f.aPagar
  return f.conciliadas.some((x) => x.medio !== 'dinero') ? f.compensado : null
}
/** Pagado en dinero: lo conciliado con VEP; si la DDJJ no dejó saldo a pagar, es cero (real). */
function pagadoDe(f: FilaMes): number | null {
  if (f.conciliadas.some((x) => x.medio === 'dinero')) return f.pagado
  return f.aPagar === 0 ? 0 : null
}

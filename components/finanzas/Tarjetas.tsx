'use client'
// Mis finanzas — Gastos › Tarjetas: resúmenes de tarjeta importados, conciliación con el pago
// bancario, consumos por tarjeta, titular, categoría y comercio, suscripciones, cuotas, impuestos
// y clasificación (individual o múltiple, con regla permanente). Sin alertas ni evaluaciones sobre
// gastos personales: sólo se muestran y se clasifican.
import { useEffect, useMemo, useState } from 'react'
import { C, Nota, Sello, TablaScroll, Tarjeta, api, mesCorto, mesLargo, mpesos, pct, pesos } from './comun'
import { BarrasH, ColumnasAgrupadas, Torta } from './graficos'
import { textoDePdf } from '@/lib/pdf-imagen'
import type { Conciliacion, ConsumoValuado } from '@/lib/finanzas/tarjetas'

interface Resumen {
  id: string; emisor: string; cierre: string; vencimiento: string; cierre_anterior: string | null; proximo_cierre: string | null; proximo_vencimiento: string | null
  saldo_anterior_ars_c: number; saldo_anterior_usd_c: number; total_ars_c: number; total_usd_c: number
  cuotas_a_vencer: { mes: string; importe_c: number; desde?: boolean }[]; mes: string
  conciliacion: Conciliacion; tc: { tc: number | null; estimado: boolean }
}
interface Datos {
  resumenes: Resumen[]; consumos: ConsumoValuado[]
  titulares: { tarjeta: string; titular: string | null; socio_id: string | null }[]
  socios: { id: string; nombre: string }[]
  pagos: { movimiento_id: string; resumen_id: string; parte: 'pesos' | 'dolares'; origen: string; fecha: string; importe_c: number }[]
  sinDetalle: { id: string; fecha: string; importe_c: number; detalle: string | null }[]
  porMes: { mes: string; empresa: number; personal: number; socio: number; bandeja: number; aCuenta: number; total: number }[]
  suscripciones: { base: string; resumenes: number; veces: number; total_c: number; promedio_c: number; tratamiento: string; usd: boolean; tarjetas: string[] }[]
  cuotasPendientes: (ConsumoValuado & { restantes: number; pendiente_c: number })[]
}

const R = { textAlign: 'right' as const }
const f = (d: string | null | undefined) => (d ? d.split('-').reverse().join('/') : '—')
const usd = (c: number) => `US$ ${(c / 100).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const TRAT: Record<string, string> = { operativo: 'Empresa', personal: 'Personal', socio: 'Retiro de socio', bandeja: 'Sin clasificar' }
const COLOR: Record<string, string> = { operativo: C.azul, personal: C.naranja, socio: C.rojo, bandeja: C.gris }
const CATEGORIAS = ['SERVICIOS', 'SEGUROS', 'PROVEEDORES', 'HONORARIOS', 'GASTOS BANCARIOS', 'IMPUESTOS A CUENTA', 'OTROS GASTOS', 'GASTOS PERSONALES DE LA FAMILIA']
const titularDe = (d: Datos, t: string | null) => { const x = d.titulares.find((y) => y.tarjeta === t); return t ? `…${t}${x?.titular ? ' · ' + x.titular : ''}` : 'Cargos del resumen' }

type Filtro = { categoria?: string; base?: string; tarjeta?: string | null; persona?: string; tratamiento?: string; texto?: string }
/** Una persona puede tener varias tarjetas (renovación, otra marca): se agrupan por el nombre del titular. */
const normNombre = (x: string) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z ]/g, ' ').toUpperCase().split(/\s+/).filter(Boolean).sort().join(' ')
const personaDe = (d: Datos, t: string | null) => { if (!t) return 'Cargos del resumen'; const x = d.titulares.find((y) => y.tarjeta === t); return x?.titular ? normNombre(x.titular) : `…${t}` }
const nombrePersona = (d: Datos, clave: string) => { const x = d.titulares.find((y) => y.titular && normNombre(y.titular) === clave); return x?.titular ?? clave }

export default function Tarjetas() {
  const [d, setD] = useState<Datos | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [version, setVersion] = useState(0)
  const [periodo, setPeriodo] = useState<string>('') // id de resumen, 'año:2026' o '' (todos)
  const [filtro, setFiltro] = useState<Filtro>({})
  useEffect(() => {
    let vivo = true
    api<Datos>('tarjetas').then((x) => { if (vivo) setD(x) }).catch((e) => { if (vivo) setError(e.message) })
    return () => { vivo = false }
  }, [version])
  const recargar = () => setVersion((v) => v + 1)

  const enPeriodo = useMemo(() => {
    if (!d) return []
    if (!periodo) return d.consumos
    if (periodo.startsWith('año:')) return d.consumos.filter((c) => c.mes.startsWith(periodo.slice(4)))
    return d.consumos.filter((c) => c.resumen_id === periodo)
  }, [d, periodo])

  if (error) return <Tarjeta>{error}</Tarjeta>
  if (!d) return <Tarjeta>Cargando…</Tarjeta>
  const años = Array.from(new Set(d.resumenes.map((r) => r.mes.slice(0, 4))))
  const sum = (xs: ConsumoValuado[]) => xs.reduce((a, c) => a + c.pesos_c, 0)
  const porTrat = (t: string) => sum(enPeriodo.filter((c) => c.tratamiento === t))
  const aCuenta = sum(enPeriodo.filter((c) => c.tratamiento === 'operativo' && c.categoria === 'IMPUESTOS A CUENTA'))
  const cargos = enPeriodo.filter((c) => c.tipo !== 'consumo')
  const enUsd = enPeriodo.filter((c) => c.usd_c !== 0)
  const ver = (x: Filtro) => { setFiltro(x); document.getElementById('tarjetas-detalle')?.scrollIntoView({ behavior: 'smooth' }) }

  const agrupar = (k: (c: ConsumoValuado) => string) => {
    const m = new Map<string, ConsumoValuado[]>()
    for (const c of enPeriodo) { const kk = k(c); m.set(kk, [...(m.get(kk) ?? []), c]) }
    return Array.from(m, ([clave, cs]) => ({ clave, cs, total: sum(cs) })).sort((a, b) => b.total - a.total)
  }
  const porCategoria = agrupar((c) => c.categoria ?? 'Sin clasificar')
  const porTarjeta = agrupar((c) => personaDe(d, c.tarjeta))
  const tarjetasDe = (p: string) => d.titulares.filter((y) => personaDe(d, y.tarjeta) === p).map((y) => `…${y.tarjeta}`).join(', ')
  // Por persona y mes, con todos los resúmenes (no sólo el período elegido).
  const personas = Array.from(new Set(d.consumos.map((c) => personaDe(d, c.tarjeta)))).filter((p) => p !== 'Cargos del resumen')
  const mesesP = Array.from(new Set(d.consumos.map((c) => c.mes))).sort()
  const celda = (p: string, m: string, t?: string) => sum(d.consumos.filter((c) => c.mes === m && personaDe(d, c.tarjeta) === p && (!t || c.tratamiento === t)))
  const porComercio = agrupar((c) => c.base).filter((x) => x.total > 0)
  const total = sum(enPeriodo)

  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <Importar onListo={recargar} />
      {d.resumenes.length === 0 ? <Tarjeta><Nota>Todavía no hay resúmenes de tarjeta importados.</Nota></Tarjeta> : <>
        <Tarjeta>
          <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
            <label style={{ fontSize: 13, display: 'flex', gap: 6, alignItems: 'center' }}>Período:
              <select value={periodo} onChange={(e) => { setPeriodo(e.target.value); setFiltro({}) }}>
                <option value="">Todos los resúmenes</option>
                {años.map((a) => <option key={a} value={`año:${a}`}>Año {a} (acumulado)</option>)}
                {[...d.resumenes].reverse().map((r) => <option key={r.id} value={r.id}>Resumen cierre {f(r.cierre)} ({mesLargo(r.mes)})</option>)}
              </select></label>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8 }}>
            {[['Consumos del período', total, undefined], ['Empresa (costo)', porTrat('operativo') - aCuenta, 'operativo'], ['Personales', porTrat('personal'), 'personal'], ['Retiros de socios', porTrat('socio'), 'socio'],
              ['Sin clasificar', porTrat('bandeja'), 'bandeja'], ['Percepciones a cuenta', aCuenta, undefined]].map(([t, v, tr]) => (
              <button key={String(t)} className="card" style={{ padding: 8, textAlign: 'left', cursor: tr ? 'pointer' : 'default' }} onClick={() => tr && ver({ tratamiento: String(tr) })}>
                <div style={{ fontSize: 11, opacity: 0.7 }}>{t}</div><div style={{ fontSize: 16, fontWeight: 600 }}>{mpesos(Number(v))}</div>
                <div style={{ fontSize: 11, opacity: 0.6 }}>{pct(total ? Number(v) / total : null)}</div>
              </button>))}
          </div>
          <Nota>Pesos al tipo de cambio efectivo del pago de cada resumen (los consumos en dólares de un resumen todavía no pagado van al último tipo de cambio conocido, rotulado estimado). Cada importe abre su detalle.</Nota>
        </Tarjeta>

        <Tarjeta>
          <ColumnasAgrupadas pregunta="¿Cuánto se consume con tarjeta por mes, y de quién es?" subtitulo="Mes del ciclo del resumen (centro entre cierre anterior y cierre). Empresa = costo; personales y retiros, fuera del costo."
            series={[{ nombre: 'Empresa', color: C.azul }, { nombre: 'Personal', color: C.naranja }, { nombre: 'Retiros', color: C.rojo }, { nombre: 'Sin clasificar', color: C.gris }]}
            grupos={d.porMes.map((x) => ({ etiqueta: mesCorto(x.mes),
              barras: [x.empresa, x.personal, x.socio, x.bandeja].map((v) => ({ v, nat: 'real' as const, fuente: 'resúmenes de tarjeta' })),
              tip: { titulo: mesLargo(x.mes), filas: [{ etiqueta: 'empresa', valor: mpesos(x.empresa) }, { etiqueta: 'personal', valor: mpesos(x.personal) }, { etiqueta: 'retiros', valor: mpesos(x.socio) }, { etiqueta: 'sin clasificar', valor: mpesos(x.bandeja) }, { etiqueta: 'percepciones a cuenta', valor: mpesos(x.aCuenta) }, { etiqueta: 'total', valor: mpesos(x.total) }] } }))}
            tabla={{ columnas: ['Mes', 'Empresa', 'Personal', 'Retiros', 'Sin clasificar', 'A cuenta', 'Total', 'Acumulado del año'],
              filas: d.porMes.map((x, i) => [mesLargo(x.mes), mpesos(x.empresa), mpesos(x.personal), mpesos(x.socio), mpesos(x.bandeja), mpesos(x.aCuenta), mpesos(x.total),
                mpesos(d.porMes.slice(0, i + 1).filter((y) => y.mes.slice(0, 4) === x.mes.slice(0, 4)).reduce((a, y) => a + y.total, 0))]) }} />
        </Tarjeta>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 12 }}>
          <Tarjeta>
            <Torta pregunta="¿En qué categorías?" subtitulo="Tocá una fila de la tabla para ver los consumos."
              porciones={porCategoria.filter((x) => x.total > 0).map((x) => ({ etiqueta: x.clave, valor: x.total, tip: { titulo: x.clave, filas: [{ etiqueta: 'total', valor: mpesos(x.total) }, { etiqueta: 'consumos', valor: String(x.cs.length) }] } }))}
              tabla={{ columnas: ['Categoría', 'Total', '%', ''], filas: porCategoria.map((x) => [x.clave, mpesos(x.total), pct(total ? x.total / total : null), <button key="v" className="btn" style={{ fontSize: 11 }} onClick={() => ver({ categoria: x.clave })}>Ver</button>]) }} />
          </Tarjeta>
          <Tarjeta>
            <Torta pregunta="¿Quién gasta con tarjeta?" subtitulo="Por titular: se suman todas sus tarjetas (últimos 4 dígitos entre paréntesis)."
              porciones={porTarjeta.filter((x) => x.total > 0).map((x) => ({ etiqueta: (x.clave === 'Cargos del resumen' ? x.clave : `${nombrePersona(d, x.clave)} (${tarjetasDe(x.clave)})`), valor: x.total, tip: { titulo: (x.clave === 'Cargos del resumen' ? x.clave : `${nombrePersona(d, x.clave)} (${tarjetasDe(x.clave)})`), filas: [{ etiqueta: 'total', valor: mpesos(x.total) }, { etiqueta: 'empresa', valor: mpesos(sum(x.cs.filter((c) => c.tratamiento === 'operativo'))) }, { etiqueta: 'personal', valor: mpesos(sum(x.cs.filter((c) => c.tratamiento === 'personal'))) }] } }))}
              tabla={{ columnas: ['Tarjeta', 'Total', 'Empresa', 'Personal', 'Sin clasificar', 'US$', ''], filas: porTarjeta.map((x) => [(x.clave === 'Cargos del resumen' ? x.clave : `${nombrePersona(d, x.clave)} (${tarjetasDe(x.clave)})`), mpesos(x.total), mpesos(sum(x.cs.filter((c) => c.tratamiento === 'operativo'))), mpesos(sum(x.cs.filter((c) => c.tratamiento === 'personal' || c.tratamiento === 'socio'))), mpesos(sum(x.cs.filter((c) => c.tratamiento === 'bandeja'))), usd(x.cs.reduce((a, c) => a + c.usd_c, 0)), <button key="v" className="btn" style={{ fontSize: 11 }} onClick={() => ver(x.clave === 'Cargos del resumen' ? { tarjeta: null } : { persona: x.clave })}>Ver</button>]) }} />
          </Tarjeta>
        </div>

        <Tarjeta>
          <BarrasH pregunta="¿En qué comercios? (los 20 de mayor importe)" anchoEtiqueta={190}
            filas={porComercio.slice(0, 20).map((x) => ({ etiqueta: x.clave.slice(0, 28), valor: { v: x.total, nat: 'real', fuente: 'resúmenes' }, color: COLOR[x.cs[0].tratamiento] ?? C.azul,
              tip: { titulo: x.clave, filas: [{ etiqueta: 'total', valor: mpesos(x.total) }, { etiqueta: 'consumos', valor: String(x.cs.length) }, { etiqueta: 'clasificación', valor: TRAT[x.cs[0].tratamiento] ?? '' }] } }))}
            tabla={{ columnas: ['Comercio', 'Total', 'Consumos', 'Clasificación', ''], filas: porComercio.map((x) => [x.clave, mpesos(x.total), String(x.cs.length), `${TRAT[x.cs[0].tratamiento]}${x.cs[0].categoria ? ' · ' + x.cs[0].categoria : ''}`, <button key="v" className="btn" style={{ fontSize: 11 }} onClick={() => ver({ base: x.clave })}>Ver</button>]) }} />
          <Nota>Color: azul empresa, naranja personal, rojo retiro, gris sin clasificar.</Nota>
        </Tarjeta>

        <Tarjeta>
          <b>¿Cuánto gasta cada titular por mes?</b>
          <Nota>Todas las tarjetas de cada persona sumadas, por mes del resumen. Empresa = costo; personal incluye retiros de socios y lo sin clasificar va aparte.</Nota>
          <TablaScroll>
            <table className="table" style={{ fontSize: 12 }}>
              <thead><tr><th>Titular</th><th>Mes</th><th style={R}>Empresa</th><th style={R}>Personal</th><th style={R}>Sin clasificar</th><th style={R}>Total</th></tr></thead>
              <tbody>{personas.flatMap((p) => {
                const filas = mesesP.filter((m) => celda(p, m) !== 0)
                const tot = (t?: string) => filas.reduce((a, m) => a + celda(p, m, t), 0)
                return [...filas.map((m, i) => <tr key={p + m}><td>{i === 0 ? <b>{nombrePersona(d, p)}</b> : ''}</td><td>{mesLargo(m)}</td><td style={R}>{mpesos(celda(p, m, 'operativo'))}</td>
                  <td style={R}>{mpesos(celda(p, m, 'personal') + celda(p, m, 'socio'))}</td><td style={R}>{mpesos(celda(p, m, 'bandeja'))}</td><td style={R}><b>{mpesos(celda(p, m))}</b></td></tr>),
                  <tr key={p + 'tot'} style={{ fontWeight: 600, borderBottom: '2px solid var(--border, #ccc)' }}><td /><td>Total · promedio {mpesos(filas.length ? tot() / filas.length : 0)}/mes</td><td style={R}>{mpesos(tot('operativo'))}</td>
                  <td style={R}>{mpesos(tot('personal') + tot('socio'))}</td><td style={R}>{mpesos(tot('bandeja'))}</td><td style={R}>{mpesos(tot())}</td></tr>]
              })}</tbody>
            </table>
          </TablaScroll>
        </Tarjeta>

        <Conciliar d={d} onCambio={recargar} />

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 12 }}>
          <Tarjeta>
            <b>Suscripciones y consumos recurrentes</b>
            <Nota>El mismo comercio, sin cuotas, en dos o más resúmenes.</Nota>
            <TablaScroll><table className="table" style={{ fontSize: 12 }}>
              <thead><tr><th>Comercio</th><th style={R}>Por resumen</th><th style={R}>Resúmenes</th><th>Clasificación</th><th /></tr></thead>
              <tbody>{d.suscripciones.map((s) => <tr key={s.base}><td>{s.base}{s.usd ? ' (US$)' : ''}</td><td style={R}>{mpesos(s.promedio_c)}</td><td style={R}>{s.resumenes}</td><td>{TRAT[s.tratamiento]}</td><td><button className="btn" style={{ fontSize: 11 }} onClick={() => { setPeriodo(''); ver({ base: s.base }) }}>Ver</button></td></tr>)}</tbody>
            </table></TablaScroll>
          </Tarjeta>
          <Tarjeta>
            <b>Impuestos, comisiones y consumos en dólares del período</b>
            <TablaScroll><table className="table" style={{ fontSize: 12 }}>
              <tbody>
                {agruparPor(cargos, (c) => c.base).map(([k, cs]) => <tr key={k}><td>{k}</td><td>{cs[0].categoria ?? 'Sin clasificar'}</td><td style={R}>{mpesos(sum(cs))}</td></tr>)}
                <tr style={{ fontWeight: 600 }}><td>Total impuestos y comisiones</td><td /><td style={R}>{mpesos(sum(cargos))}</td></tr>
                <tr><td>Consumos en dólares</td><td>{usd(enUsd.reduce((a, c) => a + c.usd_c, 0))}</td><td style={R}>{mpesos(sum(enUsd))}</td></tr>
              </tbody>
            </table></TablaScroll>
            <Nota>Las percepciones (RG 5617, IVA, IIBB) son pagos a cuenta de impuestos: se muestran, pero no son costo.</Nota>
          </Tarjeta>
        </div>

        <Cuotas d={d} />
        <Titulares d={d} onCambio={recargar} />
        <Detalle d={d} consumos={enPeriodo} filtro={filtro} setFiltro={setFiltro} onCambio={recargar} />
      </>}
    </div>
  )
}

const agruparPor = <T,>(xs: T[], k: (x: T) => string) => { const m = new Map<string, T[]>(); for (const x of xs) m.set(k(x), [...(m.get(k(x)) ?? []), x]); return Array.from(m) }

// ---------------------------------------------------------------- importar
function Importar({ onListo }: { onListo: () => void }) {
  const [ocupado, setOcupado] = useState<string | null>(null)
  const [res, setRes] = useState<{ nombre: string; r: any }[]>([])
  const subir = async (archivos: FileList | null) => {
    if (!archivos?.length) return
    setRes([])
    let alguno = false
    for (const a of Array.from(archivos)) {
      setOcupado(a.name)
      let r: any
      try {
        const fd = new FormData(); fd.set('archivo', a); fd.set('texto', await textoDePdf(a))
        r = await api('tarjetas', { method: 'POST', body: fd }); alguno = true
      } catch (e: any) { r = { error: e.message, errores: e.detalle?.errores } }
      setRes((x) => [...x, { nombre: a.name, r }])
    }
    setOcupado(null)
    if (alguno) onListo()
  }
  const accion = async (accion: string) => {
    setOcupado(accion)
    try { const r = await api('tarjetas', { method: 'POST', body: JSON.stringify({ accion }), headers: { 'Content-Type': 'application/json' } }); setRes([{ nombre: accion, r }]); onListo() }
    catch (e: any) { setRes([{ nombre: accion, r: { error: e.message } }]) }
    setOcupado(null)
  }
  return (
    <Tarjeta>
      <b>Importar resúmenes de tarjeta</b>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <input type="file" accept="application/pdf,.pdf" multiple disabled={Boolean(ocupado)} onChange={(e) => { subir(e.target.files); e.target.value = '' }} />
        <button className="btn" disabled={Boolean(ocupado)} onClick={() => accion('reaplicar')}>Aplicar reglas a lo sin clasificar</button>
        <button className="btn" disabled={Boolean(ocupado)} onClick={() => accion('conciliar')}>Conciliar pagos</button>
        <button className="btn" disabled={Boolean(ocupado)} onClick={() => accion('reglas_base')}>Cargar reglas base (comisiones, sellos, percepciones)</button>
      </div>
      <Nota>El PDF se pasa a texto en esta computadora. Si el resumen no cierra (saldo anterior + pagos + consumos = total, por tarjeta y en dólares) no se importa nada. Un resumen ya importado no se duplica.</Nota>
      {ocupado && <Nota>Procesando {ocupado}…</Nota>}
      {res.map((x, i) => <div key={i} style={{ fontSize: 12, color: x.r.error ? C.rojo : undefined }}>
        {x.nombre}: {x.r.error ? `${x.r.error}${x.r.errores?.length ? ' — ' + x.r.errores.join('; ') : ''}`
          : x.r.duplicado ? (x.r.mensaje ?? 'ya estaba importado')
          : x.r.consumos != null ? `cierre ${f(x.r.cierre)} · ${x.r.consumos} líneas · ${x.r.clasificados} clasificadas por regla · ${x.r.bandeja} sin clasificar · ${x.r.pagos_vinculados} pagos vinculados`
          : JSON.stringify(x.r)}
      </div>)}
    </Tarjeta>
  )
}

// ---------------------------------------------------------------- conciliación
function Conciliar({ d, onCambio }: { d: Datos; onCambio: () => void }) {
  const [msg, setMsg] = useState<string | null>(null)
  const vincular = async (movimiento_id: string, resumen_id: string, parte: string, quitar = false) => {
    setMsg(null)
    try { await api('tarjetas', { method: 'POST', body: JSON.stringify({ accion: 'vincular', movimiento_id, resumen_id, parte, quitar }), headers: { 'Content-Type': 'application/json' } }); onCambio() }
    catch (e: any) { setMsg(e.message) }
  }
  return (
    <Tarjeta>
      <b>Conciliación de cada resumen con su pago bancario</b>
      <Nota>El pago sigue en el flujo de caja del mes en que se debitó. El costo de la empresa sale de los consumos del resumen (mes del ciclo): por eso el pago vinculado se saca de la estructura y se reemplaza por los consumos de la empresa, sin duplicar.</Nota>
      <TablaScroll><table className="table" style={{ fontSize: 12 }}>
        <thead><tr><th>Ciclo</th><th>Cierre</th><th>Vencimiento</th><th style={R}>Total $</th><th style={R}>Total US$</th><th>Pago</th><th style={R}>Debitado $</th><th style={R}>Debitado por US$</th><th style={R}>TC efectivo</th><th>Estado</th></tr></thead>
        <tbody>{[...d.resumenes].reverse().map((r) => { const c = r.conciliacion; return (
          <tr key={r.id}><td>{mesLargo(r.mes)}</td><td>{f(r.cierre)}</td><td>{f(r.vencimiento)}</td><td style={R}>{pesos(r.total_ars_c)}</td><td style={R}>{usd(r.total_usd_c)}</td>
            <td>{f(c.fechaPago)}</td><td style={R}>{c.pagadoPesos ? pesos(c.pagadoPesos) : '—'}</td><td style={R}>{c.pagadoDolaresEnPesos ? pesos(c.pagadoDolaresEnPesos) : '—'}</td>
            <td style={R}>{r.tc.tc ? r.tc.tc.toLocaleString('es-AR', { maximumFractionDigits: 2 }) : '—'}{r.tc.estimado && r.tc.tc ? <> <Sello nat="estimado" titulo="último tipo de cambio pagado" /></> : null}</td>
            <td>{c.estado === 'conciliado' ? 'Conciliado' : c.estado === 'parcial' ? `Parcial (dif. ${pesos(c.diferenciaPesos)})` : r.vencimiento >= new Date().toISOString().slice(0, 10) ? 'A vencer' : 'Sin pago vinculado'}</td></tr>) })}</tbody>
      </table></TablaScroll>
      <b style={{ fontSize: 13 }}>Débitos de tarjeta sin resumen importado (pendientes de descomposición)</b>
      <Nota>El pago está en el banco pero no el detalle de consumos: queda en la estructura por lo pagado hasta que se importe su resumen o se vincule a mano.</Nota>
      <TablaScroll><table className="table" style={{ fontSize: 12 }}>
        <thead><tr><th>Fecha</th><th>Detalle</th><th style={R}>Importe</th><th>Vincular a</th></tr></thead>
        <tbody>{d.sinDetalle.map((m) => <tr key={m.id}><td>{f(m.fecha)}</td><td>{m.detalle ?? '—'}</td><td style={R}>{pesos(-m.importe_c)}</td>
          <td><select defaultValue="" onChange={(e) => { const [rid, parte] = e.target.value.split('|'); if (rid) vincular(m.id, rid, parte) }}>
            <option value="">—</option>{d.resumenes.map((r) => [<option key={r.id + 'p'} value={`${r.id}|pesos`}>Cierre {f(r.cierre)} · parte en pesos</option>, <option key={r.id + 'd'} value={`${r.id}|dolares`}>Cierre {f(r.cierre)} · parte en dólares</option>])}
          </select></td></tr>)}</tbody>
      </table></TablaScroll>
      {d.pagos.length > 0 && <details><summary style={{ fontSize: 12, cursor: 'pointer' }}>Pagos vinculados ({d.pagos.length})</summary>
        <table className="table" style={{ fontSize: 11 }}><tbody>{d.pagos.map((p) => { const r = d.resumenes.find((x) => x.id === p.resumen_id); return <tr key={p.movimiento_id}>
          <td>{f(p.fecha)}</td><td style={R}>{pesos(-p.importe_c)}</td><td>cierre {f(r?.cierre)} · {p.parte}</td><td>{p.origen === 'auto' ? 'automático' : 'manual'}</td>
          <td><button className="btn" style={{ fontSize: 11 }} onClick={() => vincular(p.movimiento_id, p.resumen_id, p.parte, true)}>Desvincular</button></td></tr> })}</tbody></table></details>}
      {msg && <Nota>{msg}</Nota>}
    </Tarjeta>
  )
}

// ---------------------------------------------------------------- cuotas
function Cuotas({ d }: { d: Datos }) {
  const ult = d.resumenes[d.resumenes.length - 1]
  if (!ult) return null
  return (
    <Tarjeta>
      <b>Cuotas pendientes y compromisos futuros (según el resumen de cierre {f(ult.cierre)})</b>
      <TablaScroll><table className="table" style={{ fontSize: 12 }}>
        <thead><tr>{ult.cuotas_a_vencer.map((c) => <th key={c.mes} style={R}>{c.desde ? 'Desde ' : ''}{mesCorto(c.mes)}</th>)}<th style={R}>Total</th></tr></thead>
        <tbody><tr>{ult.cuotas_a_vencer.map((c) => <td key={c.mes} style={R}>{mpesos(c.importe_c)}</td>)}<td style={R}><b>{mpesos(ult.cuotas_a_vencer.reduce((a, c) => a + c.importe_c, 0))}</b></td></tr></tbody>
      </table></TablaScroll>
      <details><summary style={{ fontSize: 12, cursor: 'pointer' }}>Compras en cuotas que siguen ({d.cuotasPendientes.length})</summary>
        <TablaScroll><table className="table" style={{ fontSize: 11 }}>
          <thead><tr><th>Compra</th><th>Comercio</th><th>Tarjeta</th><th>Cuota</th><th style={R}>Por cuota</th><th style={R}>Restante</th><th>Clasificación</th></tr></thead>
          <tbody>{d.cuotasPendientes.map((c) => <tr key={c.id}><td>{f(c.fecha)}</td><td>{c.comercio}</td><td>…{c.tarjeta}</td><td>{c.cuota}/{c.cuotas}</td><td style={R}>{pesos(c.pesos_c)}</td><td style={R}>{pesos(c.pendiente_c)}</td><td>{TRAT[c.tratamiento]}</td></tr>)}</tbody>
        </table></TablaScroll></details>
    </Tarjeta>
  )
}

// ---------------------------------------------------------------- titulares → socio
function Titulares({ d, onCambio }: { d: Datos; onCambio: () => void }) {
  const [msg, setMsg] = useState<string | null>(null)
  const poner = async (tarjeta: string, socio_id: string) => {
    try { const r = await api<any>('tarjetas', { method: 'POST', body: JSON.stringify({ accion: 'titular_socio', tarjeta, socio_id }), headers: { 'Content-Type': 'application/json' } }); setMsg(`Socio guardado (${r.completados} consumos personales completados)`); onCambio() }
    catch (e: any) { setMsg(e.message) }
  }
  return (
    <Tarjeta>
      <b>Tarjetas y socio de sus gastos personales</b>
      <Nota>El socio de cada tarjeta se usa por defecto para sus consumos personales; un consumo puede llevar otro socio desde el detalle. No cambia los que ya tienen socio.</Nota>
      <table className="table" style={{ fontSize: 12 }}><tbody>{d.titulares.map((t) => <tr key={t.tarjeta}><td>…{t.tarjeta}</td><td>{t.titular ?? '—'}</td>
        <td><select value={t.socio_id ?? ''} onChange={(e) => poner(t.tarjeta, e.target.value)}><option value="">Sin socio por defecto</option>{d.socios.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}</select></td></tr>)}</tbody></table>
      {msg && <Nota>{msg}</Nota>}
    </Tarjeta>
  )
}

// ---------------------------------------------------------------- detalle y clasificación
function Detalle({ d, consumos, filtro, setFiltro, onCambio }: { d: Datos; consumos: ConsumoValuado[]; filtro: Filtro; setFiltro: (f: Filtro) => void; onCambio: () => void }) {
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [form, setForm] = useState({ tratamiento: 'personal', categoria: 'GASTOS PERSONALES DE LA FAMILIA', detalle: '', socio_id: '', crear_regla: true, motivo: '' })
  const [msg, setMsg] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const lista = consumos.filter((c) => (filtro.categoria == null || (c.categoria ?? 'Sin clasificar') === filtro.categoria) && (filtro.base == null || c.base === filtro.base)
    && (filtro.tarjeta === undefined || c.tarjeta === filtro.tarjeta) && (!filtro.persona || personaDe(d, c.tarjeta) === filtro.persona) && (filtro.tratamiento == null || c.tratamiento === filtro.tratamiento)
    && (!filtro.texto || `${c.comercio} ${c.categoria ?? ''} ${c.detalle ?? ''}`.toLowerCase().includes(filtro.texto.toLowerCase())))
    .sort((a, b) => b.fecha.localeCompare(a.fecha) || b.pesos_c - a.pesos_c)
  const total = lista.reduce((a, c) => a + c.pesos_c, 0)
  const socio = (id: string | null) => d.socios.find((s) => s.id === id)?.nombre ?? '—'
  const toggle = (id: string) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const clasificar = async () => {
    if (!sel.size) return
    setOcupado(true); setMsg(null)
    try {
      const r = await api<any>('tarjetas', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accion: 'clasificar', ids: Array.from(sel), ...form, socio_id: form.socio_id || null }) })
      setMsg(`${r.actualizados} consumos clasificados${r.regla_id ? ` · regla creada (aplicada a ${r.por_regla} más sin clasificar)` : ''}`); setSel(new Set()); onCambio()
    } catch (e: any) { setMsg(e.message) }
    setOcupado(false)
  }
  const etiquetaFiltro = [filtro.categoria && `categoría ${filtro.categoria}`, filtro.base && `comercio ${filtro.base}`, filtro.tarjeta !== undefined && `tarjeta ${titularDe(d, filtro.tarjeta ?? null)}`, filtro.persona && `titular ${nombrePersona(d, filtro.persona)}`, filtro.tratamiento && TRAT[filtro.tratamiento]].filter(Boolean).join(' · ')
  return (
    <Tarjeta>
      <div id="tarjetas-detalle" style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <b>Consumos ({lista.length} · {mpesos(total)})</b>
        {etiquetaFiltro && <span style={{ fontSize: 12 }}>Filtro: {etiquetaFiltro} <button className="btn" style={{ fontSize: 11 }} onClick={() => setFiltro({})}>Quitar</button></span>}
        <select value={filtro.tratamiento ?? ''} onChange={(e) => setFiltro({ ...filtro, tratamiento: e.target.value || undefined })}><option value="">Todas las clasificaciones</option>{Object.entries(TRAT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <input placeholder="Buscar comercio" value={filtro.texto ?? ''} onChange={(e) => setFiltro({ ...filtro, texto: e.target.value })} />
      </div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', fontSize: 12 }}>
        <span>{sel.size} seleccionados →</span>
        <select value={form.tratamiento} onChange={(e) => setForm({ ...form, tratamiento: e.target.value, categoria: e.target.value === 'operativo' ? 'SERVICIOS' : 'GASTOS PERSONALES DE LA FAMILIA' })}>
          <option value="operativo">Empresa</option><option value="personal">Personal</option><option value="socio">Retiro de socio</option></select>
        <input list="tarjetas-categorias" value={form.categoria} onChange={(e) => setForm({ ...form, categoria: e.target.value.toUpperCase() })} placeholder="Categoría" style={{ width: 200 }} />
        <datalist id="tarjetas-categorias">{CATEGORIAS.map((c) => <option key={c} value={c} />)}</datalist>
        <input value={form.detalle} onChange={(e) => setForm({ ...form, detalle: e.target.value })} placeholder="Subcategoría (p. ej. Software, Delivery)" style={{ width: 200 }} />
        {form.tratamiento !== 'operativo' && <select value={form.socio_id} onChange={(e) => setForm({ ...form, socio_id: e.target.value })}><option value="">Socio de la tarjeta</option>{d.socios.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}</select>}
        <label style={{ display: 'flex', gap: 4, alignItems: 'center' }}><input type="checkbox" checked={form.crear_regla} onChange={(e) => setForm({ ...form, crear_regla: e.target.checked })} /> Regla permanente para ese comercio</label>
        <input value={form.motivo} onChange={(e) => setForm({ ...form, motivo: e.target.value })} placeholder="Motivo (opcional)" style={{ width: 150 }} />
        <button className="btn btn-primary" disabled={!sel.size || ocupado || !form.categoria} onClick={clasificar}>Clasificar</button>
      </div>
      {form.crear_regla && sel.size > 0 && <Nota>La regla se arma con el comercio del primer seleccionado y se aplica a lo que esté sin clasificar y a los resúmenes que se importen después; no cambia lo ya clasificado.</Nota>}
      {msg && <Nota>{msg}</Nota>}
      <TablaScroll><table className="table" style={{ fontSize: 11 }}>
        <thead><tr><th><input type="checkbox" aria-label="Seleccionar todos" checked={lista.length > 0 && lista.every((c) => sel.has(c.id))} onChange={(e) => setSel(e.target.checked ? new Set(lista.map((c) => c.id)) : new Set())} /></th>
          <th>Fecha</th><th>Ciclo</th><th>Tarjeta</th><th>Comercio</th><th>Cuota</th><th style={R}>Pesos</th><th style={R}>US$</th><th>Clasificación</th><th>Categoría</th><th>Socio</th><th>Origen</th></tr></thead>
        <tbody>{lista.slice(0, 600).map((c) => <tr key={c.id} style={{ opacity: c.tratamiento === 'bandeja' ? 1 : 0.9 }}>
          <td><input type="checkbox" checked={sel.has(c.id)} onChange={() => toggle(c.id)} /></td>
          <td>{f(c.fecha)}</td><td>{mesCorto(c.mes)}</td><td>{c.tarjeta ? '…' + c.tarjeta : '—'}</td><td>{c.comercio}</td><td>{c.cuota ? `${c.cuota}/${c.cuotas}` : ''}</td>
          <td style={R}>{pesos(c.pesos_c)}{c.tcEstimado ? ' *' : ''}</td><td style={R}>{c.usd_c ? usd(c.usd_c) : ''}{c.moneda_origen && c.moneda_origen !== 'USD' ? ` (${c.moneda_origen})` : ''}</td>
          <td style={{ color: COLOR[c.tratamiento] }}>{TRAT[c.tratamiento]}</td><td>{c.categoria ?? '—'}{c.detalle ? ' · ' + c.detalle : ''}</td>
          <td>{c.tratamiento === 'personal' || c.tratamiento === 'socio' ? socio(c.socio_id) : ''}</td><td>{c.origen === 'regla' ? 'regla' : c.origen === 'manual' ? 'manual' : '—'}</td></tr>)}</tbody>
      </table></TablaScroll>
      {lista.length > 600 && <Nota>Se muestran los primeros 600: filtrá por período, tarjeta o comercio.</Nota>}
      <Nota>* Consumo en dólares de un resumen todavía no pagado: pesificado al último tipo de cambio efectivo conocido.</Nota>
    </Tarjeta>
  )
}

'use client'
// Mis finanzas — Tablero del gerente (desde julio de 2026): horas, facturado vs cobrado,
// composición, margen por cliente, esquema de gastos y caja. Horas = turnos (decisión del
// titular); costo directo por vigilador repartido por sus horas; indirecto por horas.
// Nada se guarda en el navegador; la planilla de sueldos se lee acá mismo y al servidor viajan
// sólo importes, usuario_id y (si falta el usuario) el CUIL para cruzarlo.
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { C, Nota, Sello, TablaScroll, Tarjeta, api, horasTxt, mesCorto, mesLargo, mpesos, pct, pesos0, type Destino, type Tablero, type Valor, useMesGlobal } from './comun'
import type { MesFlujo } from '@/lib/finanzas/tablero'
import Tarjetas from './Tarjetas'
import Efectivo from './Efectivo'
import Contribucion from './Contribucion'
import { ComposicionPrecio, EvolucionHora, EMPRESA } from './Hora'
import { aumentoAcordado, type TarifaCliente } from '@/lib/finanzas/composicion-hora'
import AuditoriaCosto, { type FocoAuditoria } from './AuditoriaCosto'
import { BarrasH, Cascada, ColumnasAgrupadas, ColumnasConLinea, Lineas, Torta, type FilaH, type Paso } from './graficos'
import type { GrupoEconomico } from '@/lib/finanzas/estructura-economica'
import { equilibrioDelMes, totalesGrupo } from '@/lib/finanzas/gerente'
import {
  RUBROS, SIN_ASIGNAR, TRAMOS, armarGerente, leerHojaCostos, hoyArgentina,
  type AjusteIngreso, type CalculoMes, type CobroMes, type CostoPersona, type FacturaMes, type FilaCostoLeida, type GastoMes,
  type HoraFacturada, type HoraTurno, type Personal, precioEquilibrio, auditoriaCosto, type SaldoComprobante, type PrecioRemito, detalleGastos, type MovimientoGasto, type PagoPersonal, type GastoAnual, type PagoEventual, type PagoLaboral, detalleEventual, leerDetalleEventual, CAT_EVENTUALES } from '@/lib/finanzas/gerente'

const INICIO = '2026-07-01'
type Pestana = 'decisiones' | 'contribucion' | 'horas' | 'cobrado' | 'composicion' | 'margen' | 'gastos' | 'eventuales' | 'detalle' | 'tarjetas' | 'caja' | 'costos'
interface Datos {
  desde: string; hasta: string; hoy: string; avisos: string[]; origenes: string[]; plazos: Record<string, number>
  socios: { id: string; nombre: string }[]; clientes: { id: string; nombre: string }[]
  turnos: HoraTurno[]; horasFacturadas: HoraFacturada[]; costos: CostoPersona[]; gastosSupervisores: GastoMes[]
  saldos: SaldoComprobante[]; cobros: CobroMes[]; facturas: FacturaMes[]
  ajustes: (AjusteIngreso & { id: string; cliente_id: string })[]; personales: Personal[]
  preciosRemito?: PrecioRemito[]
  tarifas?: TarifaCliente[]
  pagosPersonal?: PagoPersonal[]
  anuales?: GastoAnual[]
  eventuales?: (PagoEventual & { fecha: string; detalle: string })[]
  eventualesPersonas?: { mes: string; usuario_id: string; nombre: string; horas: number }[]
  pagosLaborales?: PagoLaboral[]
  nombresConciliacion?: Record<string, string>
  recibosFuera?: { mes: string; usuario_id: string | null; neto_c: number; imponible_c: number; horas: number }[]
  candidatosEventuales?: { movimiento_id: string; fecha: string; importe_c: number; detalle: string; usuario_id: string; periodo: string }[]
}
const num = (x: number) => x.toLocaleString('es-AR', { maximumFractionDigits: 0 })
const h0 = (c: number | null | undefined) => (c == null ? '—' : pesos0(c))
const R = { textAlign: 'right' as const }
const real = (v: number | null, fuente = ''): Valor | null => (v == null ? null : { v, nat: 'real', fuente })

// Demora de carga: el panel pide estos datos AL MISMO TIEMPO que el tablero. Antes se pedían recién cuando
// llegaba el tablero (el panel no monta el análisis sin tablero): una espera después de la otra.
// La promesa queda sólo en memoria, se usa una sola vez y sólo si es reciente.
const precargas = new Map<string, { pr: Promise<Datos>; en: number }>()
const periodoGerente = (desde: string, hasta: string) => `${(desde.slice(0, 7) < INICIO.slice(0, 7) ? INICIO : desde).slice(0, 7)}|${hasta.slice(0, 7)}`
export function precargarGerente(desde: string, hasta: string) {
  const k = periodoGerente(desde, hasta)
  const [d, h] = k.split('|')
  const pr = api<Datos>(`gerente?desde=${d}&hasta=${h}`)
  pr.catch(() => {}) // el error lo informa quien la use
  precargas.set(k, { pr, en: Date.now() })
}
function tomarPrecarga(desde: string, hasta: string): Promise<Datos> | undefined {
  const k = periodoGerente(desde, hasta)
  const p = precargas.get(k)
  precargas.delete(k)
  return p && Date.now() - p.en < 60_000 ? p.pr : undefined
}

/** Datos y cálculo del tablero del gerente: se calcula UNA vez en el panel y lo comparten todas las pantallas. */
export function useGerenteDatos(t: Tablero, activo = true) {
  const desde = t.desde < INICIO ? INICIO : t.desde
  // Datos y período al que pertenecen: nunca se mezclan datos de un período con el tablero de otro
  // (eso mostraba costos en cero mientras cargaba el período nuevo).
  const [version, setVersion] = useState(0)
  const [cargado, setCargado] = useState<{ clave: string; d: Datos } | null>(null)
  const clave = `${desde.slice(0, 7)}|${t.hasta.slice(0, 7)}|${version}`
  const datos = cargado?.clave === clave ? cargado.d : null
  const [error, setError] = useState<string | null>(null)
  const [valuarSinCosto, setValuar] = useState(false)
  const [repartirNoTrabajadas, setRepartir] = useState(false)
  useEffect(() => {
    if (!activo) return
    let vivo = true
    setError(null)
    // Tras «recargar» (version > 0) siempre se vuelve a pedir: la precarga es sólo para la primera carga del período.
    const pre = version === 0 ? tomarPrecarga(desde, t.hasta) : undefined
    ;(pre ?? api<Datos>(`gerente?desde=${desde.slice(0, 7)}&hasta=${t.hasta.slice(0, 7)}`)).then((d) => { if (vivo) setCargado({ clave, d }) }).catch((e) => { if (vivo) setError(e.message) })
    return () => { vivo = false }
  }, [desde, t.hasta, version, activo])
  const recargar = () => setVersion((v) => v + 1)

  const meses = useMemo(() => t.meses.filter((m) => m >= desde), [t.meses, desde])
  const g = useMemo(() => datos && armarGerente({
    ...datos, meses, mesEnCurso: `${datos.hoy.slice(0, 7)}-01`, valuarSinCosto, repartirNoTrabajadas,
    ingresos: t.clientes.map((c) => ({ mes: c.mes, cliente: c.cliente, ingresos: c.ingresos })),
    resultado: t.resultado, flujo: t.flujo,
  }), [datos, meses, t, valuarSinCosto, repartirNoTrabajadas])
  return { desde, meses, datos, g, error, recargar, valuarSinCosto, setValuar, repartirNoTrabajadas, setRepartir }
}
export type GerenteCalc = ReturnType<typeof useGerenteDatos>
export const GerenteCtx = createContext<GerenteCalc | null>(null)
/** Modelo económico único del panel (ver lib/finanzas/modelo.ts). */
export function useGerente(t: Tablero): GerenteCalc {
  const g = useContext(GerenteCtx)
  // Fuera del panel (p. ej. una pantalla suelta) calcula por su cuenta; dentro, comparte el cálculo único.
  const propio = useGerenteDatos(t, !g)
  return g ?? propio
}

/** Último día del mes (AAAA-MM-DD) de un mes AAAA-MM-01. */
const finDeMes = (mes: string) => { const [a, m] = mes.slice(0, 7).split('-').map(Number); return `${mes.slice(0, 7)}-${String(new Date(a, m, 0).getDate()).padStart(2, '0')}` }

export type { Pestana }
export default function Gerente({ t, ir, solo, inicial, sinFlujo }: { t: Tablero; ir?: (d: Destino) => void; solo?: Pestana[]; inicial?: Pestana; sinFlujo?: boolean }) {
  const { meses, datos, g, error, recargar, valuarSinCosto, setValuar, repartirNoTrabajadas, setRepartir } = useGerente(t)
  const [pest0, setPest] = useState<Pestana>(inicial ?? solo?.[0] ?? 'margen')
  const pest: Pestana = solo && !solo.includes(pest0) ? solo[0] : pest0

  if (t.hasta < INICIO) return <Tarjeta><Nota>El tablero del gerente arranca en julio de 2026: elegí un período que lo incluya.</Nota></Tarjeta>
  if (error) return <Tarjeta>{error}</Tarjeta>
  if (!datos || !g) return <Tarjeta>Cargando…</Tarjeta>

  const decisiones = bandeja(g)
  const todas: [Pestana, string][] = [['decisiones', `Para decidir (${decisiones.length})`], ['horas', 'Horas y evolución'], ['cobrado', 'Facturado vs cobrado'], ['composicion', 'Composición de la hora'], ['contribucion', 'Contribución y simulación'], ['margen', 'Margen por cliente'], ['gastos', 'Esquema de gastos'], ['eventuales', 'Personal y eventuales'], ['detalle', 'Detalle de gastos'], ['tarjetas', 'Gastos con tarjeta'], ['caja', 'Caja'], ['costos', 'Sueldos por persona']]
  const pestanas = solo ? todas.filter(([k]) => solo.includes(k)) : todas
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      {pestanas.length > 1 && (
        <nav aria-label="Tablero del gerente" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {pestanas.map(([k, txt]) => <button key={k} className={pest === k ? 'btn btn-primary' : 'btn'} aria-current={pest === k ? 'page' : undefined} onClick={() => setPest(k)}>{txt}</button>)}
        </nav>)}
      {datos.avisos.length > 0 && <Nota>{datos.avisos.join(' · ')}</Nota>}
      {pest === 'decisiones' && <Bandeja items={decisiones} irA={setPest} ir={ir} />}
      {pest === 'horas' && <Horas g={g} meses={meses} t={t} />}
      {pest === 'cobrado' && <Cobrado g={g} />}
      {pest === 'composicion' && <Composicion g={g} />}
      {pest === 'contribucion' && <Contribucion calculos={g.calculos} plazos={g.plazos} antiguedad={g.antiguedad} hoy={datos.hoy} />}
      {pest === 'margen' && <Margen g={g} ir={ir} flujo={t.flujo} datos={datos} valuar={valuarSinCosto} setValuar={setValuar} repartir={repartirNoTrabajadas} setRepartir={setRepartir} onCambio={recargar} />}
      {pest === 'gastos' && <Gastos g={g} flujo={t.flujo} />}
      {pest === 'eventuales' && <Eventuales g={g} datos={datos} onCambio={recargar} />}
      {pest === 'detalle' && <DetalleGastos meses={meses} />}
      {pest === 'tarjetas' && <Tarjetas />}
      {pest === 'caja' && <Caja t={t} meses={meses} g={g} datos={datos} onCambio={recargar} sinFlujo={sinFlujo} />}
      {pest === 'costos' && <Costos datos={datos} onListo={recargar} />}
    </div>
  )
}
type G = NonNullable<ReturnType<typeof armarGerente>>

function SelMes({ meses, mes, setMes }: { meses: string[]; mes: string; setMes: (m: string) => void }) {
  return <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 13 }}>Mes:
    <select value={mes} onChange={(e) => setMes(e.target.value)}>{meses.map((m) => <option key={m} value={m}>{mesLargo(m)}</option>)}</select></label>
}
// Mes por defecto: el último mes TERMINADO (decisión del titular); el mes en curso sólo si se elige.
const ultimoTerminado = (meses: string[]) => { const actual = `${hoyArgentina().slice(0, 7)}-01`; return meses.filter((x) => x < actual).pop() ?? meses[meses.length - 1] ?? '' }
const usarMes = (meses: string[], inicial?: string) => {
  const def = inicial && inicial < `${hoyArgentina().slice(0, 7)}-01` && meses.includes(inicial) ? inicial : ultimoTerminado(meses)
  return useMesGlobal(meses, def)
}

// ---------------------------------------------------------------- 1. Horas
function Horas({ g, meses, t }: { g: G; meses: string[]; t: Tablero }) {
  const clientes = Array.from(new Set(g.horas.map((h) => h.cliente)))
  const tot = (m: string) => g.horas.filter((h) => h.mes === m).reduce((a, h) => a + h.horas, 0)
  // Horas facturadas: las aprobadas en Facturación (contratos por hora) y, en los clientes que se facturan
  // por abono o por remito (sin aprobación de horas), las horas prestadas que cubre esa factura.
  const fact = (m: string) => {
    const cal = g.calculos.find((c) => c.costo.mes === m)
    let tot = 0, hay = false
    for (const h of g.horas.filter((x) => x.mes === m)) {
      if (h.facturadas != null) { tot += h.facturadas; hay = true; continue }
      const cl = cal?.clientes.find((c) => c.cliente === h.cliente)
      if (cl && (cl.modalidad === 'abono' || cl.modalidad === 'remito') && cl.ingresos > 0) { tot += h.horas; hay = true }
    }
    return hay ? tot : null
  }
  const progr = (m: string) => g.horas.some((h) => h.mes === m && h.programadas)
  const porCli = (c: string, m: string) => g.horas.find((h) => h.cliente === c && h.mes === m)?.horas ?? 0
  clientes.sort((a, b) => meses.reduce((s, m) => s + porCli(b, m), 0) - meses.reduce((s, m) => s + porCli(a, m), 0))
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <Tarjeta><EvolucionHora calculos={g.calculos} horasFacturadas={fact} facturado={(m) => {
        const xs = t.clientes.filter((c) => c.mes === m && c.facturado)
        return xs.length ? xs.reduce((a, c) => ({ sinIva: a.sinIva + c.facturado!.sinIva, conIva: a.conIva + c.facturado!.conIva, remitos: a.remitos + c.facturado!.remitos }), { sinIva: 0, conIva: 0, remitos: 0 }) : null
      }} /></Tarjeta>
      <Tarjeta>
        <ColumnasConLinea pregunta="¿Cuántas horas se venden por mes? (incluye el mes en curso programado)" nombreColumna="Horas prestadas (turnos)" nombreLinea="Horas facturadas" fmt={(v) => num(v)}
          subtitulo="Horas de los turnos, sin reemplazados, anulados ni cancelados. El mes en curso son horas programadas (borde punteado). Facturadas = horas aprobadas en Facturación (contratos por hora) + horas prestadas a clientes que se facturan por abono o remito."
          puntos={meses.map((m) => ({ etiqueta: mesCorto(m), valor: real(tot(m), 'turnos'), linea: fact(m), parcial: progr(m),
            tip: { titulo: mesLargo(m), filas: [{ etiqueta: progr(m) ? 'programadas' : 'prestadas', valor: horasTxt(tot(m)) }, { etiqueta: 'facturadas', valor: horasTxt(fact(m)) }] } }))}
          tabla={{ columnas: ['Mes', 'Horas (turnos)', 'Facturadas'], filas: meses.map((m) => [mesLargo(m) + (progr(m) ? ' (programadas)' : ''), horasTxt(tot(m)), horasTxt(fact(m))]) }} />
      </Tarjeta>
      <Tarjeta>
        <b>Horas por cliente</b>
        <Nota>Entre paréntesis, las horas facturadas (aprobadas en Facturación) cuando existen: sirven de control.</Nota>
        <TablaScroll>
          <table className="table" style={{ fontSize: 12 }}>
            <thead><tr><th>Cliente</th>{meses.map((m) => <th key={m} style={R}>{mesCorto(m)}{progr(m) ? ' (prog.)' : ''}</th>)}</tr></thead>
            <tbody>
              {clientes.map((c) => <tr key={c}><td>{c}</td>{meses.map((m) => { const h = g.horas.find((x) => x.cliente === c && x.mes === m); return <td key={m} style={R}>{h ? num(h.horas) : '—'}{h?.facturadas != null ? <span style={{ opacity: 0.6 }}> ({num(h.facturadas)})</span> : null}</td> })}</tr>)}
              <tr style={{ fontWeight: 600 }}><td>Total</td>{meses.map((m) => <td key={m} style={R}>{num(tot(m))}</td>)}</tr>
            </tbody>
          </table>
        </TablaScroll>
      </Tarjeta>
    </div>
  )
}

// ---------------------------------------------------------------- 2. Facturado vs cobrado
function Cobrado({ g }: { g: G }) {
  const totDeuda = g.deuda.reduce((a, d) => a + d.total, 0)
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <Tarjeta>
        <ColumnasAgrupadas pregunta="¿Se cobra lo que se factura?" subtitulo="Facturado con IVA por mes de emisión; cobrado = cobros + retenciones por fecha."
          series={[{ nombre: 'Facturado', color: C.azul }, { nombre: 'Cobrado', color: C.aqua }]}
          grupos={g.facturadoCobrado.map((x) => ({ etiqueta: mesCorto(x.mes), barras: [real(x.facturado), real(x.cobrado + x.retenciones)],
            tip: { titulo: mesLargo(x.mes), filas: [{ etiqueta: 'facturado', valor: mpesos(x.facturado) }, { etiqueta: 'cobrado', valor: mpesos(x.cobrado) }, { etiqueta: 'retenciones', valor: mpesos(x.retenciones) }] } }))}
          tabla={{ columnas: ['Mes', 'Facturado', 'Cobrado', 'Retenciones', 'Diferencia'], filas: g.facturadoCobrado.map((x) => [mesLargo(x.mes), mpesos(x.facturado), mpesos(x.cobrado), mpesos(x.retenciones), mpesos(x.facturado - x.cobrado - x.retenciones)]) }} />
      </Tarjeta>
      <Tarjeta>
        <b>Deuda por cliente: {mpesos(totDeuda)}</b>
        <Nota>Saldo de cada factura (total − notas de crédito − cobros y retenciones aplicados). La antigüedad se cuenta desde el vencimiento: el de la factura o, si no lo tiene, emisión + plazo del contrato.</Nota>
        <TablaScroll>
          <table className="table" style={{ fontSize: 12 }}>
            <thead><tr><th>Cliente</th><th style={R}>Plazo</th><th style={R}>Deuda</th>{TRAMOS.map((x) => <th key={x} style={R}>{x}</th>)}<th style={R}>Facturas</th><th style={R}>Antigüedad media</th></tr></thead>
            <tbody>{g.deuda.map((d) => (
              <tr key={d.cliente}><td>{d.cliente}</td><td style={R}>{d.plazo != null ? `${d.plazo} d` : '—'}</td><td style={R}><b>{mpesos(d.total)}</b></td>
                {TRAMOS.map((x) => <td key={x} style={{ ...R, color: x !== 'a vencer' && d.tramos[x] ? (x === '1–30 días' ? undefined : C.rojo) : undefined }}>{d.tramos[x] ? mpesos(d.tramos[x]) : '—'}</td>)}
                <td style={R}>{d.comprobantes}</td><td style={R}>{d.diasPromedio != null ? `${d.diasPromedio} d` : '—'}</td></tr>))}
              <tr style={{ fontWeight: 600 }}><td>Total</td><td /><td style={R}>{mpesos(totDeuda)}</td>{TRAMOS.map((x) => <td key={x} style={R}>{mpesos(g.deuda.reduce((a, d) => a + d.tramos[x], 0))}</td>)}<td /><td /></tr>
            </tbody>
          </table>
        </TablaScroll>
      </Tarjeta>
    </div>
  )
}

// ---------------------------------------------------------------- 3. Composición
function Composicion({ g }: { g: G }) {
  const meses = g.calculos.map((c) => c.costo.mes)
  const [m, setMes] = usarMes(meses)
  const c = g.calculos.find((x) => x.costo.mes === m)
  if (!c) return <Tarjeta><Nota>Sin meses cerrados en el período.</Nota></Tarjeta>
  const tot = c.costo.ingresos, th = c.costo.horas
  const porciones = c.clientes.filter((x) => x.ingresos > 0).map((x) => ({ etiqueta: x.cliente, valor: x.ingresos,
    tip: { titulo: x.cliente, filas: [{ etiqueta: 'de lo facturado', valor: pct(tot ? x.ingresos / tot : null) }, { etiqueta: 'de las horas', valor: pct(th ? x.horas / th : null) }, { etiqueta: 'ingresos', valor: mpesos(x.ingresos) }, ...(x.aFacturar ? [{ etiqueta: 'a facturar (estimado)', valor: mpesos(x.aFacturar), nat: 'estimado' as const }] : [])] } }))
  const clientes = Array.from(new Set(g.calculos.flatMap((k) => k.clientes.map((x) => x.cliente))))
  const part = (k: CalculoMes, cli: string) => { const x = k.clientes.find((y) => y.cliente === cli); return k.costo.ingresos && x ? x.ingresos / k.costo.ingresos : null }
  clientes.sort((a, b) => (part(c, b) ?? 0) - (part(c, a) ?? 0))
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <Tarjeta>
        <SelMes meses={meses} mes={m} setMes={setMes} />
        <ComposicionHora g={g} c={c} />
      </Tarjeta>
      <Tarjeta>
        <Torta pregunta={`¿Cómo se componen las ventas de ${mesLargo(m)}?`} subtitulo={`Participación de cada cliente en ${mpesos(tot)} (facturación + remitos + ajustes + a facturar estimado).`} porciones={porciones}
          tabla={{ columnas: ['Cliente', '% facturado', '% horas', 'Ingresos'], filas: c.clientes.map((x) => [x.cliente, pct(tot ? x.ingresos / tot : null), pct(th ? x.horas / th : null), mpesos(x.ingresos)]) }} />
      </Tarjeta>
      <Tarjeta>
        <b>Participación mes a mes</b>
        <TablaScroll>
          <table className="table" style={{ fontSize: 12 }}>
            <thead><tr><th>Cliente</th>{g.calculos.map((k) => <th key={k.costo.mes} style={R}>{mesCorto(k.costo.mes)}</th>)}</tr></thead>
            <tbody>{clientes.map((cli) => <tr key={cli}><td>{cli}</td>{g.calculos.map((k) => <td key={k.costo.mes} style={R}>{pct(part(k, cli))}</td>)}</tr>)}</tbody>
          </table>
        </TablaScroll>
      </Tarjeta>
    </div>
  )
}

// ---------------------------------------------------------------- Bandeja única de decisiones
// Sólo lo que requiere una decisión del titular, con su impacto. Nada sobre gastos familiares,
// socios, aguinaldo ni DReI. Lo que el sistema puede resolver solo no aparece acá.
interface Decision { mes: string; tema: string; detalle: string; impacto: number; donde: Pestana; nat: 'pendiente' | 'estimado' | 'provisionado'
  /** Movimientos originales (se abren en Movimientos, donde se reclasifican). */
  mov?: { categoria?: string; tratamiento?: string }
  /** Opciones de clasificación. */
  opciones?: string }
/** Categoría o tratamiento de los movimientos detrás de un costo sin grupo. */
export const movDeSub = (sub: string): { categoria?: string; tratamiento?: string } | undefined =>
  /^Proveedores|^Cheques/.test(sub) ? { categoria: 'PROVEEDORES' } : /^Extracciones de efectivo/.test(sub) ? { categoria: 'EFECTIVO' }
  : /^Tarjeta sin resumen/.test(sub) ? { categoria: 'TARJETA DE CRÉDITO' } : /^Sin clasificar/.test(sub) ? { tratamiento: 'bandeja' }
  : /\(sin grupo asignado\)$/.test(sub) ? { categoria: sub.replace(/ \(sin grupo asignado\)$/, '') } : undefined
/** Beneficiarios de cheques del mes identificados por el listado de eCheqs; el resto son cheques en papel sin listado. */
function chequesDelMes(g: G, mes: string, total: number): string {
  const bs = g.beneficiariosCheque.filter((x) => x.mes === mes)
  if (!bs.length) return '. Sin eCheqs del mes en el listado importado: son cheques en papel (falta el listado de cheques del banco)'
  const por = new Map<string, number>()
  for (const b of bs) por.set(b.beneficiario, (por.get(b.beneficiario) ?? 0) + b.importe_c)
  const ident = bs.reduce((a, b) => a + b.importe_c, 0)
  return `. Por eCheq: ${Array.from(por).sort((a, b) => b[1] - a[1]).map(([n, v]) => `${n} ${mpesos(v)}`).join(', ')}. Sin beneficiario (cheques en papel): ${mpesos(Math.max(0, total - ident))}`
}

function bandeja(g: G): Decision[] {
  const out: Decision[] = []
  for (const { costo: k, clientes: cls } of g.calculos) {
    if (k.nat !== 'real') continue
    const sa = k.grupos.filter((x) => x.grupo === 'sin_asignar' && !/^Diferencia/.test(x.sub))
    for (const x of sa.filter((y) => y.importe >= 100_000_00 || (/^Sin clasificar/.test(y.sub) && y.importe > 0))) out.push({ mes: k.mes, tema: 'Costo sin grupo asignado', detalle: `${x.sub}: cuenta en el costo hasta clasificarlo, pero no está confirmado${/^Cheques/.test(x.sub) ? chequesDelMes(g, k.mes, x.importe) : ''}`, impacto: x.importe, donde: 'detalle', nat: 'pendiente', mov: movDeSub(x.sub),
      opciones: /^Sin clasificar|^Extracciones|^Tarjeta sin resumen/.test(x.sub) ? 'empresa: operativo (B), administrativo (C) o extraordinario (E) · personal o socio (F) · traspaso o inversión (no es costo)' : 'operativo (B: vigilancia, vehículos, equipos) · administrativo (C: oficina, honorarios, software) · extraordinario (E) · pago a personal (sueldos o eventuales) · personal o socio (F)' })
    const dif = k.grupos.find((x) => /^Diferencia/.test(x.sub))
    if (dif && Math.abs(dif.importe) >= 100_000_00) out.push({ mes: k.mes, tema: /extractos/i.test(dif.fuente) ? 'Estructura sin egreso que la explique' : 'Estructura del análisis distinta de los extractos', detalle: /extractos/i.test(dif.fuente) ? 'diferencia entre la estructura del resultado y los egresos del mes (revisar en la auditoría del costo)' : `la estructura del mes sale de un valor cargado (${dif.fuente.replace('estructura tomada de: ', '')}); los egresos reales del mes difieren en este importe. Decidir si se reemplaza por los extractos`, impacto: dif.importe, donde: 'margen', nat: 'pendiente' })
    for (const r of k.revisionIngresos.filter((x) => x.tipo === 'desvio_tarifa')) out.push({ mes: k.mes, tema: 'Facturado lejos de la tarifa vigente', detalle: `${r.cliente}: ${r.desvio! > 0 ? '+' : ''}${Math.round(r.desvio! * 100)} % contra horas × tarifa normal. Puede ser una factura de otro período (anticipada o atrasada), feriados o adicionales: confirmar el período del comprobante`, impacto: r.importe, donde: 'cobrado', nat: 'pendiente' })
    const ant = k.revisionIngresos.filter((x) => x.tipo === 'estimado' && x.base === 'precio_anterior')
    if (ant.length) out.push({ mes: k.mes, tema: 'Ingresos estimados sin tarifa cargada', detalle: `${ant.map((x) => x.cliente).join(', ')}: sin factura del mes ni tarifa vigente; se usa el precio del último mes facturado`, impacto: ant.reduce((a, x) => a + x.importe, 0), donde: 'cobrado', nat: 'estimado' })
    const est = k.eventuales.filter((x) => x.estado === 'estimado')
    if (est.length) out.push({ mes: k.mes, tema: 'Eventuales sin pago identificado', detalle: `${est.length} persona(s) con turnos y sin liquidación ni pago confirmado: se estima al costo medio. Puede haber pagos de fin de mes o del mes siguiente cargados como sueldos sin destinatario o como proveedores a otra persona, con el mismo importe que los eventuales de iguales horas`, impacto: est.reduce((a, x) => a + x.costo, 0), donde: 'eventuales', nat: 'estimado',
      mov: { categoria: 'SUELDOS' }, opciones: 'confirmar el pago como eventual del mes (reemplaza la estimación y sale de sueldos o proveedores) · no es pago a eventual (se mantiene la estimación)' })
    for (const x of cls.filter((y) => y.horas > 0 && !y.ingresos)) out.push({ mes: k.mes, tema: 'Cliente con horas y sin ingresos identificados', detalle: `${x.cliente}: ${Math.round(x.horas)} h sin factura, tarifa ni precio anterior; no se le calcula precio ni contribución`, impacto: 0, donde: 'contribucion', nat: 'pendiente' })
    if (k.laborales.nSinCosto) out.push({ mes: k.mes, tema: 'Transferencias a personal sin costo asignado', detalle: `${k.laborales.nSinCosto} pago(s) a personas del padrón que no concilian con liquidación ni eventual`, impacto: k.laborales.sinCosto, donde: 'eventuales', nat: 'pendiente' })
    if (k.recibosFuera.neto > 0) out.push({ mes: k.mes, tema: 'Recibos del estudio fuera de la planilla', detalle: `${k.recibosFuera.n} recibo(s): definir si son costo del mes (liquidaciones finales, ajustes)`, impacto: k.recibosFuera.neto, donde: 'eventuales', nat: 'pendiente' })
    if (k.noTrabajadas.n && !k.noTrabajadas.aplicado) out.push({ mes: k.mes, tema: 'Sueldo de horas no trabajadas', detalle: `${k.noTrabajadas.n} vigilador(es) cobran el mes con pocas horas (vacaciones, licencias, jornadas cortas). Hoy pesa en sus clientes; se puede repartir entre todos (no cambia el total)`, impacto: k.noTrabajadas.exceso, donde: 'margen', nat: 'pendiente' })
    if ((k.reembolsosBanco ?? 0) > k.rubros.gastos_supervisores * 1.1 + 100_000_00) out.push({ mes: k.mes, tema: k.gastosSupFuente ? 'Reembolsos pagados por encima de la planilla de gastos' : 'Reembolsos de gastos sin planilla del mes', detalle: `las transferencias individuales «reembolso de gastos» del mes ${k.gastosSupFuente ? 'superan la planilla de gastos de supervisores' : 'no tienen planilla de gastos de supervisores'}: pueden ser gastos del mes anterior, gastos no cargados o pagos ya contados como excedente de supervisión. Hoy no suman al costo`, impacto: (k.reembolsosBanco ?? 0) - k.rubros.gastos_supervisores, donde: 'costos', nat: 'pendiente', mov: { categoria: 'SUELDOS' }, opciones: 'gastos del mes anterior (ya contados) · gastos no cargados en la planilla (suman al costo de supervisión) · otro pago a personal' })
    if (k.tasaCargasNat !== 'real') out.push({ mes: k.mes, tema: 'F.931 del mes sin cargar', detalle: 'las cargas sociales se provisionan con la tasa vigente hasta cargar el F.931 real', impacto: k.rubros.cargas_vig, donde: 'costos', nat: 'provisionado' })
    const prevAg = g.calculos.filter((x) => x.costo.mes < k.mes && x.costo.nat === 'real' && x.costo.rubros.aguinaldo > 0).pop()
    if (!k.rubros.aguinaldo && prevAg) out.push({ mes: k.mes, tema: 'Aguinaldo del mes sin cargar', detalle: `los meses anteriores tienen aguinaldo provisionado (lo carga el titular en Parámetros); sin cargarlo, el resultado del mes no es comparable`, impacto: prevAg.costo.rubros.aguinaldo, donde: 'gastos', nat: 'provisionado' })
    const aFact = cls.filter((x) => x.aFacturar > 0)
    if (aFact.length) out.push({ mes: k.mes, tema: 'Servicio prestado pendiente de facturar', detalle: `${aFact.map((x) => `${x.cliente} (${x.estimadoCon ?? 'estimado'})`).join(', ')}: se valúa con el abono, la tarifa o el remito vigente y se reemplaza al llegar el comprobante`, impacto: aFact.reduce((a, x) => a + x.aFacturar, 0), donde: 'margen', nat: 'estimado' })
    if (k.tarjetaBandeja >= 100_000_00) out.push({ mes: k.mes, tema: 'Consumos de tarjeta sin clasificar', detalle: 'cuentan como costo de la empresa hasta clasificarlos (empresa / personal / socio)', impacto: k.tarjetaBandeja, donde: 'tarjetas', nat: 'pendiente' })
  }
  return out.sort((a, b) => Math.abs(b.impacto) - Math.abs(a.impacto))
}
function Bandeja({ items, irA, ir }: { items: Decision[]; irA: (p: Pestana) => void; ir?: (d: Destino) => void }) {
  const total = items.filter((x) => x.nat === 'pendiente').reduce((a, x) => a + Math.abs(x.impacto), 0)
  return (
    <Tarjeta>
      <b>Para decidir</b>
      <Nota>Una sola bandeja: sólo lo que necesita tu decisión, ordenado por impacto. Lo pendiente ya cuenta en los números con su naturaleza; decidir cambia la clasificación, no esconde costos. Impacto potencial de lo pendiente: {mpesos(total)}.</Nota>
      {!items.length ? <Nota>No hay decisiones pendientes en el período.</Nota> : (
        <TablaScroll>
          <table className="table" style={{ fontSize: 12 }}>
            <thead><tr><th>Mes</th><th>Tema</th><th>Qué hay que decidir</th><th>Opciones</th><th>Naturaleza</th><th style={R}>Impacto</th><th /></tr></thead>
            <tbody>{items.map((x, i) => <tr key={i}><td>{mesCorto(x.mes)}</td><td>{x.tema}</td><td>{x.detalle}</td><td style={{ fontSize: 11, opacity: 0.85 }}>{x.opciones ?? '—'}</td><td>{x.nat}</td><td style={R}>{mpesos(x.impacto)}</td>
              <td style={{ whiteSpace: 'nowrap' }}><Abrir onClick={() => irA(x.donde)}>Ver</Abrir>{x.mov && ir && <> · <Abrir onClick={() => ir({ seccion: 'movimientos', desde: x.mes.slice(0, 10), hasta: finDeMes(x.mes), ...x.mov })}>Movimientos</Abrir></>}</td></tr>)}</tbody>
          </table>
        </TablaScroll>
      )}
    </Tarjeta>
  )
}

// Cada peso del precio de una hora: grupos económicos A–E (el costo sin grupo se ve aparte, nunca se esconde).
function ComposicionHora({ g, c }: { g: G; c: CalculoMes }) {
  const [abierto, setAbierto] = useState<string | null>(null)
  const [margenObj, setMargenObj] = useState(15)
  const k = c.costo, h = k.horas
  const conceptos = (kk: CalculoMes['costo']) => {
    const t = totalesGrupo(kk.grupos), hh = kk.horas || 0
    const ph = (v: number) => (hh ? v / hh : null)
    const total = kk.costo, res = kk.ingresos - total
    return [
      { id: 'precio', t: 'Precio efectivo por hora (sin IVA)', v: kk.ingresos, h: ph(kk.ingresos), grupos: [] as GrupoEconomico[] },
      { id: 'directo', t: 'A · Costo operativo directo', v: t.directo, h: ph(t.directo), grupos: ['directo'] as GrupoEconomico[] },
      { id: 'indirecto', t: 'B · Costo operativo indirecto', v: t.indirecto, h: ph(t.indirecto), grupos: ['indirecto'] as GrupoEconomico[] },
      { id: 'operativo', t: 'Costo operativo completo (A + B)', v: t.directo + t.indirecto, h: ph(t.directo + t.indirecto), grupos: [] as GrupoEconomico[] },
      { id: 'administrativo', t: 'C · Costo administrativo', v: t.administrativo, h: ph(t.administrativo), grupos: ['administrativo'] as GrupoEconomico[] },
      { id: 'fiscal', t: 'D · Costo fiscal y financiero', v: t.fiscal, h: ph(t.fiscal), grupos: ['fiscal'] as GrupoEconomico[] },
      { id: 'extraordinario', t: 'E · Gastos extraordinarios', v: t.extraordinario, h: ph(t.extraordinario), grupos: ['extraordinario'] as GrupoEconomico[] },
      { id: 'sin_asignar', t: 'Costo sin grupo asignado (pendiente)', v: t.sin_asignar, h: ph(t.sin_asignar), grupos: ['sin_asignar'] as GrupoEconomico[] },
      { id: 'total', t: 'Costo total por hora', v: total, h: ph(total), grupos: [] as GrupoEconomico[] },
      { id: 'resultado', t: 'Resultado por hora', v: res, h: ph(res), grupos: [] as GrupoEconomico[] },
      { id: 'margen', t: 'Margen sobre ventas', v: res, h: null, grupos: [] as GrupoEconomico[] },
    ]
  }
  if (!k.grupos.length) return <Nota>{mesLargo(k.mes)} es un mes estimado (sin costos por persona importados): no se abre por grupo económico. Elegí un mes con sueldos cargados.</Nota>
  const cs = conceptos(k)
  // Meses estimados (sin costos por persona) no se abren por grupo: se muestran «—» y no entran al acumulado.
  const conGrupos = g.calculos.filter((x) => x.costo.grupos.length > 0)
  const acum = conGrupos.map((x) => conceptos(x.costo))
  const sinAbrir = g.calculos.filter((x) => !x.costo.grupos.length).map((x) => mesCorto(x.costo.mes))
  const acumV = (i: number) => acum.reduce((a, x) => a + x[i].v, 0)
  const acumH = conGrupos.reduce((a, x) => a + x.costo.horas, 0)
  const nat = k.nat === 'real' ? 'real' : 'estimado'
  const pasos: Paso[] = cs.filter((x) => ['precio', 'directo', 'indirecto', 'administrativo', 'fiscal', 'extraordinario', 'sin_asignar', 'resultado'].includes(x.id) && (x.id === 'precio' || x.id === 'resultado' || Math.abs(x.h ?? 0) >= 1)).map((x) => ({
    etiqueta: x.t.replace(/^([A-E]) · /, '$1 ').replace('Precio efectivo por hora (sin IVA)', 'Precio').replace('Costo sin grupo asignado (pendiente)', 'Sin asignar').replace('Resultado por hora', 'Resultado'),
    valor: { v: x.h ?? 0, nat: x.id === 'sin_asignar' ? 'falta' : nat, fuente: k.fuente },
    tipo: x.id === 'precio' || x.id === 'resultado' ? 'total' as const : 'baja' as const,
    tip: { titulo: x.t, filas: [{ etiqueta: 'por hora', valor: h0(x.h) }, { etiqueta: 'en el mes', valor: mpesos(x.v) }, { etiqueta: 'de las ventas', valor: pct(k.ingresos ? x.v / k.ingresos : null) }] },
  }))
  const eq = equilibrioDelMes(k)
  const pend = cs.find((x) => x.id === 'sin_asignar')!.v
  const subs = (gr: GrupoEconomico[]) => k.grupos.filter((x) => gr.includes(x.grupo)).sort((a, b) => b.importe - a.importe)
  const NAT: Record<string, string> = { real: 'real', estimado: 'estimado', provisionado: 'provisionado', pendiente: 'pendiente' }
  return (
    <div style={{ display: 'grid', gap: 10 }}>
      <Cascada pregunta={`¿Cómo se reparte cada peso del precio de una hora en ${mesLargo(k.mes)}?`}
        subtitulo={<>Base: {horasTxt(h)} de turnos (horas prestadas). El costo sin grupo asignado ({mpesos(pend)}) cuenta en el total y se muestra aparte hasta clasificarlo.{k.nat !== 'real' ? ' Mes estimado.' : ''}</>}
        fmt={pesos0} pasos={pasos} tabla={{ columnas: ['Concepto', '$/h'], filas: pasos.map((p) => [p.etiqueta, h0(p.valor.v)]) }} />
      <TablaScroll>
        <table className="table" style={{ fontSize: 12 }}>
          <thead><tr><th>Concepto</th><th style={R}>{mesCorto(k.mes)}</th><th style={R}>$/h</th><th style={R}>% ventas</th><th style={R}>Acumulado del período</th><th style={R}>$/h acumulado</th>{conGrupos.map((x) => <th key={x.costo.mes} style={R}>$/h {mesCorto(x.costo.mes)}</th>)}</tr></thead>
          <tbody>{cs.map((x, i) => {
            const ab = abierto === x.id && x.grupos.length > 0
            const fuerte = ['precio', 'operativo', 'total', 'resultado', 'margen'].includes(x.id)
            return [
              <tr key={x.id} style={fuerte ? { fontWeight: 600 } : undefined}>
                <td>{x.grupos.length ? <Abrir onClick={() => setAbierto(ab ? null : x.id)}>{ab ? '▾ ' : '▸ '}{x.t}</Abrir> : x.t}</td>
                {x.id === 'margen' ? <><td style={R}>{pct(k.ingresos ? x.v / k.ingresos : null)}</td><td /><td /><td style={R}>{pct(acumV(0) ? acumV(i) / acumV(0) : null)}</td><td />{acum.map((a, j) => <td key={j} style={R}>{pct(a[0].v ? a[i].v / a[0].v : null)}</td>)}</>
                  : <><td style={R}>{mpesos(x.v)}</td><td style={R}>{h0(x.h)}</td><td style={R}>{pct(k.ingresos ? x.v / k.ingresos : null)}</td><td style={R}>{mpesos(acumV(i))}</td><td style={R}>{acumH ? pesos0(acumV(i) / acumH) : '—'}</td>{acum.map((a, j) => <td key={j} style={R}>{h0(a[i].h)}</td>)}</>}
              </tr>,
              ...(ab ? subs(x.grupos).map((s) => <tr key={x.id + s.sub} style={{ color: C.tenue }}><td style={{ paddingLeft: 22 }}>{s.sub} <span title={s.fuente}>· {NAT[s.nat]}</span></td><td style={R}>{mpesos(s.importe)}</td><td style={R}>{h ? pesos0(s.importe / h) : '—'}</td><td style={R}>{pct(k.ingresos ? s.importe / k.ingresos : null)}</td><td colSpan={2 + conGrupos.length} style={{ fontSize: 11 }}>{s.fuente}</td></tr>) : []),
            ]
          })}</tbody>
        </table>
      </TablaScroll>
      {sinAbrir.length > 0 && <Nota>Sin apertura por grupo (meses estimados, sin costos por persona): {sinAbrir.join(', ')}. El acumulado incluye sólo los meses abiertos.</Nota>}
      <b>Qué cobrar y cuántas horas hacen falta ({mesLargo(k.mes)})</b>
      <TablaScroll>
        <table className="table" style={{ fontSize: 12 }}>
          <tbody>
            <tr><td>Costo variable por hora (sueldo, cargas y extras de quien presta la hora)</td><td style={R}>{pesos0(eq.variableHora)}</td></tr>
            <tr><td>Impuestos sobre las ventas (IIBB y DReI)</td><td style={R}>{pct(eq.tasaFiscal)}</td></tr>
            <tr><td>Estructura del mes: semivariable (supervisión, vehículos, seguros) + fija (administración, sin asignar, horas no trabajadas)</td><td style={R}>{mpesos(eq.semivariable)} + {mpesos(eq.fijo)}</td></tr>
            <tr><td>Costo incremental de una hora nueva (variable + impuestos; sin escalones de supervisión)</td><td style={R}>{pesos0(eq.incrementalHora)}</td></tr>
            <tr><td>Costo habitual por hora (sin extraordinarios)</td><td style={R}>{h0(eq.habitualHora)}</td></tr>
            <tr style={{ fontWeight: 600 }}><td>Precio de equilibrio con las horas del mes</td><td style={R}>{h0(eq.equilibrio)}</td></tr>
            <tr style={{ fontWeight: 600 }}><td>Horas de equilibrio al precio actual ({pesos0(eq.precio)})</td><td style={R}>{eq.horasEquilibrio == null ? 'el precio no cubre el costo variable' : horasTxt(eq.horasEquilibrio)}</td></tr>
            <tr><td>Precio para un margen de <b>{margenObj} %</b> <label style={{ fontSize: 13, opacity: 0.85 }}>(cambiar: <input type="number" value={margenObj} min={0} max={60} step={1} onChange={(ev) => setMargenObj(Number(ev.target.value) || 0)} style={{ width: 64 }} aria-label="Margen objetivo en %" /> %)</label></td><td style={R}>{h0(eq.precioObjetivo(margenObj / 100))}</td></tr>
          </tbody>
        </table>
      </TablaScroll>
      <Nota>Precios sin IVA. Las horas de turno son la base; las horas liquidadas y facturadas se contrastan en «Horas». Para simular contrataciones, licitaciones, paritarias o cambios de estructura, usar el Simulador: nunca modifica los datos reales.</Nota>
    </div>
  )
}

// ---------------------------------------------------------------- 4. Margen por cliente
function Margen({ g, ir, flujo, datos, valuar, setValuar, repartir, setRepartir, onCambio }: { g: G; ir?: (d: Destino) => void; flujo: MesFlujo[]; datos: Datos; valuar: boolean; setValuar: (b: boolean) => void; repartir: boolean; setRepartir: (b: boolean) => void; onCambio: () => void }) {
  const meses = g.calculos.map((c) => c.costo.mes)
  const [m, setMes] = usarMes(meses, [...g.calculos].reverse().find((c) => c.costo.nat === 'real')?.costo.mes)
  const c = g.calculos.find((x) => x.costo.mes === m)
  const [foco, setFoco] = useState<FocoAuditoria | null>(null)
  const [cliSel, setCliSel] = useState(EMPRESA)
  if (!c) return <Tarjeta><Nota>Sin meses cerrados con horas en el período.</Nota></Tarjeta>
  const k = c.costo
  const aud = foco ? auditoria(g, c, flujo) : null
  const filas: FilaH[] = c.clientes.filter((x) => x.margenHora != null).sort((a, b) => b.margenHora! - a.margenHora!).map((x) => ({
    etiqueta: x.cliente, color: x.margenHora! < 0 ? C.rojo : C.azul, valor: { v: x.margenHora!, nat: x.nat, fuente: k.fuente },
    tip: { titulo: x.cliente, filas: [{ etiqueta: 'precio por hora', valor: h0(x.precioHora) }, { etiqueta: 'costo por hora', valor: h0(x.costoHora), nat: x.nat }, { etiqueta: 'margen por hora', valor: h0(x.margenHora) }, { etiqueta: 'margen del mes', valor: mpesos(x.margen) }] },
  }))
  const t = c.clientes.reduce((a, x) => ({ h: a.h + x.horas, i: a.i + x.ingresos, d: a.d + x.directo, ind: a.ind + x.indirecto, c: a.c + x.costo, m: a.m + x.margen }), { h: 0, i: 0, d: 0, ind: 0, c: 0, m: 0 })
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <Tarjeta>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
          <SelMes meses={meses} mes={m} setMes={setMes} />
          <Sello nat={k.nat} titulo={k.fuente} />
          <span style={{ fontSize: 12, opacity: 0.8 }}>Cargas {pct(k.tasaCargas, 2)} <Sello nat={k.tasaCargasNat} titulo={k.tasaCargasNat === 'real' ? 'F.931 del mes ÷ sueldos de recibo' : 'sin F.931 real del mes'} /></span>
          <label style={{ fontSize: 12, display: 'flex', gap: 4, alignItems: 'center' }}><input type="checkbox" checked={valuar} onChange={(e) => setValuar(e.target.checked)} /> Valuar horas de personas sin liquidación ({num(k.horasSinCosto)} h)</label>
          <label style={{ fontSize: 12, display: 'flex', gap: 4, alignItems: 'center' }} title="Quien cobra el mes completo con pocas horas de turno: el exceso sobre 1,3 × la mediana por hora pasa a indirecto"><input type="checkbox" checked={repartir} onChange={(e) => setRepartir(e.target.checked)} /> Repartir entre todos el sueldo de horas no trabajadas ({k.noTrabajadas.n} vigiladores, {mpesos(k.noTrabajadas.exceso)})</label>
        </div>
        {k.nat === 'estimado' && <Nota>Este mes no tiene sueldos por persona importados: el costo es {k.fuente}.</Nota>}
        {k.faltan.length > 0 && <Nota>Sin dato en el mes (cuentan 0): {k.faltan.map((r) => RUBROS.find((x) => x.k === r)?.t).join(', ')}.</Nota>}
        <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(440px, 1fr))', alignItems: 'start' }}>
          <BarrasH pregunta={`¿Cuánto se le gana a cada cliente por hora en ${mesLargo(m)}?`} subtitulo="Margen por hora = (ingresos − costo directo − costo indirecto) ÷ horas prestadas. Elegí un cliente en la composición de al lado." filas={filas} fmt={pesos0} anchoEtiqueta={260}
            tabla={{ columnas: ['Cliente', 'Margen por hora'], filas: filas.map((f) => [f.etiqueta, pesos0(f.valor.v!)]) }} />
          <ComposicionPrecio c={c} cliente={cliSel} setCliente={setCliSel} datos={{ costos: datos.costos, nombres: datos.nombresConciliacion ?? {} }} ir={ir} />
        </div>
        <b style={{ fontSize: 14 }}>Precio, costo y resultado por hora de cada cliente · {mesLargo(m)}</b>
        <TablaScroll>
          <table className="table" style={{ fontSize: 13, borderCollapse: 'separate', borderSpacing: '0 2px' }}>
            <thead><tr style={{ verticalAlign: 'bottom' }}>
              <th style={{ minWidth: 220, padding: '6px 10px' }}>Cliente</th><th style={{ ...R, padding: '6px 10px' }}>Horas del mes</th>
              <th style={{ ...R, padding: '6px 10px' }}>Precio del mes<br /><span style={{ fontWeight: 400, fontSize: 11 }}>$ por hora, sin IVA</span></th>
              <th style={{ ...R, padding: '6px 10px' }}>Costo de la hora<br /><span style={{ fontWeight: 400, fontSize: 11 }}>$ por hora</span></th>
              <th style={{ ...R, padding: '6px 10px' }}>Gana o pierde<br /><span style={{ fontWeight: 400, fontSize: 11 }}>$ por hora</span></th>
              <th style={{ ...R, padding: '6px 10px' }}>Resultado del mes</th><th style={{ ...R, padding: '6px 10px' }}>Margen</th>
              <th style={{ padding: '6px 10px', minWidth: 210 }}>Aumento acordado<br /><span style={{ fontWeight: 400, fontSize: 11 }}>tarifa cargada para los meses siguientes</span></th>
            </tr></thead>
            <tbody>
              {c.clientes.filter((x) => x.horas > 0 || x.ingresos).map((x) => {
                const au = aumentoAcordado(datos.tarifas ?? [], x.cliente, m)
                const pad = { padding: '7px 10px' }
                return (
                  <tr key={x.cliente} style={{ background: C.fondo2 }}>
                    <td style={pad}><Abrir onClick={() => setCliSel(x.cliente)}>{x.cliente}</Abrir></td>
                    <td style={{ ...R, ...pad }}>{num(x.horas)}</td>
                    <td style={{ ...R, ...pad }}>{h0(x.precioHora)}{x.aFacturar ? <div style={{ fontSize: 11, opacity: 0.75 }}>incluye {mpesos(x.aFacturar)} sin facturar <Sello nat="estimado" /></div> : null}</td>
                    <td style={{ ...R, ...pad }}>{h0(x.costoHora)}</td>
                    <td style={{ ...R, ...pad, color: (x.margenHora ?? 0) < 0 ? C.rojo : C.aqua, fontWeight: 700 }}>{h0(x.margenHora)}</td>
                    <td style={{ ...R, ...pad, color: x.margen < 0 ? C.rojo : undefined }}>{mpesos(x.margen)}</td>
                    <td style={{ ...R, ...pad }}>{pct(x.margenPct)}</td>
                    <td style={{ ...pad, fontSize: 12 }}>{au.proximo
                      ? <><b>{au.proximo.variacion != null ? `${au.proximo.variacion > 0 ? '+' : ''}${pct(au.proximo.variacion)}` : 'nueva tarifa'}</b> desde {mesLargo(au.proximo.desde)}<div style={{ opacity: 0.75 }}>{au.concepto === 'abono' ? `abono ${mpesos(au.proximo.precio)} por mes` : `${pesos0(au.proximo.precio)} por hora`}{x.costoHora != null && au.concepto === 'hora' ? ` · gana ${pesos0(au.proximo.precio - x.costoHora)}/h con el costo de este mes` : ''}</div></>
                      : <span style={{ opacity: 0.7 }}>{au.concepto ? `sin aumento cargado (${au.concepto === 'abono' ? 'abono' : 'tarifa'} vigente${au.vigente != null ? ` ${au.concepto === 'abono' ? mpesos(au.vigente) : pesos0(au.vigente) + '/h'}` : ''})` : 'sin tarifa cargada'}</span>}</td>
                  </tr>)
              })}
              <tr style={{ fontWeight: 700 }}><td style={{ padding: '7px 10px' }}>Total empresa</td><td style={{ ...R, padding: '7px 10px' }}>{num(t.h)}</td><td style={{ ...R, padding: '7px 10px' }}>{t.h ? pesos0(t.i / t.h) : '—'}</td>
                <td style={{ ...R, padding: '7px 10px' }}><Abrir onClick={() => setFoco('total')}>{t.h ? pesos0(t.c / t.h) : '—'}</Abrir></td><td style={{ ...R, padding: '7px 10px', color: t.m < 0 ? C.rojo : C.aqua }}>{t.h ? pesos0(t.m / t.h) : '—'}</td>
                <td style={{ ...R, padding: '7px 10px' }}>{mpesos(t.m)}</td><td style={{ ...R, padding: '7px 10px' }}>{pct(t.i ? t.m / t.i : null)}</td><td /></tr>
            </tbody>
          </table>
        </TablaScroll>
        <Nota>Precio del mes = ingresos del mes (facturado + ajustes + lo que falta facturar a la tarifa vigente) ÷ horas. Costo de la hora = costo directo e indirecto repartido a ese cliente ÷ sus horas. El aumento acordado sale sólo de las tarifas cargadas en Facturación con vigencia posterior al mes: si un aumento está acordado pero no cargado, no aparece.</Nota>
        <details>
          <summary style={{ cursor: 'pointer', fontSize: 13 }}>Ver el detalle de ingresos y costos (facturado, ajustes, a facturar, directo e indirecto por hora)</summary>
        <TablaScroll>
          <table className="table" style={{ fontSize: 12 }}>
            <thead><tr><th>Cliente</th><th style={R}>Horas</th><th style={R}>Facturado</th><th style={R}>Ajuste</th><th style={R}>A facturar (est.)</th><th style={R}>Precio/h</th><th style={R}>Directo/h</th><th style={R}>Indirecto/h</th><th style={R}>Costo/h</th><th style={R}>Margen/h</th><th style={R}>Margen</th><th style={R}>%</th></tr></thead>
            <tbody>
              {c.clientes.map((x) => (
                <tr key={x.cliente}><td><Abrir onClick={() => setCliSel(x.cliente)}>{x.cliente}</Abrir></td><td style={R}>{num(x.horas)}</td><td style={R}>{mpesos(x.facturado)}</td><td style={R}>{x.ajuste ? mpesos(x.ajuste) : '—'}</td><td style={R}>{x.aFacturar ? <>{mpesos(x.aFacturar)} <Sello nat="estimado" /></> : '—'}</td>
                  <td style={R}>{h0(x.precioHora)}</td><td style={R}>{x.horas ? pesos0(x.directo / x.horas) : '—'}</td><td style={R}>{x.horas ? pesos0(x.indirecto / x.horas) : '—'}</td>
                  <td style={R}>{h0(x.costoHora)}</td><td style={{ ...R, color: (x.margenHora ?? 0) < 0 ? C.rojo : undefined }}><b>{h0(x.margenHora)}</b></td>
                  <td style={{ ...R, color: x.margen < 0 ? C.rojo : undefined }}>{mpesos(x.margen)}</td><td style={R}>{pct(x.margenPct)}</td></tr>))}
              <tr style={{ fontWeight: 600 }}><td>Total</td><td style={R}>{num(t.h)}</td><td style={R}>{mpesos(c.clientes.reduce((a, x) => a + x.facturado, 0))}</td><td style={R}>{mpesos(c.clientes.reduce((a, x) => a + x.ajuste, 0))}</td><td style={R}>{mpesos(c.clientes.reduce((a, x) => a + x.aFacturar, 0))}</td>
                <td style={R}>{t.h ? pesos0(t.i / t.h) : '—'}</td><td style={R}><Abrir onClick={() => setFoco('directo')}>{t.h ? pesos0(t.d / t.h) : '—'}</Abrir></td><td style={R}><Abrir onClick={() => setFoco('indirecto')}>{t.h ? pesos0(t.ind / t.h) : '—'}</Abrir></td><td style={R}><Abrir onClick={() => setFoco('total')}>{t.h ? pesos0(t.c / t.h) : '—'}</Abrir></td>
                <td style={R}>{t.h ? pesos0(t.m / t.h) : '—'}</td><td style={R}>{mpesos(t.m)}</td><td style={R}>{pct(t.i ? t.m / t.i : null)}</td></tr>
            </tbody>
          </table>
        </TablaScroll>
        </details>
        {aud && foco && <AuditoriaCosto a={aud} foco={foco} onCerrar={() => setFoco(null)} />}
        <Nota>Tocá el directo, el indirecto o el costo por hora del total para ver de qué se compone. Directo = sueldo de recibo + cargas + extras de cada vigilador, repartido por sus horas en cada cliente. Indirecto = supervisión, administración, estructura, aguinaldo, otros haberes y gastos de supervisores, por horas; DReI e IIBB, por lo facturado.</Nota>
      </Tarjeta>
      <Ajustes datos={datos} mes={m} onCambio={onCambio} />
    </div>
  )
}

function Ajustes({ datos, mes, onCambio }: { datos: Datos; mes: string; onCambio: () => void }) {
  const [f, setF] = useState({ cliente_id: '', importe: '', motivo: '' })
  const [msg, setMsg] = useState<string | null>(null)
  const del = datos.ajustes.filter((a) => a.mes === mes)
  const guardar = async () => {
    setMsg(null)
    const importe = Number(f.importe.replace(/\./g, '').replace(',', '.'))
    if (!f.cliente_id || !Number.isFinite(importe) || !importe || !f.motivo.trim()) { setMsg('Completá cliente, importe neto y motivo.'); return }
    try { await api('gerente', { method: 'POST', body: JSON.stringify({ accion: 'ajuste', mes, cliente_id: f.cliente_id, importe_c: Math.round(importe * 100), motivo: f.motivo }) }); setF({ cliente_id: '', importe: '', motivo: '' }); onCambio() }
    catch (e: any) { setMsg(e.message) }
  }
  const borrar = async (id: string) => { if (!confirm('¿Borrar el ajuste?')) return; try { await api('gerente', { method: 'POST', body: JSON.stringify({ accion: 'ajuste_borrar', id }) }); onCambio() } catch (e: any) { setMsg(e.message) } }
  return (
    <Tarjeta>
      <b>Ingreso devengado sin facturar ({mesLargo(mes)})</b>
      <Nota>Horas hechas a precio pactado que se facturaron de menos (o todavía no se facturaron). Suman al ingreso del cliente para el margen, en la columna «Ajuste». Importe neto, sin IVA.</Nota>
      {del.length > 0 && <table className="table" style={{ fontSize: 12 }}><tbody>{del.map((a) => <tr key={a.id}><td>{a.cliente}</td><td style={R}>{mpesos(a.importe_c)}</td><td>{a.motivo}</td><td><button className="btn" style={{ fontSize: 11 }} onClick={() => borrar(a.id)}>Borrar</button></td></tr>)}</tbody></table>}
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', fontSize: 13 }}>
        <select value={f.cliente_id} onChange={(e) => setF({ ...f, cliente_id: e.target.value })}><option value="">Cliente…</option>{[...datos.clientes].sort((a, b) => a.nombre.localeCompare(b.nombre)).map((x) => <option key={x.id} value={x.id}>{x.nombre}</option>)}</select>
        <input placeholder="Importe neto $" value={f.importe} onChange={(e) => setF({ ...f, importe: e.target.value })} style={{ width: 130 }} />
        <input placeholder="Motivo (p. ej. horas × precio pactado − facturado)" value={f.motivo} onChange={(e) => setF({ ...f, motivo: e.target.value })} style={{ minWidth: 260 }} />
        <button className="btn btn-primary" onClick={guardar}>Guardar ajuste</button>
      </div>
      {msg && <Nota>{msg}</Nota>}
    </Tarjeta>
  )
}

// ---------------------------------------------------------------- 5. Esquema de gastos
function Gastos({ g, flujo }: { g: G; flujo: MesFlujo[] }) {
  const meses = g.calculos.map((c) => c.costo.mes)
  const [m, setMes] = usarMes(meses, [...g.calculos].reverse().find((c) => c.costo.nat === 'real')?.costo.mes)
  const c = g.calculos.find((x) => x.costo.mes === m)
  const [foco, setFoco] = useState<FocoAuditoria | null>(null)
  if (!c) return <Tarjeta><Nota>Sin meses cerrados en el período.</Nota></Tarjeta>
  const k = c.costo
  const aud = foco ? auditoria(g, c, flujo) : null
  const lineas = (x: CalculoMes) => ({ precio: x.costo.horas ? x.costo.ingresos / x.costo.horas : null, costo: x.costo.horas ? x.costo.costo / x.costo.horas : null })
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <Tarjeta>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}><SelMes meses={meses} mes={m} setMes={setMes} /><Sello nat={k.nat} titulo={k.fuente} /></div>
        <b>¿Cuánto cuesta cada cosa en {mesLargo(m)}?</b>
        <TablaScroll>
          <table className="table" style={{ fontSize: 12 }}>
            <thead><tr><th>Rubro</th><th style={R}>Importe</th><th style={R}>% de lo facturado</th><th style={R}>Por hora</th><th>Reparto</th></tr></thead>
            <tbody>
              {RUBROS.map((r) => <tr key={r.k}><td>{r.t}{k.faltan.includes(r.k) ? <> <Sello nat="falta" /></> : null}</td><td style={R}>{mpesos(k.rubros[r.k])}</td><td style={R}>{pct(k.ingresos ? k.rubros[r.k] / k.ingresos : null)}</td><td style={R}>{k.horas ? pesos0(k.rubros[r.k] / k.horas) : '—'}</td><td style={{ fontSize: 11, opacity: 0.7 }}>{r.reparto === 'persona' ? 'directo, por persona' : r.reparto === 'horas' ? 'indirecto, por horas' : 'por lo facturado'}</td></tr>)}
              <tr><td>Costo directo</td><td style={R}><Abrir onClick={() => setFoco('directo')}>{mpesos(RUBROS.filter((r) => r.directo).reduce((a, r) => a + k.rubros[r.k], 0))}</Abrir></td><td /><td style={R}>{k.horas ? pesos0(RUBROS.filter((r) => r.directo).reduce((a, r) => a + k.rubros[r.k], 0) / k.horas) : '—'}</td><td /></tr>
              <tr><td>Costo indirecto</td><td style={R}><Abrir onClick={() => setFoco('indirecto')}>{mpesos(RUBROS.filter((r) => !r.directo).reduce((a, r) => a + k.rubros[r.k], 0))}</Abrir></td><td /><td style={R}>{k.horas ? pesos0(RUBROS.filter((r) => !r.directo).reduce((a, r) => a + k.rubros[r.k], 0) / k.horas) : '—'}</td><td /></tr>
              <tr style={{ fontWeight: 600 }}><td>Costo total</td><td style={R}><Abrir onClick={() => setFoco('total')}>{mpesos(k.costo)}</Abrir></td><td style={R}>{pct(k.ingresos ? k.costo / k.ingresos : null)}</td><td style={R}>{k.horas ? pesos0(k.costo / k.horas) : '—'}</td><td /></tr>
              <tr><td>Ingresos</td><td style={R}>{mpesos(k.ingresos)}</td><td style={R}>100 %</td><td style={R}>{k.horas ? pesos0(k.ingresos / k.horas) : '—'}</td><td /></tr>
              <tr style={{ fontWeight: 600 }}><td>Resultado</td><td style={{ ...R, color: k.ingresos - k.costo < 0 ? C.rojo : undefined }}>{mpesos(k.ingresos - k.costo)}</td><td style={R}>{pct(k.ingresos ? (k.ingresos - k.costo) / k.ingresos : null)}</td><td style={R}>{k.horas ? pesos0((k.ingresos - k.costo) / k.horas) : '—'}</td><td /></tr>
            </tbody>
          </table>
        </TablaScroll>
        {aud && foco && <AuditoriaCosto a={aud} foco={foco} onCerrar={() => setFoco(null)} />}
        <Correccion k={k} />
        {k.estructuraDetalle.length > 0 && <Nota>Estructura del mes en los extractos: {k.estructuraDetalle.map((d) => `${d.categoria.toLowerCase()} ${mpesos(d.total)}`).join(' · ')}.</Nota>}
      </Tarjeta>
      <Tarjeta>
        <Lineas pregunta="¿Precio por hora contra costo por hora, mes a mes?" x={g.calculos.map((x) => mesCorto(x.costo.mes))} fmt={pesos0}
          subtitulo="Con las horas prestadas de los turnos. Línea cortada = mes estimado."
          series={[{ nombre: 'Precio por hora', color: C.azul, valores: g.calculos.map((x) => { const l = lineas(x); return l.precio == null ? null : { v: l.precio, nat: 'real', fuente: 'ingresos ÷ horas' } }) },
            { nombre: 'Costo por hora', color: C.naranja, valores: g.calculos.map((x) => { const l = lineas(x); return l.costo == null ? null : { v: l.costo, nat: x.costo.nat, fuente: x.costo.fuente } }) }]}
          tabla={{ columnas: ['Mes', 'Horas', 'Precio/h', 'Costo/h', 'Margen/h'], filas: g.calculos.map((x) => { const l = lineas(x); return [mesLargo(x.costo.mes), num(x.costo.horas), h0(l.precio), h0(l.costo), l.precio != null && l.costo != null ? pesos0(l.precio - l.costo) : '—'] }) }} />
      </Tarjeta>
    </div>
  )
}

// ---------------------------------------------------------------- Eventuales (un costo, una vez)
function Eventuales({ g, datos, onCambio }: { g: G; datos: Datos; onCambio: () => void }) {
  const [msg, setMsg] = useState<string | null>(null)
  const meses = g.calculos.filter((c) => c.costo.eventuales.length || c.costo.noTrabajadas.n || (datos.pagosLaborales ?? []).some((p) => p.mesPago === c.costo.mes)).map((c) => c.costo.mes)
  const [m, setMes] = usarMes(meses)
  const c = g.calculos.find((x) => x.costo.mes === m)
  const personas = (datos.eventualesPersonas ?? []).filter((p) => p.mes === m)
  const nombre = (uid: string | null) => personas.find((p) => p.usuario_id === uid)?.nombre ?? (uid ? datos.nombresConciliacion?.[uid] ?? '(persona)' : '(sin identificar)')
  const confirmar = async (movId: string, detalleOriginal: string, periodo: string, parcial: boolean) => {
    setMsg(null)
    try {
      await api('confirmar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: movId, categoria: CAT_EVENTUALES, detalle: detalleEventual(periodo, detalleOriginal, parcial), tratamiento: 'operativo', motivo: `Pago a eventual del período ${periodo.slice(0, 7)}${parcial ? ' (parcial)' : ''}` }) })
      onCambio()
    } catch (e: any) { setMsg(e.message) }
  }
  const quitar = async (movId: string, detalle: string) => {
    setMsg(null)
    try {
      await api('confirmar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: movId, categoria: 'PROVEEDORES', detalle: leerDetalleEventual(detalle)?.nombre ?? detalle, tratamiento: 'operativo', motivo: 'No es pago a eventual' }) })
      onCambio()
    } catch (e: any) { setMsg(e.message) }
  }
  if (!c) return <Tarjeta><Nota>No hay personas con turnos fuera de la liquidación en el período.</Nota></Tarjeta>
  const k = c.costo
  const conf = (datos.eventuales ?? []).filter((p) => p.periodo === m)
  const cand = (datos.candidatosEventuales ?? []).filter((x) => x.periodo === m && !conf.some((p) => p.id === x.movimiento_id))
  return (
    <Tarjeta>
      <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}><SelMes meses={meses} mes={m} setMes={setMes} /></div>
      <b>Eventuales de {mesLargo(m)}: cada costo se cuenta una vez</b>
      <Nota>Personas con turnos que no figuran en la liquidación del mes. Si hay un pago confirmado, reemplaza al estimado de sus horas; si es parcial, sólo se estima lo que falta; sin pago, queda el estimado (costo directo medio × horas). El pago sale de proveedores y estructura y pasa al costo laboral directo del período trabajado.</Nota>
      <TablaScroll>
        <table className="table" style={{ fontSize: 12 }}>
          <thead><tr><th>Persona</th><th style={R}>Horas</th><th style={R}>Estimado</th><th style={R}>Pagado (confirmado)</th><th style={R}>Costo usado</th><th style={R}>Diferencia vs estimado</th><th style={R}>Pagado por hora</th><th>Estado</th></tr></thead>
          <tbody>
            {k.eventuales.map((x, i) => (
              <tr key={(x.usuario_id ?? 'x') + i}><td>{nombre(x.usuario_id)}</td><td style={R}>{num(x.horas)}</td><td style={R}>{mpesos(x.estimado)}</td><td style={R}>{x.pagado ? mpesos(x.pagado) : '—'}</td>
                <td style={R}><b>{mpesos(x.costo)}</b></td><td style={{ ...R, color: x.costo - x.estimado > 0 ? C.rojo : undefined }}>{x.estimado ? mpesos(x.costo - x.estimado) : '—'}</td>
                <td style={R}>{x.pagado && x.horas ? pesos0(x.pagado / x.horas) : '—'}</td>
                <td>{x.estado === 'pagado' ? <Sello nat="real" titulo="pago confirmado" /> : x.estado === 'parcial' ? <><Sello nat="real" /> + <Sello nat="estimado" titulo="se estima lo que falta" /></> : x.estado === 'pago_sin_turnos' ? <span style={{ color: C.rojo }}>pago sin turnos en el período: revisar</span> : <Sello nat="estimado" />}</td></tr>))}
            <tr style={{ fontWeight: 600 }}><td>Total</td><td style={R}>{num(k.eventuales.reduce((a, x) => a + x.horas, 0))}</td><td style={R}>{mpesos(k.eventuales.reduce((a, x) => a + x.estimado, 0))}</td><td style={R}>{mpesos(k.eventuales.reduce((a, x) => a + x.pagado, 0))}</td><td style={R}>{mpesos(k.eventuales.reduce((a, x) => a + x.costo, 0))}</td><td style={R}>{mpesos(k.eventuales.reduce((a, x) => a + x.costo - x.estimado, 0))}</td><td /><td /></tr>
          </tbody>
        </table>
      </TablaScroll>
      {conf.length > 0 && <>
        <b style={{ fontSize: 13 }}>Pagos confirmados del período</b>
        <table className="table" style={{ fontSize: 12 }}><tbody>{conf.map((p) => <tr key={p.id}><td>{p.fecha.split('-').reverse().join('/')}</td><td>{p.detalle}</td><td style={R}>{mpesos(p.importe_c)}</td><td>{p.usuario_id ? '' : <span style={{ color: C.rojo }}>no coincide con un eventual del período</span>}</td><td><button className="btn" style={{ fontSize: 11 }} onClick={() => quitar(p.id, p.detalle)}>No es de un eventual</button></td></tr>)}</tbody></table>
      </>}
      {cand.length > 0 && <>
        <b style={{ fontSize: 13 }}>Pagos a confirmar (proveedores con el nombre de un eventual del período)</b>
        <Nota>Mientras no se confirmen, el pago se resta de la estructura y se mantiene el estimado: el costo cuenta una vez, como estimado.</Nota>
        <table className="table" style={{ fontSize: 12 }}><tbody>{cand.map((x) => <tr key={x.movimiento_id + x.usuario_id}><td>{x.fecha.split('-').reverse().join('/')}</td><td>{x.detalle}</td><td>{nombre(x.usuario_id)}</td><td style={R}>{mpesos(x.importe_c)}</td>
          <td><button className="btn btn-primary" style={{ fontSize: 11 }} onClick={() => confirmar(x.movimiento_id, x.detalle, x.periodo, false)}>Pago completo de {mesCorto(x.periodo)}</button> <button className="btn" style={{ fontSize: 11 }} onClick={() => confirmar(x.movimiento_id, x.detalle, x.periodo, true)}>Pago parcial</button></td></tr>)}</tbody></table>
      </>}
      <PagosAPersonal pagos={(datos.pagosLaborales ?? []).filter((p) => p.mesPago === m)} nombre={nombre} />
      {k.noTrabajadas.n > 0 && <>
        <b style={{ fontSize: 13 }}>Vigiladores que cobran el mes con pocas horas de turno</b>
        <Nota>Costo laboral (neto + extras + cargas) frente a sus horas de turnos. Mediana del mes {pesos0(k.noTrabajadas.mediana)}/h; umbral 1,3 × = {pesos0(k.noTrabajadas.umbralHora)}/h. Puede ser licencia, vacaciones, ausencia paga o turnos que faltan cargar: mientras tanto el exceso {k.noTrabajadas.aplicado ? 'se reparte entre todos los clientes' : 'lo cargan sus clientes'}.</Nota>
        <table className="table" style={{ fontSize: 12 }}><thead><tr><th>Persona</th><th style={R}>Horas de turnos</th><th style={R}>Costo por hora</th><th style={R}>Exceso sobre el umbral</th><th>Clientes</th></tr></thead>
          <tbody>{k.noTrabajadas.personas.map((x) => <tr key={x.usuario_id}><td>{nombre(x.usuario_id)}</td><td style={R}>{num(x.horas)}</td><td style={R}>{pesos0(x.costoHora)}</td><td style={R}>{mpesos(x.exceso)}</td>
            <td>{k.personasVig.find((p) => p.usuario_id === x.usuario_id)?.clientes.map((c) => `${c.cliente} ${Math.round(c.horas)} h`).join(' · ')}</td></tr>)}</tbody></table>
      </>}
      {k.recibosFuera.n > 0 && <Nota>Recibos del estudio fuera de la planilla de sueldos: {k.recibosFuera.n} por {mpesos(k.recibosFuera.neto)} de neto ({(datos.recibosFuera ?? []).filter((r) => r.mes === m).map((r) => `${nombre(r.usuario_id)}${r.horas ? ` (${Math.round(r.horas)} h)` : ''}`).join(', ')}). Costo laboral pendiente de determinar.</Nota>}
      {msg && <Nota>{msg}</Nota>}
    </Tarjeta>
  )
}

function PagosAPersonal({ pagos, nombre }: { pagos: PagoLaboral[]; nombre: (uid: string | null) => string }) {
  if (!pagos.length) return null
  const T: Record<PagoLaboral['tipo'], string> = { liquidado: 'Ya en la liquidación: no suma', eventual: 'Eventual: reemplaza/estima sus horas', sin_costo_laboral: 'Sin costo laboral en el período: queda como costo, revisar' }
  const orden = [...pagos].sort((a, b) => a.tipo.localeCompare(b.tipo) || nombre(a.usuario_id).localeCompare(nombre(b.usuario_id)) || a.fecha.localeCompare(b.fecha))
  return <>
    <b style={{ fontSize: 13 }}>Transferencias del mes a personas del padrón (ambos bancos)</b>
    <Nota>Se identifican por CUIL o por nombre, en cualquier categoría (proveedores, honorarios, servicios, bandeja…). Los sueldos, extras, adelantos y reintegros de alguien liquidado ya están en la liquidación y no se suman a la estructura. Se imputan al mes anterior si se pagan hasta el día 15 y esa persona estaba liquidada o trabajó como eventual en ese mes.</Nota>
    <TablaScroll>
      <table className="table" style={{ fontSize: 12 }}>
        <thead><tr><th>Fecha</th><th>Persona</th><th>Categoría</th><th style={R}>Importe</th><th>Período</th><th>Identificado por</th><th>Tratamiento</th></tr></thead>
        <tbody>{orden.map((p) => <tr key={p.id}><td>{p.fecha.split('-').reverse().join('/')}</td><td>{nombre(p.usuario_id)}</td><td>{p.bandeja ? 'bandeja' : p.categoria}</td><td style={R}>{mpesos(p.importe_c)}</td><td>{mesCorto(p.periodo)}</td><td>{p.por === 'cuil' ? 'CUIL' : 'nombre'}</td>
          <td style={{ color: p.tipo === 'sin_costo_laboral' ? C.rojo : undefined }}>{T[p.tipo]}</td></tr>)}</tbody>
      </table>
    </TablaScroll>
  </>
}

/** Auditoría de un mes contra el mes anterior calculado (mismas cifras del tablero). */
function auditoria(g: G, c: CalculoMes, flujo: MesFlujo[]) {
  const i = g.calculos.indexOf(c)
  return auditoriaCosto(c, i > 0 ? g.calculos[i - 1] : null, flujo.find((f) => f.mes === c.costo.mes) ?? null)
}
/** Importe que abre la auditoría. */
function Abrir({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return <button type="button" onClick={onClick} title="Ver de qué se compone" style={{ background: 'none', border: 0, padding: 0, color: 'inherit', font: 'inherit', textDecoration: 'underline dotted', cursor: 'pointer' }}>{children}</button>
}

/** Estructura anterior (pagos del mes) → corregida, y su efecto en el costo por hora. */
function Correccion({ k }: { k: CalculoMes['costo'] }) {
  const corregida = k.rubros.estructura
  const dif = corregida - k.estructuraAnterior
  if (!dif && !k.tarjetaPersonal && k.estructuraAnalisis == null) return null
  const costoAnt = k.costo - dif
  const pasos: [string, number][] = [['Estructura anterior (pagado en el mes según extractos)', k.estructuraAnterior], ['− Pagos a personal (ya están en sueldos y eventuales)', -k.estructuraPersonal],
    ['− Pago bancario de tarjetas con resumen importado', -k.tarjetaPagada], ['+ Consumos de tarjeta de la empresa del ciclo', k.tarjetaEmpresa], ['+ Consumos de tarjeta sin clasificar (se mantienen)', k.tarjetaBandeja],
    ['− Pagos a eventuales confirmados (pasan al costo directo)', -k.estructuraEventuales], ['− Gastos anuales pagados en el mes (quedan en la caja)', -k.anualPagado], ['+ Gastos anuales normalizados (1/12 por mes)', k.anualNormalizado]]
  return (
    <div style={{ display: 'grid', gap: 4 }}>
      <b style={{ fontSize: 13 }}>Cálculo anterior y corregido</b>
      {k.estructuraAnalisis != null && <Nota>Estructura reconstruida con los extractos del mes: {mpesos(k.estructuraAnterior)} (antes se usaba el estimado del análisis histórico, {mpesos(k.estructuraAnalisis)}; diferencia {mpesos(k.estructuraAnterior - k.estructuraAnalisis)}). Las correcciones de abajo sólo son válidas sobre los extractos.</Nota>}
      <table className="table" style={{ fontSize: 12, maxWidth: 640 }}><tbody>
        {pasos.filter(([, v]) => v).map(([t, v]) => <tr key={t}><td>{t}</td><td style={R}>{mpesos(v)}</td></tr>)}
        <tr style={{ fontWeight: 600 }}><td>Estructura corregida</td><td style={R}>{mpesos(corregida)}</td></tr>
        <tr><td>Costo total: anterior → corregido</td><td style={R}>{mpesos(costoAnt)} → {mpesos(k.costo)}</td></tr>
        {k.horas > 0 && <tr><td>Costo total por hora: anterior → corregido</td><td style={R}>{pesos0(costoAnt / k.horas)} → {pesos0(k.costo / k.horas)}</td></tr>}
        {k.horas > 0 && <tr><td>Precio de equilibrio por hora (IIBB y DReI suben con el precio): anterior → corregido</td><td style={R}>{h0(precioEquilibrio({ ...k, costo: costoAnt }))} → {h0(precioEquilibrio(k))}</td></tr>}
      </tbody></table>
      {(k.tarjetaPersonal > 0 || k.tarjetaACuenta > 0) && <Nota>Fuera del costo: consumos personales con tarjeta {mpesos(k.tarjetaPersonal)} (en Caja, por socio){k.tarjetaACuenta ? ` y percepciones a cuenta ${mpesos(k.tarjetaACuenta)}` : ''}. Los débitos de tarjeta sin resumen importado siguen por lo pagado.</Nota>}
    </div>
  )
}

// ---------------------------------------------------------------- 6. Caja
/** sinFlujo: en Caja y respaldo el gráfico del flujo operativo ya está arriba; acá sólo queda el respaldo. */
function Caja({ t, meses, g, datos, onCambio, sinFlujo }: { t: Tablero; meses: string[]; g: G; datos: Datos; onCambio: () => void; sinFlujo?: boolean }) {
  const flujo = t.flujo.filter((f) => meses.includes(f.mes))
  const socios = Array.from(new Set(g.socios.map((s) => s.socio))).sort((a, b) => (a === SIN_ASIGNAR ? 1 : b === SIN_ASIGNAR ? -1 : a.localeCompare(b)))
  const val = (mes: string, s: string) => g.socios.find((x) => x.mes === mes && x.socio === s)
  const [m, setMes] = usarMes(meses.filter((x) => datos.personales.some((p) => p.mes === x)))
  const [msg, setMsg] = useState<string | null>(null)
  const asignar = async (movimiento_id: string, socio_id: string) => {
    setMsg(null)
    try { await api('gerente', { method: 'POST', body: JSON.stringify({ accion: 'socio', movimiento_id, socio_id: socio_id || null }) }); onCambio() } catch (e: any) { setMsg(e.message) }
  }
  const idSocio = new Map(datos.socios.map((s) => [s.nombre, s.id]))
  const respaldo = t.respaldo.filter((r) => r.mes === [...t.respaldo].sort((a, b) => b.mes.localeCompare(a.mes))[0]?.mes)
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <Efectivo socios={datos.socios} />
      {sinFlujo ? (respaldo.length > 0 && <Tarjeta><Nota>Respaldo ({mesLargo(respaldo[0].mes)}): {respaldo.map((r) => `${r.concepto} ${mpesos(r.valor_c)}`).join(' · ')}. Total {mpesos(respaldo.reduce((a, r) => a + r.valor_c, 0))}.</Nota></Tarjeta>) : <Tarjeta>
        <ColumnasConLinea pregunta="¿Cuánta caja genera la operación?" nombreColumna="Flujo operativo" fmt={mpesos}
          subtitulo="Cobros − pagos operativos de los extractos. Sin inversiones, traspasos, retiros ni gastos personales. Borde punteado = mes parcial."
          puntos={flujo.map((f) => ({ etiqueta: mesCorto(f.mes), valor: f.fuente === 'sin_datos' ? null : { v: f.flujoOperativo, nat: f.fuente === 'extractos' ? 'real' : 'estimado', fuente: f.fuente }, parcial: f.fuente === 'extractos_parcial',
            tip: { titulo: mesLargo(f.mes), filas: [{ etiqueta: 'cobros', valor: mpesos(f.cobros) }, { etiqueta: 'pagos operativos', valor: mpesos(f.pagosOperativos) }, { etiqueta: 'flujo operativo', valor: mpesos(f.flujoOperativo) }] } }))}
          tabla={{ columnas: ['Mes', 'Cobros', 'Pagos operativos', 'Flujo operativo', 'Retiros de socios', 'Gastos personales'], filas: flujo.map((f) => [mesLargo(f.mes), mpesos(f.cobros), mpesos(f.pagosOperativos), mpesos(f.flujoOperativo), mpesos(f.socios), mpesos(f.personales)]) }} />
        {respaldo.length > 0 && <Nota>Respaldo ({mesLargo(respaldo[0].mes)}): {respaldo.map((r) => `${r.concepto} ${mpesos(r.valor_c)}`).join(' · ')}. Total {mpesos(respaldo.reduce((a, r) => a + r.valor_c, 0))}.</Nota>}
      </Tarjeta>}
      <Tarjeta>
        <b>Retiros y gastos personales por socio (fuera del flujo operativo)</b>
        <TablaScroll>
          <table className="table" style={{ fontSize: 12 }}>
            <thead><tr><th>Socio</th>{meses.map((x) => <th key={x} style={R}>{mesCorto(x)}</th>)}<th style={R}>Total</th></tr></thead>
            <tbody>{socios.map((s) => <tr key={s}><td>{s}</td>{meses.map((x) => { const v = val(x, s); return <td key={x} style={R} title={v ? `personales ${mpesos(v.personales)} · retiros ${mpesos(v.retiros)}` : ''}>{v ? mpesos(v.personales + v.retiros) : '—'}</td> })}
              <td style={R}><b>{mpesos(g.socios.filter((x) => x.socio === s).reduce((a, x) => a + x.personales + x.retiros, 0))}</b></td></tr>)}</tbody>
          </table>
        </TablaScroll>
        {datos.socios.length === 0 && <Nota>Todavía no hay socios cargados: todo figura como «{SIN_ASIGNAR}».</Nota>}
      </Tarjeta>
      {m && <Tarjeta>
        <SelMes meses={meses.filter((x) => datos.personales.some((p) => p.mes === x))} mes={m} setMes={setMes} />
        <TablaScroll>
          <table className="table" style={{ fontSize: 12 }}>
            <thead><tr><th>Detalle</th><th>Tipo</th><th style={R}>Importe</th><th>Socio</th></tr></thead>
            <tbody>{datos.personales.filter((p) => p.mes === m).sort((a, b) => a.importe_c - b.importe_c).map((p) => (
              <tr key={p.id}><td>{p.detalle || 'Sin detalle'}</td><td>{p.tratamiento === 'socio' ? 'retiro' : 'gasto personal'}</td><td style={R}>{mpesos(-p.importe_c)}</td>
                <td>{p.fuente === 'tarjeta' ? <span title="Se asigna por tarjeta o por consumo en Gastos de tarjetas">{p.socio ?? SIN_ASIGNAR} (tarjeta)</span> : <select value={p.socio ? idSocio.get(p.socio) ?? '' : ''} onChange={(e) => asignar(p.id, e.target.value)} disabled={!datos.socios.length}>
                  <option value="">{SIN_ASIGNAR}</option>{datos.socios.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}</select>}</td></tr>))}</tbody>
          </table>
        </TablaScroll>
        {msg && <Nota>{msg}</Nota>}
      </Tarjeta>}
    </div>
  )
}

// ---------------------------------------------------------------- Sueldos por persona (importación)
function Costos({ datos, onListo }: { datos: Datos; onListo: () => void }) {
  const [archivo, setArchivo] = useState<{ nombre: string; buf: ArrayBuffer; hojas: string[] } | null>(null)
  const [hoja, setHoja] = useState('')
  const [leida, setLeida] = useState<{ filas: FilaCostoLeida[]; periodo: string | null; avisos: string[] } | null>(null)
  const [mes, setMes] = useState('')
  const [estado, setEstado] = useState<ReactNode>(null)
  const [ocupado, setOcupado] = useState(false)
  const xlsx = () => import('xlsx')
  const abrir = async (f: File | undefined) => {
    setLeida(null); setHoja(''); setEstado(null); if (!f) return
    setOcupado(true)
    try { const buf = await f.arrayBuffer(); const X = await xlsx(); const wb = X.read(buf, { type: 'array', bookSheets: true }); setArchivo({ nombre: f.name, buf, hojas: wb.SheetNames }) }
    catch { setEstado('No se pudo abrir el archivo.') } finally { setOcupado(false) }
  }
  const leer = async (h: string) => {
    setHoja(h); setLeida(null); setEstado(null); if (!archivo || !h) return
    setOcupado(true)
    try {
      const X = await xlsx(); const wb = X.read(archivo.buf, { type: 'array', sheets: [h] })
      const r = leerHojaCostos(X.utils.sheet_to_json(wb.Sheets[h], { header: 1, defval: '' }) as unknown[][])
      setLeida(r); setMes(r.periodo ?? '')
    } catch (e: any) { setEstado(e.message) } finally { setOcupado(false) }
  }
  const guardar = async () => {
    if (!leida || !/^\d{4}-\d{2}-01$/.test(mes) || !archivo) return
    if (!confirm(`Se reemplazan los sueldos por persona de ${mesLargo(mes)} con la hoja «${hoja}». ¿Seguir?`)) return
    setOcupado(true)
    try {
      const filas = leida.filas.map((f) => ({ usuario_id: f.usuario_id, cuil: f.usuario_id ? null : f.cuil, bloque: f.bloque, sueldo_c: f.sueldo_c, extras_c: f.extras_c, horas_liq: f.horas_liq }))
      const r = await api<{ cargadas: number; reemplazadas: number; sinUsuario: number }>('gerente', { method: 'POST', body: JSON.stringify({ accion: 'costos', mes, origen: `${archivo.nombre} | ${hoja}`, filas }) })
      setEstado(`Listo: ${r.cargadas} personas cargadas (${r.reemplazadas} reemplazadas)${r.sinUsuario ? `; ${r.sinUsuario} sin usuario de la app (no se cruzan con turnos)` : ''}.`)
      onListo()
    } catch (e: any) { setEstado(e.message) } finally { setOcupado(false) }
  }
  const porBloque = leida ? Object.entries(leida.filas.reduce<Record<string, { n: number; s: number; e: number }>>((a, f) => { const x = a[f.bloque] ?? { n: 0, s: 0, e: 0 }; x.n++; x.s += f.sueldo_c; x.e += f.extras_c; a[f.bloque] = x; return a }, {})) : []
  return (
    <Tarjeta>
      <b>Sueldos y extras por persona</b>
      <Nota>Hoja de la planilla de liquidación de la app (columnas SUELDO DEL MES, EXTRAS DEL MES y usuario_id). Se lee en esta computadora; se guardan sólo importes y el usuario de la app. Importar un mes reemplaza lo que ya tenía.</Nota>
      {datos.origenes.length > 0 && <Nota>Cargado: {datos.origenes.join(' · ')}</Nota>}
      <input type="file" accept=".xlsx,.xls" disabled={ocupado} onChange={(e) => abrir(e.target.files?.[0])} />
      {archivo && <label style={{ fontSize: 13, display: 'flex', gap: 6, alignItems: 'center' }}>Hoja:
        <select value={hoja} onChange={(e) => leer(e.target.value)} disabled={ocupado}><option value="">Elegir…</option>{archivo.hojas.map((h) => <option key={h} value={h}>{h}</option>)}</select></label>}
      {leida && <>
        <table className="table" style={{ fontSize: 12 }}>
          <thead><tr><th>Bloque</th><th style={R}>Personas</th><th style={R}>Sueldo de recibo</th><th style={R}>Extras</th></tr></thead>
          <tbody>{porBloque.map(([b, x]) => <tr key={b}><td>{b}</td><td style={R}>{x.n}</td><td style={R}>{mpesos(x.s)}</td><td style={R}>{mpesos(x.e)}</td></tr>)}
            <tr style={{ fontWeight: 600 }}><td>Total</td><td style={R}>{leida.filas.length}</td><td style={R}>{mpesos(leida.filas.reduce((a, f) => a + f.sueldo_c, 0))}</td><td style={R}>{mpesos(leida.filas.reduce((a, f) => a + f.extras_c, 0))}</td></tr></tbody>
        </table>
        {leida.avisos.length > 0 && <Nota>{leida.avisos.join(' · ')}</Nota>}
        <label style={{ fontSize: 13, display: 'flex', gap: 6, alignItems: 'center' }}>Mes: <input type="month" value={mes.slice(0, 7)} onChange={(e) => setMes(e.target.value ? `${e.target.value}-01` : '')} /></label>
        <button className="btn btn-primary" disabled={ocupado || !mes} onClick={guardar}>Guardar sueldos de {mes ? mesLargo(mes) : '…'}</button>
      </>}
      {estado && <Nota>{estado}</Nota>}
    </Tarjeta>
  )
}

// ---------------------------------------------------------------- 6. Detalle de gastos
const CATS_ESTRUCTURA = ['PROVEEDORES', 'TARJETA DE CRÉDITO', 'SERVICIOS', 'SEGUROS', 'HONORARIOS', 'GASTOS BANCARIOS']
function DetalleGastos({ meses }: { meses: string[] }) {
  const [m, setMes] = usarMes(meses)
  const [todo, setTodo] = useState(false)
  const [movs, setMovs] = useState<MovimientoGasto[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [abierto, setAbierto] = useState<string | null>(null)
  useEffect(() => {
    if (!m) return
    let vivo = true
    setMovs(null); setError(null)
    const fin = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).toISOString().slice(0, 10)
    api<{ movimientos: MovimientoGasto[] }>(`movimientos?tratamiento=operativo&desde=${m}&hasta=${fin}`).then((d) => { if (vivo) setMovs(d.movimientos) }).catch((e) => { if (vivo) setError(e.message) })
    return () => { vivo = false }
  }, [m])
  const cats = useMemo(() => (movs ? detalleGastos(movs, todo ? undefined : CATS_ESTRUCTURA).filter((c) => c.total_c > 0) : []), [movs, todo])
  const total = cats.reduce((a, c) => a + c.total_c, 0)
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <Tarjeta>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          <SelMes meses={meses} mes={m} setMes={setMes} />
          <label style={{ fontSize: 13, display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" checked={todo} onChange={(e) => setTodo(e.target.checked)} /> Todos los egresos operativos (no sólo estructura)</label>
        </div>
        <Nota>Movimientos de los extractos clasificados como operativos y pagados en el mes (criterio de caja: puede incluir facturas de meses anteriores). Lo personal y de socios no entra; está en Caja.</Nota>
        {error && <Nota>{error}</Nota>}
        {!movs && !error && <div>Cargando…</div>}
        {movs && <Torta pregunta={`¿En qué se fueron los ${mpesos(total)} de ${todo ? 'egresos operativos' : 'estructura'} de ${mesLargo(m)}?`} subtitulo="Neto de reintegros, por categoría. Pasá el mouse por cada porción."
          porciones={cats.map((c) => ({ etiqueta: c.categoria, valor: c.total_c, tip: { titulo: c.categoria, filas: [{ etiqueta: 'neto', valor: mpesos(c.total_c) }, { etiqueta: 'movimientos', valor: String(c.n) }, ...c.grupos.slice(0, 5).map((gr) => ({ etiqueta: gr.quien, valor: mpesos(gr.total_c) }))] } }))}
          tabla={{ columnas: ['Categoría', 'Neto', '% del total', 'Movimientos'], filas: cats.map((c) => [c.categoria, mpesos(c.total_c), pct(total ? c.total_c / total : null), String(c.n)]) }} />}
      </Tarjeta>
      {cats.map((c) => (
        <Tarjeta key={c.categoria}>
          <b>{c.categoria}: {mpesos(c.total_c)} <span style={{ fontWeight: 400, opacity: 0.7 }}>({pct(total ? c.total_c / total : null)} · {c.n} movimientos{c.reintegros_c ? ` · reintegros ${mpesos(c.reintegros_c)}` : ''})</span></b>
          <TablaScroll>
            <table className="table" style={{ fontSize: 12 }}>
              <thead><tr><th>A quién / qué</th><th style={R}>Neto</th><th style={R}>% de la categoría</th><th style={R}>Movimientos</th><th /></tr></thead>
              <tbody>
                {c.grupos.map((gr) => {
                  const k = c.categoria + '|' + gr.quien
                  return [
                    <tr key={k}><td>{gr.quien}</td><td style={R}>{mpesos(gr.total_c)}</td><td style={R}>{pct(c.total_c ? gr.total_c / c.total_c : null)}</td><td style={R}>{gr.n}</td>
                      <td><button className="btn" style={{ fontSize: 11 }} aria-expanded={abierto === k} onClick={() => setAbierto(abierto === k ? null : k)}>{abierto === k ? 'Ocultar' : 'Ver'}</button></td></tr>,
                    abierto === k && <tr key={k + '-d'}><td colSpan={5}>
                      <table className="table" style={{ fontSize: 11 }}>
                        <thead><tr><th>Fecha</th><th>Descripción del banco</th><th>Detalle</th><th style={R}>Importe</th></tr></thead>
                        <tbody>{gr.movimientos.map((x) => <tr key={x.id}><td>{x.fecha.split('-').reverse().join('/')}</td><td>{x.descripcion ?? '—'}</td><td>{x.detalle ?? '—'}</td><td style={{ ...R, color: x.importe_c > 0 ? C.aqua : undefined }}>{mpesos(-x.importe_c)}</td></tr>)}</tbody>
                      </table>
                    </td></tr>,
                  ]
                })}
              </tbody>
            </table>
          </TablaScroll>
        </Tarjeta>
      ))}
    </div>
  )
}

// ---------------------------------------------------------------- Cierre del mes
/**
 * Una sola entrada para lo que falta cerrar en el mes analizado: los movimientos del banco sin clasificar
 * y la bandeja de decisiones (costos sin grupo, F.931, aguinaldo, tarjetas, servicio sin facturar,
 * eventuales…). Cada fila lleva a donde se resuelve. Sólo lee: no cambia cálculos.
 */
export function Cierre({ t, ir, movSinClasificar, irPendientes }: { t: Tablero; ir: (d: Destino) => void; movSinClasificar: number; irPendientes: () => void }) {
  const { meses, g } = useGerente(t)
  const [mes, setMes] = usarMes(meses)
  if (!g) return <Tarjeta>Cargando…</Tarjeta>
  const todas = bandeja(g)
  const delMes = todas.filter((d) => d.mes === mes)
  const otros = Array.from(todas.reduce((m, d) => (d.mes === mes ? m : m.set(d.mes, (m.get(d.mes) ?? 0) + 1)), new Map<string, number>())).sort((a, b) => b[0].localeCompare(a[0]))
  const impacto = delMes.filter((x) => x.nat === 'pendiente').reduce((a, x) => a + Math.abs(x.impacto), 0)
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <Tarjeta>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}><b style={{ fontSize: 17 }}>Cierre de {mesLargo(mes)}</b><SelMes meses={meses} mes={mes} setMes={setMes} /></div>
        <Nota>Todo lo que falta para cerrar el mes, en un solo lugar. Lo pendiente ya cuenta en los números con su naturaleza (estimado, provisionado o pendiente): resolverlo confirma la cifra, no la esconde.</Nota>
        <table className="table" style={{ maxWidth: 760 }}><tbody>
          <tr><td>Movimientos del banco sin clasificar (todos los meses)</td><td style={R}><b>{movSinClasificar}</b></td><td>{movSinClasificar ? <button className="btn" onClick={irPendientes}>Clasificar</button> : '✓ al día'}</td></tr>
          <tr><td>Decisiones y datos que faltan en {mesLargo(mes)}</td><td style={R}><b>{delMes.length}</b></td><td>{delMes.length ? `impacto pendiente ${mpesos(impacto)}` : '✓ nada pendiente'}</td></tr>
        </tbody></table>
        {otros.length > 0 && <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}><span style={{ fontSize: 13, opacity: 0.8 }}>Otros meses con pendientes:</span>{otros.map(([m, n]) => <button key={m} className="btn" onClick={() => setMes(m)}>{mesLargo(m)} ({n})</button>)}</div>}
      </Tarjeta>
      <Bandeja items={delMes} irA={(p) => ir({ seccion: 'gerente', pestana: p })} ir={ir} />
    </div>
  )
}

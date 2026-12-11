'use client'
/**
 * Mis finanzas — piezas comunes: acceso a /api/finanzas, tipos del tablero, formatos y sellos
 * de naturaleza. Nada se guarda en el navegador (ni localStorage ni sessionStorage).
 */
import { createContext, useCallback, useContext, useState, type CSSProperties, type ReactNode } from 'react'
import { supabase } from '@/lib/supabase'
import type { ClienteMes, FilaHistorico, MesFlujo, MesResultado, Naturaleza, Valor } from '@/lib/finanzas/tablero'
import type { Base } from '@/lib/finanzas/costos'

export type { ClienteMes, FilaHistorico, MesFlujo, MesResultado, Naturaleza, Valor }

export type BaseSimulador = Base & { mes: string; fraccionRemunerativaSupuesta: boolean }
export interface Tablero {
  desde: string; hasta: string; avisos: string[]; meses: string[]
  flujo: MesFlujo[]; resultado: MesResultado[]; clientes: ClienteMes[]
  baseSimulador: BaseSimulador | null; respaldo: FilaHistorico[]
}
export type Cuenta = { id: string; banco: string; alias: string; moneda: string; tipo: string; activa: boolean }
export type ParametroFila = { mes: string; clave: string; valor: number; naturaleza: string; origen?: string | null }
/** Pedido de ir a una sección con datos precargados (drill-down o «cargar en Parámetros»). */
export type Destino =
  | { seccion: 'movimientos'; desde: string; hasta: string; tratamiento?: string; categoria?: string }
  | { seccion: 'parametros'; mes: string; clave: string }

export async function api<T = any>(ruta: string, init: RequestInit = {}): Promise<T> {
  const { data } = await supabase.auth.getSession()
  const token = data.session?.access_token
  if (!token) throw new Error('Sesión vencida')
  const r = await fetch(`/api/finanzas/${ruta}`, { ...init, cache: 'no-store', headers: { ...(init.headers ?? {}), Authorization: `Bearer ${token}` } })
  if (r.headers.get('content-type')?.includes('text/csv')) return (await r.blob()) as T
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw Object.assign(new Error(j.error ?? 'No se pudo completar'), { detalle: j })
  return j as T
}

export const cargarTablero = (desde: string, hasta: string) => api<Tablero>(`tablero?desde=${desde.slice(0, 7)}&hasta=${hasta.slice(0, 7)}`)

// ---------- formatos ----------
const ok = (x: number | null | undefined): x is number => x != null && Number.isFinite(x)
/** Centavos → pesos con decimales. */
export const pesos = (c: number | null | undefined) => ok(c) ? (c / 100).toLocaleString('es-AR', { style: 'currency', currency: 'ARS', minimumFractionDigits: 2 }) : '—'
/** Centavos → pesos sin decimales. */
export const pesos0 = (c: number | null | undefined) => ok(c) ? (c / 100).toLocaleString('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 0 }) : '—'
/** Centavos → millones de pesos abreviados («12,3 M$»); por debajo del millón, en pesos. */
export const mpesos = (c: number | null | undefined) => {
  if (!ok(c)) return '—'
  const p = c / 100
  if (Math.abs(p) < 1e6) return pesos0(c)
  return `${(p / 1e6).toLocaleString('es-AR', { maximumFractionDigits: Math.abs(p) >= 1e8 ? 0 : 1 })} M$`
}
export const pct = (x: number | null | undefined, dec = 1) => ok(x) ? `${(x * 100).toLocaleString('es-AR', { minimumFractionDigits: dec, maximumFractionDigits: dec })} %` : '—'
export const horasTxt = (h: number | null | undefined) => ok(h) ? `${h.toLocaleString('es-AR', { maximumFractionDigits: 0 })} h` : '—'
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']
export const mesCorto = (m: string) => `${MESES[Number(m.slice(5, 7)) - 1] ?? '?'} ${m.slice(2, 4)}`
export const mesLargo = (m: string) => `${MESES[Number(m.slice(5, 7)) - 1] ?? '?'} ${m.slice(0, 4)}`
export const finDeMes = (m: string) => {
  const [a, mm] = m.slice(0, 7).split('-').map(Number)
  return `${m.slice(0, 7)}-${String(new Date(Date.UTC(a, mm, 0)).getUTCDate()).padStart(2, '0')}`
}
/** Mes actual (YYYY-MM) y el de 11 meses antes: por defecto, los últimos 12 meses. */
export function periodoPorDefecto(hoy = new Date()) {
  const a = hoy.getFullYear(), m = hoy.getMonth() + 1
  const d = new Date(a, m - 12, 1)
  return { desde: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`, hasta: `${a}-${String(m).padStart(2, '0')}` }
}

// ---------- mes analizado (compartido por todas las pantallas) ----------
/**
 * Mes elegido a mano en cualquier selector «Mes:» de Mis finanzas (AAAA-MM). Lo comparten todas las
 * pantallas: cambiarlo en Gastos lo cambia en Resultado, Horas, Margen, etc. Vale null mientras nadie
 * eligió: cada pantalla usa entonces su mes por defecto (el último terminado dentro de «Hasta»).
 * El panel lo vuelve a null cuando cambia el período general.
 */
export const MesCtx = createContext<{ mes: string | null; setMes: (m: string) => void } | null>(null)
/**
 * Mes de una pantalla: el compartido si está entre sus opciones; si no, su mes por defecto.
 * Las opciones pueden venir como AAAA-MM o AAAA-MM-DD: se comparan por AAAA-MM y se devuelve la opción tal cual.
 */
export function useMesCompartido(opciones: readonly string[], porDefecto: string): [string, (m: string) => void] {
  const ctx = useContext(MesCtx)
  const [local, setLocal] = useState<string | null>(null)
  const elegido = ctx ? ctx.mes : local
  const coincide = elegido ? opciones.find((o) => o.slice(0, 7) === elegido) : undefined
  const set = useCallback((m: string) => (ctx ? ctx.setMes(m.slice(0, 7)) : setLocal(m.slice(0, 7))), [ctx])
  return [coincide ?? porDefecto, set]
}

// ---------- naturaleza ----------
export const NAT_TXT: Record<Naturaleza, string> = { real: 'real', estimado: 'estimado', provisionado: 'provisionado', proyectado: 'proyectado', falta: 'falta' }
export const FUENTE_FLUJO: Record<MesFlujo['fuente'], string> = { extractos: 'extractos', extractos_parcial: 'extractos (parcial)', historico: 'histórico (análisis manual)', sin_datos: 'sin datos' }
/** Mes con flujo completo (extractos de todos los bancos o histórico consolidado). Un mes parcial NUNCA cuenta como completo. */
export const flujoCompleto = (f: MesFlujo) => f.fuente === 'extractos' || f.fuente === 'historico'
/** Flujo del mes como Valor para mostrar (los parciales van rotulados como incompletos). */
export const valorFlujo = (f: MesFlujo, v: number): Valor | null => f.fuente === 'sin_datos' ? null
  : { v, nat: 'real', fuente: f.fuente === 'extractos_parcial' ? 'extractos (parcial): movimientos de un solo banco, mes INCOMPLETO' : FUENTE_FLUJO[f.fuente] }
/** Sello de mes incompleto (no es una naturaleza: es un mes al que le faltan datos). */
export function SelloParcial() {
  return <span data-parcial="1" title="Mes incompleto: hay extractos de un solo banco y no hay histórico consolidado" style={{ fontSize: 11, padding: '0 6px', borderRadius: 4, lineHeight: '17px', whiteSpace: 'nowrap', display: 'inline-block', border: '1px dashed #6b7280', color: 'var(--muted, #94a3b8)' }}>parcial</span>
}
/** Naturaleza de una suma: real sólo si todo es real; si no, la más «débil» presente. */
export function natCompuesta(vs: Valor[]): Naturaleza {
  if (vs.some((v) => v.nat === 'proyectado')) return 'proyectado'
  if (vs.some((v) => v.nat === 'provisionado')) return 'provisionado'
  if (vs.some((v) => v.nat === 'estimado' || v.nat === 'falta')) return 'estimado'
  return 'real'
}
export const COMPONENTES: { k: keyof Pick<MesResultado, 'sueldos' | 'extras' | 'cargas' | 'aguinaldo' | 'otros' | 'estructura' | 'drei' | 'iibb'>; t: string; clave: string }[] = [
  { k: 'sueldos', t: 'Sueldos netos', clave: 'sueldo_neto' }, { k: 'extras', t: 'Horas extras', clave: 'extras' }, { k: 'cargas', t: 'Cargas sociales (F.931)', clave: 'f931' },
  { k: 'aguinaldo', t: 'Aguinaldo', clave: 'aguinaldo' }, { k: 'otros', t: 'Otros haberes', clave: 'otros_haberes' }, { k: 'estructura', t: 'Estructura', clave: 'estructura' },
  { k: 'drei', t: 'DReI', clave: 'drei' }, { k: 'iibb', t: 'Ingresos Brutos', clave: 'iibb' },
]
/** Resultado del mes como Valor: calculado con sus componentes, o el informado por el análisis. */
export function resultadoValor(r: MesResultado): (Valor & { informado: boolean }) | null {
  if (r.modelo) {
    const m = r.modelo, prov = m.nat !== 'real' || m.ingresosEstimados || m.costoEstimado || m.costoPendiente
    return { v: m.resultado, nat: prov ? 'estimado' : 'real', fuente: prov ? 'modelo económico: resultado provisional (hay ingresos o costos estimados o pendientes)' : 'modelo económico: todo confirmado', informado: false }
  }
  if (r.resultado != null) {
    const comps = [r.ingresos, ...COMPONENTES.map((c) => r[c.k])]
    const noReales = comps.filter((v) => v.nat !== 'real').length
    return { v: r.resultado, nat: natCompuesta(comps), fuente: noReales ? `ingresos − costos; ${noReales} componente(s) no reales o faltantes (cuentan 0)` : 'ingresos − costos (todo real)', informado: false }
  }
  if (r.resultadoHistorico != null) return { v: r.resultadoHistorico, nat: r.resultadoHistoricoNat ?? 'estimado', fuente: r.resultadoHistoricoFuente ?? 'resultado informado por el análisis (histórico)', informado: true }
  return null
}
export const costoValor = (r: MesResultado): Valor | null => r.modelo ? { v: r.modelo.costo, nat: r.modelo.nat !== 'real' || r.modelo.costoEstimado || r.modelo.costoPendiente ? 'estimado' : 'real', fuente: 'modelo económico: costo del mes por grupo (A–E y sin asignar)' } : r.costo == null ? null : { v: r.costo, nat: natCompuesta(COMPONENTES.map((c) => r[c.k])), fuente: 'suma de los componentes del costo' }

// ---------- piezas visuales ----------
export const C = {
  azul: 'var(--fin-azul, #338ced)', naranja: 'var(--fin-naranja, #e76624)', aqua: 'var(--fin-aqua, #00a888)', rojo: 'var(--fin-rojo, #eb6263)',
  gris: 'var(--fin-falta, #6b7280)', texto: 'var(--text, #e2e8f0)', tenue: 'var(--muted, #94a3b8)', grilla: 'var(--border, #1e2d42)', fondo: 'var(--surface, #111827)', fondo2: 'var(--surface2, #1a2235)',
}
const SELLO_BASE: CSSProperties = { fontSize: 11, padding: '0 6px', borderRadius: 4, lineHeight: '17px', whiteSpace: 'nowrap', display: 'inline-block', verticalAlign: 'middle' }
const RAYA = `repeating-linear-gradient(45deg, transparent 0 3px, rgba(148,163,184,.35) 3px 4px)`
export const SELLO_ESTILO: Record<Naturaleza, CSSProperties> = {
  real: { border: `1px solid ${C.texto}` },
  estimado: { border: `1px dashed ${C.texto}`, background: RAYA },
  provisionado: { border: `2px dotted ${C.texto}`, background: 'radial-gradient(rgba(148,163,184,.45) 1px, transparent 1.2px) 0 0 / 5px 5px' },
  proyectado: { border: `1px dashed ${C.azul}`, fontStyle: 'italic' },
  falta: { border: `1px solid ${C.gris}`, background: C.gris, color: '#f8fafc' },
}
export function Sello({ nat, titulo }: { nat: Naturaleza; titulo?: string }) {
  return <span data-nat={nat} title={titulo} style={{ ...SELLO_BASE, ...SELLO_ESTILO[nat] }}>{NAT_TXT[nat]}</span>
}
/** Importe con su sello y la fuente al pasar el mouse. */
export function ValorTxt({ v, fmt = pesos }: { v: Valor | null | undefined; fmt?: (c: number) => string }) {
  if (!v || v.v == null || v.nat === 'falta') return <span title={v?.fuente}><Sello nat="falta" titulo={v?.fuente} /></span>
  return <span title={`${NAT_TXT[v.nat]} · ${v.fuente}`} style={{ whiteSpace: 'nowrap' }}>{fmt(v.v)} <Sello nat={v.nat} /></span>
}
export function Leyenda() {
  return (
    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', fontSize: 12, opacity: 0.85 }}>
      <span>Naturaleza:</span>{(['real', 'estimado', 'provisionado', 'proyectado', 'falta'] as Naturaleza[]).map((n) => <Sello key={n} nat={n} />)}
    </div>
  )
}
export const Tarjeta = ({ children, style }: { children: ReactNode; style?: CSSProperties }) => <div className="card" style={{ padding: 12, display: 'grid', gap: 10, minWidth: 0, ...style }}>{children}</div>
export const Nota = ({ children }: { children: ReactNode }) => <div style={{ fontSize: 12, opacity: 0.7 }}>{children}</div>
export const TablaScroll = ({ children }: { children: ReactNode }) => <div style={{ overflowX: 'auto', maxWidth: '100%' }}>{children}</div>

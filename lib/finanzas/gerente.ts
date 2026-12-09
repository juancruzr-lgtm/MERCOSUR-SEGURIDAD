/**
 * Finanzas — Tablero del gerente (puro: sin red ni base; lo usan la pantalla y las pruebas).
 *
 * Responde, mes a mes y por cliente: horas vendidas, facturación, cobros y deuda, composición,
 * esquema de gastos y MARGEN POR CLIENTE (por hora y total).
 *
 * Criterios (Gerencia, 09/12/2026):
 *  - Horas = horas PRESTADAS según turnos (sin reemplazados, anulados ni cancelados). El mes en
 *    curso son horas PROGRAMADAS. Las horas facturadas van al lado, sólo como control.
 *  - Costo directo: el costo de cada vigilador (sueldo de recibo × (1 + cargas) + extras fuera de
 *    recibo) se reparte entre clientes según SUS horas en cada uno. Sin turnos en el mes → indirecto.
 *  - Cargas: F.931 real del mes ÷ sueldos de recibo del mes; si no hay F.931 real, 27,3 % provisionado.
 *  - Indirecto (repartido por horas): supervisión, administración, vigiladores sin turnos, gastos
 *    de supervisores, estructura, aguinaldo provisionado y otros haberes. DReI e IIBB, en proporción
 *    a lo facturado a cada cliente.
 *  - Mes sin costos importados (p. ej. julio): costo medio por hora del primer mes con costos,
 *    rotulado «estimado».
 * Importes en centavos.
 */
import type { MesFlujo, MesResultado, Naturaleza } from './tablero'
import { ESTRUCTURA } from './tablero'
import { equilibrioBase } from './costos'

export const TASA_CARGAS_PROVISIONADA = 0.273

/** Horas de un turno (si el fin es menor o igual al inicio, cruza la medianoche). */
export function horasTurno(ini: string | null, fin: string | null): number {
  if (!ini || !fin) return 0
  const m = (s: string) => { const [h, mi, se] = s.split(':').map(Number); return h * 60 + (mi || 0) + (se || 0) / 60 }
  let d = m(fin) - m(ini)
  if (d <= 0) d += 24 * 60
  return d / 60
}
/** Hoy en Argentina (YYYY-MM-DD). */
export const hoyArgentina = (ahora = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(ahora)

// ---------------------------------------------------------------------------- importación
export interface FilaCostoLeida { usuario_id: string | null; cuil: string | null; bloque: Bloque; sueldo_c: number; extras_c: number; horas_liq: number | null }
const BLOQUE_DE: [RegExp, Bloque][] = [[/VIGILADOR/i, 'vigilador'], [/SUPERVISOR/i, 'supervisor'], [/ADMINISTRATIV/i, 'administrativo'], [/BAJA/i, 'baja']]
/**
 * Lee una hoja de la planilla de liquidación de la app (formato con SUELDO DEL MES y EXTRAS DEL
 * MES, bloques «BLOQUE n - …»). Ignora las filas TOTAL (duplican la suma) y las vacías.
 * Devuelve sólo importes e identificadores: el nombre no se lee.
 */
export function leerHojaCostos(filas: unknown[][]): { filas: FilaCostoLeida[]; periodo: string | null; avisos: string[] } {
  const norm = (v: unknown) => String(v ?? '').trim().toUpperCase()
  const hi = filas.findIndex((r) => (r ?? []).some((v) => norm(v) === 'SUELDO DEL MES'))
  if (hi < 0) throw new Error('La hoja no tiene la columna «SUELDO DEL MES»: no es una planilla de liquidación de la app.')
  const H = (filas[hi] ?? []).map(norm)
  const col = (n: string) => H.indexOf(n)
  const cS = col('SUELDO DEL MES'), cE = col('EXTRAS DEL MES'), cU = col('USUARIO_ID'), cC = col('CUIL'), cH = col('HORAS LIQUIDABLES'), cP = col('PERIODO')
  if (cE < 0) throw new Error('Falta la columna «EXTRAS DEL MES».')
  const num = (v: unknown) => { const n = typeof v === 'number' ? v : Number(String(v ?? '').replace(/\./g, '').replace(',', '.')); return Number.isFinite(n) ? n : 0 }
  const out: FilaCostoLeida[] = []
  const avisos: string[] = []
  const periodos = new Set<string>()
  let bloque: Bloque | null = null
  for (const r of filas.slice(hi + 1)) {
    const c0 = norm(r?.[0])
    if (c0.startsWith('BLOQUE')) { bloque = BLOQUE_DE.find(([re]) => re.test(c0))?.[1] ?? null; if (!bloque) avisos.push(`Bloque no reconocido: se ignora (${c0.slice(0, 40)})`); continue }
    if (c0.startsWith('TOTAL')) continue
    const s = num(r?.[cS]), e = num(r?.[cE])
    if (!s && !e) continue
    if (!bloque) continue
    const uid = cU >= 0 ? String(r?.[cU] ?? '').trim() : ''
    const cuil = cC >= 0 ? String(r?.[cC] ?? '').replace(/\D/g, '') : ''
    if (!uid && !cuil) { avisos.push('Una fila con importes no tiene usuario ni CUIL: se ignora'); continue }
    if (cP >= 0 && /^\d{4}-\d{2}/.test(String(r?.[cP] ?? ''))) periodos.add(String(r?.[cP]).slice(0, 7))
    out.push({ usuario_id: /^[0-9a-f-]{36}$/i.test(uid) ? uid : null, cuil: cuil || null, bloque, sueldo_c: Math.round(s * 100), extras_c: Math.round(e * 100), horas_liq: cH >= 0 ? num(r?.[cH]) || null : null })
  }
  if (periodos.size > 1) avisos.push(`La hoja mezcla períodos: ${Array.from(periodos).join(', ')}`)
  return { filas: out, periodo: periodos.size === 1 ? `${Array.from(periodos)[0]}-01` : null, avisos }
}
export type Bloque = 'vigilador' | 'supervisor' | 'administrativo' | 'baja'

export interface HoraTurno { mes: string; cliente: string; usuario_id: string | null; horas: number }
export interface HoraFacturada { mes: string; cliente: string; horas: number }
export interface IngresoCliente { mes: string; cliente: string; ingresos: number }
export interface AjusteIngreso { mes: string; cliente: string; importe_c: number; motivo: string }
export interface CostoPersona { mes: string; usuario_id: string | null; bloque: Bloque; sueldo_c: number; extras_c: number }
export interface GastoMes { mes: string; total_c: number }
export interface SaldoComprobante { cliente: string; fecha_emision: string; vto: string | null; total_c: number; saldo_c: number }
export interface CobroMes { mes: string; cliente: string; importe_c: number; tipo: 'cobro' | 'retencion' }
export interface FacturaMes { mes: string; cliente: string; total_c: number }
export interface Personal { id: string; mes: string; detalle: string; importe_c: number; tratamiento: 'personal' | 'socio'; socio: string | null; fuente?: 'banco' | 'tarjeta' }

/** Normaliza un texto para comparar nombres: minúsculas, sin tildes, espacios simples. */
export const normalizarNombre = (s: string | null | undefined) => (s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim()

/**
 * ¿El beneficiario (detalle del movimiento) es una persona del personal de la app? Coincide si el
 * detalle contiene su apellido y su primer nombre. Se usa para no contar dos veces como estructura
 * lo que ya es costo de personal (sueldos, extras o eventuales valuados).
 */
export function esPagoAPersonal(detalle: string | null | undefined, personal: { nombre: string; apellido: string }[]): boolean {
  const d = normalizarNombre(detalle)
  if (!d) return false
  return personal.some((p) => {
    const a = normalizarNombre(p.apellido), n = normalizarNombre(p.nombre).split(' ')[0]
    return a.length > 2 && n.length > 2 && d.includes(a) && d.includes(n)
  })
}

/** Pagos a personal clasificados como proveedores (estructura): se restan de la estructura del tablero del gerente. */
export interface PagoPersonal { id: string; mes: string; importe_c: number }

/**
 * Tarjeta de crédito: el pago bancario está en la estructura (criterio de caja) y se reemplaza por
 * los consumos del resumen que son de la empresa (mes del ciclo). Los consumos sin clasificar se
 * mantienen en la estructura hasta que el titular los clasifique; los personales salen.
 */
export interface TarjetaGerente {
  /** Débitos bancarios vinculados a un resumen importado (negativos, mes del débito). */
  pagos: { mes: string; importe_c: number }[]
  /** Consumos del ciclo en pesos (positivos, mes del ciclo del resumen). */
  consumos: { mes: string; empresa: number; bandeja: number; personal: number; aCuenta: number }[]
}

export interface PrecioRemito { cliente: string; desde: string; hasta: string | null; precio_c: number }

export interface EntradaGerente {
  meses: string[]
  /** Primer día del mes en curso (Argentina). Ese mes y los siguientes son horas programadas. */
  mesEnCurso: string
  /** Fecha de hoy (Argentina, YYYY-MM-DD) para la antigüedad de la deuda. */
  hoy: string
  turnos: HoraTurno[]
  horasFacturadas: HoraFacturada[]
  ingresos: IngresoCliente[]
  ajustes: AjusteIngreso[]
  costos: CostoPersona[]
  resultado: MesResultado[]
  flujo: MesFlujo[]
  gastosSupervisores: GastoMes[]
  saldos: SaldoComprobante[]
  plazos: Record<string, number>
  cobros: CobroMes[]
  facturas: FacturaMes[]
  personales: Personal[]
  /** Valuar las horas de personas sin liquidación al costo directo medio (por defecto sí). */
  valuarSinCosto?: boolean
  /** Precio por hora (neto, centavos) de clientes que se cobran horas × precio del remito: ingreso esperado del mes. */
  preciosRemito?: PrecioRemito[]
  /** Movimientos de estructura que son pagos a personal de la app (ya están en el costo de personal). */
  pagosPersonal?: PagoPersonal[]
  tarjeta?: TarjetaGerente
}

const suma = <T>(xs: T[], f: (x: T) => number) => xs.reduce((a, x) => a + f(x), 0)
const agrupar = <T>(xs: T[], k: (x: T) => string) => {
  const m = new Map<string, T[]>()
  for (const x of xs) { const kk = k(x); const l = m.get(kk); if (l) l.push(x); else m.set(kk, [x]) }
  return m
}

// ---------------------------------------------------------------------------- horas
export interface HorasClienteMes { mes: string; cliente: string; horas: number; programadas: boolean; facturadas: number | null }
export function horasPorCliente(e: Pick<EntradaGerente, 'meses' | 'mesEnCurso' | 'turnos' | 'horasFacturadas'>): HorasClienteMes[] {
  const out: HorasClienteMes[] = []
  for (const mes of e.meses) {
    const porCli = new Map<string, number>()
    for (const t of e.turnos) if (t.mes === mes) porCli.set(t.cliente, (porCli.get(t.cliente) ?? 0) + t.horas)
    const fact = e.horasFacturadas.filter((h) => h.mes === mes)
    for (const f of fact) if (!porCli.has(f.cliente)) porCli.set(f.cliente, 0)
    for (const [cliente, horas] of Array.from(porCli)) {
      const fs = fact.filter((f) => f.cliente === cliente)
      out.push({ mes, cliente, horas, programadas: mes >= e.mesEnCurso, facturadas: fs.length ? suma(fs, (f) => f.horas) : null })
    }
  }
  return out.sort((a, b) => a.mes.localeCompare(b.mes) || b.horas - a.horas)
}

// ---------------------------------------------------------------------------- costos
export type Rubro =
  | 'sueldos_vig' | 'extras_vig' | 'cargas_vig' | 'sin_costo' | 'supervision' | 'administracion' | 'sin_turnos'
  | 'gastos_supervisores' | 'estructura' | 'aguinaldo' | 'otros' | 'drei' | 'iibb'
export const RUBROS: { k: Rubro; t: string; directo: boolean; reparto: 'horas' | 'facturado' | 'persona' }[] = [
  { k: 'sueldos_vig', t: 'Sueldos de vigiladores (recibo)', directo: true, reparto: 'persona' },
  { k: 'cargas_vig', t: 'Cargas sociales de vigiladores', directo: true, reparto: 'persona' },
  { k: 'extras_vig', t: 'Extras de vigiladores (fuera de recibo)', directo: true, reparto: 'persona' },
  { k: 'sin_costo', t: 'Horas de personas sin liquidación (estimado al costo directo medio)', directo: true, reparto: 'persona' },
  { k: 'sin_turnos', t: 'Vigiladores sin turnos en el mes', directo: false, reparto: 'horas' },
  { k: 'supervision', t: 'Supervisión (sueldos, cargas y extras)', directo: false, reparto: 'horas' },
  { k: 'gastos_supervisores', t: 'Gastos de supervisores (planilla)', directo: false, reparto: 'horas' },
  { k: 'administracion', t: 'Administración (sueldos, cargas y extras)', directo: false, reparto: 'horas' },
  { k: 'estructura', t: 'Estructura (proveedores, tarjeta, servicios, seguros, honorarios, banco)', directo: false, reparto: 'horas' },
  { k: 'aguinaldo', t: 'Aguinaldo provisionado', directo: false, reparto: 'horas' },
  { k: 'otros', t: 'Otros haberes', directo: false, reparto: 'horas' },
  { k: 'drei', t: 'DReI', directo: false, reparto: 'facturado' },
  { k: 'iibb', t: 'IIBB (4,5 %)', directo: false, reparto: 'facturado' },
]

export interface CostoMes {
  mes: string
  /** 'real' = con costos por persona del mes; 'estimado' = costo medio por hora de otro mes. */
  nat: Naturaleza
  fuente: string
  tasaCargas: number; tasaCargasNat: Naturaleza
  rubros: Record<Rubro, number>
  /** Rubros que no tienen dato en el mes (cuentan 0). */
  faltan: Rubro[]
  horas: number; ingresos: number; costo: number
  /** Horas de turnos hechas por personas sin costo importado (valuadas al costo directo medio). */
  horasSinCosto: number
  estructuraDetalle: { categoria: string; total: number }[]
  /** Pagos a personal que estaban en estructura y se restaron (ya están en sueldos, extras o eventuales). */
  estructuraPersonal: number
  /** Estructura antes de las correcciones (la del resultado: pagos del mes en los extractos). */
  estructuraAnterior: number
  /** Pago bancario de tarjetas vinculado a un resumen: sale de la estructura (se reemplaza por los consumos). */
  tarjetaPagada: number
  /** Consumos de la empresa del ciclo (entran a la estructura) y sin clasificar (se mantienen). */
  tarjetaEmpresa: number; tarjetaBandeja: number
  /** Consumos personales y percepciones a cuenta del ciclo: no son costo de la empresa. */
  tarjetaPersonal: number; tarjetaACuenta: number
}
export interface MargenCliente {
  mes: string; cliente: string; nat: Naturaleza
  horas: number; facturado: number; ajuste: number
  /** Estimado: horas del mes × precio por hora del último mes facturado, mientras falte la factura. */
  aFacturar: number; ingresos: number
  directo: number; indirecto: number; costo: number
  rubros: Record<Rubro, number>
  precioHora: number | null; costoHora: number | null; margenHora: number | null
  margen: number; margenPct: number | null
}

const cero = (): Record<Rubro, number> => Object.fromEntries(RUBROS.map((r) => [r.k, 0])) as Record<Rubro, number>
const costoPersona = (p: CostoPersona, tasa: number) => ({ sueldo: p.sueldo_c, cargas: Math.round(p.sueldo_c * tasa), extras: p.extras_c })

function tasaDelMes(mes: string, e: EntradaGerente, costos: CostoPersona[]): { tasa: number; nat: Naturaleza } {
  const r = e.resultado.find((x) => x.mes === mes)
  const sueldos = suma(costos, (c) => c.sueldo_c)
  if (r && r.cargas.nat === 'real' && r.cargas.v != null && sueldos > 0) return { tasa: r.cargas.v / sueldos, nat: 'real' }
  return { tasa: TASA_CARGAS_PROVISIONADA, nat: 'provisionado' }
}

export interface CalculoMes { costo: CostoMes; clientes: MargenCliente[] }

/** Costo y margen por cliente de un mes con costos por persona importados. */
export function calcularMes(mes: string, e: EntradaGerente): CalculoMes | null {
  const costos = e.costos.filter((c) => c.mes === mes)
  if (!costos.length) return null
  const { tasa, nat: tasaNat } = tasaDelMes(mes, e, costos)
  const turnos = e.turnos.filter((t) => t.mes === mes)
  const ingresosMes = ingresosPorCliente(mes, e)
  const clientes = new Set<string>([...turnos.map((t) => t.cliente), ...Array.from(ingresosMes.keys())])
  const horasCli = new Map<string, number>()
  for (const t of turnos) horasCli.set(t.cliente, (horasCli.get(t.cliente) ?? 0) + t.horas)
  const horasTot = suma(Array.from(horasCli.values()), (h) => h)
  const ingTot = suma(Array.from(ingresosMes.values()), (x) => x.ingresos)

  const porCli = new Map<string, Record<Rubro, number>>()
  for (const c of Array.from(clientes)) porCli.set(c, cero())
  const tot = cero()

  // Directo: cada vigilador (o baja) repartido por SUS horas en cada cliente.
  const turnosPorUsuario = agrupar(turnos.filter((t) => t.usuario_id), (t) => t.usuario_id!)
  // Sin usuario de la app (sólo CUIL): no se puede cruzar con turnos → cada fila va sola, a «sin turnos».
  const vig = costos.filter((c) => c.bloque === 'vigilador' || c.bloque === 'baja').map((c, i) => ({ c, k: c.usuario_id ?? `sin-usuario:${i}` }))
  const costosVig = new Map(Array.from(agrupar(vig, (x) => x.k), ([k, xs]) => [k, xs.map((x) => x.c)]))
  for (const [uid, filas] of Array.from(costosVig)) {
    const cp = filas.map((f) => costoPersona(f, tasa)).reduce((a, x) => ({ sueldo: a.sueldo + x.sueldo, cargas: a.cargas + x.cargas, extras: a.extras + x.extras }), { sueldo: 0, cargas: 0, extras: 0 })
    const ts = turnosPorUsuario.get(uid) ?? []
    const hs = suma(ts, (t) => t.horas)
    if (!hs) { tot.sin_turnos += cp.sueldo + cp.cargas + cp.extras; continue }
    tot.sueldos_vig += cp.sueldo; tot.cargas_vig += cp.cargas; tot.extras_vig += cp.extras
    for (const t of ts) {
      const f = t.horas / hs, r = porCli.get(t.cliente)!
      r.sueldos_vig += cp.sueldo * f; r.cargas_vig += cp.cargas * f; r.extras_vig += cp.extras * f
    }
  }
  // Horas hechas por personas que no figuran en la liquidación del mes (p. ej. eventuales): sin
  // costo importado. Se valúan al costo directo medio por hora del mes, rotulado «estimado».
  const conCosto = new Set(costos.map((c) => c.usuario_id).filter(Boolean) as string[])
  const horasSinCosto = turnos.filter((t) => !t.usuario_id || !conCosto.has(t.usuario_id))
  const hDirectas = suma(turnos.filter((t) => t.usuario_id && conCosto.has(t.usuario_id)), (t) => t.horas)
  const directoHora = e.valuarSinCosto === false ? 0 : hDirectas ? (tot.sueldos_vig + tot.cargas_vig + tot.extras_vig) / hDirectas : 0
  for (const t of horasSinCosto) { const v = t.horas * directoHora; tot.sin_costo += v; porCli.get(t.cliente)!.sin_costo += v }
  const bloque = (b: Bloque) => suma(costos.filter((c) => c.bloque === b), (c) => { const x = costoPersona(c, tasa); return x.sueldo + x.cargas + x.extras })
  tot.supervision = bloque('supervisor')
  tot.administracion = bloque('administrativo')
  tot.gastos_supervisores = suma(e.gastosSupervisores.filter((g) => g.mes === mes), (g) => g.total_c)

  const r = e.resultado.find((x) => x.mes === mes)
  const faltan: Rubro[] = []
  const deResultado = (k: 'estructura' | 'aguinaldo' | 'otros' | 'drei', rubro: Rubro) => {
    const v = r?.[k]?.v
    if (v == null) faltan.push(rubro)
    tot[rubro] = v ?? 0
  }
  deResultado('estructura', 'estructura'); deResultado('aguinaldo', 'aguinaldo'); deResultado('otros', 'otros'); deResultado('drei', 'drei')
  const estructuraAnterior = tot.estructura
  const estructuraPersonal = Math.min(tot.estructura, Math.max(0, -suma((e.pagosPersonal ?? []).filter((p) => p.mes === mes), (p) => p.importe_c)))
  tot.estructura -= estructuraPersonal
  const tj = corregirTarjeta(mes, e, tot.estructura)
  tot.estructura += tj.tarjetaEmpresa + tj.tarjetaBandeja - tj.tarjetaPagada
  // IIBB: 4,5 % de lo que se le factura a cada cliente (sale directo de sus ingresos).
  const tasaIibb = r?.iibb.v != null && r.ingresos.v ? r.iibb.v / r.ingresos.v : 0.045

  // Reparto de lo indirecto.
  for (const [cli, rr] of Array.from(porCli)) {
    const fh = horasTot ? (horasCli.get(cli) ?? 0) / horasTot : 0
    const ing = ingresosMes.get(cli)?.ingresos ?? 0
    const ff = ingTot ? ing / ingTot : 0
    for (const k of ['sin_turnos', 'supervision', 'gastos_supervisores', 'administracion', 'estructura', 'aguinaldo', 'otros'] as Rubro[]) rr[k] = tot[k] * fh
    rr.drei = tot.drei * ff
    rr.iibb = Math.max(0, ing) * tasaIibb
  }
  tot.iibb = suma(Array.from(porCli.values()), (x) => x.iibb)

  const estructuraDetalle = (e.flujo.find((f) => f.mes === mes)?.porCategoria ?? []).filter((c) => ESTRUCTURA.includes(c.categoria)).map((c) => ({ categoria: c.categoria, total: -c.total }))
  const costoTot = suma(RUBROS, (x) => tot[x.k])
  const costo: CostoMes = {
    mes, nat: 'real', fuente: 'costos por persona importados + turnos del mes', tasaCargas: tasa, tasaCargasNat: tasaNat,
    rubros: tot, faltan, horas: horasTot, horasSinCosto: suma(horasSinCosto, (t) => t.horas), ingresos: ingTot, costo: costoTot, estructuraDetalle, estructuraPersonal,
    estructuraAnterior, ...tj,
  }
  const lista = Array.from(porCli, ([cliente, rr]) => armarMargen(mes, cliente, 'real', horasCli.get(cliente) ?? 0, ingresosMes.get(cliente), rr))
  return { costo, clientes: lista.sort((a, b) => b.ingresos - a.ingresos) }
}

/** Corrección de tarjeta de un mes. Sin estructura del mes no se resta el pago (no hay de dónde). */
function corregirTarjeta(mes: string, e: EntradaGerente, estructura: number, aplicar = true) {
  const pagos = -suma((e.tarjeta?.pagos ?? []).filter((p) => p.mes === mes), (p) => p.importe_c)
  const c = (e.tarjeta?.consumos ?? []).find((x) => x.mes === mes)
  const hay = aplicar && (pagos > 0 || Boolean(c))
  return {
    tarjetaPagada: hay ? Math.min(Math.max(0, estructura), Math.max(0, pagos)) : 0,
    tarjetaEmpresa: hay ? c?.empresa ?? 0 : 0, tarjetaBandeja: hay ? c?.bandeja ?? 0 : 0,
    tarjetaPersonal: c?.personal ?? 0, tarjetaACuenta: c?.aCuenta ?? 0,
  }
}

type IngresoMes = { facturado: number; ajuste: number; aFacturar: number; ingresos: number }

/**
 * Ingresos de cada cliente en el mes = facturado (por mes de servicio) + ajustes manuales
 * + «a facturar»: si el cliente tiene horas en el mes y todavía no tiene factura ni ajuste
 * (p. ej. abonos que se facturan el 1° o el 25 del mes siguiente), se estima con sus horas ×
 * su precio por hora del último mes anterior que sí tiene factura. Rotulado «estimado».
 */
function ingresosPorCliente(mes: string, e: Pick<EntradaGerente, 'ingresos' | 'ajustes' | 'turnos' | 'preciosRemito'>) {
  const m = new Map<string, IngresoMes>()
  const get = (c: string) => { let x = m.get(c); if (!x) { x = { facturado: 0, ajuste: 0, aFacturar: 0, ingresos: 0 }; m.set(c, x) } return x }
  for (const i of e.ingresos) if (i.mes === mes) { const x = get(i.cliente); x.facturado += i.ingresos; x.ingresos += i.ingresos }
  for (const a of e.ajustes) if (a.mes === mes) { const x = get(a.cliente); x.ajuste += a.importe_c; x.ingresos += a.importe_c }
  const horas = (cli: string, mm: string) => suma(e.turnos.filter((t) => t.cliente === cli && t.mes === mm), (t) => t.horas)
  const facturado = (cli: string, mm: string) => suma(e.ingresos.filter((i) => i.cliente === cli && i.mes === mm), (i) => i.ingresos)
  for (const cli of Array.from(new Set(e.turnos.filter((t) => t.mes === mes).map((t) => t.cliente)))) {
    const x = m.get(cli)
    const h = horas(cli, mes)
    if (!h) continue
    // Por horas × precio del remito: lo esperado es horas × precio; lo que falte entre factura y remito, «a facturar».
    const medio = mes.slice(0, 8) + '15'
    const pr = (e.preciosRemito ?? []).find((p) => p.cliente === cli && p.desde <= medio && (!p.hasta || p.hasta >= medio))
    if (pr) {
      const falta = Math.round(h * pr.precio_c) - (x?.ingresos ?? 0)
      if (falta > 0) { const y = get(cli); y.aFacturar += falta; y.ingresos += falta }
      continue
    }
    if (x && (x.facturado || x.ajuste)) continue
    const previos = Array.from(new Set(e.ingresos.filter((i) => i.cliente === cli && i.mes < mes).map((i) => i.mes))).sort().reverse()
    const ref = previos.find((mm) => facturado(cli, mm) > 0 && horas(cli, mm) > 0)
    if (!ref) continue
    const v = Math.round(h * (facturado(cli, ref) / horas(cli, ref)))
    const y = get(cli); y.aFacturar += v; y.ingresos += v
  }
  return m
}

function armarMargen(mes: string, cliente: string, nat: Naturaleza, horas: number, ing: IngresoMes | undefined, rr: Record<Rubro, number>): MargenCliente {
  const directo = suma(RUBROS.filter((x) => x.directo), (x) => rr[x.k])
  const costo = suma(RUBROS, (x) => rr[x.k])
  const ingresos = ing?.ingresos ?? 0
  const margen = ingresos - costo
  return {
    mes, cliente, nat, horas, facturado: ing?.facturado ?? 0, ajuste: ing?.ajuste ?? 0, aFacturar: ing?.aFacturar ?? 0, ingresos,
    directo, indirecto: costo - directo, costo, rubros: rr,
    precioHora: horas ? ingresos / horas : null, costoHora: horas ? costo / horas : null, margenHora: horas ? margen / horas : null,
    margen, margenPct: ingresos ? margen / ingresos : null,
  }
}

/** Mes sin costos importados: costo medio por hora (directo e indirecto) de un mes de referencia. */
export function estimarMes(mes: string, e: EntradaGerente, ref: CalculoMes): CalculoMes {
  const turnos = e.turnos.filter((t) => t.mes === mes)
  const horasCli = new Map<string, number>()
  for (const t of turnos) horasCli.set(t.cliente, (horasCli.get(t.cliente) ?? 0) + t.horas)
  const ingresosMes = ingresosPorCliente(mes, e)
  const clientes = new Set<string>([...Array.from(horasCli.keys()), ...Array.from(ingresosMes.keys())])
  const hRef = ref.costo.horas || 1
  const porHora = Object.fromEntries(RUBROS.map((x) => [x.k, ref.costo.rubros[x.k] / hRef])) as Record<Rubro, number>
  const ingTot = suma(Array.from(ingresosMes.values()), (x) => x.ingresos)
  const iibbRef = ref.costo.ingresos ? ref.costo.rubros.iibb / ref.costo.ingresos : 0.045
  const dreiRef = ref.costo.ingresos ? ref.costo.rubros.drei / ref.costo.ingresos : 0
  const tot = cero()
  const lista: MargenCliente[] = []
  for (const cli of Array.from(clientes)) {
    const h = horasCli.get(cli) ?? 0
    const ing = ingresosMes.get(cli)
    const rr = cero()
    for (const x of RUBROS) if (x.reparto !== 'facturado') rr[x.k] = porHora[x.k] * h
    rr.iibb = Math.max(0, ing?.ingresos ?? 0) * iibbRef
    rr.drei = (ing?.ingresos ?? 0) * dreiRef
    for (const x of RUBROS) tot[x.k] += rr[x.k]
    lista.push(armarMargen(mes, cli, 'estimado', h, ing, rr))
  }
  const horas = suma(Array.from(horasCli.values()), (x) => x)
  return {
    costo: { mes, nat: 'estimado', fuente: `estimado: costo medio por hora de ${ref.costo.mes.slice(0, 7)} × horas del mes`, tasaCargas: ref.costo.tasaCargas, tasaCargasNat: 'estimado', rubros: tot, faltan: [], horas, horasSinCosto: 0, ingresos: ingTot, costo: suma(RUBROS, (x) => tot[x.k]), estructuraDetalle: [], estructuraPersonal: 0, estructuraAnterior: 0, ...corregirTarjeta(mes, e, 0, false) },
    clientes: lista.sort((a, b) => b.ingresos - a.ingresos),
  }
}

// ---------------------------------------------------------------------------- deuda
export const TRAMOS = ['a vencer', '1–30 días', '31–60 días', '61–90 días', 'más de 90 días'] as const
export type Tramo = typeof TRAMOS[number]
export interface DeudaCliente { cliente: string; plazo: number | null; total: number; tramos: Record<Tramo, number>; comprobantes: number; diasPromedio: number | null }

const dias = (a: string, b: string) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5)
const sumarDias = (f: string, n: number) => new Date(Date.parse(f + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10)
export function tramoDe(diasVencido: number): Tramo {
  if (diasVencido <= 0) return 'a vencer'
  if (diasVencido <= 30) return '1–30 días'
  if (diasVencido <= 60) return '31–60 días'
  if (diasVencido <= 90) return '61–90 días'
  return 'más de 90 días'
}
/** Deuda por cliente con antigüedad desde el VENCIMIENTO (el de la factura o, si no lo tiene, emisión + plazo del contrato). */
export function deudaPorCliente(e: Pick<EntradaGerente, 'saldos' | 'plazos' | 'hoy'>): DeudaCliente[] {
  const out = new Map<string, DeudaCliente & { _d: number }>()
  for (const s of e.saldos) {
    if (s.saldo_c <= 0) continue
    const plazo = e.plazos[s.cliente] ?? null
    const vto = s.vto ?? sumarDias(s.fecha_emision, plazo ?? 30)
    const vencido = dias(vto, e.hoy)
    let d = out.get(s.cliente)
    if (!d) { d = { cliente: s.cliente, plazo, total: 0, tramos: Object.fromEntries(TRAMOS.map((t) => [t, 0])) as Record<Tramo, number>, comprobantes: 0, diasPromedio: null, _d: 0 }; out.set(s.cliente, d) }
    d.total += s.saldo_c; d.tramos[tramoDe(vencido)] += s.saldo_c; d.comprobantes++
    d._d += dias(s.fecha_emision, e.hoy) * s.saldo_c
  }
  return Array.from(out.values()).map(({ _d, ...d }) => ({ ...d, diasPromedio: d.total ? Math.round(_d / d.total) : null })).sort((a, b) => b.total - a.total)
}

export interface FacturadoCobradoMes { mes: string; facturado: number; cobrado: number; retenciones: number }
/** Facturado (total con IVA, por mes de emisión) contra cobrado (cobros + retenciones, por fecha). */
export function facturadoVsCobrado(e: Pick<EntradaGerente, 'meses' | 'facturas' | 'cobros'>): FacturadoCobradoMes[] {
  return e.meses.map((mes) => ({
    mes,
    facturado: suma(e.facturas.filter((f) => f.mes === mes), (f) => f.total_c),
    cobrado: suma(e.cobros.filter((c) => c.mes === mes && c.tipo === 'cobro'), (c) => c.importe_c),
    retenciones: suma(e.cobros.filter((c) => c.mes === mes && c.tipo === 'retencion'), (c) => c.importe_c),
  }))
}

// ---------------------------------------------------------------------------- socios
export interface SocioMes { mes: string; socio: string; personales: number; retiros: number }
export const SIN_ASIGNAR = 'Familia, sin asignar'
export function personalesPorSocio(e: Pick<EntradaGerente, 'meses' | 'personales'>): SocioMes[] {
  const out: SocioMes[] = []
  for (const mes of e.meses) {
    const g = agrupar(e.personales.filter((p) => p.mes === mes), (p) => p.socio ?? SIN_ASIGNAR)
    for (const [socio, ps] of Array.from(g)) out.push({
      mes, socio,
      personales: -suma(ps.filter((p) => p.tratamiento === 'personal'), (p) => p.importe_c) || 0,
      retiros: -suma(ps.filter((p) => p.tratamiento === 'socio'), (p) => p.importe_c) || 0,
    })
  }
  return out
}

// ---------------------------------------------------------------------------- armado
export function armarGerente(e: EntradaGerente) {
  const horas = horasPorCliente(e)
  const reales = new Map<string, CalculoMes>()
  for (const m of e.meses) { const c = calcularMes(m, e); if (c) reales.set(m, c) }
  const mesesCerrados = e.meses.filter((m) => m < e.mesEnCurso)
  const calculos: CalculoMes[] = []
  for (const m of mesesCerrados) {
    const c = reales.get(m)
    if (c) { calculos.push(c); continue }
    // Sin costos importados: estimado con el mes con costos más cercano.
    const ref = Array.from(reales.values()).sort((a, b) => Math.abs(dias(a.costo.mes, m)) - Math.abs(dias(b.costo.mes, m)))[0]
    if (ref) calculos.push(estimarMes(m, e, ref))
  }
  return {
    horas,
    calculos,
    deuda: deudaPorCliente(e),
    facturadoCobrado: facturadoVsCobrado(e),
    socios: personalesPorSocio(e),
  }
}
export type Gerente = ReturnType<typeof armarGerente>

// ---------------------------------------------------------------- detalle de gastos
export interface MovimientoGasto { id: string; fecha: string; importe_c: number; categoria: string | null; detalle: string | null; descripcion: string | null; contraparte: string | null; tratamiento: string | null; estado: string | null }
export interface GrupoGasto { quien: string; total_c: number; n: number; movimientos: MovimientoGasto[] }
export interface CategoriaGasto { categoria: string; total_c: number; egresos_c: number; reintegros_c: number; n: number; grupos: GrupoGasto[] }

/** A quién o en qué se gastó: contraparte, si no el detalle, si no el comienzo de la descripción. */
export function quienGasto(m: Pick<MovimientoGasto, 'contraparte' | 'detalle' | 'descripcion'>): string {
  const t = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim()
  return t(m.contraparte) || t(m.detalle) || t(m.descripcion).split(' ').slice(0, 4).join(' ') || 'Sin descripción'
}

/**
 * Gastos operativos de un mes agrupados por categoría y, dentro, por contraparte o detalle.
 * total_c es el costo neto (egresos − reintegros), en positivo; igual criterio que la estructura del resultado.
 */
export function detalleGastos(movs: MovimientoGasto[], categorias?: string[]): CategoriaGasto[] {
  const sirve = movs.filter((m) => m.tratamiento === 'operativo' && m.estado !== 'bandeja' && m.categoria && (!categorias || categorias.includes(m.categoria)))
  const porCat = agrupar(sirve, (m) => m.categoria!)
  const out: CategoriaGasto[] = []
  for (const [categoria, xs] of Array.from(porCat)) {
    const grupos = Array.from(agrupar(xs, (m: MovimientoGasto) => quienGasto(m)), ([quien, ms]) => ({ quien, total_c: -suma(ms, (m) => m.importe_c), n: ms.length, movimientos: [...ms].sort((a, b) => a.importe_c - b.importe_c) }))
      .sort((a, b) => b.total_c - a.total_c)
    out.push({ categoria, total_c: -suma(xs, (m) => m.importe_c), egresos_c: -suma(xs.filter((m) => m.importe_c < 0), (m) => m.importe_c), reintegros_c: suma(xs.filter((m) => m.importe_c > 0), (m) => m.importe_c), n: xs.length, grupos })
  }
  return out.sort((a, b) => b.total_c - a.total_c)
}

/**
 * Precio de equilibrio por hora: el precio con el que el resultado del mes da cero. No es el
 * costo total por hora, porque IIBB y DReI se pagan sobre lo facturado. Usa la fórmula única
 * de costos.ts (equilibrioBase): costo sin esos impuestos ÷ (1 − sus tasas) ÷ horas.
 */
export function precioEquilibrio(k: Pick<CostoMes, 'costo' | 'horas' | 'ingresos' | 'rubros'>): number | null {
  if (!k.horas || k.ingresos <= 0) return null
  const r = equilibrioBase({ horas: k.horas, sueldoRem: 0, sueldoNr: 0, extras: 0, cargas: 0, aguinaldo: 0, otros: 0, indirecto: 0,
    estructura: k.costo - k.rubros.iibb - k.rubros.drei, tIibb: k.rubros.iibb / k.ingresos, tDrei: k.rubros.drei / k.ingresos })
  return Number.isFinite(r.equilibrio) && r.equilibrio > 0 ? r.equilibrio : null
}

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
import { GRUPOS, grupoDe, type GrupoEconomico, type LineaGrupo } from './estructura-economica'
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

/**
 * Conciliación laboral: pagos bancarios (cualquier cuenta y categoría) a personas del padrón
 * (por CUIL o por nombre). Un pago a una persona liquidada en el período es parte de su sueldo,
 * extras, adelanto o reintegro ya contado en la liquidación; uno a un eventual es parte del costo
 * de sus horas. Ninguno se suma de nuevo a la estructura. Si la persona no tiene costo laboral en
 * el período (p. ej. liquidación final de una baja), el pago queda como costo y se marca para revisar.
 */
export interface PagoBancoPersona { detalle?: string | null; id: string; fecha: string; importe_c: number; categoria: string | null; bandeja: boolean; usuario_id: string; por: 'cuil' | 'nombre' }
export type TipoPagoLaboral = 'liquidado' | 'eventual' | 'sin_costo_laboral'
export interface PagoLaboral extends PagoBancoPersona {
  mesPago: string; periodo: string; tipo: TipoPagoLaboral
  /** Parte del pago que supera lo que la planilla de sueldos registra para esa persona y período: es costo laboral real que la planilla no tiene. */
  excedente_c?: number
  bloque?: string
}
const mesAnterior = (mes: string) => { const [y, m] = mes.split('-').map(Number); return m === 1 ? `${y - 1}-12-01` : `${y}-${String(m - 1).padStart(2, '0')}-01` }
/**
 * `planilla` (opcional): neto + extras de la planilla por «mes|usuario_id» y su bloque. Un pago sólo se
 * considera ya liquidado hasta ese importe (+15 % y $1.000 de tolerancia); lo que lo supera queda como
 * costo laboral (p. ej. quien cobra por transferencia y figura en la planilla con 0).
 */
export function conciliarLaborales(pagos: PagoBancoPersona[], liquidados: Set<string>, eventuales: Set<string>, planilla?: Map<string, { monto: number; bloque: string }>): PagoLaboral[] {
  const usado = new Map<string, number>()
  const res = new Map<PagoBancoPersona, PagoLaboral>()
  for (const p of [...pagos].sort((a, b) => a.fecha.localeCompare(b.fecha))) res.set(p, ((): PagoLaboral => {
    const mesPago = `${p.fecha.slice(0, 7)}-01`, ant = mesAnterior(mesPago), dia = Number(p.fecha.slice(8, 10))
    // Sueldos y pagos de un período se pagan hasta mediados del mes siguiente.
    const orden = dia <= 15 ? [ant, mesPago] : [mesPago, ant]
    const k = (m: string) => `${m}|${p.usuario_id}`
    const liq = orden.find((m) => liquidados.has(k(m)))
    const ev = orden.find((m) => eventuales.has(k(m)))
    const periodo = liq ?? ev ?? mesPago
    const base: PagoLaboral = { ...p, mesPago, periodo, tipo: liq ? 'liquidado' : ev ? 'eventual' : 'sin_costo_laboral' }
    const pl = liq && planilla ? planilla.get(k(liq)) : undefined
    if (pl) {
      const tope = pl.monto * 1.15 + 100_000, antes = usado.get(k(liq)) ?? 0, despues = antes + p.importe_c
      usado.set(k(liq), despues)
      const excedente = Math.max(0, despues - Math.max(antes, tope))
      if (excedente > 0) return { ...base, excedente_c: Math.min(p.importe_c, excedente), bloque: pl.bloque }
    }
    return base
  })())
  return pagos.map((p) => res.get(p)!)
}

/** Una línea del costo del mes por grupo económico. */
export interface GrupoMes { grupo: GrupoEconomico; sub: string; importe: number; nat: 'real' | 'estimado' | 'provisionado' | 'pendiente'; fuente: string }

/**
 * Descompone el costo del mes en grupos económicos sin cambiar el total: los rubros laborales van a
 * A/B/C según el bloque; el aguinaldo y otros haberes (carga del titular) se reparten por el peso de
 * cada bloque; la estructura se abre con los egresos reales del mes (banco + consumos de tarjeta) y
 * lo que no concilia queda como «diferencia» a la vista.
 */
export function gruposDelMes(mes: string, e: EntradaGerente, k: Omit<CostoMes, 'grupos'>): GrupoMes[] {
  const r = k.rubros, out: GrupoMes[] = []
  const add = (grupo: GrupoEconomico, sub: string, importe: number, nat: GrupoMes['nat'], fuente: string) => { if (Math.abs(importe) >= 1) out.push({ grupo, sub, importe, nat, fuente }) }
  add('directo', 'Sueldos de vigiladores (neto del recibo)', r.sueldos_vig, 'real', 'planilla de sueldos')
  add('directo', 'Cargas sociales de vigiladores', r.cargas_vig, k.tasaCargasNat === 'real' ? 'real' : 'provisionado', k.tasaCargasNat === 'real' ? 'F.931' : 'tasa provisionada')
  add('directo', 'Extras de vigiladores', r.extras_vig, 'real', 'planilla de sueldos')
  add('directo', 'Eventuales con pago confirmado', r.eventuales_pagados, 'real', 'pagos bancarios confirmados')
  add('directo', 'Eventuales y bajas sin liquidación (estimado, sólo si se pide valuarlas)', r.sin_costo, 'estimado', 'horas × costo directo medio')
  add('directo', 'Vigiladores sin turnos en el mes', r.sin_turnos, 'real', 'planilla de sueldos')
  add('directo', 'Sueldo de horas no trabajadas (repartido)', r.no_trabajadas, 'real', 'planilla de sueldos')
  const vig = r.sueldos_vig + r.cargas_vig + r.extras_vig + r.sin_turnos + r.no_trabajadas, base = vig + r.supervision + r.administracion
  const parte = (x: number) => (base ? x / base : 0)
  for (const [k2, t] of [['aguinaldo', 'Aguinaldo (carga del titular)'], ['otros', 'Otros haberes (carga del titular)']] as const) {
    const n: GrupoMes['nat'] = k.natResultado?.[k2] === 'provisionado' ? 'provisionado' : k.natResultado?.[k2] === 'estimado' ? 'estimado' : 'real'
    const f = n === 'real' ? 'carga del titular, por peso de cada bloque' : `${n}: por peso de cada bloque`
    add('directo', `${t}: vigiladores`, r[k2] * parte(vig), n, f)
    add('indirecto', `${t}: supervisión`, r[k2] * parte(r.supervision), n, f)
    add('administrativo', `${t}: administración`, r[k2] * parte(r.administracion), n, f)
    if (!base) add('sin_asignar', t, r[k2], n, f)
  }
  // Sueldo y extras de la planilla son reales; la parte de cargas con tasa está en cargasProvisionadas.
  add('indirecto', 'Supervisores: sueldos, extras y cargas', r.supervision, 'real', k.tasaCargasNat === 'real' ? 'planilla de sueldos + F.931' : 'planilla de sueldos (cargas con tasa provisionada)')
  add('indirecto', k.gastosSupFuente === 'reembolsos' ? 'Gastos de supervisión (reembolsos pagados por haberes)' : 'Gastos de supervisión (planilla)', r.gastos_supervisores, 'real', k.gastosSupFuente === 'reembolsos' ? 'transferencias «reembolso de gastos» (no hay planilla del mes)' : 'planilla de gastos de supervisores')
  add('administrativo', 'Administrativos: sueldos, extras y cargas', r.administracion, 'real', k.tasaCargasNat === 'real' ? 'planilla de sueldos + F.931' : 'planilla de sueldos (cargas con tasa provisionada)')
  // Impuestos devengados sobre lo facturado: obligación respaldada por la factura (provisionada hasta el pago).
  add('fiscal', 'Ingresos Brutos', r.iibb, 'provisionado', '4,5 % de lo facturado')
  add('fiscal', 'DReI', r.drei, k.natResultado?.drei === 'real' ? 'real' : 'provisionado', k.natResultado?.drei === 'real' ? 'débitos del banco' : 'provisionado (sin débito del mes)')
  // Estructura abierta por grupo.
  const sacar = new Set([...(e.pagosPersonal ?? []).filter((p) => p.mes === mes).map((p) => p.id), ...(e.tarjeta?.pagos ?? []).filter((p) => p.mes === mes && p.id).map((p) => p.id!), ...(e.efectivo?.origenes ?? []).map((x) => x.id)])
  const g = new Map<string, GrupoMes>()
  const sumar = (grupo: GrupoEconomico, sub: string, v: number, nat: GrupoMes['nat'], fuente: string) => { const kk = `${grupo}|${sub}`; const x = g.get(kk) ?? { grupo, sub, importe: 0, nat, fuente }; x.importe += v; g.set(kk, x) }
  for (const l of (e.lineasEstructura ?? []).filter((x) => x.mes === mes)) {
    if ((l.id && sacar.has(l.id)) || l.grupo === 'directo') continue // pagos a personal y eventuales: ya están en el costo laboral
    if (l.sub === 'Balance anual') continue // va normalizado (abajo)
    sumar(l.grupo, l.sub, l.importe_c, l.grupo === 'sin_asignar' ? 'pendiente' : 'real', 'extractos bancarios')
  }
  if (k.anualNormalizado) sumar('administrativo', 'Balance anual (1/12 del pago anual)', k.anualNormalizado, 'provisionado', 'pago anual normalizado (decisión del titular)')
  if (k.tarjetaEmpresa || k.tarjetaBandeja) for (const l of (e.consumosGrupo ?? []).filter((x) => x.mes === mes)) sumar(l.grupo, l.sub, l.importe_c, l.grupo === 'sin_asignar' ? 'pendiente' : 'real', 'resúmenes de tarjeta')
  for (const p of (e.pagosLaborales ?? []).filter((x) => x.mesPago === mes && (x.excedente_c ?? 0) > 0 && !x.bandeja && x.categoria && ESTRUCTURA.includes(x.categoria))) {
    if (p.bloque === 'supervisor') sumar('indirecto', 'Supervisión pagada por transferencia (no está en la planilla)', p.excedente_c!, 'real', 'transferencias bancarias')
    else if (p.bloque === 'administrativo') sumar('administrativo', 'Administración pagada por transferencia (no está en la planilla)', p.excedente_c!, 'real', 'transferencias bancarias')
    else sumar('directo', 'Personal pagado por transferencia (no está en la planilla)', p.excedente_c!, 'real', 'transferencias bancarias')
  }
  const emb = suma((e.embargos ?? []).filter((x) => x.mes === mes), (x) => x.importe_c)
  if (emb) sumar('directo', 'Embargos judiciales (descontados del recibo)', emb, 'real', 'extractos bancarios')
  for (const x of (e.efectivo?.gastos ?? []).filter((y) => y.mes === mes)) { const gr = grupoDe({ categoria: x.categoria, tratamiento: 'operativo' }); sumar(gr.grupo, gr.sub, x.importe_c, gr.grupo === 'sin_asignar' ? 'pendiente' : 'real', 'efectivo bajo custodia') }
  const abiertos = Array.from(g.values())
  const dif = r.estructura - suma(abiertos, (x) => x.importe)
  const fuenteEst = e.resultado.find((x) => x.mes === mes)?.estructura?.fuente ?? ''
  if (Math.abs(dif) >= 100) abiertos.push({ grupo: 'sin_asignar', sub: 'Diferencia entre la estructura del resultado y sus egresos', importe: dif, nat: 'pendiente', fuente: fuenteEst ? `estructura tomada de: ${fuenteEst}` : 'conciliación' })
  out.push(...abiertos.filter((x) => Math.abs(x.importe) >= 1))
  return out
}

/** Totales por grupo económico de un mes. */
export function totalesGrupo(gs: GrupoMes[]): Record<GrupoEconomico, number> {
  const t = Object.fromEntries(GRUPOS.map((x) => [x.k, 0])) as Record<GrupoEconomico, number>
  for (const x of gs) t[x.grupo] += x.importe
  return t
}

/**
 * Comportamiento del costo y equilibrio (costo habitual: sin extraordinarios). Variable por hora = costo
 * laboral directo de las horas prestadas; fiscal = % de las ventas; el resto es estructura (fija o
 * semivariable por escalones). No se asume que todo crece con las horas.
 */
export function equilibrioDelMes(k: CostoMes) {
  const t = totalesGrupo(k.grupos), h = k.horas, ing = k.ingresos
  const r = k.rubros
  const variable = r.sueldos_vig + r.cargas_vig + r.extras_vig + r.sin_costo + r.eventuales_pagados + suma(k.grupos.filter((x) => x.grupo === 'directo' && /aguinaldo|otros haberes/i.test(x.sub)), (x) => x.importe)
  const fijoDirecto = t.directo - variable // vigiladores sin turnos y horas no trabajadas
  const semivariable = t.indirecto
  const fijo = t.administrativo + t.sin_asignar + fijoDirecto
  const tasaFiscal = ing > 0 ? t.fiscal / ing : 0
  const variableHora = h ? variable / h : 0
  const precio = h ? ing / h : 0
  const estructura = semivariable + fijo
  const habitual = k.costo - t.extraordinario
  const equilibrio = h && tasaFiscal < 1 ? (variableHora + estructura / h) / (1 - tasaFiscal) : null
  const contribucion = precio * (1 - tasaFiscal) - variableHora
  return {
    precio, variableHora, tasaFiscal, fijo, semivariable, estructura, extraordinario: t.extraordinario, habitual,
    costoHora: h ? k.costo / h : null, habitualHora: h ? habitual / h : null, equilibrio,
    horasEquilibrio: contribucion > 0 ? estructura / contribucion : null, contribucionHora: contribucion,
    incrementalHora: variableHora + tasaFiscal * precio,
    precioObjetivo: (margen: number) => (h && 1 - tasaFiscal - margen > 0 ? (variableHora + estructura / h) / (1 - tasaFiscal - margen) : null),
  }
}

/**
 * Base del simulador de paritaria desde el tablero del gerente (último mes real): horas de turno y el
 * mismo costo que la composición de la hora, sin duplicaciones. Vigiladores (sueldo, eventuales, sin
 * turnos y horas no trabajadas) → sueldo, partido en remunerativo / no remunerativo con la fracción
 * de la liquidación; supervisión y administración → «indirecto» (sigue a la masa salarial); gastos
 * de supervisores, efectivo y estructura → estructura. DReI e IIBB como alícuotas reales del mes.
 */
export function baseSimuladorGerente(c: CalculoMes, fracRem: number) {
  const r = c.costo.rubros, k = c.costo
  const sueldo = r.sueldos_vig + r.sin_costo + r.eventuales_pagados + r.sin_turnos + r.no_trabajadas
  return {
    mes: k.mes, fraccionRemunerativaSupuesta: false, horas: k.horas,
    sueldoRem: sueldo * fracRem, sueldoNr: sueldo * (1 - fracRem), extras: r.extras_vig, cargas: r.cargas_vig,
    aguinaldo: r.aguinaldo, otros: r.otros, indirecto: r.supervision + r.administracion,
    estructura: r.estructura + r.gastos_supervisores,
    tIibb: k.ingresos ? r.iibb / k.ingresos : 0.045, tDrei: k.ingresos ? r.drei / k.ingresos : 0,
  }
}

export function resumenLaborales(mes: string, ps: PagoLaboral[]): CostoMes['laborales'] {
  const xs = ps.filter((p) => p.mesPago === mes)
  const t = (tp: TipoPagoLaboral) => suma(xs.filter((p) => p.tipo === tp), (p) => p.importe_c)
  return { fueraPlanilla: suma(xs, (p) => p.excedente_c ?? 0), liquidado: t('liquidado') - suma(xs, (p) => p.excedente_c ?? 0), eventual: t('eventual'), sinCosto: t('sin_costo_laboral'), nSinCosto: xs.filter((p) => p.tipo === 'sin_costo_laboral').length, enBandeja: suma(xs.filter((p) => p.bandeja), (p) => p.importe_c) }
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
  pagos: { id?: string; mes: string; importe_c: number }[]
  /** Consumos del ciclo en pesos (positivos, mes del ciclo del resumen). */
  consumos: { mes: string; empresa: number; bandeja: number; personal: number; aCuenta: number }[]
}

/**
 * Gastos anuales que el titular decidió normalizar (09/12/2026): en la caja quedan en el mes en que
 * se pagan; en el costo mensual (costo habitual, margen, equilibrio y proyecciones) cuentan 1/12 por
 * mes. Sólo los que el titular indica: no se distribuye nada automáticamente.
 */
export const GASTOS_ANUALES: { categoria: string; detalle: string }[] = [
  { categoria: 'HONORARIOS', detalle: 'Balance anual' },
]
/**
 * Pagos a eventuales (personas con turnos que no figuran en la liquidación del mes). Principio: cada
 * costo se cuenta UNA vez. El pago confirmado (categoría EVENTUALES, detalle «Eventual AAAA-MM: nombre»,
 * «parcial» si no cubre todo el período) reemplaza al estimado de esas horas; si es parcial sólo se
 * estima lo que falta; sin pago, queda el estimado. El pago sale de la estructura del mes en que se
 * pagó y entra al costo directo del período al que corresponde.
 */
export const CAT_EVENTUALES = 'EVENTUALES'
export function detalleEventual(periodo: string, nombre: string, parcial: boolean): string {
  return `Eventual ${periodo.slice(0, 7)}${parcial ? ' parcial' : ''}: ${nombre}`.slice(0, 120)
}
export function leerDetalleEventual(d: string | null | undefined): { periodo: string; parcial: boolean; nombre: string } | null {
  const m = /^Eventual (\d{4}-\d{2})( parcial)?: (.+)$/.exec((d ?? '').trim())
  return m ? { periodo: `${m[1]}-01`, parcial: Boolean(m[2]), nombre: m[3] } : null
}
/** Pago confirmado a un eventual: mes del pago (caja), período (costo) y persona (null si no se identificó). */
export interface PagoEventual { id: string; mesPago: string; periodo: string; usuario_id: string | null; importe_c: number; parcial: boolean }
export interface EventualMes {
  usuario_id: string | null; horas: number; estimado: number; pagado: number; costo: number
  estado: 'pagado' | 'parcial' | 'estimado' | 'pago_sin_turnos'
}

export interface GastoAnual { mes: string; detalle: string; importe_c: number }

/**
 * Costo anual normalizado de un mes: por concepto, lo pagado en los 12 meses que terminan en el mes
 * ÷ 12; si en ese lapso todavía no se pagó, el próximo pago dentro de los 11 meses siguientes ÷ 12.
 */
export function anualNormalizado(mes: string, anuales: GastoAnual[]): { pagado: number; normalizado: number } {
  const n = (m: string) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1
  const x = n(mes)
  const pagado = -anuales.filter((a) => a.mes === mes).reduce((s, a) => s + a.importe_c, 0)
  let normalizado = 0
  for (const d of Array.from(new Set(anuales.map((a) => a.detalle)))) {
    const de = anuales.filter((a) => a.detalle === d)
    const atras = -de.filter((a) => n(a.mes) <= x && n(a.mes) > x - 12).reduce((s, a) => s + a.importe_c, 0)
    if (atras) { normalizado += atras / 12; continue }
    const prox = de.filter((a) => n(a.mes) > x && n(a.mes) <= x + 11).sort((a, b) => a.mes.localeCompare(b.mes))[0]
    if (prox) normalizado += -de.filter((a) => a.mes === prox.mes).reduce((s, a) => s + a.importe_c, 0) / 12
  }
  return { pagado: pagado || 0, normalizado: Math.round(normalizado) || 0 }
}

/**
 * Cliente de un objetivo sin contrato vinculado, por su nombre: alias registrado o, si no, el primer
 * nombre (≥ 4 letras) de la razón social cuando coincide con un único cliente (o receptor de facturas
 * sin cliente cargado). Si hay duda, null.
 */
export function clienteDeObjetivoSinContrato(clientes: { id: string; razon_social: string }[], alias: { cliente_id: string; alias: string }[]) {
  // id = nombre con que figuran los ingresos (razón social del cliente o receptor de facturas sin cliente).
  const norm = (x: string) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()
  const porAlias = new Map<string, Set<string>>()
  for (const a of alias) { const k = norm(a.alias); if (!porAlias.has(k)) porAlias.set(k, new Set()); porAlias.get(k)!.add(a.cliente_id) }
  const porPrimera = new Map<string, Set<string>>()
  for (const c of clientes) { const k = norm(c.razon_social).split(' ')[0]; if (k.length < 4) continue; if (!porPrimera.has(k)) porPrimera.set(k, new Set()); porPrimera.get(k)!.add(c.id) }
  return (nombre: string): string | null => {
    const n = norm(nombre); if (!n) return null
    const a = porAlias.get(n); if (a?.size === 1) return Array.from(a)[0]
    const p = porPrimera.get(n.split(' ')[0]); return p?.size === 1 ? Array.from(p)[0] : null
  }
}

export interface PrecioRemito { cliente: string; desde: string; hasta: string | null; precio_c: number }

export interface EntradaGerente {
  meses: string[]
  /** Beneficiarios de cheques identificados por el listado de eCheqs (cruce con el débito por importe y fecha). */
  beneficiariosCheque?: { mes: string; beneficiario: string; importe_c: number }[]
  /** Reembolsos individuales pagados por haberes en el mes: sólo control (no suman al costo: pueden estar ya contados como excedente de supervisión). */
  reembolsos?: { mes: string; importe_c: number }[]
  /** Embargos judiciales depositados en el mes (parte de la remuneración que no está en el neto ni en el F.931). */
  embargos?: { mes: string; importe_c: number }[]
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
  /** Decisión del titular: el sueldo de quien cobra el mes completo con pocas horas de turno se reparte entre todos (indirecto). */
  repartirNoTrabajadas?: boolean
  /** Recibos del estudio de personas que no figuran en la planilla de sueldos del mes. */
  recibosFuera?: { mes: string; usuario_id: string | null; neto_c: number; imponible_c: number; horas: number }[]
  /** Precio por hora (neto, centavos) de clientes que se cobran horas × precio del remito: ingreso esperado del mes. */
  preciosRemito?: PrecioRemito[]
  /** Tarifas contractuales normales (hora, diurna, nocturna, abono), netas de IVA. Nunca feriados ni adicionales. */
  tarifas?: (PrecioRemito & { concepto: string; objetivo?: string | null })[]
  /** Movimientos de estructura que son pagos a personal de la app (ya están en el costo de personal). */
  pagosPersonal?: PagoPersonal[]
  tarjeta?: TarjetaGerente
  /** Pagos de gastos anuales a normalizar (negativos, mes del pago). */
  anuales?: GastoAnual[]
  /** Pagos confirmados a eventuales (ver CAT_EVENTUALES). */
  eventuales?: PagoEventual[]
  /** Pagos bancarios a personas del padrón, ya conciliados (ver conciliarLaborales). */
  pagosLaborales?: PagoLaboral[]
  /** Egresos bancarios de estructura del mes con su grupo económico (ver estructura-economica). */
  lineasEstructura?: LineaGrupo[]
  /** Consumos de tarjeta de la empresa (y sin clasificar) por grupo económico. */
  consumosGrupo?: LineaGrupo[]
  /**
   * Efectivo bajo custodia del titular. «origenes»: egresos bancarios que pasaron a efectivo (no son
   * gasto: salen de la estructura si estaban en ella). «gastos»: lo que se pagó con ese efectivo
   * (costo del mes, por categoría). Los retiros personales y depósitos no son costo.
   */
  efectivo?: { origenes: { id: string; mes: string; importe_c: number; enEstructura: boolean }[]; gastos: { mes: string; categoria: string; importe_c: number }[] }
  /** Fecha de ingreso por usuario_id (para estimar costos de desvinculación). */
  antiguedad?: Record<string, string>
}

const suma = <T>(xs: T[], f: (x: T) => number) => xs.reduce((a, x) => a + f(x), 0)
const agrupar = <T>(xs: T[], k: (x: T) => string) => {
  const m = new Map<string, T[]>()
  for (const x of xs) { const kk = k(x); const l = m.get(kk); if (l) l.push(x); else m.set(kk, [x]) }
  return m
}

// ---------------------------------------------------------------------------- horas
export interface HorasClienteMes { mes: string; cliente: string; horas: number; programadas: boolean; facturadas: number | null }
/**
 * Horas cobradas con remito: los clientes que se cobran por horas × precio del remito (la factura es
 * una parte y el resto va en remito) no tienen aprobación de horas. Sus horas facturadas son lo cobrado
 * en el mes (factura + remito, neto) ÷ el precio de la hora del remito vigente (si el mes no tiene
 * precio cargado, el del período más cercano).
 */
export function horasDeRemitos(mes: string, e: Pick<EntradaGerente, 'ingresos' | 'preciosRemito'>): HoraFacturada[] {
  const medio = mes.slice(0, 8) + '15'
  const out: HoraFacturada[] = []
  const dist = (p: PrecioRemito) => (p.desde > medio ? Date.parse(p.desde) - Date.parse(medio) : p.hasta && p.hasta < medio ? Date.parse(medio) - Date.parse(p.hasta) : 0)
  const clientes = Array.from(new Set((e.preciosRemito ?? []).filter((p) => p.precio_c > 0).map((p) => p.cliente)))
  for (const cliente of clientes) {
    const pr = (e.preciosRemito ?? []).filter((p) => p.cliente === cliente && p.precio_c > 0).sort((a, b) => dist(a) - dist(b))[0]
    const cobrado = suma(e.ingresos.filter((i) => i.mes === mes && i.cliente === pr.cliente), (i) => i.ingresos)
    if (cobrado > 0 && !out.some((x) => x.cliente === pr.cliente)) out.push({ mes, cliente: pr.cliente, horas: Math.round((cobrado / pr.precio_c) * 100) / 100 })
  }
  return out
}

export function horasPorCliente(e: Pick<EntradaGerente, 'meses' | 'mesEnCurso' | 'turnos' | 'horasFacturadas'> & Partial<Pick<EntradaGerente, 'ingresos' | 'preciosRemito'>>): HorasClienteMes[] {
  const out: HorasClienteMes[] = []
  for (const mes of e.meses) {
    const porCli = new Map<string, number>()
    for (const t of e.turnos) if (t.mes === mes) porCli.set(t.cliente, (porCli.get(t.cliente) ?? 0) + t.horas)
    const aprobadas = e.horasFacturadas.filter((h) => h.mes === mes)
    // Las horas de remito se suman sólo para los clientes sin aprobación de horas en el mes (no se duplican).
    // Y sólo en meses con horas aprobadas: un mes sin aprobaciones no tiene horas facturadas que completar.
    const remitos = aprobadas.length ? horasDeRemitos(mes, { ingresos: e.ingresos ?? [], preciosRemito: e.preciosRemito }).filter((r) => !aprobadas.some((a) => a.cliente === r.cliente)) : []
    const fact = [...aprobadas, ...remitos]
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
  | 'gastos_supervisores' | 'estructura' | 'aguinaldo' | 'otros' | 'drei' | 'iibb' | 'eventuales_pagados' | 'no_trabajadas'
export const RUBROS: { k: Rubro; t: string; directo: boolean; reparto: 'horas' | 'facturado' | 'persona' }[] = [
  { k: 'sueldos_vig', t: 'Sueldos de vigiladores (recibo)', directo: true, reparto: 'persona' },
  { k: 'cargas_vig', t: 'Cargas sociales de vigiladores', directo: true, reparto: 'persona' },
  { k: 'extras_vig', t: 'Extras de vigiladores (fuera de recibo)', directo: true, reparto: 'persona' },
  { k: 'eventuales_pagados', t: 'Eventuales con pago confirmado (real)', directo: true, reparto: 'persona' },
  { k: 'sin_costo', t: 'Horas de personas sin liquidación (estimado al costo directo medio)', directo: true, reparto: 'persona' },
  { k: 'sin_turnos', t: 'Vigiladores sin turnos en el mes', directo: false, reparto: 'horas' },
  { k: 'no_trabajadas', t: 'Sueldo de horas no trabajadas (licencias, ausencias o turnos faltantes)', directo: false, reparto: 'horas' },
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
  /** Eventuales del mes: horas, estimado, pagado confirmado y costo usado (una sola vez). */
  eventuales: EventualMes[]
  /** Costo de eventuales si todo fuera estimado (cálculo anterior). */
  eventualesEstimadoTodo: number
  /** Costo laboral directo por vigilador (sueldo + cargas + extras) y sus horas de turnos. */
  personasVig: { usuario_id: string; horas: number; costo: number; costoHora: number; clientes: { cliente: string; horas: number }[] }[]
  /** Quienes cuestan más de 1,3 × la mediana por hora: el exceso es sueldo de horas no trabajadas. */
  noTrabajadas: { umbralHora: number; mediana: number; n: number; exceso: number; aplicado: boolean; personas: { usuario_id: string; horas: number; costoHora: number; exceso: number }[] }
  /** Clientes cuyo costo directo por hora se aparta más del 20 % del de la empresa, con la causa principal. */
  clientesDesvio: { cliente: string; horas: number; directoHora: number; desvio: number; causa: string }[]
  /** Recibos del estudio que no están en la planilla de sueldos (costo laboral pendiente de determinar). */
  recibosFuera: { n: number; neto: number; conHoras: number }
  /** Pagos confirmados a eventuales que estaban en la estructura del mes del pago y se restaron. */
  estructuraEventuales: number
  /** Pagos bancarios del mes a personas del padrón, por tipo de conciliación. */
  /** Costo del mes por grupo económico (A–E y sin asignar): suma exactamente el costo total. */
  grupos: GrupoMes[]
  /** Personas por bloque con costo en el mes (para escalones de estructura). */
  dotacion: { vigiladores: number; supervisores: number; administrativos: number }
  /** Cargas sociales provisionadas con tasa (todos los bloques) mientras no esté el F.931 real del mes. */
  cargasProvisionadas: number
  /**
   * Horas sin costo documentado (bajas o eventuales sin liquidación ni pago identificado): NO entran al costo
   * salvo que se pida valuarlas. `estimado` es lo que costarían al costo directo medio (sólo proyección).
   */
  sinDocumentar: { horas: number; estimado: number; personas: number }
  /** Estimaciones sin respaldo excluidas del costo (p. ej. promedios del análisis anterior): sólo proyección. */
  excluidos: { concepto: string; importe: number; fuente: string }[]
  /** Naturaleza de los rubros que vienen del resultado cargado (aguinaldo, otros haberes, DReI). */
  natResultado?: Partial<Record<'aguinaldo' | 'otros' | 'drei', 'real' | 'provisionado' | 'estimado'>>
  /** Embargos judiciales depositados en el mes (costo laboral fuera del neto). */
  embargos?: number
  /** De dónde salen los gastos de supervisión del mes, y los reembolsos pagados por haberes (control). */
  gastosSupFuente?: 'planilla' | 'reembolsos' | null
  reembolsosBanco?: number
  /** Efectivo bajo custodia: egresos que pasaron a efectivo (restados) y gastos pagados en efectivo (sumados). */
  efectivoOrigen: number
  efectivoGastos: number
  /** Ingresos estimados (con su base) y facturas que no condicen con la tarifa vigente. */
  revisionIngresos: RevisionIngreso[]
  laborales: { fueraPlanilla: number; liquidado: number; eventual: number; sinCosto: number; nSinCosto: number; enBandeja: number }
  estructuraDetalle: { categoria: string; total: number }[]
  /** Pagos a personal que estaban en estructura y se restaron (ya están en sueldos, extras o eventuales). */
  estructuraPersonal: number
  /** Estructura antes de las correcciones (pagos del mes en los extractos). */
  estructuraAnterior: number
  /** De dónde sale la estructura: extractos del mes, valor cargado por el titular o análisis histórico (sin extractos). */
  estructuraFuente: 'extractos' | 'titular' | 'análisis' | 'sin dato'
  /** Estructura del análisis histórico cuando los extractos la reemplazan (para conciliar). */
  estructuraAnalisis: number | null
  /** Pago bancario de tarjetas vinculado a un resumen: sale de la estructura (se reemplaza por los consumos). */
  tarjetaPagada: number
  /** Consumos de la empresa del ciclo (entran a la estructura) y sin clasificar (se mantienen). */
  tarjetaEmpresa: number; tarjetaBandeja: number
  /** Consumos personales y percepciones a cuenta del ciclo: no son costo de la empresa. */
  tarjetaPersonal: number; tarjetaACuenta: number
  /** Gastos anuales pagados en el mes (salen) y su costo mensual normalizado (1/12, entra). */
  anualPagado: number; anualNormalizado: number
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
  /** Cómo se factura: abono fijo (el precio por hora es equivalente, no contractual), por hora o por remito. */
  modalidad: 'abono' | 'hora' | 'remito' | null
  /** Abono mensual vigente (neto de IVA), si corresponde. */
  abonoVigente: number | null
  /** Precio contractual normal por hora sin IVA (tarifa vigente; en abonos, abono ÷ horas del mes). */
  tarifaHora: number | null
  estimadoCon: IngresoMes['estimadoCon'] | null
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
  const personasVig: CostoMes['personasVig'] = []
  for (const [uid, filas] of Array.from(costosVig)) {
    const cp = filas.map((f) => costoPersona(f, tasa)).reduce((a, x) => ({ sueldo: a.sueldo + x.sueldo, cargas: a.cargas + x.cargas, extras: a.extras + x.extras }), { sueldo: 0, cargas: 0, extras: 0 })
    const ts = turnosPorUsuario.get(uid) ?? []
    const hs = suma(ts, (t) => t.horas)
    if (!hs) { tot.sin_turnos += cp.sueldo + cp.cargas + cp.extras; continue }
    tot.sueldos_vig += cp.sueldo; tot.cargas_vig += cp.cargas; tot.extras_vig += cp.extras
    if (!uid.startsWith('sin-usuario:')) personasVig.push({ usuario_id: uid, horas: hs, costo: cp.sueldo + cp.cargas + cp.extras, costoHora: (cp.sueldo + cp.cargas + cp.extras) / hs, clientes: ts.map((t) => ({ cliente: t.cliente, horas: t.horas })) })
    for (const t of ts) {
      const f = t.horas / hs, r = porCli.get(t.cliente)!
      r.sueldos_vig += cp.sueldo * f; r.cargas_vig += cp.cargas * f; r.extras_vig += cp.extras * f
    }
  }
  // Sueldo de horas no trabajadas: quien cobra el mes completo con pocas horas de turno concentra su
  // sueldo en pocas horas del cliente. Umbral: 1,3 × la mediana del costo por hora del mes.
  const ordenH = personasVig.map((p) => p.costoHora).sort((a, b) => a - b)
  const mediana = ordenH.length ? (ordenH[(ordenH.length - 1) >> 1] + ordenH[ordenH.length >> 1]) / 2 : 0
  const umbralHora = mediana * 1.3
  const excedidos = personasVig.filter((p) => mediana && p.costoHora > umbralHora).map((p) => ({ usuario_id: p.usuario_id, horas: p.horas, costoHora: p.costoHora, exceso: p.costo - umbralHora * p.horas }))
  if (e.repartirNoTrabajadas) for (const x of excedidos) {
    // Se saca de los clientes de esa persona (en proporción a sus horas) y pasa a indirecto.
    const p = personasVig.find((y) => y.usuario_id === x.usuario_id)!
    for (const cl of p.clientes) {
      const r = porCli.get(cl.cliente)!, quitar = x.exceso * (cl.horas / p.horas)
      const base = r.sueldos_vig + r.cargas_vig + r.extras_vig
      if (base > 0) for (const k of ['sueldos_vig', 'cargas_vig', 'extras_vig'] as Rubro[]) { const q = quitar * (r[k] / base); r[k] -= q; tot[k] -= q }
    }
    tot.no_trabajadas += x.exceso
  }
  const noTrabajadas: CostoMes['noTrabajadas'] = { umbralHora, mediana, n: excedidos.length, exceso: suma(excedidos, (x) => x.exceso), aplicado: Boolean(e.repartirNoTrabajadas), personas: excedidos }

  // Horas hechas por personas que no figuran en la liquidación del mes (p. ej. eventuales): sin
  // costo importado. Se valúan al costo directo medio por hora del mes, rotulado «estimado».
  const conCosto = new Set(costos.map((c) => c.usuario_id).filter(Boolean) as string[])
  const horasSinCosto = turnos.filter((t) => !t.usuario_id || !conCosto.has(t.usuario_id))
  const hDirectas = suma(turnos.filter((t) => t.usuario_id && conCosto.has(t.usuario_id)), (t) => t.horas)
  // Sin documento no hay costo: las horas sin liquidación ni pago se valúan sólo si se pide (proyección).
  const directoHoraRef = hDirectas ? (tot.sueldos_vig + tot.cargas_vig + tot.extras_vig) / hDirectas : 0
  const directoHora = e.valuarSinCosto === true ? directoHoraRef : 0
  const sinDocumentar = { horas: 0, estimado: 0, personas: 0 }
  // Eventuales: el pago confirmado reemplaza al estimado; parcial → se estima sólo lo que falta.
  const pagosEv = (e.eventuales ?? []).filter((p) => p.periodo === mes)
  const eventuales: EventualMes[] = []
  let eventualesEstimadoTodo = 0
  for (const [uid, ts] of Array.from(agrupar(horasSinCosto, (t) => t.usuario_id ?? `sin-usuario:${t.cliente}`))) {
    const h = suma(ts, (t) => t.horas)
    const est = h * directoHora
    eventualesEstimadoTodo += est
    const ps = ts[0].usuario_id ? pagosEv.filter((p) => p.usuario_id === ts[0].usuario_id) : []
    const pagado = suma(ps, (p) => p.importe_c)
    const parcial = ps.some((p) => p.parcial)
    const resto = !pagado ? est : parcial ? Math.max(0, est - pagado) : 0
    if (!pagado || parcial) { const estRef = h * directoHoraRef; sinDocumentar.horas += h; sinDocumentar.personas += 1; sinDocumentar.estimado += !pagado ? estRef : Math.max(0, estRef - pagado) }
    eventuales.push({ usuario_id: ts[0].usuario_id, horas: h, estimado: est, pagado, costo: pagado + resto, estado: !pagado ? 'estimado' : parcial ? 'parcial' : 'pagado' })
    for (const t of ts) {
      const f = h ? t.horas / h : 0, rr = porCli.get(t.cliente)!
      tot.sin_costo += resto * f; rr.sin_costo += resto * f
      tot.eventuales_pagados += pagado * f; rr.eventuales_pagados += pagado * f
    }
    void uid
  }
  // Pagos confirmados de un período en el que esa persona no tiene turnos: costo real sin horas → indirecto.
  const conHoras = new Set(horasSinCosto.map((t) => t.usuario_id).filter(Boolean) as string[])
  for (const p of pagosEv.filter((x) => !x.usuario_id || !conHoras.has(x.usuario_id))) {
    tot.sin_turnos += p.importe_c
    eventuales.push({ usuario_id: p.usuario_id, horas: 0, estimado: 0, pagado: p.importe_c, costo: p.importe_c, estado: 'pago_sin_turnos' })
  }
  const bloque = (b: Bloque) => suma(costos.filter((c) => c.bloque === b), (c) => { const x = costoPersona(c, tasa); return x.sueldo + x.cargas + x.extras })
  tot.supervision = bloque('supervisor')
  tot.administracion = bloque('administrativo')
  // Gastos de supervisión: sólo la planilla del mes. Los reembolsos bancarios son control (pueden estar
  // ya contados como excedente de supervisión en la conciliación laboral).
  const planillaGastos = suma(e.gastosSupervisores.filter((g) => g.mes === mes), (g) => g.total_c)
  const reembolsosMes = suma((e.reembolsos ?? []).filter((x) => x.mes === mes), (x) => x.importe_c)
  tot.gastos_supervisores = planillaGastos
  const gastosSupFuente: 'planilla' | 'reembolsos' | null = planillaGastos ? 'planilla' : null

  const r = e.resultado.find((x) => x.mes === mes)
  const faltan: Rubro[] = []
  const excluidos: CostoMes['excluidos'] = []
  const natResultado: NonNullable<CostoMes['natResultado']> = {}
  const deResultado = (k: 'estructura' | 'aguinaldo' | 'otros' | 'drei', rubro: Rubro) => {
    const v = r?.[k]?.v, n = r?.[k]?.nat
    if (v == null) faltan.push(rubro)
    // Un promedio estimado de aguinaldo u otros haberes no es un costo documentado: queda fuera del costo
    // (sólo en el resultado proyectado). El aguinaldo provisionado (devengado sobre un importe real) sí entra.
    if (v != null && n === 'estimado' && (k === 'aguinaldo' || k === 'otros')) { excluidos.push({ concepto: k === 'aguinaldo' ? 'Aguinaldo (estimado)' : 'Otros haberes (promedio estimado)', importe: v, fuente: r?.[k]?.fuente ?? '' }); tot[rubro] = 0; return }
    if (k !== 'estructura' && v != null) natResultado[k] = n === 'real' ? 'real' : n === 'provisionado' ? 'provisionado' : 'estimado'
    tot[rubro] = v ?? 0
  }
  deResultado('estructura', 'estructura'); deResultado('aguinaldo', 'aguinaldo'); deResultado('otros', 'otros'); deResultado('drei', 'drei')
  // Las correcciones (personal, tarjeta, anuales, eventuales, efectivo) se calculan sobre los extractos:
  // sólo son válidas si la estructura también sale de los extractos. Un valor estimado del análisis
  // histórico se reemplaza por los extractos del mes cuando están completos; el análisis queda para conciliar.
  const estRes = estructuraDeExtractos(mes, e, r)
  tot.estructura = estRes.valor ?? tot.estructura
  if (estRes.valor != null && faltan.includes('estructura')) faltan.splice(faltan.indexOf('estructura'), 1)
  const estructuraAnterior = tot.estructura
  const estructuraPersonal = Math.min(tot.estructura, Math.max(0, -suma((e.pagosPersonal ?? []).filter((p) => p.mes === mes), (p) => p.importe_c)))
  tot.estructura -= estructuraPersonal
  const tj = corregirTarjeta(mes, e, tot.estructura)
  tot.estructura += tj.tarjetaEmpresa + tj.tarjetaBandeja - tj.tarjetaPagada
  const an = anualNormalizado(mes, e.anuales ?? [])
  const anualPagado = Math.min(Math.max(0, tot.estructura), an.pagado)
  tot.estructura += an.normalizado - anualPagado
  // Pagos confirmados a eventuales: salen de la estructura del mes en que se pagaron (ya están en el costo directo).
  const estructuraEventuales = Math.min(Math.max(0, tot.estructura), suma((e.eventuales ?? []).filter((p) => p.mesPago === mes), (p) => p.importe_c))
  tot.estructura -= estructuraEventuales
  // Efectivo bajo custodia: el egreso que pasó a efectivo no es gasto; lo que se pagó con él, sí.
  const efectivoOrigen = Math.min(Math.max(0, tot.estructura), suma((e.efectivo?.origenes ?? []).filter((x) => x.mes === mes && x.enEstructura), (x) => x.importe_c))
  const efectivoGastos = suma((e.efectivo?.gastos ?? []).filter((x) => x.mes === mes), (x) => x.importe_c)
  tot.estructura += efectivoGastos - efectivoOrigen
  // Embargos judiciales: parte de la remuneración descontada del recibo (no está en el neto ni en el F.931).
  const embargos = suma((e.embargos ?? []).filter((x) => x.mes === mes), (x) => x.importe_c)
  tot.estructura += embargos
  // IIBB: 4,5 % de lo que se le factura a cada cliente (sale directo de sus ingresos).
  const tasaIibb = r?.iibb.v != null && r.ingresos.v ? r.iibb.v / r.ingresos.v : 0.045

  // Clientes equivalentes: costo directo por hora de cada cliente frente al de la empresa.
  const DIR: Rubro[] = RUBROS.filter((r) => r.directo).map((r) => r.k)
  const dirEmpresa = horasTot ? suma(DIR, (k) => tot[k]) / horasTot : 0
  const clientesDesvio: CostoMes['clientesDesvio'] = []
  for (const [cli, h] of Array.from(horasCli)) {
    if (h < 200 || !dirEmpresa) continue
    const dh = suma(DIR, (k) => porCli.get(cli)![k]) / h
    const desvio = dh / dirEmpresa - 1
    if (Math.abs(desvio) < 0.2) continue
    const exc = noTrabajadas.personas.filter((x) => personasVig.find((p) => p.usuario_id === x.usuario_id)?.clientes.some((c) => c.cliente === cli))
    const hSin = suma(horasSinCosto.filter((t) => t.cliente === cli), (t) => t.horas)
    const causa = desvio > 0 && exc.length && !noTrabajadas.aplicado ? `${exc.length} vigilador(es) cobran el mes completo con pocas horas de turno`
      : desvio > 0 && hSin / h > 0.15 ? `${Math.round(hSin)} h de eventuales o bajas estimadas`
      : desvio > 0 ? 'personal de mayor costo por hora (categoría, antigüedad o extras)' : 'personal con muchas horas o de menor costo'
    clientesDesvio.push({ cliente: cli, horas: h, directoHora: dh, desvio, causa })
  }
  const rf = (e.recibosFuera ?? []).filter((x) => x.mes === mes)
  const recibosFuera = { n: rf.length, neto: suma(rf, (x) => Math.max(0, x.neto_c)), conHoras: rf.filter((x) => x.horas > 0).length }

  // Reparto de lo indirecto.
  for (const [cli, rr] of Array.from(porCli)) {
    const fh = horasTot ? (horasCli.get(cli) ?? 0) / horasTot : 0
    const ing = ingresosMes.get(cli)?.ingresos ?? 0
    const ff = ingTot ? ing / ingTot : 0
    for (const k of ['sin_turnos', 'no_trabajadas', 'supervision', 'gastos_supervisores', 'administracion', 'estructura', 'aguinaldo', 'otros'] as Rubro[]) rr[k] = tot[k] * fh
    rr.drei = tot.drei * ff
    rr.iibb = Math.max(0, ing) * tasaIibb
  }
  tot.iibb = suma(Array.from(porCli.values()), (x) => x.iibb)

  const estructuraDetalle = (e.flujo.find((f) => f.mes === mes)?.porCategoria ?? []).filter((c) => ESTRUCTURA.includes(c.categoria)).map((c) => ({ categoria: c.categoria, total: -c.total }))
  const costoTot = suma(RUBROS, (x) => tot[x.k])
  const costo: CostoMes = {
    mes, nat: 'real', fuente: 'costos por persona importados + turnos del mes', tasaCargas: tasa, tasaCargasNat: tasaNat,
    rubros: tot, faltan, horas: horasTot, horasSinCosto: suma(horasSinCosto, (t) => t.horas), eventuales, eventualesEstimadoTodo, personasVig, noTrabajadas, clientesDesvio, recibosFuera, estructuraEventuales, laborales: resumenLaborales(mes, e.pagosLaborales ?? []), ingresos: ingTot, costo: costoTot, estructuraDetalle, estructuraPersonal,
    estructuraAnterior, estructuraFuente: estRes.fuente, estructuraAnalisis: estRes.analisis, ...tj, anualPagado, anualNormalizado: an.normalizado, grupos: [], efectivoOrigen, efectivoGastos,
    embargos, gastosSupFuente, reembolsosBanco: reembolsosMes,
    sinDocumentar: { horas: sinDocumentar.horas, estimado: Math.round(sinDocumentar.estimado), personas: sinDocumentar.personas }, excluidos, natResultado,
    cargasProvisionadas: tasaNat === 'real' ? 0 : tot.cargas_vig + suma(costos.filter((c) => c.bloque !== 'vigilador'), (c) => costoPersona(c, tasa).cargas),
    dotacion: { vigiladores: new Set(costos.filter((c) => c.bloque === 'vigilador').map((c) => c.usuario_id)).size, supervisores: new Set(costos.filter((c) => c.bloque === 'supervisor').map((c) => c.usuario_id)).size, administrativos: new Set(costos.filter((c) => c.bloque === 'administrativo').map((c) => c.usuario_id)).size },
    revisionIngresos: Array.from(ingresosMes, ([cliente, x]) => [
      ...(x.estimadoCon ? [{ cliente, tipo: 'estimado' as const, base: x.estimadoCon, importe: x.aFacturar }] : []),
      ...(x.desvioTarifa != null ? [{ cliente, tipo: 'desvio_tarifa' as const, base: 'tarifa normal vigente', importe: x.facturado, desvio: x.desvioTarifa }] : []),
    ]).flat(),
  }
  costo.grupos = gruposDelMes(mes, e, costo)
  const lista = Array.from(porCli, ([cliente, rr]) => armarMargen(mes, cliente, 'real', horasCli.get(cliente) ?? 0, ingresosMes.get(cliente), rr))
  return { costo, clientes: lista.sort((a, b) => b.ingresos - a.ingresos) }
}

/** Estructura base del mes: titular > extractos completos > análisis histórico. */
export function estructuraDeExtractos(mes: string, e: Pick<EntradaGerente, 'flujo'>, r: MesResultado | undefined): { valor: number | null; fuente: CostoMes['estructuraFuente']; analisis: number | null } {
  const est = r?.estructura
  const fl = e.flujo.find((f) => f.mes === mes)
  const ext = fl?.fuente === 'extractos' ? -suma(fl.porCategoria.filter((c) => ESTRUCTURA.includes(c.categoria)), (c) => c.total) : null
  if (est?.v != null && est.fuente === 'cargado por el titular') return { valor: est.v, fuente: 'titular', analisis: null }
  if (ext != null) return { valor: ext, fuente: 'extractos', analisis: r?.estructuraAnalisis ?? (est?.v != null && !est.fuente.startsWith('gastos reales del mes en los extractos') ? est.v : null) }
  return { valor: est?.v ?? null, fuente: est?.v != null ? 'análisis' : 'sin dato', analisis: null }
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

type IngresoMes = { facturado: number; ajuste: number; aFacturar: number; ingresos: number; estimadoCon?: 'remito' | 'abono' | 'tarifa' | 'precio_anterior'; desvioTarifa?: number; modalidad?: 'abono' | 'hora' | 'remito'; abono?: number; tarifaHora?: number }

/**
 * Abonos vigentes de un cliente en el mes, sin superponer: si hay abonos por sede (objetivo), reemplazan
 * al abono general desde la fecha en que empiezan aunque el general no se haya cerrado; de cada clave
 * (general o sede) vale sólo la última vigencia.
 */
export function abonosVigentes<T extends { concepto: string; desde: string; objetivo?: string | null }>(vig: T[]): T[] {
  const ab = vig.filter((p) => p.concepto === 'abono')
  const ultima = new Map<string, T>()
  for (const p of ab) { const k = p.objetivo ?? 'general'; const x = ultima.get(k); if (!x || p.desde > x.desde) ultima.set(k, p) }
  const porSede = Array.from(ultima.values()).filter((p) => p.objetivo)
  const desdeSedes = porSede.reduce((a, p) => (p.desde > a ? p.desde : a), '')
  const general = ultima.get('general')
  return [...porSede, ...(general && !(porSede.length && general.desde < desdeSedes) ? [general] : [])]
}
/** Revisión permanente de ingresos: estimaciones y facturas que no condicen con la tarifa vigente. */
export interface RevisionIngreso { cliente: string; tipo: 'estimado' | 'desvio_tarifa'; base: string; importe: number; desvio?: number }

/**
 * Ingresos de cada cliente en el mes = facturado (por mes de servicio) + ajustes manuales
 * + «a facturar»: si el cliente tiene horas en el mes y todavía no tiene factura ni ajuste
 * (p. ej. abonos que se facturan el 1° o el 25 del mes siguiente), se estima con sus horas ×
 * su precio por hora del último mes anterior que sí tiene factura. Rotulado «estimado».
 */
function ingresosPorCliente(mes: string, e: Pick<EntradaGerente, 'ingresos' | 'ajustes' | 'turnos' | 'preciosRemito' | 'tarifas'>) {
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
      const y0 = get(cli); y0.modalidad = 'remito'; y0.tarifaHora = pr.precio_c
      if (falta > 0) { const y = get(cli); y.aFacturar += falta; y.ingresos += falta; y.estimadoCon = 'remito' }
      continue
    }
    const vig = (e.tarifas ?? []).filter((p) => p.cliente === cli && p.desde <= medio && (!p.hasta || p.hasta >= medio))
    const abono = abonosVigentes(vig)
    const porHora = vig.filter((p) => p.concepto === 'hora').length ? vig.filter((p) => p.concepto === 'hora') : vig.filter((p) => p.concepto === 'hora_diurna' || p.concepto === 'hora_nocturna')
    // Facturado del mes contra la tarifa normal vigente: un desvío grande indica una factura de otro
    // período imputada a este mes, una tarifa de feriado o un adicional (no corrige: avisa).
    const valorAbono = suma(abono, (p) => p.precio_c)
    if (abono.length) { const y = get(cli); y.modalidad = 'abono'; y.abono = valorAbono; y.tarifaHora = valorAbono / h } else if (porHora.length) { const y = get(cli); y.modalidad = 'hora'; y.tarifaHora = suma(porHora, (p) => p.precio_c) / porHora.length }
    // Abono: lo facturado del mes debe coincidir con el abono vigente (si no, factura de otro período, ajuste o adicional).
    if (x?.facturado && abono.length && valorAbono) { const d = x.facturado / valorAbono - 1; if (Math.abs(d) > 0.05) x.desvioTarifa = d }
    if (x?.facturado && !abono.length && porHora.length) {
      const esperado = h * suma(porHora, (p) => p.precio_c) / porHora.length
      const d = esperado ? x.facturado / esperado - 1 : 0
      if (Math.abs(d) > 0.35) x.desvioTarifa = d
    }
    if (x && (x.facturado || x.ajuste)) continue
    // Tarifa contractual normal vigente en el mes (no la de feriado ni la del mes anterior):
    // abono → importe fijo; por hora → horas × tarifa (promedio de diurna/nocturna si no hay «hora»).
    if (abono.length || porHora.length) {
      const v = abono.length ? valorAbono : Math.round(h * suma(porHora, (p) => p.precio_c) / porHora.length)
      const y = get(cli); y.aFacturar += v; y.ingresos += v; y.estimadoCon = abono.length ? 'abono' : 'tarifa'
      continue
    }
    const previos = Array.from(new Set(e.ingresos.filter((i) => i.cliente === cli && i.mes < mes).map((i) => i.mes))).sort().reverse()
    const ref = previos.find((mm) => facturado(cli, mm) > 0 && horas(cli, mm) > 0)
    if (!ref) continue
    const v = Math.round(h * (facturado(cli, ref) / horas(cli, ref)))
    const y = get(cli); y.aFacturar += v; y.ingresos += v; y.estimadoCon = 'precio_anterior'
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
    // Sin ingresos identificados no hay precio (no es cero): queda en la bandeja hasta conciliarlo.
    precioHora: horas && ingresos ? ingresos / horas : null, costoHora: horas ? costo / horas : null, margenHora: horas ? margen / horas : null,
    margen, margenPct: ingresos ? margen / ingresos : null,
    modalidad: ing?.modalidad ?? null, abonoVigente: ing?.abono ?? null, tarifaHora: ing?.tarifaHora ?? null, estimadoCon: ing?.estimadoCon ?? null,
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
    costo: { mes, nat: 'estimado', fuente: `estimado: costo medio por hora de ${ref.costo.mes.slice(0, 7)} × horas del mes`, tasaCargas: ref.costo.tasaCargas, tasaCargasNat: 'estimado', rubros: tot, faltan: [], horas, horasSinCosto: 0, sinDocumentar: { horas: 0, estimado: 0, personas: 0 }, excluidos: [], eventuales: [], eventualesEstimadoTodo: 0, personasVig: [], noTrabajadas: { umbralHora: 0, mediana: 0, n: 0, exceso: 0, aplicado: false, personas: [] }, clientesDesvio: [], recibosFuera: { n: 0, neto: 0, conHoras: 0 }, estructuraEventuales: 0, laborales: resumenLaborales(mes, []), ingresos: ingTot, costo: suma(RUBROS, (x) => tot[x.k]), estructuraDetalle: [], estructuraPersonal: 0, estructuraAnterior: 0, estructuraFuente: 'sin dato', estructuraAnalisis: null, ...corregirTarjeta(mes, e, 0, false), anualPagado: 0, anualNormalizado: 0, grupos: [], revisionIngresos: [], efectivoOrigen: 0, efectivoGastos: 0, dotacion: { vigiladores: 0, supervisores: 0, administrativos: 0 }, cargasProvisionadas: 0 },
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
    beneficiariosCheque: e.beneficiariosCheque ?? [],
    deuda: deudaPorCliente(e),
    facturadoCobrado: facturadoVsCobrado(e),
    socios: personalesPorSocio(e),
    plazos: e.plazos,
    antiguedad: e.antiguedad ?? {},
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

// ---------------------------------------------------------------------------- auditoría del costo por hora
export type GrupoAuditoria = 'directo' | 'indirecto'
export interface FilaAuditoria {
  grupo: GrupoAuditoria
  concepto: string
  importe: number
  /** Importe ÷ horas del mes (null sin horas). */
  hora: number | null
  /** Mismo concepto en el mes de comparación, por hora (null si no hay mes o no tiene horas). */
  horaAnterior: number | null
  fuente: string
  formula: string
  nat: Naturaleza
  duplicacion: string
  /** Fila de detalle de otra (se muestra sangrada; no suma al total). */
  detalle?: boolean
}
export interface ControlAuditoria { control: string; ok: boolean | null; detalle: string }
export interface Auditoria {
  mes: string; mesAnterior: string | null; horas: number; horasAnterior: number | null
  filas: FilaAuditoria[]
  directo: number; indirecto: number; costo: number
  controles: ControlAuditoria[]
}

/**
 * Cuadro de auditoría del costo por hora de un mes: cada componente con su importe, costo por hora,
 * fuente, fórmula, naturaleza y riesgo de duplicación, más los controles de coherencia. No calcula
 * nada nuevo: descompone lo que ya calculó calcularMes (mismas cifras que el tablero).
 */
/**
 * Control permanente de duplicaciones: para cada componente, qué fuente se usa y cuál se descarta.
 * Principio: cada costo se cuenta una sola vez aunque lo registren varias fuentes.
 */
export function controlesDuplicacion(k: CostoMes, m: (v: number) => string): ControlAuditoria[] {
  const ev = k.eventuales
  const n = (st: EventualMes['estado']) => ev.filter((x) => x.estado === st).length
  const est = ev.filter((x) => x.estado === 'estimado')
  return [
    { control: 'Eventuales: el pago confirmado reemplaza al estimado', ok: n('pago_sin_turnos') ? false : est.length ? null : true,
      detalle: `${n('pagado')} con pago completo (${m(suma(ev.filter((x) => x.estado === 'pagado'), (x) => x.pagado))}) · ${n('parcial')} parciales (se estima sólo lo que falta) · ${est.length} sin pago identificado (estimado ${m(suma(est, (x) => x.costo))})${n('pago_sin_turnos') ? ` · ${n('pago_sin_turnos')} pago(s) sin turnos en el período: revisar el período` : ''} · pagos restados de la estructura ${m(k.estructuraEventuales)}` },
    { control: 'Vigiladores, supervisores y administrativos: liquidación, no extractos', ok: true, detalle: `haberes acreditados fuera del costo · transferencias individuales a personas del padrón (por CUIL o nombre, ambos bancos) conciliadas con la liquidación o con el estimado de eventuales y restadas de la estructura ${m(k.estructuraPersonal)}` },
    { control: 'Transferencias individuales a personal (ambos bancos, por CUIL o nombre)', ok: k.laborales.nSinCosto ? null : true, detalle: `conciliadas con la liquidación ${m(k.laborales.liquidado)} · por encima de lo que registra la planilla (cuentan como costo laboral) ${m(k.laborales.fueraPlanilla)} · con eventuales ${m(k.laborales.eventual)} · sin costo laboral en el período (quedan como costo, revisar) ${m(k.laborales.sinCosto)} en ${k.laborales.nSinCosto} pago(s)${k.laborales.enBandeja ? ` · en la bandeja ${m(k.laborales.enBandeja)}` : ''}` },
    { control: 'Costo laboral compatible con las horas registradas', ok: k.noTrabajadas.n ? (k.noTrabajadas.aplicado ? true : null) : true,
      detalle: `mediana ${Math.round(k.noTrabajadas.mediana / 100).toLocaleString('es-AR')} $/h · ${k.noTrabajadas.n} vigilador(es) superan 1,3 × la mediana (cobran el mes con pocas horas de turno): exceso ${m(k.noTrabajadas.exceso)} ${k.noTrabajadas.aplicado ? 'repartido entre todos los clientes' : 'cargado a sus clientes'}` },
    { control: 'Clientes con servicio equivalente: costo directo por hora', ok: k.clientesDesvio.length ? null : true,
      detalle: k.clientesDesvio.length ? k.clientesDesvio.map((x) => `${x.cliente} ${x.desvio > 0 ? '+' : ''}${Math.round(x.desvio * 100)} % (${x.causa})`).join(' · ') : 'ningún cliente con más de 200 h se aparta más del 20 % del costo directo por hora de la empresa' },
    { control: 'Recibos del estudio fuera de la planilla de sueldos', ok: k.recibosFuera.neto > 0 ? false : true,
      detalle: k.recibosFuera.n ? `${k.recibosFuera.n} recibo(s) por ${m(k.recibosFuera.neto)} de neto no están en la planilla (${k.recibosFuera.conHoras} con turnos en el mes): costo laboral pendiente de determinar (p. ej. liquidaciones finales de bajas)` : 'todos los recibos del estudio están en la planilla' },
    { control: 'Extras: planilla de sueldos, no transferencias', ok: true, detalle: 'las transferencias a personal de la app cargadas como proveedores se restan de la estructura' },
    { control: 'Cargas sociales: una sola fuente', ok: true, detalle: k.tasaCargasNat === 'real' ? 'F.931 real del mes; los VEP quedan fuera' : 'tasa provisionada; los VEP quedan fuera' },
    { control: 'Tarjetas: consumos, no el pago', ok: true, detalle: `pago con resumen restado ${m(k.tarjetaPagada)} · consumos de empresa ${m(k.tarjetaEmpresa)} y sin clasificar ${m(k.tarjetaBandeja)}` },
    { control: 'Honorarios y gastos anuales: una cuota por mes', ok: true, detalle: `pagado ${m(k.anualPagado)} fuera · normalizado ${m(k.anualNormalizado)} dentro` },
    { control: 'Gastos de supervisión: planilla, no reintegros', ok: true, detalle: 'los reintegros por banco a supervisores de la app se restan de la estructura (pagos a personal)' },
    (() => { const t = suma(k.grupos, (x) => x.importe), sa = suma(k.grupos.filter((x) => x.grupo === 'sin_asignar'), (x) => x.importe)
      return { control: 'Estructura económica: cada peso en un solo grupo', ok: Math.abs(t - k.costo) > 100 ? false : sa > 0 ? null : true,
        detalle: `grupos A–E ${m(t)} contra costo ${m(k.costo)} · sin grupo asignado ${m(sa)} (${k.costo ? Math.round(sa / k.costo * 1000) / 10 : 0} % del costo; cuenta en el total, se ve aparte) · extraordinarios ${m(suma(k.grupos.filter((x) => x.grupo === 'extraordinario'), (x) => x.importe))} fuera del costo habitual` } })(),
    (() => { const est = k.revisionIngresos.filter((x) => x.tipo === 'estimado'), des = k.revisionIngresos.filter((x) => x.tipo === 'desvio_tarifa'), ant = est.filter((x) => x.base === 'precio_anterior')
      return { control: 'Ingresos: período documentado y tarifa normal vigente', ok: des.length ? false : ant.length ? null : true,
        detalle: `${est.length} cliente(s) sin factura del mes, estimados (${m(suma(est, (x) => x.importe))}): ${est.filter((x) => x.base !== 'precio_anterior').length} con tarifa o abono vigente, ${ant.length} con el precio del último mes facturado${des.length ? ` · facturado lejos de la tarifa normal: ${des.map((x) => `${x.cliente} ${x.desvio! > 0 ? '+' : ''}${Math.round(x.desvio! * 100)} %`).join(', ')} (otra factura del período, feriado o adicional)` : ''}` } })(),
    { control: 'Impuestos: DReI por débitos, IIBB calculado, VEP fuera', ok: true, detalle: 'los VEP (cargas, IVA y Ganancias) no suman al costo' },
  ]
}

export function auditoriaCosto(c: CalculoMes, ant: CalculoMes | null, flujo?: MesFlujo | null): Auditoria {
  const k = c.costo, a = ant?.costo ?? null
  const ph = (v: number, h: number | null | undefined) => (h ? v / h : null)
  const tasa = `${(k.tasaCargas * 100).toLocaleString('es-AR', { maximumFractionDigits: 2 })} %`
  const hDir = k.horas - k.horasSinCosto
  const fila = (grupo: GrupoAuditoria, r: Rubro, concepto: string, fuente: string, formula: string, nat: Naturaleza, duplicacion: string): FilaAuditoria => ({
    grupo, concepto, importe: k.rubros[r], hora: ph(k.rubros[r], k.horas), horaAnterior: a ? ph(a.rubros[r], a.horas) : null, fuente, formula, nat, duplicacion,
  })
  const faltaONat = (r: Rubro, nat: Naturaleza): Naturaleza => (k.faltan.includes(r) ? 'falta' : nat)
  const cat = (x: CostoMes | null, n: string) => x?.estructuraDetalle.find((d) => d.categoria === n)?.total ?? 0
  const filas: FilaAuditoria[] = [
    fila('directo', 'sueldos_vig', 'Sueldos de vigiladores (recibo)', 'Sueldos por persona importados (planilla de sueldos del mes, bloque vigilador o baja) cruzados con los turnos',
      'Σ sueldo de recibo de cada vigilador con turnos en el mes', 'real', 'No: los pagos de haberes del banco (categoría SUELDOS) no entran en la estructura ni en gastos bancarios'),
    fila('directo', 'cargas_vig', 'Cargas sociales de vigiladores', k.tasaCargasNat === 'real' ? 'F.931 real del mes ÷ sueldos de recibo del mes' : 'Sin F.931 real del mes: tasa provisionada',
      `sueldo de recibo × ${tasa}`, k.tasaCargasNat, 'No: los VEP pagados (IMPUESTOS Y CARGAS) quedan fuera del costo del período; las cargas salen sólo de esta tasa'),
    fila('directo', 'extras_vig', 'Extras de vigiladores (fuera de recibo)', 'Sueldos por persona importados (columna extras)', 'Σ extras de cada vigilador con turnos en el mes', 'real',
      'No: los pagos de extras por banco a personal de la app se restan de la estructura (ver «pagos a personal»)'),
    fila('directo', 'eventuales_pagados', 'Eventuales con pago confirmado', 'Pagos bancarios confirmados como pago a eventuales (categoría EVENTUALES), imputados al período trabajado',
      'Σ pagos confirmados del período (reemplazan al estimado de esas horas)', 'real', 'No: el pago sale de la estructura del mes en que se pagó y el estimado de esas horas no se suma'),
    fila('directo', 'sin_costo', 'Eventuales y horas sin liquidación (estimado)', `${Math.round(k.horasSinCosto).toLocaleString('es-AR')} h de turnos de personas que no figuran en la liquidación del mes`,
      `horas sin liquidación × costo directo medio (${hDir > 0 ? Math.round((k.rubros.sueldos_vig + k.rubros.cargas_vig + k.rubros.extras_vig) / hDir).toLocaleString('es-AR') : '—'} $/h)`, k.horasSinCosto ? 'estimado' : 'real',
      'Posible si a esas personas también se les pagó por banco con un nombre que no coincide con el personal de la app: ese pago quedaría en proveedores'),
    fila('indirecto', 'sin_turnos', 'Vigiladores sin turnos en el mes', 'Sueldos por persona de vigiladores sin turnos (o sin usuario de la app)', 'sueldo × (1 + cargas) + extras', 'real', 'No'),
    fila('indirecto', 'supervision', 'Supervisión (sueldos, cargas y extras)', 'Sueldos por persona importados (bloque supervisor)', `sueldo × (1 + ${tasa}) + extras`, 'real',
      'No, salvo pagos por banco a supervisores cargados como proveedores: se restan si el nombre coincide con el personal de la app'),
    fila('indirecto', 'gastos_supervisores', 'Gastos de supervisores (planilla)', 'Planilla de gastos de supervisores cargada en Mis finanzas', 'Σ gastos del mes', faltaONat('gastos_supervisores', k.rubros.gastos_supervisores ? 'real' : 'falta'),
      'Posible si esos reintegros también se pagaron por banco como proveedores'),
    fila('indirecto', 'administracion', 'Administración (sueldos, cargas y extras)', 'Sueldos por persona importados (bloque administrativo)', `sueldo × (1 + ${tasa}) + extras`, 'real', 'No'),
  ]
  // Estructura: pagado en el mes por categoría y correcciones.
  const est = k.rubros.estructura, estA = a?.rubros.estructura ?? null
  filas.push({ grupo: 'indirecto', concepto: 'Estructura (corregida)', importe: est, hora: ph(est, k.horas), horaAnterior: a && estA != null ? ph(estA, a.horas) : null,
    fuente: 'Extractos bancarios del mes (proveedores, tarjeta, servicios, seguros, honorarios, gastos bancarios)', formula: 'pagado en el mes − pagos a personal − pago de tarjetas con resumen + consumos de empresa del ciclo + consumos sin clasificar − gastos anuales pagados + gastos anuales ÷ 12',
    nat: faltaONat('estructura', 'real'), duplicacion: 'Ver el detalle: cada corrección evita una duplicación' })
  const cats = Array.from(new Set([...k.estructuraDetalle.map((d) => d.categoria), ...(a?.estructuraDetalle ?? []).map((d) => d.categoria)]))
  const dupCat: Record<string, string> = {
    'PROVEEDORES': 'Cheques sin beneficiario no se pueden cruzar; pagos a personal de la app se restan abajo',
    'TARJETA DE CRÉDITO': 'El pago de un resumen importado se reemplaza por sus consumos (abajo); los débitos sin resumen quedan por lo pagado',
    'GASTOS BANCARIOS': 'No incluye sueldos: son impuesto a los débitos y créditos, comisiones e intereses',
  }
  for (const n of cats) filas.push({ grupo: 'indirecto', detalle: true, concepto: `· ${n.charAt(0) + n.slice(1).toLowerCase()} (pagado en el mes)`, importe: cat(k, n), hora: ph(cat(k, n), k.horas), horaAnterior: a ? ph(cat(a, n), a.horas) : null,
    fuente: 'Extractos bancarios clasificados', formula: 'Σ débitos del mes de la categoría', nat: 'real', duplicacion: dupCat[n] ?? 'No' })
  const corr: [string, number, number | null, string, Naturaleza, string][] = [
    ['· − Pagos a personal de la app', -k.estructuraPersonal, a ? -a.estructuraPersonal : null, 'pagos clasificados como estructura cuyo beneficiario coincide con un empleado', 'real', 'Evita contar dos veces sueldos, extras y eventuales'],
    ['· − Pagos a eventuales confirmados (van al costo directo)', -k.estructuraEventuales, a ? -a.estructuraEventuales : null, 'pagos de la categoría EVENTUALES del mes del pago', 'real', 'Evita contar el pago y el estimado'],
    ['· − Pago bancario de tarjetas con resumen importado', -k.tarjetaPagada, a ? -a.tarjetaPagada : null, 'débitos vinculados a un resumen (mes del débito)', 'real', 'Evita contar el pago y los consumos'],
    ['· + Consumos de tarjeta de la empresa', k.tarjetaEmpresa, a ? a.tarjetaEmpresa : null, 'consumos clasificados como empresa (mes del ciclo del resumen)', 'real', 'No: los personales y las percepciones quedan fuera'],
    ['· − Gastos anuales pagados en el mes (quedan en la caja)', -k.anualPagado, a ? -a.anualPagado : null, 'pagos de conceptos anuales indicados por el titular (p. ej. balance anual)', 'real', 'Evita cargar todo el gasto anual en el mes del pago'],
    ['· + Gastos anuales normalizados (1/12 por mes)', k.anualNormalizado, a ? a.anualNormalizado : null, 'pago anual ÷ 12 (pagado en los 12 meses previos, o el próximo pago)', 'estimado', 'No: reemplaza al pago del mes'],
    ['· + Consumos de tarjeta sin clasificar', k.tarjetaBandeja, a ? a.tarjetaBandeja : null, 'consumos todavía sin clasificar: se mantienen hasta que el titular decida', 'estimado', 'Posible: pueden ser personales'],
  ]
  for (const [concepto, v, va, formula, nat, dup] of corr) filas.push({ grupo: 'indirecto', detalle: true, concepto, importe: v, hora: ph(v, k.horas), horaAnterior: a && va != null ? ph(va, a.horas) : null,
    fuente: 'Resúmenes de tarjeta y extractos', formula, nat, duplicacion: dup })
  filas.push(
    fila('indirecto', 'aguinaldo', 'Aguinaldo', 'Importe cargado por el titular', 'importe manual (no se calcula)', faltaONat('aguinaldo', 'real'), 'No'),
    fila('indirecto', 'otros', 'Otros haberes', 'Importe cargado por el titular o el análisis', 'importe manual', faltaONat('otros', 'real'), 'No'),
    fila('indirecto', 'drei', 'DReI', 'Débitos DReI del mes en los extractos', 'Σ débitos DReI (neto de débitos rechazados)', faltaONat('drei', 'real'), 'No (gasto sin controles especiales, criterio del titular)'),
    fila('indirecto', 'iibb', 'IIBB', 'Ingresos del mes de cada cliente', 'ingresos × 4,5 %', 'estimado', 'No'),
  )
  const suma = (g: GrupoAuditoria) => filas.filter((f) => f.grupo === g && !f.detalle).reduce((s, f) => s + f.importe, 0)
  const directo = suma('directo'), indirecto = suma('indirecto')
  const cliCosto = c.clientes.reduce((s, x) => s + x.costo, 0)
  const cliIng = c.clientes.reduce((s, x) => s + x.ingresos, 0)
  const fact = c.clientes.reduce((s, x) => s + x.facturado, 0), aj = c.clientes.reduce((s, x) => s + x.ajuste, 0), af = c.clientes.reduce((s, x) => s + x.aFacturar, 0)
  const cat2 = (n: string) => -((flujo?.porCategoria ?? []).find((x) => x.categoria === n)?.total ?? 0)
  const m = (v: number) => `${(v / 1e8).toLocaleString('es-AR', { maximumFractionDigits: 1 })} M$`
  const controles: ControlAuditoria[] = [
    { control: 'Directo + indirecto = costo total', ok: Math.abs(directo + indirecto - k.costo) < 100, detalle: `${m(directo)} + ${m(indirecto)} = ${m(directo + indirecto)} · costo total ${m(k.costo)}` },
    { control: 'Costo repartido entre clientes = costo total de la empresa', ok: Math.abs(cliCosto - k.costo) < 100, detalle: `Σ clientes ${m(cliCosto)} · empresa ${m(k.costo)}` },
    { control: 'Ingresos de clientes = ingresos del mes', ok: Math.abs(cliIng - k.ingresos) < 100, detalle: `facturado ${m(fact)} + ajustes ${m(aj)} + a facturar (estimado) ${m(af)} = ${m(cliIng)}` },
    { control: 'Sueldos fuera de gastos bancarios y de la estructura', ok: true, detalle: `Haberes pagados por banco en el mes ${m(cat2('SUELDOS'))}: no suman al costo (el costo usa la liquidación)` },
    { control: 'VEP fuera del costo (las cargas salen de la tasa)', ok: true, detalle: `VEP y cargas pagados en el mes ${m(cat2('IMPUESTOS Y CARGAS'))}: no suman al costo · cargas del costo ${m(k.rubros.cargas_vig)} (vigiladores) con tasa ${tasa} ${k.tasaCargasNat === 'real' ? '(F.931 real)' : '(provisionada)'}` },
    { control: 'Gastos personales de tarjeta excluidos', ok: true, detalle: `personales del ciclo ${m(k.tarjetaPersonal)} fuera del costo · percepciones a cuenta ${m(k.tarjetaACuenta)} fuera · sin clasificar ${m(k.tarjetaBandeja)} dentro (pendientes de clasificar)` },
    { control: 'Gastos personales y retiros del banco excluidos', ok: true, detalle: `personales ${m(Math.abs(flujo?.personales ?? 0))} y retiros de socios ${m(Math.abs(flujo?.socios ?? 0))} fuera del costo` },
    ...controlesDuplicacion(k, m),
    { control: 'Gasto pagado y costo mensual normalizado', ok: true, detalle: `gastos anuales pagados en el mes ${m(k.anualPagado)} (en la caja) · costo mensual normalizado ${m(k.anualNormalizado)} (en el costo)` },
    { control: 'Rubros sin dato en el mes', ok: k.faltan.length === 0, detalle: k.faltan.length ? `cuentan 0: ${k.faltan.map((r) => RUBROS.find((x) => x.k === r)?.t).join(', ')}` : 'ninguno' },
  ]
  return { mes: k.mes, mesAnterior: a?.mes ?? null, horas: k.horas, horasAnterior: a?.horas ?? null, filas, directo, indirecto, costo: k.costo, controles }
}

/**
 * Finanzas — resúmenes de tarjeta de crédito (sin dependencias, sin datos reales).
 *
 * Lee el texto del resumen (pdf.js en el navegador / `pdftotext -raw`), controla que cierre contra
 * los totales del banco, concilia el resumen con su pago bancario y calcula el costo de la empresa
 * desde los consumos, sin duplicar el pago. Importes en centavos con signo (consumo > 0).
 */
import { aCentavos } from './lectores'
import { centroPeriodo } from './tablero'
import { escaparRe, normalizar } from './clasificador'

export interface ConsumoLeido {
  n: number
  tipo: 'consumo' | 'impuesto' | 'comision'
  tarjeta: string | null // últimos 4
  fecha: string
  comercio: string // texto completo de la referencia
  marca: string | null // *, K, F, E (marca del banco)
  cuota: number | null; cuotas: number | null
  comprobante: string | null
  ars_c: number; usd_c: number
  moneda_origen: string | null // moneda del consumo cuando no es en pesos (USD, EUR, COP…)
}

export interface TitularLeido { tarjeta: string; titular: string; ars_c: number; usd_c: number }

export interface ResumenLeido {
  emisor: string
  cierre: string; vencimiento: string
  cierre_anterior: string | null; vencimiento_anterior: string | null
  proximo_cierre: string | null; proximo_vencimiento: string | null
  saldo_anterior_ars_c: number; saldo_anterior_usd_c: number
  pagos_ars_c: number; pagos_usd_c: number
  total_ars_c: number; total_usd_c: number
  cuotas_a_vencer: { mes: string; importe_c: number; desde?: boolean }[]
}

export interface LecturaTarjeta {
  resumen: ResumenLeido | null
  titulares: TitularLeido[]
  consumos: ConsumoLeido[]
  errores: string[]
  control: { cierraTotal: boolean; cierraTarjetas: boolean; cierraUsd: boolean; consumos: number }
}

const MESES_CORTOS: Record<string, string> = { ene: '01', feb: '02', mar: '03', abr: '04', may: '05', jun: '06', jul: '07', ago: '08', sep: '09', set: '09', oct: '10', nov: '11', dic: '12' }
const MESES_LARGOS: Record<string, string> = { enero: '01', febrero: '02', marzo: '03', abril: '04', mayo: '05', junio: '06', julio: '07', agosto: '08', septiembre: '09', setiembre: '09', octubre: '10', noviembre: '11', diciembre: '12' }
const sinAcentos = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '')
const isoCorta = (d: string, mmm: string, aa: string) => { const m = MESES_CORTOS[sinAcentos(mmm).toLowerCase().slice(0, 3)]; return m ? `20${aa}-${m}-${d}` : null }
const isoNum = (f: string) => `20${f.slice(6, 8)}-${f.slice(3, 5)}-${f.slice(0, 2)}`

const IMPORTE = '-?[\\d.]+,\\d{2}'
const RE_CONSUMO = new RegExp(`^(\\d{2}-\\d{2}-\\d{2}) (?:([*KFE]) )?(.*?)(?: (\\d{2})/(\\d{2}))? (\\d{6}) (${IMPORTE})$`)
const RE_EXTRANJERA = new RegExp(`(USD|EUR|COP|VES|BRL|CLP|UYU|PYG|PEN|MXN|GBP|BOB)\\s?(${IMPORTE})$`)
const RE_TOTAL_TARJETA = new RegExp(`^TARJETA (\\d{4}) Total Consumos de (.+?) (${IMPORTE}) (${IMPORTE})$`)
const RE_CARGO = new RegExp(`^(\\d{2}-\\d{2}-\\d{2}) (.+?) (${IMPORTE})$`)
const RE_FECHA_LARGA = /(\d{2})-([A-Za-zÁÉÍÓÚáéíóú]{3})-(\d{2})/g

/** Emisor por el encabezado (no depende de nombres ni números de cuenta). */
function emisorDe(texto: string): string | null {
  const t = sinAcentos(texto.slice(0, 2000)).toUpperCase()
  const banco = /GALICIA|30-50000173-5/.test(t) ? 'galicia' : null
  if (!banco) return null
  if (/VISA BUSINESS/.test(t)) return `${banco}_visa_business`
  if (/VISA/.test(t)) return `${banco}_visa`
  if (/MASTER/.test(t)) return `${banco}_master`
  if (/AMERICAN EXPRESS|AMEX/.test(t)) return `${banco}_amex`
  return null
}

export function leerResumenTarjeta(texto: string): LecturaTarjeta {
  const lineas = texto.split(/\r?\n/).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean)
  const errores: string[] = []
  const consumos: ConsumoLeido[] = []
  const titulares: TitularLeido[] = []
  const vacio = (): LecturaTarjeta => ({ resumen: null, titulares, consumos, errores, control: { cierraTotal: false, cierraTarjetas: false, cierraUsd: false, consumos: 0 } })
  const emisor = emisorDe(texto)
  if (!emisor) { errores.push('No parece un resumen de tarjeta de crédito de Galicia'); return vacio() }

  // Fechas del ciclo: las seis primeras «dd-Mmm-aa» del encabezado (cierre y vto. anterior, actual, próximo).
  const iCons = lineas.findIndex((l) => /^CONSOLIDADO/i.test(l))
  const cab = lineas.slice(0, iCons > 0 ? iCons : 30).join(' ')
  const fechas = Array.from(cab.matchAll(RE_FECHA_LARGA)).map((m) => isoCorta(m[1], m[2], m[3])).filter(Boolean) as string[]
  if (fechas.length < 4) { errores.push('No se encontraron las fechas de cierre y vencimiento'); return vacio() }

  let saldoAnt = { ars: 0, usd: 0 }, pagos = { ars: 0, usd: 0 }, total: { ars: number; usd: number } | null = null
  let tarjetaPend: ConsumoLeido[] = []
  let enConsumos = false
  let n = 0
  for (const l of lineas) {
    if (/^DETALLE DEL CONSUMO/i.test(l)) { enConsumos = true; continue }
    const sa = l.match(new RegExp(`^SALDO ANTERIOR (${IMPORTE})(?: (${IMPORTE}))?$`))
    if (sa) { saldoAnt = { ars: aCentavos(sa[1]), usd: sa[2] ? aCentavos(sa[2]) : 0 }; continue }
    const pg = l.match(new RegExp(`^(\\d{2}-\\d{2}-\\d{2}) SU PAGO EN (PESOS|USD) (${IMPORTE})$`))
    if (pg) { if (pg[2] === 'USD') pagos.usd += aCentavos(pg[3]); else pagos.ars += aCentavos(pg[3]); continue }
    const tp = l.match(new RegExp(`^TOTAL A PAGAR (${IMPORTE})(?: (${IMPORTE}))?$`))
    if (tp) { total = { ars: aCentavos(tp[1]), usd: tp[2] ? aCentavos(tp[2]) : 0 }; break }
    if (!enConsumos) continue
    const tt = l.match(RE_TOTAL_TARJETA)
    if (tt) {
      const t = { tarjeta: tt[1], titular: tt[2].trim(), ars_c: aCentavos(tt[3]), usd_c: aCentavos(tt[4]) }
      titulares.push(t)
      for (const c of tarjetaPend) c.tarjeta = t.tarjeta
      const sa2 = tarjetaPend.reduce((a, c) => a + c.ars_c, 0), su2 = tarjetaPend.reduce((a, c) => a + c.usd_c, 0)
      if (sa2 !== t.ars_c || su2 !== t.usd_c) errores.push(`Los consumos de la tarjeta terminada en ${t.tarjeta} no suman su total`)
      tarjetaPend = []
      continue
    }
    if (!/^\d{2}-\d{2}-\d{2} /.test(l)) continue
    const m = l.match(RE_CONSUMO)
    if (m) {
      const ref = m[3].trim()
      const ext = ref.match(RE_EXTRANJERA)
      const imp = aCentavos(m[7])
      const c: ConsumoLeido = {
        n: ++n, tipo: 'consumo', tarjeta: null, fecha: isoNum(m[1]), comercio: ref, marca: m[2] ?? null,
        cuota: m[4] ? Number(m[4]) : null, cuotas: m[5] ? Number(m[5]) : null, comprobante: m[6],
        ars_c: ext ? 0 : imp, usd_c: ext ? imp : 0, moneda_origen: ext ? ext[1] : null,
      }
      consumos.push(c); tarjetaPend.push(c)
      continue
    }
    // Después del último total por tarjeta: impuestos, comisiones e intereses del resumen.
    const cg = l.match(RE_CARGO)
    if (cg && titulares.length && !tarjetaPend.length) {
      const ref = cg[2].trim()
      consumos.push({ n: ++n, tipo: /COMISI|INTERES|CARGO/i.test(sinAcentos(ref)) ? 'comision' : 'impuesto', tarjeta: null, fecha: isoNum(cg[1]), comercio: ref, marca: null,
        cuota: null, cuotas: null, comprobante: null, ars_c: aCentavos(cg[3]), usd_c: 0, moneda_origen: null })
      continue
    }
    errores.push(`Línea de consumo ilegible: ${l.slice(0, 12)}…`)
  }
  if (!total) { errores.push('No se encontró el total a pagar'); return vacio() }
  if (tarjetaPend.length) errores.push('Hay consumos sin el total de su tarjeta')

  const sumaArs = consumos.reduce((a, c) => a + c.ars_c, 0), sumaUsd = consumos.reduce((a, c) => a + c.usd_c, 0)
  const cierraTotal = saldoAnt.ars + pagos.ars + sumaArs === total.ars
  const cierraUsd = saldoAnt.usd + pagos.usd + sumaUsd === total.usd
  if (!cierraTotal) errores.push('El total en pesos no cierra: saldo anterior + pagos + consumos ≠ total a pagar')
  if (!cierraUsd) errores.push('El total en dólares no cierra: saldo anterior + pagos + consumos ≠ total a pagar')

  const [cAnt, vAnt, cierre, venc, pCierre, pVenc] = fechas
  const resumen: ResumenLeido = {
    emisor, cierre, vencimiento: venc, cierre_anterior: cAnt ?? null, vencimiento_anterior: vAnt ?? null, proximo_cierre: pCierre ?? null, proximo_vencimiento: pVenc ?? null,
    saldo_anterior_ars_c: saldoAnt.ars, saldo_anterior_usd_c: saldoAnt.usd, pagos_ars_c: pagos.ars, pagos_usd_c: pagos.usd,
    total_ars_c: total.ars, total_usd_c: total.usd, cuotas_a_vencer: cuotasAVencer(lineas),
  }
  return { resumen, titulares, consumos, errores, control: { cierraTotal, cierraUsd, cierraTarjetas: !errores.some((e) => /no suman/.test(e)), consumos: consumos.length } }
}

/** Bloque «Cuotas a vencer»: meses y montos que informa el banco (el último es «a partir de»). */
function cuotasAVencer(lineas: string[]): ResumenLeido['cuotas_a_vencer'] {
  const i = lineas.findIndex((l) => /^Cuotas a vencer/i.test(l))
  if (i < 0) return []
  const bloque = lineas.slice(i + 1, i + 6).join(' ')
  const corte = bloque.search(/Las nuevas|Estos precios|Le informamos/i)
  const txt = corte > 0 ? bloque.slice(0, corte) : bloque
  const meses = Array.from(txt.matchAll(/([A-Za-zÁÉÍÓÚáéíóú]+)\/(\d{2})/g)).map((m) => { const mm = MESES_LARGOS[sinAcentos(m[1]).toLowerCase()]; return mm ? `20${m[2]}-${mm}-01` : null })
  const montos = Array.from(txt.matchAll(/\$\s?([\d.]+,\d{2})/g)).map((m) => aCentavos(m[1]))
  const out: ResumenLeido['cuotas_a_vencer'] = []
  for (let k = 0; k < Math.min(meses.length, montos.length); k++) if (meses[k]) out.push({ mes: meses[k]!, importe_c: montos[k], ...(k === meses.length - 1 && /A partir de/i.test(txt) ? { desde: true } : {}) })
  return out
}

/** Errores que impiden importar (nada se guarda si aparece alguno). */
export const bloqueantesTarjeta = (l: LecturaTarjeta) => l.errores.filter((e) => /no cierra|no suman|ilegible|no se encontr|no parece|sin el total/i.test(e))

/**
 * Nombre del comercio sin los identificadores variables (número de operación, importe en moneda
 * extranjera, códigos con dígitos): agrupa y sirve de condición para las reglas.
 */
export function comercioBase(ref: string): string {
  let t = sinAcentos(ref).toUpperCase().replace(RE_EXTRANJERA, '').trim()
  t = t.replace(/\b(USD|EUR|COP|VES|BRL)$/, '').trim()
  const palabras = t.split(' ').map((w) => { const i = w.indexOf('*'); return i > 0 && /\d/.test(w.slice(i + 1)) ? w.slice(0, i + 1) : w }).filter((w) => !(/\d/.test(w) && w.replace(/[^A-Z0-9]/g, '').length >= 3) && !/^[%()$]+$/.test(w))
  const base = palabras.join(' ').replace(/\s*\*\s*$/, '').replace(/[\s.,(]+$/, '').trim()
  return base || t
}

/** Condición de la regla «mismo comercio»: sus palabras en orden, sin los identificadores variables. */
export const condicionComercio = (comercio: string) => ({ re: '^' + comercioBase(comercio).split(' ').filter(Boolean).map((w) => escaparRe(normalizar(w))).join('.*') })

// ---------------------------------------------------------------- conciliación con el banco
export interface ResumenBase { id: string; cierre: string; vencimiento: string; cierre_anterior: string | null; total_ars_c: number; total_usd_c: number; emisor: string }
export interface MovPago { id: string; fecha: string; importe_c: number; categoria: string | null; detalle?: string | null }

const MARCAS = ['visa', 'mastercard', 'amex', 'american express', 'cabal', 'naranja']
const marcaDe = (s: string | null | undefined) => { const t = (s ?? '').toLowerCase(); return MARCAS.find((m) => t.includes(m)) ?? null }
export interface PagoVinculado { movimiento_id: string; resumen_id: string; parte: 'pesos' | 'dolares'; importe_c: number; fecha: string }

const dias = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 864e5
/** Tipo de cambio razonable para reconocer el débito de la parte en dólares. */
export const TC_MIN = 300, TC_MAX = 10_000

/**
 * Propone qué débitos pagaron cada resumen: la parte en pesos es el débito igual al total en pesos
 * entre el cierre y 10 días después del vencimiento; la parte en dólares, otro débito de tarjeta del
 * mismo día (±2) cuyo cociente con el total en dólares da un tipo de cambio razonable. Un débito que
 * nombra otra marca de tarjeta no paga este resumen; entre varios candidatos se prefiere el de igual
 * descripción que el débito en pesos, y si sigue habiendo más de uno igual de cerca queda sin vincular
 * (para revisión). Cada movimiento se usa una vez. No inventa: si no aparece, queda sin conciliar.
 */
export function proponerPagos(resumenes: ResumenBase[], movs: MovPago[], yaVinculados: Set<string> = new Set()): PagoVinculado[] {
  const usados = new Set(yaVinculados)
  const out: PagoVinculado[] = []
  for (const r of [...resumenes].sort((a, b) => a.cierre.localeCompare(b.cierre))) {
    const enVentana = movs.filter((m) => m.importe_c < 0 && !usados.has(m.id) && dias(r.cierre, m.fecha) >= 0 && dias(r.vencimiento, m.fecha) <= 10)
    const pesos = enVentana.filter((m) => -m.importe_c === r.total_ars_c).sort((a, b) => Math.abs(dias(r.vencimiento, a.fecha)) - Math.abs(dias(r.vencimiento, b.fecha)))[0]
    if (pesos) { usados.add(pesos.id); out.push({ movimiento_id: pesos.id, resumen_id: r.id, parte: 'pesos', importe_c: pesos.importe_c, fecha: pesos.fecha }) }
    if (r.total_usd_c > 0) {
      const ref = pesos?.fecha ?? r.vencimiento
      const marca = marcaDe(r.emisor)
      let cand = enVentana.filter((m) => !usados.has(m.id) && m.categoria === (pesos?.categoria ?? m.categoria) && Math.abs(dias(ref, m.fecha)) <= 2)
        .filter((m) => { const mm = marcaDe(m.detalle); return !marca || !mm || mm === marca })
        .map((m) => ({ m, tc: -m.importe_c / r.total_usd_c, d: Math.abs(dias(ref, m.fecha)) }))
        .filter((x) => x.tc >= TC_MIN && x.tc <= TC_MAX)
      if (pesos?.detalle != null && cand.some((x) => x.m.detalle === pesos.detalle)) cand = cand.filter((x) => x.m.detalle === pesos.detalle)
      const dmin = Math.min(...cand.map((x) => x.d))
      const cerca = cand.filter((x) => x.d === dmin)
      const usd = cerca.length === 1 ? cerca[0] : undefined
      if (usd) { usados.add(usd.m.id); out.push({ movimiento_id: usd.m.id, resumen_id: r.id, parte: 'dolares', importe_c: usd.m.importe_c, fecha: usd.m.fecha }) }
    }
  }
  return out
}

export interface Conciliacion {
  resumen_id: string
  estado: 'conciliado' | 'parcial' | 'pendiente'
  pagadoPesos: number; pagadoDolaresEnPesos: number
  /** Pesos por dólar efectivamente debitados (null si la parte en dólares no está pagada). */
  tc: number | null
  diferenciaPesos: number // pagado − total en pesos
  fechaPago: string | null
}

export function conciliar(r: ResumenBase, pagos: PagoVinculado[]): Conciliacion {
  const ps = pagos.filter((p) => p.resumen_id === r.id)
  const pesos = -ps.filter((p) => p.parte === 'pesos').reduce((a, p) => a + p.importe_c, 0)
  const dol = -ps.filter((p) => p.parte === 'dolares').reduce((a, p) => a + p.importe_c, 0)
  const tc = r.total_usd_c > 0 && dol > 0 ? dol / r.total_usd_c : null
  const okPesos = pesos === r.total_ars_c, okUsd = r.total_usd_c === 0 || dol > 0
  return {
    resumen_id: r.id, estado: okPesos && okUsd ? 'conciliado' : ps.length ? 'parcial' : 'pendiente',
    pagadoPesos: pesos, pagadoDolaresEnPesos: dol, tc, diferenciaPesos: pesos - r.total_ars_c,
    fechaPago: ps.map((p) => p.fecha).sort().pop() ?? null,
  }
}

/** Mes de costo de un resumen: el del centro del ciclo (cierre anterior → cierre). */
export function mesDelResumen(r: Pick<ResumenBase, 'cierre' | 'cierre_anterior'>): string {
  const desde = r.cierre_anterior ?? new Date(Date.parse(r.cierre) - 30 * 864e5).toISOString().slice(0, 10)
  return centroPeriodo(desde, r.cierre).slice(0, 7) + '-01'
}

/**
 * Tipo de cambio para pasar a pesos los consumos en dólares de un resumen: el efectivo del pago;
 * si todavía no se pagó, el del último resumen pagado anterior (rotulado estimado).
 */
export function tcDeResumenes(resumenes: ResumenBase[], conc: Map<string, Conciliacion>): Map<string, { tc: number | null; estimado: boolean }> {
  const out = new Map<string, { tc: number | null; estimado: boolean }>()
  let ultimo: number | null = null
  for (const r of [...resumenes].sort((a, b) => a.cierre.localeCompare(b.cierre))) {
    const tc = conc.get(r.id)?.tc ?? null
    if (tc != null) { out.set(r.id, { tc, estimado: false }); ultimo = tc } else out.set(r.id, { tc: ultimo, estimado: true })
  }
  // Los primeros sin pago anterior toman el primer tipo de cambio conocido.
  const primero = Array.from(out.values()).find((x) => !x.estimado)?.tc ?? null
  for (const [k, v] of Array.from(out)) if (v.tc == null) out.set(k, { tc: primero, estimado: true })
  return out
}

export const enPesos = (c: { ars_c: number; usd_c: number }, tc: number | null) => c.ars_c + (c.usd_c && tc ? Math.round(c.usd_c * tc) : 0)

/** Categorías de tarjeta que NO son costo (créditos fiscales a cuenta). */
export const NO_COSTO = ['IMPUESTOS A CUENTA']

export interface ConsumoValuado {
  id: string; resumen_id: string; mes: string; tipo: ConsumoLeido['tipo']; tarjeta: string | null
  fecha: string; comercio: string; base: string; cuota: number | null; cuotas: number | null
  ars_c: number; usd_c: number; moneda_origen: string | null; pesos_c: number; tcEstimado: boolean
  categoria: string | null; detalle: string | null; tratamiento: 'operativo' | 'personal' | 'socio' | 'bandeja'; estado: string
  origen: string | null; socio_id: string | null
}

/** Costo de la empresa (consumos operativos que no son crédito fiscal) y resto, por mes. */
export function tarjetaPorMes(consumos: ConsumoValuado[]) {
  const m = new Map<string, { mes: string; empresa: number; personal: number; socio: number; bandeja: number; aCuenta: number; total: number }>()
  for (const c of consumos) {
    const x = m.get(c.mes) ?? { mes: c.mes, empresa: 0, personal: 0, socio: 0, bandeja: 0, aCuenta: 0, total: 0 }
    x.total += c.pesos_c
    if (c.tratamiento === 'operativo') { if (NO_COSTO.includes(c.categoria ?? '')) x.aCuenta += c.pesos_c; else x.empresa += c.pesos_c }
    else if (c.tratamiento === 'personal') x.personal += c.pesos_c
    else if (c.tratamiento === 'socio') x.socio += c.pesos_c
    else x.bandeja += c.pesos_c
    m.set(c.mes, x)
  }
  return Array.from(m.values()).sort((a, b) => a.mes.localeCompare(b.mes))
}

/** Suscripciones: el mismo comercio sin cuotas en dos o más resúmenes distintos. */
export function suscripciones(consumos: ConsumoValuado[]) {
  const g = new Map<string, ConsumoValuado[]>()
  for (const c of consumos) if (c.tipo === 'consumo' && !c.cuotas && c.pesos_c > 0) { const l = g.get(c.base) ?? []; l.push(c); g.set(c.base, l) }
  return Array.from(g, ([base, cs]) => {
    const resumenes = new Set(cs.map((c) => c.resumen_id)).size
    return { base, resumenes, veces: cs.length, total_c: cs.reduce((a, c) => a + c.pesos_c, 0), promedio_c: Math.round(cs.reduce((a, c) => a + c.pesos_c, 0) / Math.max(1, resumenes)),
      tratamiento: cs[cs.length - 1].tratamiento, usd: cs.some((c) => c.usd_c !== 0), tarjetas: Array.from(new Set(cs.map((c) => c.tarjeta).filter(Boolean))) as string[] }
  }).filter((s) => s.resumenes >= 2).sort((a, b) => b.promedio_c - a.promedio_c)
}

/** Compromisos de cuotas que quedan después del último resumen (por consumo: cuotas restantes × importe). */
export function cuotasPendientes(consumos: ConsumoValuado[], ultimoResumen: string | null) {
  if (!ultimoResumen) return []
  return consumos.filter((c) => c.resumen_id === ultimoResumen && c.cuota && c.cuotas && c.cuotas > c.cuota)
    .map((c) => ({ ...c, restantes: c.cuotas! - c.cuota!, pendiente_c: (c.cuotas! - c.cuota!) * c.pesos_c }))
    .sort((a, b) => b.pendiente_c - a.pendiente_c)
}

/**
 * Reglas base de tarjeta (criterios ya usados): gastos bancarios del resumen y percepciones a
 * cuenta. Los comercios de la empresa y los personales se cargan como reglas del titular (datos).
 */
export const REGLAS_BASE_TARJETA: { condicion: { re: string }; categoria: string; detalle: string; tratamiento: 'operativo' }[] = [
  { condicion: { re: '^(COMISION|CARGO|INTERES)' }, categoria: 'GASTOS BANCARIOS', detalle: 'Comisiones de la tarjeta', tratamiento: 'operativo' },
  { condicion: { re: '^(IMPUESTO DE SELLOS|DB IVA)' }, categoria: 'GASTOS BANCARIOS', detalle: 'Sellos e IVA de la tarjeta', tratamiento: 'operativo' },
  { condicion: { re: '^(PERCEP|IIBB PERCEP|DB\\.?RG ?5617|DB\\.?RG ?4815|PERCEPCION)' }, categoria: 'IMPUESTOS A CUENTA', detalle: 'Percepciones (pago a cuenta)', tratamiento: 'operativo' },
]

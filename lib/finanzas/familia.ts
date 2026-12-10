/**
 * Mis finanzas — informe de economía familiar por grupo (socio).
 *
 * Reúne, sin duplicar, lo que cada grupo familiar recibió o consumió de la empresa:
 *  - sueldos y extras de la planilla (informativo: siguen siendo costo de la empresa, no se suman como retiro);
 *  - consumos personales de tarjeta (los consumos, no el pago bancario del resumen);
 *  - retiros y transferencias al socio (movimientos con tratamiento «socio»);
 *  - gastos personales pagados por la empresa desde el banco (tratamiento «personal»);
 *  - retiros en efectivo confirmados en el libro de efectivo.
 * Los consumos de tarjeta sin clasificar quedan aparte (pendientes), igual que los gastos familiares
 * sin socio asignado: no se reparten. Los rubros (súper, viajes…) se deducen del comercio o del detalle,
 * sólo para describir; no cambian la clasificación.
 */
export const SIN_GRUPO = 'sin_asignar'

export interface GrupoFam { id: string; nombre: string }
export interface SueldoFam { mes: string; socio_id: string; integrante: string; sueldo_c: number; extras_c: number }
export interface BancoFam { id: string; fecha: string; mes: string; importe_c: number; categoria: string | null; detalle: string | null; texto: string; tratamiento: string; socio_id: string | null }
export interface EfectivoFam { id: string; fecha: string; mes: string; importe_c: number; socio_id: string | null; detalle: string | null }
export interface TarjetaFam {
  id: string; mes: string; resumen_id: string; tarjeta: string | null; titular: string | null; fecha: string; comercio: string; base: string
  cuota: number | null; cuotas: number | null; pesos_c: number; usd_c: number; tipo: string
  categoria: string | null; detalle: string | null; tratamiento: string; socio_id: string | null
}
export interface EmpresaMes { mes: string; resultado: number | null; flujoOperativo: number | null; inversiones: number | null; variacionDisponible: number | null }

export const CONCEPTOS = [
  { k: 'sueldos', t: 'Sueldos', fam: false },
  { k: 'extras', t: 'Extras y otros haberes', fam: false },
  { k: 'tarjeta', t: 'Consumos personales de tarjeta', fam: true },
  { k: 'retiros', t: 'Retiros y transferencias al socio', fam: true },
  { k: 'efectivo', t: 'Retiros en efectivo', fam: true },
  { k: 'gastos', t: 'Gastos personales pagados por la empresa', fam: true },
] as const
export type Concepto = (typeof CONCEPTOS)[number]['k']

/** Una partida del informe con su origen, para poder abrir la composición de cada importe. */
export interface Partida {
  id: string; mes: string; fecha: string; grupo: string; integrante: string | null; concepto: Concepto
  importe_c: number; texto: string; rubro: string; origen: 'planilla' | 'banco' | 'tarjeta' | 'efectivo'
  tarjeta?: string | null; cuota?: number | null; cuotas?: number | null; usd_c?: number
}

const RUBROS: [string, RegExp][] = [
  ['Viajes', /smiles|aerol|despegar|hotel|booking|airbnb|latam|flybondi|jetsmart|turismo|viaje|aeropuerto|american air|iberia|gol trans/i],
  ['Supermercados', /super|carrefour|coto|\bdia\b|jumbo|disco|\bvea\b|gallega|changomas|makro|libertad|almac|verduler|carnicer|dietet/i],
  ['Gastronomía', /resto|restaur|cafe|caf[eé]|\bbar\b|pizz|parrill|mcdonald|burger|rappi|pedidos ?ya|helad|delivery|sushi|cervec|panader|confiter/i],
  ['Suscripciones', /netflix|spotify|disney|hbo|\bmax\b|youtube|google|apple|icloud|prime video|paramount|star\+|chatgpt|openai|microsoft|adobe|dropbox|crunchyroll|deezer/i],
  ['Vehículos', /ypf|shell|axion|puma|combust|nafta|peaje|autopista|taller|neum[aá]t|cochera|estacionam|lubric|repuesto|autopart|gomer|lavadero/i],
  ['Salud', /farmac|farma|medic|cl[ií]nica|sanatorio|osde|swiss|odont|optica|laborator/i],
  ['Educación', /colegio|escuela|universidad|instituto|curso|joan miro|libreria|librería/i],
  ['Entretenimiento', /cine|teatro|ticket|entrada|steam|playstation|xbox|show|recital|club|gimnas|gym|deport/i],
  ['Compras personales', /mercadolibre|mercado libre|merpago|mercadopago|shop|store|tienda|ropa|zara|nike|adidas|falabella|indument|calzad|perfum|jugueter|instrument/i],
]
export function rubroDe(...textos: (string | null | undefined)[]): string {
  const t = textos.filter(Boolean).join(' ')
  for (const [r, re] of RUBROS) if (re.test(t)) return r
  return 'Otros gastos familiares'
}

export interface EntradaFamilia {
  meses: string[]; mesEnCurso: string; grupos: GrupoFam[]
  sueldos: SueldoFam[]; banco: BancoFam[]; efectivo: EfectivoFam[]; tarjeta: TarjetaFam[]
}

/** Partidas que cuentan para cada grupo, una sola vez cada una. */
export function partidasFamilia(e: EntradaFamilia): { partidas: Partida[]; pendientes: Partida[]; tarjetaEmpresa: Partida[] } {
  const enRango = (m: string) => e.meses.includes(m)
  const partidas: Partida[] = []
  const pendientes: Partida[] = []
  const tarjetaEmpresa: Partida[] = []
  for (const s of e.sueldos) {
    if (!enRango(s.mes)) continue
    if (s.sueldo_c) partidas.push({ id: `s:${s.mes}:${s.integrante}`, mes: s.mes, fecha: s.mes, grupo: s.socio_id, integrante: s.integrante, concepto: 'sueldos', importe_c: s.sueldo_c, texto: 'Sueldo neto (planilla de Administración)', rubro: 'Sueldos', origen: 'planilla' })
    if (s.extras_c) partidas.push({ id: `x:${s.mes}:${s.integrante}`, mes: s.mes, fecha: s.mes, grupo: s.socio_id, integrante: s.integrante, concepto: 'extras', importe_c: s.extras_c, texto: 'Extras y otros haberes (planilla)', rubro: 'Sueldos', origen: 'planilla' })
  }
  for (const b of e.banco) {
    if (!enRango(b.mes)) continue
    const concepto: Concepto = b.tratamiento === 'socio' ? 'retiros' : 'gastos'
    partidas.push({ id: b.id, mes: b.mes, fecha: b.fecha, grupo: b.socio_id ?? SIN_GRUPO, integrante: null, concepto, importe_c: -b.importe_c, texto: b.texto,
      rubro: concepto === 'retiros' ? 'Retiros' : rubroDe(b.detalle, b.texto), origen: 'banco' })
  }
  for (const x of e.efectivo) {
    if (!enRango(x.mes)) continue
    partidas.push({ id: x.id, mes: x.mes, fecha: x.fecha, grupo: x.socio_id ?? SIN_GRUPO, integrante: null, concepto: 'efectivo', importe_c: x.importe_c, texto: x.detalle ?? 'Retiro en efectivo', rubro: 'Retiros', origen: 'efectivo' })
  }
  for (const c of e.tarjeta) {
    if (!enRango(c.mes) || c.tipo !== 'consumo') continue
    const p: Partida = { id: c.id, mes: c.mes, fecha: c.fecha, grupo: c.socio_id ?? SIN_GRUPO, integrante: c.titular, concepto: 'tarjeta', importe_c: c.pesos_c,
      texto: c.comercio, rubro: rubroDe(c.detalle, c.comercio), origen: 'tarjeta', tarjeta: c.tarjeta, cuota: c.cuota, cuotas: c.cuotas, usd_c: c.usd_c }
    if (c.tratamiento === 'personal' || c.tratamiento === 'socio') partidas.push(p)
    else if (c.tratamiento === 'operativo') tarjetaEmpresa.push(p)
    else pendientes.push(p)
  }
  return { partidas, pendientes, tarjetaEmpresa }
}

export type Totales = Record<Concepto, number> & { familiar: number; total: number }
export function totales(ps: Partida[]): Totales {
  const t = { sueldos: 0, extras: 0, tarjeta: 0, retiros: 0, efectivo: 0, gastos: 0, familiar: 0, total: 0 } as Totales
  for (const p of ps) { t[p.concepto] += p.importe_c; t.total += p.importe_c; if (CONCEPTOS.find((c) => c.k === p.concepto)!.fam) t.familiar += p.importe_c }
  return t
}

/** Cuotas que vencen en los próximos resúmenes, por grupo y mes (a partir de la última cuota informada). */
export function cuotasFuturas(ts: TarjetaFam[]): { grupo: string; mes: string; importe_c: number; partidas: { comercio: string; cuota: string; importe_c: number; tarjeta: string | null; tratamiento: string }[] }[] {
  // Sólo el último resumen de cada tarjeta: las cuotas que informa son las que quedan por vencer.
  const ultMes = new Map<string, string>()
  for (const c of ts) { const k = c.tarjeta ?? ''; if ((ultMes.get(k) ?? '') < c.mes) ultMes.set(k, c.mes) }
  ts = ts.filter((c) => c.mes === ultMes.get(c.tarjeta ?? ''))
  const ultimo = new Map<string, TarjetaFam>()
  // Para cada compra en cuotas, la última cuota informada (por tarjeta + comercio + total de cuotas + fecha de compra).
  for (const c of ts) {
    if (!c.cuotas || !c.cuota || c.cuotas <= c.cuota) {
      if (c.cuotas && c.cuota && c.cuotas === c.cuota) ultimo.set(`${c.tarjeta}|${c.base}|${c.cuotas}|${c.fecha}`, c)
      continue
    }
    const k = `${c.tarjeta}|${c.base}|${c.cuotas}|${c.fecha}`
    const prev = ultimo.get(k)
    if (!prev || (prev.cuota ?? 0) < c.cuota) ultimo.set(k, c)
  }
  const out = new Map<string, { grupo: string; mes: string; importe_c: number; partidas: { comercio: string; cuota: string; importe_c: number; tarjeta: string | null; tratamiento: string }[] }>()
  for (const c of Array.from(ultimo.values())) {
    if (!c.cuotas || !c.cuota || c.cuotas <= c.cuota) continue
    for (let i = 1; i <= c.cuotas - c.cuota; i++) {
      const d = new Date(`${c.mes}T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() + i)
      const mes = d.toISOString().slice(0, 7) + '-01'
      const grupo = c.socio_id ?? SIN_GRUPO
      const k = `${grupo}|${mes}`
      const x = out.get(k) ?? { grupo, mes, importe_c: 0, partidas: [] }
      x.importe_c += c.pesos_c
      x.partidas.push({ comercio: c.comercio, cuota: `${c.cuota + i}/${c.cuotas}`, importe_c: c.pesos_c, tarjeta: c.tarjeta, tratamiento: c.tratamiento })
      out.set(k, x)
    }
  }
  return Array.from(out.values()).sort((a, b) => a.mes.localeCompare(b.mes))
}

/** Gastos que se repiten (mismo comercio o destino en 3 o más meses) y extraordinarios (≥ 1 M sin repetirse). */
export function recurrentes(ps: Partida[], meses: string[]) {
  const g = new Map<string, Partida[]>()
  for (const p of ps) if (p.concepto !== 'sueldos' && p.concepto !== 'extras' && !(p.cuotas && p.cuotas > 1)) {
    const k = `${p.grupo}|${p.texto.replace(/\d+/g, '').trim().toLowerCase().slice(0, 24)}`
    const l = g.get(k) ?? []; l.push(p); g.set(k, l)
  }
  const recur: { grupo: string; texto: string; rubro: string; meses: number; promedio_c: number; total_c: number }[] = []
  const extra: Partida[] = []
  for (const l of Array.from(g.values())) {
    const ms = new Set(l.map((p) => p.mes)).size
    const tot = l.reduce((a, p) => a + p.importe_c, 0)
    if (ms >= 3) recur.push({ grupo: l[0].grupo, texto: l[0].texto, rubro: l[0].rubro, meses: ms, promedio_c: Math.round(tot / Math.max(1, meses.length)), total_c: tot })
    else for (const p of l) if (p.importe_c >= 100_000_000) extra.push(p)
  }
  return { recur: recur.sort((a, b) => b.total_c - a.total_c), extra: extra.sort((a, b) => b.importe_c - a.importe_c) }
}

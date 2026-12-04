/**
 * lib/facturacion/prefacturacion.ts
 *
 * Una prefactura = cliente + período de prestación + agrupación (todo el
 * cliente, o un objetivo cuando el cliente pide una factura por objetivo,
 * como Laromet). Se arma con HORAS APROBADAS de la app, nunca con la planilla.
 *
 * Capas separadas (no se mezclan en un mismo número):
 *   horas registradas → horas aprobadas → ajustes comerciales (con motivo y
 *   responsable) → importe contractual → comprobante fiscal → cobranza.
 */

import { desglosarIva, importePorMinutos, porcentajeCentavos, sumarImportes, type Importes, type TratamientoIva } from './dinero'

// ── Estados de preparación (separados de entrega/portal/cobranza) ──────────
export type EstadoPreparacion =
  | 'en_preparacion'
  | 'esperando_requisitos'
  | 'lista_revision'
  | 'aprobada_emitir'
  | 'emitida'
  | 'descartada'

export const TRANSICIONES_PREPARACION: Record<EstadoPreparacion, EstadoPreparacion[]> = {
  en_preparacion: ['esperando_requisitos', 'lista_revision', 'descartada'],
  esperando_requisitos: ['en_preparacion', 'lista_revision', 'descartada'],
  lista_revision: ['en_preparacion', 'esperando_requisitos', 'aprobada_emitir', 'descartada'],
  // Sólo la autorización de ARCA (CAE) pasa a 'emitida'; un cambio material vuelve a revisión.
  aprobada_emitir: ['lista_revision', 'emitida'],
  emitida: [],
  descartada: ['en_preparacion'],
}

export function puedeTransicionar(de: EstadoPreparacion, a: EstadoPreparacion): boolean {
  return TRANSICIONES_PREPARACION[de]?.includes(a) ?? false
}

export type EstadoEntrega = 'pendiente' | 'enviada' | 'no_requiere'
export type EstadoPortal = 'no_requiere' | 'pendiente' | 'presentada' | 'observada' | 'aceptada'

// ── Modalidades y requisitos ───────────────────────────────────────────────
export type Modalidad = 'por_hora' | 'abono' | 'presupuesto_anticipado' | 'orden_compra'

export type TipoRequisito =
  | 'oc_mensual'          // Conexión Alto Delta: sin OC del mes queda pendiente
  | 'oc_vigente'          // ACA, SRT, Depósito Fiscal: OC/licitación vigente con saldo
  | 'conformidad'         // Municipalidad, C&E: planilla conformada
  | 'presupuesto_aceptado'// INTA
  | 'tarifa_definida'
  | 'iva_definido'
  | 'cuit_receptor'
  | 'franja_nocturna'     // Nación Servicios: clasificación contractual diurna/nocturna
  | 'horas_aprobadas'
  | 'definicion_comercial'// p. ej. adicionales de PNC pendientes con el contador

export type Requisito = { tipo: TipoRequisito; detalle: string }

export type TarifaVigente = {
  id: string
  // hora_feriado: hora en feriado nacional · hora_remito: no se factura (remito en Cobranzas) · extra_mensual: renglón fijo por mes.
  concepto: 'hora' | 'hora_diurna' | 'hora_nocturna' | 'abono' | 'hora_feriado' | 'hora_remito' | 'extra_mensual'
  precio: string // decimal tal cual el contrato
  tratamientoIva: TratamientoIva
  alicuotaIva: string
}

export type HorasAprobadas = {
  /** Minutos aprobados para facturación, con su origen verificable. */
  minutosTotales: number
  minutosDiurnos?: number
  minutosNocturnos?: number
  /** Minutos de turnos que empiezan en feriado nacional (de la foto por turno); undefined si no se puede saber. */
  minutosFeriado?: number
  /** Programado y cubierto por puesto (horas FACTURABLES, no liquidables). */
  minutosProgramados: number
  minutosCubiertos: number
  /** Descubierto que Administración decidió NO facturar (informativo). */
  minutosDescubiertosNoFacturados: number
  fuentes: string[] // ids de fact_horas_aprobaciones (fotos con detalle por turno)
}

export type AjusteComercial = {
  id: string
  descripcion: string
  importeNeto: number // centavos, con signo
  motivo: string
  responsableId: string
  aprobado: boolean
}

export type OrdenCompraEstado = {
  id: string
  numero: string
  vigenciaDesde: string | null
  vigenciaHasta: string | null
  montoNeto: number | null // centavos; null = sin tope informado
  // Las OC de los clientes se expresan casi siempre CON IVA (ACA 0006-26 =
  // 8.760 h × $14.641; Depósito Fiscal = 12 × $14.235.000 de factura B).
  // Si se informa el monto total, el saldo se controla contra el total facturado.
  montoTotal?: number | null
  horas: number | null
  consumidoNeto: number
  consumidoTotal?: number
  consumidoHoras: number
}

export type EntradaPrefactura = {
  modalidad: Modalidad
  cuitReceptor: string | null
  periodo: { desde: string; hastaExclusivo: string }
  horas: HorasAprobadas | null
  tarifas: TarifaVigente[]
  ajustes: AjusteComercial[]
  separarDiurnaNocturna: boolean
  requiere: TipoRequisito[] // del contrato
  cumplidos: TipoRequisito[] // documentos ya asociados
  oc: OrdenCompraEstado | null
  /** Neto ya facturado por anticipo para este período (INTA). */
  anticipoNeto: number
  pendientesComerciales: string[]
  /**
   * Factura que junta varios objetivos y alguno tiene precio propio: un renglón
   * por objetivo, cada uno con sus horas y su tarifa (la propia o la del contrato).
   * Sin esto, un solo renglón con el total y la tarifa del contrato.
   */
  porObjetivo?: Array<{ nombre: string; horas: HorasAprobadas | null; tarifas: TarifaVigente[]; texto?: string | null }>
  /**
   * Texto del renglón cuando la factura es de un solo objetivo (en las de varios va en
   * porObjetivo[].texto). Lo que se imprime en la factura; ver textoRenglon.
   */
  textoRenglon?: string | null
  /** Mes de prestación AAAA-MM para {mes}/{año} del texto del renglón (por defecto, el de periodo.desde). */
  mes?: string
  /**
   * Factura anticipada (C&E, contrato con factura_anticipada_desde): el mes se factura DURANTE el mes, con
   * (1) las horas PROGRAMADAS del período, a su tarifa, y (2) el ajuste de los meses anteriores ya facturados
   * por adelantado cuyas horas reales están aprobadas: reales − facturadas, a la tarifa de aquel mes.
   */
  anticipada?: {
    programadas: { minutos: number; minutosFeriado: number }
    ajustes: Array<{
      mes: string
      reales: { minutos: number; minutosFeriado?: number }
      facturado: { minutos: number; minutosFeriado: number }
      tarifas: TarifaVigente[]
    }>
  }
}

/**
 * Minutos que se FACTURAN de una aprobación de horas: los cargados según la planilla del cliente
 * (minutos_facturar, con motivo; columna de 20261213110000) o, si no hay, los aprobados de Reportes.
 */
export function minutosAFacturar(a: { minutos_aprobados?: number | string | null; minutos_facturar?: number | string | null }): number {
  return a.minutos_facturar != null ? Number(a.minutos_facturar) || 0 : Number(a.minutos_aprobados) || 0
}

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
const ddmmaaaa = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`
const diaAntes = (iso: string) => new Date(Date.parse(`${iso}T00:00:00Z`) - 86400000).toISOString().slice(0, 10)

/**
 * Fecha con la que se elige la tarifa: el primer día del mes de facturación si cae dentro del período
 * (corte 26–25: el período 26/10–25/11 es noviembre y lleva la tarifa de noviembre); si no, el inicio.
 */
export function fechaTarifa(periodo: { desde: string; hastaExclusivo: string }, mes: string): string {
  const primero = `${mes}-01`
  return primero > periodo.desde && primero < periodo.hastaExclusivo ? primero : periodo.desde
}

type PeriodoTexto = { mes: string; desde: string; hastaExclusivo: string }
/**
 * Texto libre copiado de la factura de otro período: cambia sus fechas (dd/mm/aaaa), "octubre 2026",
 * "octubre" y "10/2026" por las del período nuevo. Lo que no reconoce queda igual.
 */
export function textoAlPeriodo(texto: string, ant: PeriodoTexto, nuevo: PeriodoTexto): string {
  if (!texto || ant.mes === nuevo.mes && ant.desde === nuevo.desde) return texto
  let t = texto
  const fecha = (iso: string) => new RegExp(`(?<!\\d)0?${Number(iso.slice(8, 10))}/0?${Number(iso.slice(5, 7))}/${iso.slice(0, 4)}(?!\\d)`, 'g')
  // Primero a marcadores, para que una fecha nueva no se vuelva a reemplazar.
  t = t.replace(fecha(ant.desde), '\u0001').replace(fecha(diaAntes(ant.hastaExclusivo)), '\u0002')
  if (ant.mes !== nuevo.mes) {
    const [aA, mA] = ant.mes.split('-'), [aN, mN] = nuevo.mes.split('-')
    const viejo = Number(mA) === 9 ? '(?:septiembre|setiembre)' : MESES[Number(mA) - 1]
    const nombre = MESES[Number(mN) - 1]
    t = t.replace(new RegExp(`\\b${viejo}(\\s+(?:de\\s+|del\\s+)?|\\s*[/-]\\s*)${aA}\\b`, 'gi'), (m, sep) => conMayus(m, nombre) + sep + aN)
    t = t.replace(new RegExp(`\\b${viejo}\\b`, 'gi'), m => conMayus(m, nombre))
    t = t.replace(new RegExp(`(?<![\\d/])0?${Number(mA)}/${aA}(?!\\d)`, 'g'), `${mN}/${aN}`)
  }
  return t.replace(/\u0001/g, ddmmaaaa(nuevo.desde)).replace(/\u0002/g, ddmmaaaa(diaAntes(nuevo.hastaExclusivo)))
}
const conMayus = (modelo: string, palabra: string) =>
  modelo === modelo.toUpperCase() ? palabra.toUpperCase() : modelo[0] === modelo[0].toUpperCase() ? palabra[0].toUpperCase() + palabra.slice(1) : palabra

/**
 * Texto de un renglón de factura cargado en el contrato (fact_contrato_objetivos.texto_renglon), con
 * {mes} → "octubre", {Mes} → "Octubre", {año}/{anio} → "2026", {periodo} → "01/10/2026 al 31/10/2026" y {objetivo} → nombre.
 * Sin texto cargado → null (se usa el concepto genérico de siempre).
 */
export function textoRenglon(plantilla: string | null | undefined, ctx: { mes: string; periodo: { desde: string; hastaExclusivo: string }; objetivo: string }): string | null {
  const t = String(plantilla ?? '').trim()
  if (!t) return null
  const [anio, mm] = ctx.mes.split('-')
  const hasta = new Date(Date.parse(`${ctx.periodo.hastaExclusivo}T00:00:00Z`) - 86400000).toISOString().slice(0, 10)
  const nombreMes = MESES[Number(mm) - 1] ?? mm
  return t
    // {Mes} con mayúscula → "Octubre"; {mes} → "octubre".
    .replace(/\{Mes\}/g, nombreMes.charAt(0).toUpperCase() + nombreMes.slice(1))
    .replace(/\{mes\}/gi, nombreMes)
    .replace(/\{(año|anio)\}/gi, anio)
    .replace(/\{periodo\}/gi, `${ddmmaaaa(ctx.periodo.desde)} al ${ddmmaaaa(hasta)}`)
    .replace(/\{objetivo\}/gi, ctx.objetivo)
    .replace(/\s+/g, ' ')
}

export type LineaCalculada = {
  concepto: string
  cantidad: string
  precio: string
  tarifaId: string | null
  importes: Importes
  /** Factura anticipada: mes de servicio que este renglón cobra por adelantado, y sus minutos. */
  anticipoMes?: string
  /** Factura anticipada: mes cuyo ajuste (reales − facturadas por adelantado) cobra este renglón. */
  ajusteMes?: string
  minutos?: number
  feriado?: boolean
}

export type ResultadoPrefactura = {
  lineas: LineaCalculada[]
  importes: Importes | null
  requisitos: Requisito[]
  avisos: string[]
}

const horasDeMinutos = (m: number) => (m / 60).toFixed(2).replace(/\.?0+$/, '') || '0'

const MESES_TEXTO = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
/** '2026-12' → 'diciembre 2026'. */
export function nombreMesTexto(mes: string): string {
  const [a, m] = mes.split('-')
  return `${MESES_TEXTO[Number(m) - 1] ?? m} ${a}`
}

/**
 * Factura anticipada: cuánto de un mes ya se facturó por adelantado, según los renglones marcados de las
 * prefacturas anteriores (vivas, no descartadas). null si ese mes no se anticipó.
 */
export function facturadoPorAdelantado(prefacturas: Array<{ lineas?: unknown }>, mes: string): { minutos: number; minutosFeriado: number } | null {
  let hay = false, minutos = 0, minutosFeriado = 0
  for (const p of prefacturas) for (const l of (Array.isArray(p.lineas) ? p.lineas : []) as LineaCalculada[]) {
    if (l?.anticipoMes !== mes) continue
    hay = true
    if (l.feriado) minutosFeriado += Number(l.minutos) || 0; else minutos += Number(l.minutos) || 0
  }
  return hay ? { minutos, minutosFeriado } : null
}

function tarifa(tarifas: TarifaVigente[], concepto: TarifaVigente['concepto']) {
  return tarifas.find(t => t.concepto === concepto) ?? null
}

export function calcularPrefactura(e: EntradaPrefactura): ResultadoPrefactura {
  const requisitos: Requisito[] = []
  const avisos: string[] = []
  const lineas: LineaCalculada[] = []
  let calculable = true

  if (!e.cuitReceptor) requisitos.push({ tipo: 'cuit_receptor', detalle: 'El cliente no tiene CUIT cargado.' })

  const agregarLinea = (concepto: string, minutos: number | null, t: TarifaVigente | null) => {
    if (!t) { calculable = false; requisitos.push({ tipo: 'tarifa_definida', detalle: `No hay tarifa vigente para ${concepto}.` }); return }
    const cantidad = minutos === null ? '1' : horasDeMinutos(minutos)
    const bruto = importePorMinutos(minutos === null ? 60 : minutos, t.precio)
    const r = desglosarIva(bruto, t.tratamientoIva, t.alicuotaIva)
    if ('motivo' in r) { calculable = false; requisitos.push({ tipo: 'iva_definido', detalle: `${concepto}: ${r.motivo}` }); return }
    lineas.push({ concepto, cantidad, precio: t.precio, tarifaId: t.id, importes: r.importes })
  }
  // Renglón con signo (ajuste de la factura anticipada) y datos extra para el mes siguiente.
  const agregarLineaFirmada = (concepto: string, minutos: number, t: TarifaVigente | null, extra: Partial<LineaCalculada> = {}) => {
    if (!minutos) return
    if (!t) { calculable = false; requisitos.push({ tipo: 'tarifa_definida', detalle: `No hay tarifa vigente para ${concepto}.` }); return }
    const abs = Math.abs(minutos), sg = minutos < 0 ? -1 : 1
    const r = desglosarIva(importePorMinutos(abs, t.precio), t.tratamientoIva, t.alicuotaIva)
    if ('motivo' in r) { calculable = false; requisitos.push({ tipo: 'iva_definido', detalle: `${concepto}: ${r.motivo}` }); return }
    lineas.push({ concepto, cantidad: (sg < 0 ? '-' : '') + horasDeMinutos(abs), precio: t.precio, tarifaId: t.id,
      importes: { neto: sg * r.importes.neto, iva: sg * r.importes.iva, total: sg * r.importes.total }, ...extra })
  }

  const items = e.porObjetivo?.length ? e.porObjetivo : [{ nombre: '', horas: e.horas, tarifas: e.tarifas, texto: e.textoRenglon ?? null }]
  const mes = e.mes ?? e.periodo.desde.slice(0, 7)
  // Con texto de renglón cargado en el contrato, ése es el concepto que se imprime (con el mes y el
  // período completos); si el contrato separa diurnas y nocturnas, se aclara cuál es. Sin texto, el genérico.
  const de = (concepto: string, it: { nombre: string; texto?: string | null }, aclaracion?: string) => {
    const propio = textoRenglon(it.texto, { mes, periodo: e.periodo, objetivo: it.nombre })
    if (propio) return aclaracion ? `${propio} (${aclaracion})` : propio
    return it.nombre ? `${concepto} — ${it.nombre}` : concepto
  }

  if (e.modalidad === 'abono') {
    for (const it of items) agregarLinea(de('Abono mensual', it), null, tarifa(it.tarifas, 'abono'))
  } else if (e.anticipada) {
    // Factura anticipada: se cobran las horas programadas del mes (no hacen falta horas aprobadas) y,
    // aparte, el ajuste de los meses anteriores contra sus horas reales.
    const it = items[0]
    const nombreMes = nombreMesTexto(mes)
    const p = e.anticipada.programadas
    if (p.minutos <= 0) {
      calculable = false
      requisitos.push({ tipo: 'horas_aprobadas', detalle: `Factura anticipada: ${nombreMes} no tiene turnos programados. Cargá la programación del mes para facturarlo.` })
    } else {
      const tf = tarifa(it.tarifas, 'hora_feriado')
      const mf = tf ? Math.min(p.minutosFeriado, p.minutos) : 0
      agregarLineaFirmada(de(`Horas de vigilancia ${nombreMes} (por adelantado, programadas)`, it, 'por adelantado, horas programadas'), p.minutos - mf, tarifa(it.tarifas, 'hora'), { anticipoMes: mes, minutos: p.minutos - mf })
      agregarLineaFirmada(de(`Horas en feriado ${nombreMes} (por adelantado, programadas)`, it, 'por adelantado, horas en feriado programadas'), mf, tf, { anticipoMes: mes, minutos: mf, feriado: true })
    }
    for (const aj of e.anticipada.ajustes) {
      const nm = nombreMesTexto(aj.mes)
      const tfa = tarifa(aj.tarifas, 'hora_feriado')
      if (aj.reales.minutosFeriado === undefined && aj.facturado.minutosFeriado > 0) avisos.push(`Ajuste ${nm}: las horas reales son según planilla (sin detalle por turno); revisá a mano la parte de feriado.`)
      const mfr = tfa ? Math.min(aj.reales.minutosFeriado ?? 0, aj.reales.minutos) : 0
      const dn = aj.reales.minutos - mfr - aj.facturado.minutos, df = mfr - aj.facturado.minutosFeriado
      agregarLineaFirmada(`Ajuste horas ${nm} (reales − facturadas por adelantado)`, dn, tarifa(aj.tarifas, 'hora'), { ajusteMes: aj.mes, minutos: dn })
      agregarLineaFirmada(`Ajuste horas en feriado ${nm} (reales − facturadas por adelantado)`, df, tfa ?? tarifa(aj.tarifas, 'hora'), { ajusteMes: aj.mes, minutos: df, feriado: true })
      const fac = aj.facturado.minutos + aj.facturado.minutosFeriado
      avisos.push(dn || df
        ? `Factura anticipada: ${nm} se facturó con ${horasDeMinutos(fac)} h programadas y se hicieron ${horasDeMinutos(aj.reales.minutos)} h → ajuste de ${horasDeMinutos(dn + df)} h.`
        : `Factura anticipada: ${nm} se hicieron las mismas ${horasDeMinutos(fac)} h que se facturaron por adelantado; no hay ajuste.`)
    }
    const tx = tarifa(it.tarifas, 'extra_mensual')
    if (tx) agregarLinea(de('Servicio adicional mensual', it, 'servicio adicional'), null, tx)
  } else {
    const h = e.horas
    if (!h || h.minutosTotales <= 0) {
      calculable = false
      requisitos.push({ tipo: 'horas_aprobadas', detalle: 'No hay horas aprobadas para facturar en el período.' })
    } else {
      // Lo descubierto ya tuvo su decisión al aprobar las horas: se informa, no bloquea.
      if (h.minutosDescubiertosNoFacturados > 0) {
        avisos.push(`${horasDeMinutos(h.minutosDescubiertosNoFacturados)} h programadas quedaron descubiertas y no se facturan.`)
      }
      for (const it of items) {
        const hi = it.horas
        if (!hi || hi.minutosTotales <= 0) continue
        if (e.separarDiurnaNocturna) {
          if (hi.minutosDiurnos == null || hi.minutosNocturnos == null) {
            calculable = false
            if (!requisitos.some(r => r.tipo === 'franja_nocturna')) requisitos.push({ tipo: 'franja_nocturna', detalle: 'El contrato separa horas diurnas y nocturnas, pero no tiene franja nocturna definida.' })
          } else {
            if (tarifa(it.tarifas, 'hora_feriado') && (hi.minutosFeriado ?? 0) > 0) avisos.push(`${horasDeMinutos(hi.minutosFeriado!)} h en feriado: el contrato separa diurnas y nocturnas y el precio de feriado no se aplica solo; ajustalo a mano.`)
            if (hi.minutosDiurnos > 0) agregarLinea(de('Horas diurnas', it, 'horas diurnas'), hi.minutosDiurnos, tarifa(it.tarifas, 'hora_diurna'))
            if (hi.minutosNocturnos > 0) agregarLinea(de('Horas nocturnas', it, 'horas nocturnas'), hi.minutosNocturnos, tarifa(it.tarifas, 'hora_nocturna'))
          }
        } else {
          // Con tarifa de feriado, las horas de turnos que empiezan en feriado nacional van en su propio renglón.
          const tf = tarifa(it.tarifas, 'hora_feriado')
          const mf = tf && hi.minutosFeriado ? Math.min(hi.minutosFeriado, hi.minutosTotales) : 0
          if (tf && hi.minutosFeriado === undefined) avisos.push('Hay tarifa de feriado pero no hay detalle por turno (horas según planilla): separá a mano las horas de feriado.')
          if (hi.minutosTotales - mf > 0) agregarLinea(de('Horas de vigilancia', it), hi.minutosTotales - mf, tarifa(it.tarifas, 'hora'))
          if (mf > 0) agregarLinea(de('Horas en feriado', it, 'horas en feriado'), mf, tf)
        }
      }
      // Servicio extra mensual (p. ej. monitoreo de alarmas): un renglón fijo que se suma a las horas.
      for (const it of items) {
        const tx = tarifa(it.tarifas, 'extra_mensual')
        if (tx) agregarLinea(de('Servicio adicional mensual', it, 'servicio adicional'), null, tx)
      }
    }
  }

  // Ajustes comerciales: sólo los aprobados entran al importe; con el IVA de la primera línea.
  for (const a of e.ajustes) {
    if (!a.aprobado) { avisos.push(`Ajuste "${a.descripcion}" sin aprobar: no se incluye.`); continue }
    const base = [...e.tarifas, ...items.flatMap(it => it.tarifas)].find(t => t.tratamientoIva !== 'sin_definir')
    const iva = base && base.tratamientoIva !== 'exento' ? porcentajeCentavos(a.importeNeto, base.alicuotaIva) : 0
    lineas.push({ concepto: `Ajuste: ${a.descripcion}`, cantidad: '1', precio: String(a.importeNeto / 100), tarifaId: null, importes: { neto: a.importeNeto, iva, total: a.importeNeto + iva } })
  }

  // Anticipo (INTA): lo ya facturado por adelantado no se vuelve a facturar.
  if (e.anticipoNeto > 0) {
    const sub = sumarImportes(lineas.map(l => l.importes))
    const descuento = Math.min(e.anticipoNeto, sub.neto)
    const ivaDesc = sub.neto > 0 ? Math.round(sub.iva * descuento / sub.neto) : 0
    lineas.push({ concepto: 'Cubierto por factura anticipada', cantidad: '1', precio: String(-descuento / 100), tarifaId: null, importes: { neto: -descuento, iva: -ivaDesc, total: -(descuento + ivaDesc) } })
    if (sub.neto <= e.anticipoNeto) avisos.push('El período queda totalmente cubierto por el anticipo: no corresponde nueva factura salvo diferencia aprobada.')
  }

  for (const req of e.requiere) {
    if (e.cumplidos.includes(req)) continue
    const detalle: Record<string, string> = {
      oc_mensual: 'Falta la orden de compra del período.',
      oc_vigente: 'Falta una orden de compra vigente que cubra el período.',
      conformidad: 'Falta la conformidad de la planilla del período.',
      presupuesto_aceptado: 'Falta el presupuesto aceptado.',
    }
    requisitos.push({ tipo: req, detalle: detalle[req] ?? `Requisito pendiente: ${req}` })
  }
  for (const p of e.pendientesComerciales) requisitos.push({ tipo: 'definicion_comercial', detalle: p })

  const importes = calculable ? sumarImportes(lineas.map(l => l.importes)) : null

  if (e.oc && importes) {
    const v = validarConsumoOc(e.oc, e.periodo, importes, e.horas ? e.horas.minutosTotales / 60 : 0)
    if ('motivo' in v) requisitos.push({ tipo: e.requiere.includes('oc_mensual') ? 'oc_mensual' : 'oc_vigente', detalle: v.motivo })
    else if (v.agotandose) avisos.push(`La OC ${e.oc.numero} no alcanza para otro período igual a éste: pedir una nueva orden.`)
  }

  return { lineas, importes, requisitos, avisos }
}

/**
 * Una OC compartida por varios objetivos se guarda UNA vez; cada prefactura
 * registra su consumo. Se controla vigencia y saldo sin multiplicar el monto.
 */
export function validarConsumoOc(
  oc: OrdenCompraEstado,
  periodo: { desde: string; hastaExclusivo: string },
  nuevo: { neto: number; total: number },
  horasNuevas: number,
): { ok: true; saldo: number | null; base: 'neto' | 'total' | null; agotandose: boolean } | { ok: false; motivo: string } {
  if (oc.vigenciaHasta && oc.vigenciaHasta < periodo.desde) return { ok: false, motivo: `La OC ${oc.numero} venció el ${oc.vigenciaHasta}.` }
  if (oc.vigenciaDesde && oc.vigenciaDesde >= periodo.hastaExclusivo) return { ok: false, motivo: `La OC ${oc.numero} recién rige desde ${oc.vigenciaDesde}.` }
  const base: 'neto' | 'total' | null = oc.montoTotal != null ? 'total' : oc.montoNeto != null ? 'neto' : null
  let saldo: number | null = null
  let agotandose = false
  if (base) {
    const monto = base === 'total' ? oc.montoTotal! : oc.montoNeto!
    const consumido = base === 'total' ? (oc.consumidoTotal ?? 0) : oc.consumidoNeto
    const importe = base === 'total' ? nuevo.total : nuevo.neto
    const disponible = monto - consumido
    if (importe > disponible) return { ok: false, motivo: `La OC ${oc.numero} no tiene saldo suficiente (saldo ${base === 'total' ? 'con IVA' : 'neto'} ${disponible}, se necesitan ${importe}).` }
    saldo = disponible - importe
    agotandose = importe > 0 && saldo < importe
  }
  if (oc.horas != null && oc.consumidoHoras + horasNuevas > oc.horas + 1e-9) {
    return { ok: false, motivo: `La OC ${oc.numero} cubre ${oc.horas} h y ya se consumieron ${oc.consumidoHoras} h.` }
  }
  if (oc.horas != null && horasNuevas > 0 && oc.horas - oc.consumidoHoras - horasNuevas < horasNuevas - 1e-9) agotandose = true
  return { ok: true, saldo, base, agotandose }
}

/** Estado sugerido según requisitos. Nunca sugiere 'aprobada_emitir' ni 'emitida'. */
export function estadoSugerido(r: ResultadoPrefactura): EstadoPreparacion {
  if (!r.importes) return r.requisitos.length ? 'esperando_requisitos' : 'en_preparacion'
  return r.requisitos.length ? 'esperando_requisitos' : 'lista_revision'
}

/**
 * Huella de los datos MATERIALES de una prefactura. Si cambia después de
 * aprobada, la aprobación cae y vuelve a revisión.
 */
export function huellaMaterial(p: {
  cuitReceptor: string | null
  tipoComprobante: number | null
  periodo: { desde: string; hastaExclusivo: string }
  lineas: Array<{ concepto: string; cantidad: string; precio: string; importes: Importes }>
  importes: Importes | null
  texto: string
  vencimiento: string | null
}): string {
  const norm = JSON.stringify([
    p.cuitReceptor ?? '', p.tipoComprobante ?? 0, p.periodo.desde, p.periodo.hastaExclusivo,
    p.lineas.map(l => [l.concepto, l.cantidad, l.precio, l.importes.neto, l.importes.iva, l.importes.total]),
    p.importes ? [p.importes.neto, p.importes.iva, p.importes.total] : null,
    (p.texto ?? '').trim().replace(/\s+/g, ' '), p.vencimiento ?? '',
  ])
  // FNV-1a 32 bits ×2 (no criptográfico: sólo detecta cambios).
  let h1 = 0x811c9dc5, h2 = 0x01000193
  for (let i = 0; i < norm.length; i++) {
    const c = norm.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0
    h2 = Math.imul(h2 ^ c, 0x811c9dc5) >>> 0
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`
}

/** Texto precargado de la factura (editable por Administración). */
export function textoPrecargado(p: {
  objetivos: string[]
  periodo: { desde: string; hastaExclusivo: string }
  lineas: Array<{ concepto: string; cantidad: string }>
  oc?: string | null
}): string {
  const [ay, am, ad] = p.periodo.desde.split('-')
  const hasta = new Date(Date.parse(`${p.periodo.hastaExclusivo}T00:00:00Z`) - 86400000).toISOString().slice(0, 10)
  const [by, bm, bd] = hasta.split('-')
  const detalle = p.lineas.filter(l => !l.concepto.startsWith('Ajuste') && !l.concepto.startsWith('Cubierto')).map(l => `${l.concepto}: ${l.cantidad}`).join(' · ')
  return [
    `Servicio de seguridad y vigilancia${p.objetivos.length ? ` en ${p.objetivos.join(', ')}` : ''}.`,
    `Período: ${ad}/${am}/${ay} al ${bd}/${bm}/${by}.`,
    detalle,
    p.oc ? `OC N° ${p.oc}.` : '',
  ].filter(Boolean).join('\n')
}

// ── Grupos de factura y precio por renglón ─────────────────────────────────
// La agrupación (qué objetivos van en un comprobante) es independiente de las
// tarifas: cada objetivo usa su tarifa propia si la tiene, si no la general.

export type VinculoFacturable = { objetivo_id: string; grupo_factura?: string | null; objetivo?: { nombre?: string | null } | null }
export type GrupoFactura<V extends VinculoFacturable> = { clave: string; objetivoId: string | null; grupo: string | null; objs: V[] }

/**
 * Objetivos del contrato → comprobantes. Un objetivo con grupo_factura va con los
 * demás del mismo grupo; sin grupo, manda la agrupación del contrato (todo junto
 * o uno por objetivo). Con todo en NULL las claves son las de siempre.
 */
export function agruparObjetivos<V extends VinculoFacturable>(contrato: { id: string; agrupacion: string }, vincs: V[]): GrupoFactura<V>[] {
  const grupos = new Map<string, GrupoFactura<V>>()
  for (const v of vincs) {
    const g = v.grupo_factura?.trim() || null
    const clave = g ? `grupo:${contrato.id}:${g.toLowerCase()}` : contrato.agrupacion === 'objetivo' ? `objetivo:${v.objetivo_id}` : `contrato:${contrato.id}`
    const x = grupos.get(clave) ?? { clave, objetivoId: null, grupo: g, objs: [] }
    x.objs.push(v)
    grupos.set(clave, x)
  }
  // Abono sin objetivos vinculados: una sola factura del contrato (como siempre).
  if (!vincs.length && contrato.agrupacion !== 'objetivo') grupos.set(`contrato:${contrato.id}`, { clave: `contrato:${contrato.id}`, objetivoId: null, grupo: null, objs: [] })
  Array.from(grupos.values()).forEach(x => { x.objetivoId = x.objs.length === 1 && !x.clave.startsWith('contrato:') ? x.objs[0].objetivo_id : null })
  return Array.from(grupos.values())
}

export type TarifaGuardada = { id: string; concepto: string; precio: string | number; tratamiento_iva: TratamientoIva; alicuota_iva: string | number; objetivo_id: string | null }

/** Tarifa de cada concepto para un objetivo: la propia reemplaza a la general del contrato. */
export function tarifasParaObjetivo(todas: TarifaGuardada[], objetivoId: string | null): TarifaVigente[] {
  return (['hora', 'hora_diurna', 'hora_nocturna', 'abono', 'hora_feriado', 'hora_remito', 'extra_mensual'] as const).flatMap((concepto): TarifaVigente[] => {
    const cands = todas.filter(t => t.concepto === concepto)
    const t = cands.find(x => objetivoId && x.objetivo_id === objetivoId) ?? cands.find(x => !x.objetivo_id)
    return t ? [{ id: t.id, concepto, precio: String(t.precio), tratamientoIva: t.tratamiento_iva, alicuotaIva: String(t.alicuota_iva) }] : []
  })
}

/**
 * Factura con varios objetivos: un renglón por objetivo y concepto, cada uno con
 * sus horas, su tarifa (propia o la general), su IVA y su importe. Nunca se suman
 * horas de objetivos distintos en un mismo renglón.
 * Abono: es un precio del contrato, no de cada objetivo; el general va una sola vez
 * y sólo el objetivo con abono propio lleva su renglón.
 */
export function renglonesPorObjetivo(
  objs: Array<{ objetivo_id: string; nombre: string; texto?: string | null }>, todas: TarifaGuardada[], modalidad: Modalidad,
  horasDe: (objetivoId: string) => HorasAprobadas | null,
): EntradaPrefactura['porObjetivo'] {
  if (objs.length < 2 || modalidad === 'presupuesto_anticipado') return undefined
  // Si todos los renglones tienen texto cargado en el contrato, salen en orden alfabético de ese texto
  // (orden fijo, p. ej. SRT: Rosario y después Venado Tuerto), no en el orden en que llegan de la base.
  if (objs.every(o => (o.texto ?? '').trim())) objs = [...objs].sort((a, b) => String(a.texto).trim().localeCompare(String(b.texto).trim(), 'es'))
  const conAbonoPropio = (o: { objetivo_id: string }) => todas.some(t => t.objetivo_id === o.objetivo_id && t.concepto === 'abono')
  if (modalidad === 'abono') {
    const con = objs.filter(conAbonoPropio)
    if (!con.length) return undefined
    const sin = objs.filter(o => !con.includes(o))
    return [
      ...con.map(o => ({ nombre: o.nombre, horas: null, tarifas: tarifasParaObjetivo(todas, o.objetivo_id), texto: o.texto ?? null })),
      ...(sin.length ? [{ nombre: sin.map(o => o.nombre).join(', '), horas: null, tarifas: tarifasParaObjetivo(todas, null) }] : []),
    ]
  }
  // Un objetivo sin horas aprobadas en el período no lleva renglón (calcularPrefactura lo saltea).
  return objs.map(o => ({ nombre: o.nombre, horas: horasDe(o.objetivo_id), tarifas: tarifasParaObjetivo(todas, o.objetivo_id), texto: o.texto ?? null }))
}

/**
 * Objetivos que ya están en OTRA prefactura viva del mismo período (p. ej. después
 * de reagrupar): no se vuelven a facturar hasta descartar la anterior. Una
 * prefactura vieja sin objetivos_incluidos cubre su objetivo o, si es del
 * contrato entero, todos los del contrato (criterio conservador).
 */
export function objetivosEnOtraPrefactura(
  otras: Array<{ agrupacion_clave: string; objetivo_id?: string | null; objetivos_incluidos?: string[] | null; estado: string }>,
  clave: string, objIds: string[], objetivosDelContrato: string[],
): Array<{ objetivoId: string; clave: string; estado: string }> {
  const out: Array<{ objetivoId: string; clave: string; estado: string }> = []
  for (const p of otras) {
    if (p.agrupacion_clave === clave || p.estado === 'descartada') continue
    const cubre = p.objetivos_incluidos?.length ? p.objetivos_incluidos
      : p.objetivo_id ? [p.objetivo_id] : p.agrupacion_clave.startsWith('contrato:') ? objetivosDelContrato : []
    for (const id of objIds) if (cubre.includes(id)) out.push({ objetivoId: id, clave: p.agrupacion_clave, estado: p.estado })
  }
  return out
}

/** Clave de unicidad de prestación: impide dos prefacturas vivas para lo mismo. */
export function clavePrestacion(p: { clienteId: string; agrupacion: string; desde: string; hastaExclusivo: string }): string {
  return `${p.clienteId}|${p.agrupacion}|${p.desde}|${p.hastaExclusivo}`
}

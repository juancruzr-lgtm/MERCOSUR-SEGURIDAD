/**
 * Finanzas — tablero del titular (puro: sin red ni base; lo usan la ruta y las pruebas).
 *
 * Arma, mes por mes:
 *  - FLUJO (caja): de los movimientos importados; si un mes no tiene extractos, del histórico
 *    recuperado de los análisis manuales (fin_historico). Nunca suma las dos fuentes.
 *  - RESULTADO DEVENGADO (05 §6 / 08 §2): ingresos − (sueldos + extras + cargas + aguinaldo +
 *    otros haberes + estructura + DReI + IIBB), cada componente con su NATURALEZA y su FUENTE.
 *    Decisiones del titular: aguinaldo = importe manual (no se calcula); cargas = F.931 real o
 *    estimado rotulado; estructura = gastos reales del mes; DReI = gasto (sin controles).
 *  - CLIENTES: ingreso neto, horas y precio por hora; margen ESTIMADO con el costo medio por hora.
 *  - BASE DEL SIMULADOR (último mes con resultado completo).
 */

export type Naturaleza = 'real' | 'estimado' | 'provisionado' | 'proyectado' | 'falta'
/** Importes en centavos. Las HORAS van en centésimas de hora (×100) para usar el mismo tipo. */
export interface Valor { v: number | null; nat: Naturaleza; fuente: string }

export interface FilaResumen { mes: string; banco: string; categoria: string | null; tratamiento: string; estado: string; cantidad: number; total_c: number }
export interface FilaHistorico { mes: string; ambito: 'flujo' | 'resultado' | 'respaldo'; banco: string | null; concepto: string; valor_c: number; naturaleza: string; fuente: string }
export interface Parametro { mes: string; clave: string; valor: number; naturaleza: string }
/** mes = mes de servicio; `deducido` = el comprobante no lo informa y se toma el mes anterior a la emisión (se factura a mes vencido). */
export interface Comprobante { mes: string; cliente: string; tipo: number; neto_c: number; total_c: number; deducido?: boolean }
export interface Remito { mes: string; cliente: string; importe_c: number }
export interface HorasCliente { mes: string; cliente: string; horas: number }
export interface Liquidacion { mes: string; neto_c: number; imponible_c: number; no_imponible_c: number }

export interface Entrada {
  resumen: FilaResumen[]; historico: FilaHistorico[]; parametros: Parametro[]
  comprobantes: Comprobante[]; remitos: Remito[]; horasCliente: HorasCliente[]; horasMes: { mes: string; horas: number }[]
  liquidaciones: Liquidacion[]
  /** Rangos de fechas cubiertos por los extractos importados, por banco. Sin dato = se asume completo (compatibilidad). */
  cobertura?: { banco: string; desde: string; hasta: string }[]
  /** Desde este mes (inclusive) la facturación todavía no se emitió completa: los ingresos son parciales. */
  facturacionAbiertaDesde?: string
  /** Gastos personales de la familia (clasificados) por mes y detalle: van fuera del operativo, a la vista. */
  personalDetalle?: { mes: string; detalle: string; total_c: number }[]
}

/** Categorías que forman la ESTRUCTURA (gastos reales del mes que no son sueldos, cargas ni impuestos). */
// Criterio del análisis validado (01 §4): proveedores + tarjeta + servicios + seguros + honorarios + banco.
// EVENTUALES: pagos confirmados a eventuales. En el resultado por caja quedan acá; el tablero del
// gerente los saca de la estructura y los usa como costo laboral directo del período trabajado.
// OTROS GASTOS (compras con débito) y EFECTIVO son egresos operativos: antes no entraban en ningún costo.
export const ESTRUCTURA = ['PROVEEDORES', 'TARJETA DE CRÉDITO', 'SERVICIOS', 'SEGUROS', 'HONORARIOS', 'GASTOS BANCARIOS', 'EVENTUALES', 'OTROS GASTOS', 'EFECTIVO', 'COSTO FISCAL']
const NC = new Set([3, 8, 203, 13, 53, 113]) // notas de crédito A, B, FCE A…
const B = new Set([6, 7, 8, 206, 207, 208]) // comprobantes B: total ÷ 1,21
export const TASA_IIBB = 0.045

/**
 * Fecha que define el mes de servicio de un comprobante con período: el centro del período.
 * Un período del 26/10 al 25/11 es de noviembre, no de octubre.
 */
export function centroPeriodo(desde: string, hasta?: string | null): string {
  if (!hasta || hasta <= desde) return desde
  const d = Date.parse(desde + 'T12:00:00Z'), h = Date.parse(hasta + 'T12:00:00Z')
  return new Date(d + Math.floor((h - d) / 864e5 / 2) * 864e5).toISOString().slice(0, 10)
}

/** Ingreso neto de un comprobante según el criterio vigente (A y FCE: neto; B: total ÷ 1,21; NC resta). */
export function netoComprobante(c: Pick<Comprobante, 'tipo' | 'neto_c' | 'total_c'>): number {
  const base = B.has(c.tipo) ? Math.round(c.total_c / 1.21) : c.neto_c
  return NC.has(c.tipo) ? -Math.abs(base) : base
}

const sumar = <T>(xs: T[], f: (x: T) => number) => xs.reduce((a, x) => a + f(x), 0)
const r2 = (x: number) => Math.round(x * 100) / 100

export interface MesFlujo {
  mes: string; fuente: 'extractos' | 'extractos_parcial' | 'historico' | 'sin_datos'
  cobros: number; pagosOperativos: number; flujoOperativo: number
  inversiones: number; traspasos: number; socios: number; personales: number; deudaVieja: number; pendientes: number; pendientesCant: number
  porCategoria: { categoria: string; total: number }[]
  /** Detalle de los gastos personales de la familia (fuera del operativo). */
  personalesDetalle: { detalle: string; total: number }[]
}

const diaMs = 864e5
/** ¿Los extractos de ese banco cubren el mes? Une rangos (huecos ≤ 4 días) y tolera fines de semana en los bordes. */
export function mesCubierto(mes: string, banco: string, cob: { banco: string; desde: string; hasta: string }[]): boolean {
  const ini = Date.parse(mes + 'T00:00:00Z')
  const d = new Date(ini); d.setUTCMonth(d.getUTCMonth() + 1); const fin = d.getTime() - diaMs
  const rs = cob.filter((c) => c.banco === banco).map((c) => [Date.parse(c.desde + 'T00:00:00Z'), Date.parse(c.hasta + 'T00:00:00Z')]).sort((a, b) => a[0] - b[0])
  const unidos: number[][] = []
  for (const r of rs) { const u = unidos[unidos.length - 1]; if (u && r[0] <= u[1] + 4 * diaMs) u[1] = Math.max(u[1], r[1]); else unidos.push([...r]) }
  return unidos.some(([a, b]) => a <= ini + 3 * diaMs && b >= fin - 3 * diaMs)
}

export function flujoDelMes(mes: string, e: Pick<Entrada, 'resumen' | 'historico' | 'cobertura' | 'personalDetalle'>): MesFlujo {
  const todas = e.resumen.filter((f) => f.mes === mes)
  const hayHistorico = e.historico.some((x) => x.mes === mes && x.ambito === 'flujo' && x.banco === 'consolidado')
  // Galicia es la cuenta operativa: sin sus movimientos el mes está incompleto. Si hay histórico
  // consolidado, manda el histórico; si no, se muestra lo que hay rotulado «parcial».
  const completo = todas.some((f) => f.banco === 'galicia') && (!e.cobertura || mesCubierto(mes, 'galicia', e.cobertura))
  let filas = completo || !hayHistorico ? todas : []
  // Banco Municipal sin extracto que cubra el mes: los cobros salen del análisis histórico (rotulados),
  // en lugar de los pocos movimientos importados de ese mes (nunca las dos cosas).
  const munHist = e.historico.find((x) => x.mes === mes && x.ambito === 'flujo' && x.banco === 'municipal' && x.concepto === 'COBROS')
  if (completo && munHist && e.cobertura && !mesCubierto(mes, 'municipal', e.cobertura)) {
    filas = filas.filter((f) => !(f.banco === 'municipal' && f.categoria === 'COBROS'))
      .concat([{ mes, banco: 'municipal', categoria: 'COBROS MUNICIPAL (análisis histórico)', tratamiento: 'operativo', estado: 'clasificado', cantidad: 0, total_c: Number(munHist.valor_c) }])
  }
  const base: MesFlujo = { mes, fuente: 'sin_datos', cobros: 0, pagosOperativos: 0, flujoOperativo: 0, inversiones: 0, traspasos: 0, socios: 0, personales: 0, deudaVieja: 0, pendientes: 0, pendientesCant: 0, porCategoria: [], personalesDetalle: [] }
  if (filas.length) {
    const porCat = new Map<string, number>()
    for (const f of filas) {
      const t = Number(f.total_c)
      if (f.estado === 'bandeja') { base.pendientes += t; base.pendientesCant += f.cantidad; continue }
      if (f.tratamiento === 'traspaso_propio') { base.traspasos += t; continue }
      if (f.tratamiento === 'inversion') { base.inversiones += t; continue }
      if (f.tratamiento === 'socio') { base.socios += t; continue }
      // Decisión del titular (05/12/2026): los gastos personales de la familia van FUERA del operativo.
      if (f.tratamiento === 'personal') { base.personales += t; continue }
      if (f.tratamiento === 'deuda_vieja') base.deudaVieja += t
      if (f.categoria === 'COBROS' || (t > 0 && f.tratamiento === 'operativo')) base.cobros += t
      else base.pagosOperativos += t
      porCat.set(f.categoria ?? 'SIN CATEGORÍA', (porCat.get(f.categoria ?? 'SIN CATEGORÍA') ?? 0) + t)
    }
    base.fuente = completo ? 'extractos' : 'extractos_parcial'
    base.flujoOperativo = base.cobros + base.pagosOperativos
    base.porCategoria = Array.from(porCat, ([categoria, total]) => ({ categoria, total })).sort((a, b) => a.total - b.total)
    const det = new Map<string, number>()
    for (const d of e.personalDetalle ?? []) if (d.mes === mes) det.set(d.detalle || 'Sin detalle', (det.get(d.detalle || 'Sin detalle') ?? 0) + Number(d.total_c))
    base.personalesDetalle = Array.from(det, ([detalle, total]) => ({ detalle, total })).sort((a, b) => a.total - b.total)
    return base
  }
  const h = e.historico.filter((x) => x.mes === mes && x.ambito === 'flujo' && x.banco === 'consolidado')
  if (!h.length) return base
  base.fuente = 'historico'
  for (const x of h) {
    const t = Number(x.valor_c)
    if (x.concepto === 'FLUJO OPERATIVO') { base.flujoOperativo = t; continue }
    if (x.concepto === 'INVERSIONES NETAS') { base.inversiones = t; continue }
    if (x.concepto === 'VEHÍCULOS / SOCIOS') { base.socios = t; continue }
    if (x.concepto === 'POSIBLES GASTOS PERSONALES') { base.personales = t; continue }
    if (x.concepto === 'COBROS') base.cobros = t
    else base.pagosOperativos += t
    if (x.concepto === 'PLANES AFIP') base.deudaVieja = t
    base.porCategoria.push({ categoria: x.concepto, total: t })
  }
  // El flujo operativo del histórico incluía lo personal: se lo saca para aplicar el mismo criterio.
  if (!h.some((x) => x.concepto === 'FLUJO OPERATIVO')) base.flujoOperativo = base.cobros + base.pagosOperativos
  else base.flujoOperativo -= base.personales
  base.porCategoria.sort((a, b) => a.total - b.total)
  return base
}

export interface MesResultado {
  mes: string
  ingresos: Valor; sueldos: Valor; extras: Valor; cargas: Valor; aguinaldo: Valor; otros: Valor; estructura: Valor; drei: Valor; iibb: Valor
  costo: number | null; resultado: number | null; margen: number | null; horas: Valor
  precioHora: number | null; costoHora: number | null; completo: boolean
  /** Resultado informado por un análisis manual (cuando no se pueden reconstruir los componentes). */
  resultadoHistorico: number | null
  resultadoHistoricoNat: Naturaleza | null
  resultadoHistoricoFuente: string | null
  /** Estructura del análisis histórico reemplazada por los extractos del mes (para conciliar). */
  estructuraAnalisis?: number | null
  /** Mes calculado por el modelo económico único (ver modelo.ts): manda sobre los componentes heredados. */
  modelo?: import('./modelo').ModeloMes
}

const V = (v: number | null, nat: Naturaleza, fuente: string): Valor => ({ v, nat, fuente })
const NADA = (fuente = 'sin dato'): Valor => V(null, 'falta', fuente)
const natDe = (s: string): Naturaleza => (['real', 'estimado', 'provisionado', 'proyectado'].includes(s) ? (s as Naturaleza) : 'estimado')

export function resultadoDelMes(mes: string, e: Entrada, flujo: MesFlujo, tasaCargasPrevia: number | null): MesResultado {
  const par = (k: string) => e.parametros.find((p) => p.mes === mes && p.clave === k)
  const his = (k: string) => e.historico.find((h) => h.mes === mes && h.ambito === 'resultado' && h.concepto === k)
  const pv = (k: string, h: string, fuente: string): Valor | null => {
    const p = par(k); if (p) return V(p.valor * 100, natDe(p.naturaleza), 'cargado por el titular')
    const x = his(h); if (x) return V(Number(x.valor_c), natDe(x.naturaleza), x.fuente || fuente)
    return null
  }
  // Ingresos devengados por mes de servicio: comprobantes + remitos; o el valor del análisis.
  const comps = e.comprobantes.filter((c) => c.mes === mes)
  const rem = e.remitos.filter((r) => r.mes === mes)
  const abierta = e.facturacionAbiertaDesde != null && mes >= e.facturacionAbiertaDesde
  const deducidos = comps.filter((c) => c.deducido).length
  const ingresos = pv('facturado_neto', 'INGRESOS', 'análisis') ?? (comps.length
    ? V(sumar(comps, netoComprobante) + sumar(rem, (r) => r.importe_c), abierta ? 'estimado' : 'real',
      abierta ? 'PARCIAL: la facturación de este mes de servicio todavía no se emitió completa'
        : `Facturación por mes de servicio + remitos${deducidos ? ` (${deducidos} comprobante(s) sin período: mes anterior a la emisión)` : ''}`)
    : NADA(abierta ? 'facturación del mes todavía no emitida' : 'sin comprobantes del mes'))
  const liq = e.liquidaciones.find((l) => l.mes === mes)
  const sueldos = pv('sueldo_neto', 'SUELDO NETO', 'análisis') ?? (liq ? V(liq.neto_c, 'real', 'Liquidación (resultado de Visual vigente)') : NADA('liquidación del mes sin importar'))
  const extras = pv('extras', 'EXTRAS', 'análisis') ?? NADA('cargar «extras» del mes')
  let cargas = pv('f931', 'CARGAS', 'análisis')
  if (!cargas) cargas = sueldos.v != null && tasaCargasPrevia != null ? V(Math.round(sueldos.v * tasaCargasPrevia), 'estimado', `tasa del último F.931 real (${r2(tasaCargasPrevia * 100)} %) × sueldo neto`) : NADA('falta el F.931')
  const aguinaldo = pv('aguinaldo', 'AGUINALDO', 'análisis') ?? NADA('importe manual del titular')
  const otros = pv('otros_haberes', 'OTROS HABERES', 'análisis') ?? NADA('cargar «otros haberes»')
  const estCat = flujo.fuente === 'extractos' ? -sumar(flujo.porCategoria.filter((c) => ESTRUCTURA.includes(c.categoria)), (c) => c.total) : null
  // Titular > extractos completos del mes > análisis histórico (estimado). El análisis queda para conciliar.
  const estPar = par('estructura') ? pv('estructura', 'ESTRUCTURA', 'análisis') : null
  const estHis = his('ESTRUCTURA')
  const estructura = estPar ?? (estCat != null ? V(estCat, 'real', estHis ? 'gastos reales del mes en los extractos (reemplazan el estimado del análisis)' : 'gastos reales del mes en los extractos')
    : estHis ? V(Number(estHis.valor_c), natDe(estHis.naturaleza), estHis.fuente || 'análisis') : NADA('sin extractos del mes'))
  const estructuraAnalisis = !estPar && estCat != null && estHis ? Number(estHis.valor_c) : null
  const dreiBanco = flujo.fuente === 'extractos' ? -sumar(e.resumen.filter((f) => f.mes === mes && f.categoria === 'DREI'), (f) => Number(f.total_c)) : null
  // El débito real del banco reemplaza al promedio estimado del análisis anterior.
  const dreiAn = pv('drei', 'DREI', 'análisis')
  const drei = dreiAn?.nat === 'real' ? dreiAn : dreiBanco ? V(dreiBanco, 'real', 'débitos DReI del mes') : dreiAn ?? NADA('sin débitos DReI del mes')
  const iibb = pv('iibb', 'IIBB', 'análisis') ?? (ingresos.v != null ? V(Math.round(ingresos.v * TASA_IIBB), 'estimado', 'calculado: 4,5 % de los ingresos (criterio del análisis)') : NADA())
  const horasMes = e.horasMes.find((h) => h.mes === mes)?.horas
  const horas = pv('horas', 'HORAS', 'análisis') ?? (horasMes ? V(horasMes * 100, 'real', 'horas facturadas del mes') : NADA())
  const comp = [sueldos, extras, cargas, aguinaldo, otros, estructura, drei, iibb]
  const completo = !abierta && ingresos.v != null && sueldos.v != null && cargas.v != null && estructura.v != null
  const costo = completo ? sumar(comp, (c) => c.v ?? 0) : null
  const resultado = completo && costo != null ? ingresos.v! - costo : null
  const h = horas.v != null ? horas.v / 100 : null
  const rh = his('RESULTADO')
  return {
    mes, ingresos, sueldos, extras, cargas, aguinaldo, otros, estructura, drei, iibb, horas,
    costo, resultado, margen: resultado != null && ingresos.v ? resultado / ingresos.v : null,
    precioHora: ingresos.v != null && h ? ingresos.v / h : null, costoHora: costo != null && h ? costo / h : null,
    completo, resultadoHistorico: rh ? Number(rh.valor_c) : null, resultadoHistoricoNat: rh ? natDe(rh.naturaleza) : null, resultadoHistoricoFuente: rh ? rh.fuente : null, estructuraAnalisis,
  }
}

export interface ClienteMes {
  mes: string; cliente: string; ingresos: number; horas: number | null; precioHora: number | null; margenEstimado: number | null; bajoEquilibrio: boolean | null
  /** Lo facturado del período: comprobantes sin IVA y con IVA (NC restan) y remitos sin factura (sin IVA). */
  facturado?: { sinIva: number; conIva: number; remitos: number }
}

export function clientesDelMes(mes: string, e: Entrada, costoHora: number | null): ClienteMes[] {
  const porCli = new Map<string, number>()
  const fac = new Map<string, { sinIva: number; conIva: number; remitos: number }>()
  const f = (c: string) => { let x = fac.get(c); if (!x) fac.set(c, (x = { sinIva: 0, conIva: 0, remitos: 0 })); return x }
  for (const c of e.comprobantes.filter((x) => x.mes === mes)) {
    const n = netoComprobante(c)
    porCli.set(c.cliente, (porCli.get(c.cliente) ?? 0) + n)
    const x = f(c.cliente); x.sinIva += n; x.conIva += (n < 0 ? -1 : 1) * Math.abs(c.total_c)
  }
  for (const r of e.remitos.filter((x) => x.mes === mes)) { porCli.set(r.cliente, (porCli.get(r.cliente) ?? 0) + r.importe_c); f(r.cliente).remitos += r.importe_c }
  return Array.from(porCli, ([cliente, ingresos]) => {
    const h = e.horasCliente.filter((x) => x.mes === mes && x.cliente === cliente).reduce((a, x) => a + x.horas, 0) || null
    const precioHora = h ? ingresos / h : null
    const margenEstimado = precioHora && costoHora ? (precioHora - costoHora) / precioHora : null
    return { mes, cliente, ingresos, horas: h, precioHora, margenEstimado, bajoEquilibrio: margenEstimado == null ? null : margenEstimado < 0, facturado: fac.get(cliente) }
  }).sort((a, b) => b.ingresos - a.ingresos)
}

/** Meses YYYY-MM-01 entre dos meses (inclusive). */
export function mesesEntre(desde: string, hasta: string): string[] {
  const out: string[] = []
  let [a, m] = desde.slice(0, 7).split('-').map(Number)
  const [ah, mh] = hasta.slice(0, 7).split('-').map(Number)
  while (a < ah || (a === ah && m <= mh)) { out.push(`${a}-${String(m).padStart(2, '0')}-01`); m++; if (m > 12) { m = 1; a++ } }
  return out
}

export function armarTablero(e: Entrada, desde: string, hasta: string) {
  const meses = mesesEntre(desde, hasta)
  const flujo = meses.map((m) => flujoDelMes(m, e))
  const resultado: MesResultado[] = []
  let tasa: number | null = null
  for (let i = 0; i < meses.length; i++) {
    const r = resultadoDelMes(meses[i], e, flujo[i], tasa)
    if (r.cargas.nat === 'real' && r.cargas.v != null && r.sueldos.v) tasa = r.cargas.v / r.sueldos.v
    resultado.push(r)
  }
  const clientes = meses.flatMap((m, i) => clientesDelMes(m, e, resultado[i].costoHora))
  const ultimo = [...resultado].reverse().find((r) => r.completo && r.horas.v)
  const liq = ultimo ? e.liquidaciones.find((l) => l.mes === ultimo.mes) : undefined
  const fracRem = liq && liq.imponible_c + liq.no_imponible_c > 0 ? liq.imponible_c / (liq.imponible_c + liq.no_imponible_c) : 0.8
  const baseSimulador = ultimo ? {
    mes: ultimo.mes, fraccionRemunerativaSupuesta: !liq,
    horas: ultimo.horas.v! / 100,
    sueldoRem: (ultimo.sueldos.v ?? 0) * fracRem, sueldoNr: (ultimo.sueldos.v ?? 0) * (1 - fracRem),
    extras: ultimo.extras.v ?? 0, cargas: ultimo.cargas.v ?? 0, aguinaldo: ultimo.aguinaldo.v ?? 0, otros: ultimo.otros.v ?? 0, indirecto: 0,
    estructura: ultimo.estructura.v ?? 0,
    tIibb: TASA_IIBB, tDrei: ultimo.ingresos.v ? (ultimo.drei.v ?? 0) / ultimo.ingresos.v : 0,
  } : null
  const respaldo = e.historico.filter((h) => h.ambito === 'respaldo')
  return { meses, flujo, resultado, clientes, baseSimulador, respaldo }
}

/**
 * Resultado de liquidación que vale para cada mes: el vigente del período NO anulado. Un período
 * anulado conserva su historial (y su resultado marcado vigente), pero no es el resultado del mes.
 * Si quedara más de un período válido en el mes, el último actualizado; y dentro, la versión mayor.
 */
export function liquidacionesVigentes(periodos: { id: string; mes: string; estado?: string | null; anulado_at?: string | null; updated_at?: string | null;
  liquidacion_resultado_visual?: { id: string; vigente: boolean; version?: number | null }[] | null }[]): { id: string; mes: string }[] {
  const porMes = new Map<string, { id: string; mes: string; orden: string }>()
  for (const p of periodos) {
    if (p.estado === 'anulado' || p.anulado_at) continue
    const vs = (p.liquidacion_resultado_visual ?? []).filter((v) => v.vigente).sort((a, b) => (b.version ?? 0) - (a.version ?? 0))
    if (!vs.length) continue
    const orden = `${p.updated_at ?? ''}|${String(vs[0].version ?? 0).padStart(6, '0')}`
    const prev = porMes.get(p.mes)
    if (!prev || orden > prev.orden) porMes.set(p.mes, { id: vs[0].id, mes: p.mes, orden })
  }
  return Array.from(porMes.values()).map(({ id, mes }) => ({ id, mes })).sort((a, b) => a.mes.localeCompare(b.mes))
}

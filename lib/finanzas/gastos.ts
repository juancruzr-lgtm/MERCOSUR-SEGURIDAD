// Mis finanzas — Gastos: una sola vista de en qué se gasta el dinero de la empresa.
// No hay tablas propias: junta los movimientos de los extractos (ya clasificados con sus reglas)
// y los consumos de los resúmenes de tarjeta, sin duplicar (el pago bancario de un resumen
// importado se reemplaza por sus consumos). Cada línea apunta a su movimiento o consumo original.
//
// Clases (qué es cada peso que sale):
//  · empresa      costo de la empresa confirmado (clasificado como operativo).
//  · pendiente    sin clasificar: NO es costo confirmado; se muestra su incidencia potencial aparte.
//  · personal / socio  gastos personales y retiros: se muestran por socio, sin evaluaciones.
//  · a_cuenta     percepciones impositivas: siguen en la caja, pero no son costo.
//  · otro_periodo pagos de deuda de períodos anteriores (planes de pago): caja, no costo del mes.
//  · pago_tarjeta débito bancario que pagó un resumen importado: caja; el costo son sus consumos.
// Sin alertas ni recomendaciones sobre gastos personales ni retiros (decisión del titular).

export type Clase = 'empresa' | 'pendiente' | 'personal' | 'socio' | 'a_cuenta' | 'otro_periodo' | 'pago_tarjeta'
export type RubroGasto = 'sueldos' | 'proveedores' | 'movilidad' | 'seguros' | 'tecnologia' | 'impuestos' | 'tarjeta' | 'otros'
export const RUBROS_GASTO: { k: RubroGasto; t: string }[] = [
  { k: 'sueldos', t: 'Sueldos y cargas sociales' },
  { k: 'proveedores', t: 'Proveedores y servicios' },
  { k: 'movilidad', t: 'Movilidad y vehículos' },
  { k: 'seguros', t: 'Seguros' },
  { k: 'tecnologia', t: 'Tecnología y comunicaciones' },
  { k: 'impuestos', t: 'Impuestos y gastos bancarios' },
  { k: 'tarjeta', t: 'Tarjeta sin resumen (pendiente de descomposición)' },
  { k: 'otros', t: 'Otros gastos' },
]
export const nombreRubro = (k: RubroGasto) => RUBROS_GASTO.find((r) => r.k === k)?.t ?? k

export interface LineaGasto {
  /** id del movimiento bancario o del consumo de tarjeta (para reclasificar). */
  id: string
  origen: 'banco' | 'tarjeta'
  fecha: string
  /** Mes económico (YYYY-MM-01): el del pago en el banco; el del ciclo del resumen en la tarjeta. */
  mes: string
  /** Mes en que salió el dinero (tarjeta: el del pago del resumen, si se conoce). */
  mesPago: string | null
  /** Positivo = gasto; negativo = reintegro. Centavos. */
  importe_c: number
  clase: Clase
  rubro: RubroGasto
  categoria: string
  subcategoria: string
  quien: string
  socio: string | null
  tarjeta?: string | null
  cuota?: number | null
  cuotas?: number | null
  usd_c?: number
  tcEstimado?: boolean
  recurrente?: boolean
  /** Texto original del banco (descifrado, sólo para el titular). */
  descripcion?: string
}

export const CAT_TARJETA = 'TARJETA DE CRÉDITO'
const CAT_A_CUENTA = 'IMPUESTOS A CUENTA'
/** Categorías que son gasto de funcionamiento todos los meses. */
const RECURRENTES = new Set(['SUELDOS', 'SEGUROS', 'SERVICIOS', 'GASTOS BANCARIOS', 'DREI', 'IMPUESTOS Y CARGAS'])

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/** Rubro de un gasto según su categoría, detalle y (si es tarjeta) comercio. */
export function rubroDe(categoria: string, detalle = '', comercio = ''): RubroGasto {
  const cat = categoria.toUpperCase()
  const t = norm(`${categoria} ${detalle} ${comercio}`)
  if (cat === 'SUELDOS' || cat === 'EVENTUALES' || /sindicato/.test(t)) return 'sueldos'
  if (/combustible|nafta|gasoil|ypf|shell|axion|peaje|vehicul|automotor|patente|taller|neumatic|lubric|estacionamiento|movilidad|remis|cabify|\buber\b/.test(t)) return 'movilidad'
  if (cat === 'SEGUROS' || /seguro|asegurador/.test(t)) return 'seguros'
  if (/telefon|internet|starlink|software|hosting|dominio|nic ar|google|microsoft|adobe|tecnolog|comunicacion|celular/.test(t)) return 'tecnologia'
  if (['IMPUESTOS Y CARGAS', 'DREI', 'GASTOS BANCARIOS', CAT_A_CUENTA].includes(cat)) return 'impuestos'
  if (cat === CAT_TARJETA) return 'tarjeta'
  if (['PROVEEDORES', 'SERVICIOS', 'HONORARIOS'].includes(cat)) return 'proveedores'
  return 'otros'
}

const esPercepcion = (categoria: string, detalle: string) => categoria.toUpperCase() === CAT_A_CUENTA || /percepci/.test(norm(detalle))

export interface MovimientoBanco {
  id: string; fecha: string; importe_c: number; categoria: string | null; detalle: string | null
  tratamiento: string | null; estado: string | null; quien: string; socio: string | null; descripcion?: string
}
/** Tratamientos de banco que no son gasto (se excluyen): inversiones, traspasos propios, reversos. */
const NO_GASTO = new Set(['inversion', 'traspaso_propio', 'reverso'])
const mesDe = (d: string) => `${d.slice(0, 7)}-01`

/** Línea de gasto de un movimiento bancario (null si no es gasto). `pagosTarjeta` = débitos vinculados a un resumen. */
export function lineaDeMovimiento(m: MovimientoBanco, pagosTarjeta: Set<string>): LineaGasto | null {
  const trat = m.estado === 'bandeja' ? 'bandeja' : m.tratamiento ?? 'bandeja'
  if (NO_GASTO.has(trat)) return null
  const categoria = m.categoria ?? 'SIN CLASIFICAR'
  if (categoria === 'COBROS') return null
  // En la bandeja sólo cuentan los egresos (un ingreso sin clasificar no es un gasto).
  if (trat === 'bandeja' && m.importe_c >= 0) return null
  const detalle = m.detalle ?? ''
  const clase: Clase = trat === 'bandeja' ? 'pendiente' : trat === 'personal' ? 'personal' : trat === 'socio' ? 'socio' : trat === 'deuda_vieja' ? 'otro_periodo'
    : pagosTarjeta.has(m.id) ? 'pago_tarjeta' : esPercepcion(categoria, detalle) ? 'a_cuenta' : 'empresa'
  return {
    id: m.id, origen: 'banco', fecha: m.fecha, mes: mesDe(m.fecha), mesPago: mesDe(m.fecha), importe_c: -m.importe_c, clase,
    rubro: rubroDe(categoria, detalle), categoria, subcategoria: detalle || '(sin detalle)', quien: m.quien, socio: m.socio, descripcion: m.descripcion,
  }
}

export interface ConsumoParaGasto {
  id: string; mes: string; fecha: string; comercio: string; base: string; tarjeta: string | null; cuota: number | null; cuotas: number | null
  pesos_c: number; usd_c: number; tcEstimado: boolean; categoria: string | null; detalle: string | null; tratamiento: string; socio: string | null; mesPago: string | null
}
export function lineaDeConsumo(c: ConsumoParaGasto): LineaGasto {
  const categoria = c.categoria ?? 'SIN CLASIFICAR'
  const detalle = c.detalle ?? ''
  const clase: Clase = c.tratamiento === 'bandeja' ? 'pendiente' : c.tratamiento === 'personal' ? 'personal' : c.tratamiento === 'socio' ? 'socio'
    : esPercepcion(categoria, detalle) ? 'a_cuenta' : 'empresa'
  return {
    id: c.id, origen: 'tarjeta', fecha: c.fecha, mes: c.mes, mesPago: c.mesPago, importe_c: c.pesos_c, clase,
    rubro: rubroDe(categoria, detalle, c.base), categoria, subcategoria: detalle || '(sin detalle)', quien: c.base || c.comercio || '(sin comercio)',
    socio: c.socio, tarjeta: c.tarjeta, cuota: c.cuota, cuotas: c.cuotas, usd_c: c.usd_c, tcEstimado: c.tcEstimado,
  }
}

const clave = (s: string) => norm(s).replace(/[^a-z0-9]+/g, ' ').trim()

/** Marca recurrente/extraordinario: categoría de funcionamiento, o el mismo proveedor en 3 meses o más. */
export function marcarRecurrentes(lineas: LineaGasto[]): LineaGasto[] {
  const meses = new Map<string, Set<string>>()
  for (const l of lineas) {
    const k = `${l.rubro}|${clave(l.quien)}`
    const s = meses.get(k) ?? new Set<string>(); s.add(l.mes); meses.set(k, s)
  }
  return lineas.map((l) => ({ ...l, recurrente: RECURRENTES.has(l.categoria.toUpperCase()) || (meses.get(`${l.rubro}|${clave(l.quien)}`)?.size ?? 0) >= 3 }))
}

const sumar = (xs: LineaGasto[]) => xs.reduce((a, l) => a + l.importe_c, 0)

export interface ResumenMes {
  mes: string
  empresa: number; habitual: number; extraordinario: number; pendiente: number
  personal: number; socio: number; aCuenta: number; otroPeriodo: number; pagoTarjeta: number
  /** Consumos de tarjeta de la empresa del ciclo (ya incluidos en empresa). */
  tarjetaEmpresa: number
  /** Dinero que salió del banco en el mes (sin personales ni retiros) y, de eso, lo pendiente y a cuenta. */
  pagado: number; pendienteBanco: number; aCuentaBanco: number
  porRubro: Record<RubroGasto, number>
}
const ceroRubros = () => Object.fromEntries(RUBROS_GASTO.map((r) => [r.k, 0])) as Record<RubroGasto, number>

export function resumenPorMes(lineas: LineaGasto[], meses: string[]): ResumenMes[] {
  return meses.map((mes) => {
    const xs = lineas.filter((l) => l.mes === mes)
    const de = (c: Clase) => xs.filter((l) => l.clase === c)
    const emp = de('empresa')
    const porRubro = ceroRubros()
    for (const l of emp) porRubro[l.rubro] += l.importe_c
    const banco = lineas.filter((l) => l.origen === 'banco' && l.mesPago === mes && l.clase !== 'personal' && l.clase !== 'socio')
    return {
      mes, empresa: sumar(emp), habitual: sumar(emp.filter((l) => l.recurrente)), extraordinario: sumar(emp.filter((l) => !l.recurrente)),
      pendiente: sumar(de('pendiente')), personal: sumar(de('personal')), socio: sumar(de('socio')), aCuenta: sumar(de('a_cuenta')),
      otroPeriodo: sumar(de('otro_periodo')), pagoTarjeta: sumar(de('pago_tarjeta')), tarjetaEmpresa: sumar(emp.filter((l) => l.origen === 'tarjeta')),
      pagado: sumar(banco), pendienteBanco: sumar(banco.filter((l) => l.clase === 'pendiente')), aCuentaBanco: sumar(banco.filter((l) => l.clase === 'a_cuenta')), porRubro,
    }
  })
}

/** Nodo del desglose Total → rubro → categoría → subcategoría → proveedor → líneas. */
export interface Nodo { clave: string; etiqueta: string; total: number; n: number; hijos: Nodo[]; lineas: LineaGasto[] }
const NIVELES: ((l: LineaGasto) => [string, string])[] = [
  (l) => [l.rubro, nombreRubro(l.rubro)],
  (l) => [l.categoria, l.categoria],
  (l) => [l.subcategoria, l.subcategoria],
  (l) => [clave(l.quien) || '-', l.quien],
]
export function arbol(lineas: LineaGasto[], nivel = 0, etiqueta = 'Total', k = 'total'): Nodo {
  const nodo: Nodo = { clave: k, etiqueta, total: sumar(lineas), n: lineas.length, hijos: [], lineas: [...lineas].sort((a, b) => b.importe_c - a.importe_c) }
  if (nivel < NIVELES.length) {
    const g = new Map<string, { e: string; xs: LineaGasto[] }>()
    for (const l of lineas) { const [kk, e] = NIVELES[nivel](l); const x = g.get(kk) ?? { e, xs: [] }; x.xs.push(l); g.set(kk, x) }
    nodo.hijos = Array.from(g, ([kk, x]) => arbol(x.xs, nivel + 1, x.e, kk)).sort((a, b) => b.total - a.total)
  }
  return nodo
}

/** ¿Qué explica la diferencia entre un mes y una referencia (promedio de otros meses)? Por proveedor. */
export interface Variacion { rubro: RubroGasto; quien: string; mes: number; referencia: number; diferencia: number; recurrente: boolean }
export function variaciones(lineas: LineaGasto[], mes: string, referencia: string[]): Variacion[] {
  const emp = lineas.filter((l) => l.clase === 'empresa')
  const g = new Map<string, Variacion>()
  const n = referencia.length || 1
  for (const l of emp) {
    const enMes = l.mes === mes, enRef = referencia.includes(l.mes)
    if (!enMes && !enRef) continue
    const k = `${l.rubro}|${clave(l.quien)}`
    const v = g.get(k) ?? { rubro: l.rubro, quien: l.quien, mes: 0, referencia: 0, diferencia: 0, recurrente: Boolean(l.recurrente) }
    if (enMes) v.mes += l.importe_c
    if (enRef) v.referencia += l.importe_c / n
    g.set(k, v)
  }
  return Array.from(g.values()).map((v) => ({ ...v, diferencia: v.mes - v.referencia })).filter((v) => Math.abs(v.diferencia) >= 1)
    .sort((a, b) => Math.abs(b.diferencia) - Math.abs(a.diferencia))
}

/** Posibles duplicados: mismo origen, fecha, importe y proveedor en líneas distintas. Sólo se muestran. */
export function posiblesDuplicados(lineas: LineaGasto[]): LineaGasto[][] {
  const g = new Map<string, LineaGasto[]>()
  for (const l of lineas) {
    if (l.clase === 'personal' || l.clase === 'socio' || !l.importe_c) continue
    // Los débitos chicos repetidos del banco (impuesto al débito, comisiones) son normales.
    if (l.origen === 'banco' && l.rubro === 'impuestos') continue
    const k = `${l.origen}|${l.fecha}|${l.importe_c}|${clave(l.quien)}`
    const xs = g.get(k) ?? []; xs.push(l); g.set(k, xs)
  }
  return Array.from(g.values()).filter((xs) => xs.length > 1)
}

/** Gastos personales y retiros por socio y mes (sólo para mostrar). */
export function personalesPorSocio(lineas: LineaGasto[], sinAsignar = 'Sin asignar'): { socio: string; mes: string; personal: number; retiros: number }[] {
  const g = new Map<string, { socio: string; mes: string; personal: number; retiros: number }>()
  for (const l of lineas) {
    if (l.clase !== 'personal' && l.clase !== 'socio') continue
    const s = l.socio ?? sinAsignar
    const k = `${s}|${l.mes}`
    const x = g.get(k) ?? { socio: s, mes: l.mes, personal: 0, retiros: 0 }
    if (l.clase === 'personal') x.personal += l.importe_c; else x.retiros += l.importe_c
    g.set(k, x)
  }
  return Array.from(g.values()).sort((a, b) => a.mes.localeCompare(b.mes) || a.socio.localeCompare(b.socio))
}

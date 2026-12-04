// Servicios eventuales (p. ej. una obra de pocos días): Facturación decide cuándo facturar.
//  · Factura a cuenta: las horas que se elijan (p. ej. el 50 % del presupuesto), a la tarifa del contrato.
//  · Factura de cierre: las horas hechas, menos lo ya facturado a cuenta (renglón negativo por cada factura).
// Lo calcula este módulo sin acceso a datos; la ruta /api/facturacion/a-cuenta lo guarda como prefactura.
import { desglosarIva, importePorMinutos, sumarImportes, type Importes } from './dinero'
import type { LineaCalculada, TarifaVigente } from './prefacturacion'

export const PREFIJO_A_CUENTA = 'a_cuenta:'
export const PREFIJO_CIERRE = 'cierre:'

/** Prefactura de un servicio eventual (factura a cuenta o de cierre), por su agrupación. */
export function tipoEventual(agrupacionClave: string | null | undefined): 'a_cuenta' | 'cierre' | null {
  const c = String(agrupacionClave ?? '')
  return c.startsWith(PREFIJO_A_CUENTA) ? 'a_cuenta' : c.startsWith(PREFIJO_CIERRE) ? 'cierre' : null
}

export type LineaEventual = LineaCalculada & {
  /** Factura a cuenta: minutos facturados a cuenta. */
  aCuenta?: boolean
  /** Factura de cierre: ids de las prefacturas a cuenta que descuenta. */
  descuentaACuenta?: string[]
}

export type PrevioACuenta = { id: string; estado: string; lineas: unknown; numero?: string | null }

const horasTexto = (min: number) => (min / 60).toFixed(2).replace(/\.?0+$/, '') || '0'
const ddmmaaaa = (d: string) => d.split('-').reverse().join('/')

function importeDe(minutos: number, t: TarifaVigente): Importes {
  const r = desglosarIva(importePorMinutos(minutos, t.precio), t.tratamientoIva, t.alicuotaIva)
  if ('motivo' in r) throw new Error(`La tarifa por hora del contrato: ${r.motivo}`)
  return r.importes
}

/** Minutos a partir de horas escritas por el usuario ("120", "120,5"). */
export function minutosDeHoras(h: unknown): number {
  const n = Number(String(h ?? '').trim().replace(',', '.'))
  if (!Number.isFinite(n) || n <= 0 || n > 10000) throw new Error('Poné las horas (mayor que 0)')
  const m = Math.round(n * 60)
  if (m <= 0) throw new Error('Poné las horas (mayor que 0)')
  return m
}

/** Factura a cuenta: un renglón con las horas elegidas. */
export function armarACuenta(o: { minutos: number; tarifa: TarifaVigente | null; nombre: string }): { lineas: LineaEventual[]; importes: Importes } {
  if (!o.tarifa) throw new Error('El contrato no tiene tarifa por hora vigente')
  const importes = importeDe(o.minutos, o.tarifa)
  const lineas: LineaEventual[] = [{
    concepto: `Factura a cuenta: ${horasTexto(o.minutos)} h de vigilancia — ${o.nombre}`,
    cantidad: horasTexto(o.minutos), precio: o.tarifa.precio, tarifaId: o.tarifa.id, importes, aCuenta: true, minutos: o.minutos,
  }]
  return { lineas, importes }
}

/** Facturas a cuenta todavía no descontadas por un cierre (las descartadas no cuentan). */
export function aCuentaPendientes(aCuenta: PrevioACuenta[], cierres: PrevioACuenta[]): PrevioACuenta[] {
  const usadas = new Set(cierres.filter(c => c.estado !== 'descartada')
    .flatMap(c => (Array.isArray(c.lineas) ? c.lineas : []) as LineaEventual[]).flatMap(l => l?.descuentaACuenta ?? []))
  return aCuenta.filter(p => p.estado !== 'descartada' && !usadas.has(p.id))
}

/**
 * Factura de cierre: las horas hechas en el período y, por cada factura a cuenta pendiente, un renglón
 * negativo por exactamente lo que facturó. Exige que esas facturas a cuenta ya estén emitidas.
 */
export function armarCierre(o: {
  minutos: number; tarifa: TarifaVigente | null; nombre: string; desde: string; hasta: string; pendientes: PrevioACuenta[]
}): { lineas: LineaEventual[]; importes: Importes; minutosACuenta: number } {
  if (!o.tarifa) throw new Error('El contrato no tiene tarifa por hora vigente')
  const sinEmitir = o.pendientes.filter(p => p.estado !== 'emitida')
  if (sinEmitir.length) throw new Error('Hay una factura a cuenta sin emitir: emitila o descartala antes de hacer el cierre')
  const ids = o.pendientes.map(p => p.id)
  const lineas: LineaEventual[] = [{
    concepto: `Horas de vigilancia del ${ddmmaaaa(o.desde)} al ${ddmmaaaa(o.hasta)} — ${o.nombre}`,
    cantidad: horasTexto(o.minutos), precio: o.tarifa.precio, tarifaId: o.tarifa.id, importes: importeDe(o.minutos, o.tarifa), minutos: o.minutos,
    descuentaACuenta: ids,
  }]
  let minutosACuenta = 0
  for (const p of o.pendientes) {
    const ls = ((Array.isArray(p.lineas) ? p.lineas : []) as LineaEventual[])
    const imp = sumarImportes(ls.map(l => l.importes))
    const min = ls.reduce((a, l) => a + (Number(l.minutos) || 0), 0)
    minutosACuenta += min
    lineas.push({
      concepto: `Menos facturado a cuenta${p.numero ? ` (${p.numero})` : ''}`, cantidad: `-${horasTexto(min)}`, precio: ls[0]?.precio ?? o.tarifa.precio,
      tarifaId: null, importes: { neto: -imp.neto, iva: -imp.iva, total: -imp.total },
    })
  }
  const importes = sumarImportes(lineas.map(l => l.importes))
  if (importes.total <= 0) throw new Error('Lo facturado a cuenta cubre todas las horas hechas: no hay saldo para facturar (si sobra, corresponde una nota de crédito)')
  return { lineas, importes, minutosACuenta }
}

/** Texto libre de la factura. */
export function textoEventual(o: { tipo: 'a_cuenta' | 'cierre'; lugar: string; minutos: number; minutosACuenta?: number; desde: string; hasta: string }): string {
  const base = `Servicio de seguridad y vigilancia en ${o.lugar}.`
  if (o.tipo === 'a_cuenta') return `${base}\nFactura a cuenta: ${horasTexto(o.minutos)} h, según presupuesto.`
  return `${base}\nServicio del ${ddmmaaaa(o.desde)} al ${ddmmaaaa(o.hasta)}: ${horasTexto(o.minutos)} h` +
    (o.minutosACuenta ? `, menos ${horasTexto(o.minutosACuenta)} h ya facturadas a cuenta.` : '.')
}

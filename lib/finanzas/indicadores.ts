/**
 * Los seis indicadores de la cabecera de Mis finanzas y su variación contra otro período.
 * Sólo lee el modelo económico del mes (lib/finanzas/modelo.ts): no calcula nada nuevo.
 */
import type { ModeloMes } from './modelo'

export type Comparacion = 'anterior' | 'promedio' | 'anio'
export const COMPARACIONES: [Comparacion, string][] = [['anterior', 'mes anterior'], ['promedio', 'promedio de los meses anteriores'], ['anio', 'mismo mes del año anterior']]

export type ClaveKpi = 'horas' | 'facturacion' | 'precio' | 'costos' | 'resultado' | 'margen'
export interface Kpi {
  clave: ClaveKpi
  valor: number | null
  /** Valor del período de comparación (null si no hay información comparable). */
  base: number | null
  /** Variación relativa (o en puntos para el margen). */
  variacion: number | null
  /** true si subir es bueno (horas, facturación, precio, resultado, margen); false para los costos. */
  subirEsBueno: boolean
  /** Lo que todavía no es real dentro de la cifra (estimado, provisionado o pendiente). */
  noReal: number
}

const valores = (m: ModeloMes): Record<ClaveKpi, number | null> => ({
  horas: m.horas,
  facturacion: m.ingresos,
  precio: m.horas ? m.ingresos / m.horas : null,
  costos: m.costo,
  resultado: m.resultado,
  margen: m.ingresos ? m.resultado / m.ingresos : null,
})

const mesMenos = (mes: string, n: number) => {
  const d = new Date(`${mes.slice(0, 7)}-01T12:00:00Z`)
  d.setUTCMonth(d.getUTCMonth() - n)
  return d.toISOString().slice(0, 10)
}

/** Meses del modelo usados como base de comparación (vacío si no hay información comparable). */
export function mesesBase(modelos: ModeloMes[], mes: string, comp: Comparacion): ModeloMes[] {
  if (comp === 'anterior') return modelos.filter((m) => m.mes === mesMenos(mes, 1))
  if (comp === 'anio') return modelos.filter((m) => m.mes === mesMenos(mes, 12))
  return modelos.filter((m) => m.mes < mes)
}

export function seisIndicadores(modelos: ModeloMes[], mes: string, comp: Comparacion): Kpi[] | null {
  const m = modelos.find((x) => x.mes === mes)
  if (!m) return null
  const v = valores(m)
  const base = mesesBase(modelos, mes, comp).map(valores)
  const prom = (k: ClaveKpi) => {
    const xs = base.map((b) => b[k]).filter((x): x is number => x != null)
    return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null
  }
  // Lo no confirmado sale de los mismos totales del modelo (nada se suma dos veces).
  const ingNoReal = Math.max(0, m.ingresos - m.ingresosConfirmados)
  const costoNoReal = Math.max(0, m.costo - m.costoConfirmado)
  const noReal: Record<ClaveKpi, number> = { horas: 0, facturacion: ingNoReal, precio: ingNoReal, costos: costoNoReal, resultado: ingNoReal + costoNoReal, margen: ingNoReal + costoNoReal }
  return (['horas', 'facturacion', 'precio', 'costos', 'resultado', 'margen'] as ClaveKpi[]).map((clave) => {
    const b = prom(clave)
    const x = v[clave]
    const variacion = x == null || b == null ? null : clave === 'margen' ? x - b : b === 0 ? null : (x - b) / Math.abs(b)
    return { clave, valor: x, base: b, variacion, subirEsBueno: clave !== 'costos', noReal: noReal[clave] }
  })
}

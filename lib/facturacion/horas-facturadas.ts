// Horas trabajadas por mes, para el gráfico del Tablero.
// Hasta el último mes cargado de la planilla histórica (fact_horas_historicas) manda la planilla; los meses
// CERRADOS posteriores salen de Reportes (turnos y fichajes, horas liquidables del objetivo, la misma cuenta
// que la Planilla por objetivo), estén o no aceptadas o facturadas. El mes en curso no se muestra.
import { filasHorasObjetivo, totalesHorasObjetivo, type RegistroPlanilla, type TurnoPlanilla } from '@/lib/planilla-objetivo'

export type PuntoHoras = { mes: string; horas: number | null; fuente: 'planilla' | 'reportes' | null }
type Historica = { mes: string; horas_total: number | string }

export function mesSiguiente(mes: string): string {
  const [y, m] = mes.split('-').map(Number)
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`
}
export function mesPrevio(mes: string): string {
  const [y, m] = mes.split('-').map(Number)
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`
}

/** Horas liquidables de Reportes de un mes, sumando todos los objetivos (capacitación excluida, como en la planilla). */
export function horasReportesDelMes<T extends TurnoPlanilla, R extends RegistroPlanilla>(turnos: T[], registros: R[]): number {
  const porId = new Map(turnos.map(t => [t.id, t]))
  const objetivos = new Set<string>()
  for (const t of turnos) if (t.objetivo_id) objetivos.add(t.objetivo_id)
  for (const r of registros) { const o = r.objetivo_final_id ?? porId.get(r.turno_id)?.objetivo_id; if (o) objetivos.add(o) }
  let total = 0
  for (const o of Array.from(objetivos)) total += totalesHorasObjetivo(filasHorasObjetivo(o, turnos, registros, porId)).horasLiquidables
  return Math.round(total * 100) / 100
}

/** Meses cerrados que hay que calcular con Reportes: del siguiente a la planilla hasta el mes anterior al actual. */
export function mesesDeReportes(ultimoHistorico: string | null, mesActual: string): string[] {
  const out: string[] = []
  if (!ultimoHistorico) return out
  for (let m = mesSiguiente(ultimoHistorico); m < mesActual; m = mesSiguiente(m)) out.push(m)
  return out
}

export function serieHorasTrabajadas(historicas: Historica[], reportes: Record<string, number>, hasta: string): PuntoHoras[] {
  const hist = new Map(historicas.map(h => [h.mes, Number(h.horas_total)]))
  const meses = Array.from(hist.keys()).concat(Object.keys(reportes)).sort()
  if (!meses.length) return []
  const out: PuntoHoras[] = []
  for (let m = meses[0]; m <= hasta; m = mesSiguiente(m)) {
    if (hist.has(m)) out.push({ mes: m, horas: hist.get(m)!, fuente: 'planilla' })
    else if (reportes[m] != null) out.push({ mes: m, horas: reportes[m], fuente: 'reportes' })
    else out.push({ mes: m, horas: null, fuente: null })
  }
  while (out.length && out[out.length - 1].horas == null) out.pop()
  return out
}

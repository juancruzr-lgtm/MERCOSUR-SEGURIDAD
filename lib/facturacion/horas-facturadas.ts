// Horas facturadas por mes de servicio, para el gráfico del Tablero.
// Hasta el último mes cargado de la planilla histórica (fact_horas_historicas) manda la planilla; después,
// las prefacturas EMITIDAS de la app. Un mes de la app con prefacturas todavía sin emitir queda "parcial".

export type PuntoHoras = { mes: string; horas: number | null; fuente: 'planilla' | 'app' | null; parcial: boolean }
type Historica = { mes: string; horas_total: number | string }
type Prefactura = { periodo_mes: string | null; estado: string; minutos_aprobados?: number | string | null; lineas?: unknown }

/** Horas de una prefactura: las aprobadas o, en la factura anticipada, las de sus renglones (programadas ± ajuste). */
export function horasDePrefactura(p: Prefactura): number {
  const lineas = (Array.isArray(p.lineas) ? p.lineas : []) as Array<{ anticipoMes?: string; ajusteMes?: string; minutos?: number }>
  const anticip = lineas.filter(l => l?.anticipoMes || l?.ajusteMes)
  if (anticip.length) return anticip.reduce((s, l) => s + (Number(l.minutos) || 0), 0) / 60
  return (Number(p.minutos_aprobados) || 0) / 60
}

function mesSig(mes: string): string {
  const [y, m] = mes.split('-').map(Number)
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`
}

export function serieHorasFacturadas(historicas: Historica[], prefacturas: Prefactura[], hasta: string): PuntoHoras[] {
  const hist = new Map(historicas.map(h => [h.mes, Number(h.horas_total)]))
  const ultimoHist = historicas.map(h => h.mes).sort().pop() ?? null
  const app = new Map<string, { horas: number; emitidas: number; pendientes: number }>()
  for (const p of prefacturas) {
    if (!p.periodo_mes || p.estado === 'descartada') continue
    const x = app.get(p.periodo_mes) ?? { horas: 0, emitidas: 0, pendientes: 0 }
    if (p.estado === 'emitida') { x.horas += horasDePrefactura(p); x.emitidas++ } else x.pendientes++
    app.set(p.periodo_mes, x)
  }
  const meses = Array.from(hist.keys()).concat(Array.from(app.keys())).sort()
  if (!meses.length) return []
  const out: PuntoHoras[] = []
  for (let m = meses[0]; m <= hasta; m = mesSig(m)) {
    if (ultimoHist && m <= ultimoHist) {
      out.push(hist.has(m) ? { mes: m, horas: hist.get(m)!, fuente: 'planilla', parcial: false } : { mes: m, horas: null, fuente: null, parcial: false })
    } else {
      const a = app.get(m)
      out.push(a?.emitidas ? { mes: m, horas: Math.round(a.horas * 100) / 100, fuente: 'app', parcial: a.pendientes > 0 } : { mes: m, horas: null, fuente: null, parcial: false })
    }
  }
  // Los meses finales sin nada facturado todavía no se dibujan como cero.
  while (out.length && out[out.length - 1].horas == null) out.pop()
  return out
}

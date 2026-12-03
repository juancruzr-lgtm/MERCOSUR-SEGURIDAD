// Período de la planilla por objetivo: mes calendario o con corte (p. ej. del 26 del mes anterior al 25),
// igual que la factura de los contratos con corte. Fechas YYYY-MM-DD, ambas inclusive.
export type PeriodoPlanilla = { desde: string; hasta: string; etiqueta: string }

const dosD = (n: number) => String(n).padStart(2, '0')
const dmy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`

/** Mes 'YYYY-MM' con corte en `diaCorte` (26): del 26 del mes anterior al 25 de este mes. */
export function periodoConCorte(mes: string, diaCorte = 26): PeriodoPlanilla {
  const [y, m] = mes.split('-').map(Number)
  const prevY = m === 1 ? y - 1 : y, prevM = m === 1 ? 12 : m - 1
  const desde = `${prevY}-${dosD(prevM)}-${dosD(diaCorte)}`
  const hasta = `${y}-${dosD(m)}-${dosD(diaCorte - 1)}`
  return { desde, hasta, etiqueta: `${dmy(desde)} al ${dmy(hasta)}` }
}

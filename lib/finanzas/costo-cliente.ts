/**
 * Mis finanzas — costo por hora de la empresa o de un cliente, separando lo propio del cliente de lo
 * repartido. No calcula costos: lee los rubros que ya asignó calcularMes / estimarMes (lib/finanzas/gerente.ts)
 * y sólo los rotula con el criterio de asignación que usa ese código:
 *  - propio, por persona: sueldo, cargas y extras de cada vigilador según SUS horas en el cliente;
 *  - propio, por persona: eventuales pagados (o estimados) según sus horas en el cliente;
 *  - propio, por facturación del cliente: IIBB = tasa × lo facturado al cliente;
 *  - repartido por horas: vigiladores sin turnos, horas no trabajadas, supervisión, gastos de supervisores,
 *    administración, estructura, aguinaldo y otros haberes (total de la empresa × horas del cliente ÷ horas);
 *  - repartido por facturación: DReI (total de la empresa × facturado del cliente ÷ facturado total).
 * La naturaleza (real, provisionado, estimado, pendiente) sigue la de gruposDelMes. En un mes sin sueldos por
 * persona (estimarMes) todo es estimado: costo medio por hora de otro mes × horas.
 */
import { RUBROS, type CalculoMes, type MargenCliente, type Rubro } from './gerente'
import { EMPRESA } from './composicion-hora'

export type Atribucion = 'propio' | 'repartido'
export type NatParte = 'real' | 'provisionado' | 'estimado' | 'pendiente'
export interface ParteCosto {
  clave: string; rubro: Rubro; t: string; atribucion: Atribucion; criterio: string; nat: NatParte
  importe: number; porHora: number | null
}
export interface CostoCliente {
  nombre: string; mes: string; estimado: boolean
  horas: number; parteHoras: number | null
  ingresos: number; ingresosReales: number; ingresosEstimados: number
  precioHora: number | null
  partes: ParteCosto[]
  propio: number; repartido: number; costo: number
  costoHora: number | null; resultado: number; margen: number | null
}

const suma = <T,>(xs: T[], f: (x: T) => number) => xs.reduce((a, x) => a + f(x), 0)
const nombreRubro = (r: Rubro) => RUBROS.find((x) => x.k === r)!.t

/** Criterio de asignación de cada rubro (el que aplica calcularMes al repartir). */
export const CRITERIO: Record<Rubro, { atribucion: Atribucion; criterio: string }> = {
  sueldos_vig: { atribucion: 'propio', criterio: 'horas de cada vigilador en el cliente' },
  cargas_vig: { atribucion: 'propio', criterio: 'horas de cada vigilador en el cliente' },
  extras_vig: { atribucion: 'propio', criterio: 'horas de cada vigilador en el cliente' },
  eventuales_pagados: { atribucion: 'propio', criterio: 'horas de cada eventual en el cliente' },
  sin_costo: { atribucion: 'propio', criterio: 'horas sin liquidación en el cliente × costo directo medio' },
  iibb: { atribucion: 'propio', criterio: 'tasa sobre lo facturado al cliente' },
  sin_turnos: { atribucion: 'repartido', criterio: 'por horas del cliente' },
  no_trabajadas: { atribucion: 'repartido', criterio: 'por horas del cliente' },
  supervision: { atribucion: 'repartido', criterio: 'por horas del cliente' },
  gastos_supervisores: { atribucion: 'repartido', criterio: 'por horas del cliente' },
  administracion: { atribucion: 'repartido', criterio: 'por horas del cliente' },
  estructura: { atribucion: 'repartido', criterio: 'por horas del cliente' },
  aguinaldo: { atribucion: 'repartido', criterio: 'por horas del cliente' },
  otros: { atribucion: 'repartido', criterio: 'por horas del cliente' },
  drei: { atribucion: 'repartido', criterio: 'por lo facturado al cliente' },
}

/** Naturaleza de cada rubro, igual que gruposDelMes. */
function natRubro(c: CalculoMes, r: Rubro): NatParte {
  const k = c.costo
  if (k.nat !== 'real') return 'estimado'
  if (r === 'cargas_vig') return k.tasaCargasNat === 'real' ? 'real' : 'provisionado'
  if (r === 'sin_costo') return 'estimado'
  if (r === 'iibb') return 'provisionado'
  if (r === 'aguinaldo' || r === 'otros' || r === 'drei') {
    const n = k.natResultado?.[r]
    return n === 'provisionado' ? 'provisionado' : n === 'estimado' ? 'estimado' : r === 'drei' && n !== 'real' ? 'provisionado' : 'real'
  }
  return 'real'
}

/** Parte de la estructura que todavía es costo sin grupo asignado (pagos sin clasificar). */
function estructuraPendiente(c: CalculoMes): number {
  const k = c.costo
  if (k.nat !== 'real' || !k.rubros.estructura) return 0
  const pend = suma(k.grupos.filter((g) => g.grupo === 'sin_asignar' && g.nat === 'pendiente'), (g) => g.importe)
  return Math.max(0, Math.min(k.rubros.estructura, pend))
}

export function costoDelCliente(c: CalculoMes, cliente: string): CostoCliente | null {
  const k = c.costo
  const esEmp = cliente === EMPRESA
  const xs: MargenCliente[] = esEmp ? c.clientes : c.clientes.filter((x) => x.cliente === cliente)
  if (!xs.length) return null
  const rubro = (r: Rubro) => suma(xs, (x) => x.rubros[r])
  const horas = esEmp ? k.horas : xs[0].horas
  const ph = (v: number) => (horas ? v / horas : null)
  const partes: ParteCosto[] = []
  for (const r of RUBROS) {
    const v = rubro(r.k)
    if (Math.abs(v) < 1) continue
    const cr = CRITERIO[r.k]
    const criterio = k.nat !== 'real' && r.k !== 'iibb' && r.k !== 'drei' ? `estimado: ${k.fuente}` : esEmp && cr.atribucion === 'repartido' ? 'total de la empresa' : cr.criterio
    if (r.k === 'estructura') {
      // La estructura se reparte entera por horas; la parte que viene de pagos sin clasificar queda a la vista.
      const fr = k.rubros.estructura ? v / k.rubros.estructura : 0
      const pend = estructuraPendiente(c) * fr
      if (Math.abs(v - pend) >= 1) partes.push({ clave: 'estructura', rubro: r.k, t: nombreRubro(r.k), atribucion: cr.atribucion, criterio, nat: natRubro(c, r.k), importe: v - pend, porHora: ph(v - pend) })
      if (pend >= 1) partes.push({ clave: 'estructura_pendiente', rubro: r.k, t: 'Estructura: pagos sin clasificar (pendiente)', atribucion: cr.atribucion, criterio, nat: 'pendiente', importe: pend, porHora: ph(pend) })
      continue
    }
    partes.push({ clave: r.k, rubro: r.k, t: nombreRubro(r.k), atribucion: cr.atribucion, criterio, nat: natRubro(c, r.k), importe: v, porHora: ph(v) })
  }
  const propio = suma(partes.filter((p) => p.atribucion === 'propio'), (p) => p.importe)
  const repartido = suma(partes.filter((p) => p.atribucion === 'repartido'), (p) => p.importe)
  const costo = suma(xs, (x) => x.costo)
  const ingresos = suma(xs, (x) => x.ingresos)
  const ingresosEstimados = suma(xs, (x) => x.aFacturar)
  return {
    nombre: esEmp ? 'Toda la empresa' : xs[0].cliente, mes: k.mes, estimado: k.nat !== 'real',
    horas, parteHoras: esEmp ? 1 : k.horas ? horas / k.horas : null,
    ingresos, ingresosReales: ingresos - ingresosEstimados, ingresosEstimados,
    precioHora: horas && ingresos ? ingresos / horas : null,
    partes, propio, repartido, costo, costoHora: ph(costo),
    resultado: ingresos - costo, margen: ingresos ? (ingresos - costo) / ingresos : null,
  }
}

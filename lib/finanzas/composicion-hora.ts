// Mis finanzas — composición económica de la hora (sin UI, para pantallas y pruebas).
// Reparte en conceptos disjuntos los rubros que ya calculó el modelo único; no crea fórmulas nuevas.
import { RUBROS, type CalculoMes, type Rubro } from './gerente'
import { contribucionCliente } from './contribucion'

const suma = <T,>(xs: T[], f: (x: T) => number) => xs.reduce((a, x) => a + f(x), 0)
export const EMPRESA = '__empresa__'

/** Conceptos que se apilan: son disjuntos y suman exactamente el costo total del sujeto. */
export type Clave = 'vigiladores' | 'extras' | 'cargas' | 'eventuales' | 'supervision' | 'otros_ind' | 'administracion' | 'estructura' | 'fiscal'
export const CONCEPTOS: { k: Clave; t: string; rubros: Rubro[]; color: string; grupo: 'directo' | 'indirecto' | 'administrativo' | 'fiscal' }[] = [
  { k: 'vigiladores', t: 'Sueldos de vigiladores', rubros: ['sueldos_vig'], color: '#2563eb', grupo: 'directo' },
  { k: 'extras', t: 'Extras', rubros: ['extras_vig'], color: '#60a5fa', grupo: 'directo' },
  { k: 'cargas', t: 'Cargas sociales', rubros: ['cargas_vig'], color: '#1e40af', grupo: 'directo' },
  { k: 'eventuales', t: 'Eventuales', rubros: ['eventuales_pagados', 'sin_costo'], color: '#93c5fd', grupo: 'directo' },
  { k: 'supervision', t: 'Supervisión', rubros: ['supervision', 'gastos_supervisores'], color: '#e76624', grupo: 'indirecto' },
  { k: 'otros_ind', t: 'Otros operativos indirectos (sin turnos, no trabajadas, aguinaldo, otros haberes)', rubros: ['sin_turnos', 'no_trabajadas', 'aguinaldo', 'otros'], color: '#f59e0b', grupo: 'indirecto' },
  { k: 'administracion', t: 'Administración', rubros: ['administracion'], color: '#a855f7', grupo: 'administrativo' },
  { k: 'estructura', t: 'Estructura general (proveedores, tarjeta, servicios, seguros, honorarios, banco)', rubros: ['estructura'], color: '#8b5cf6', grupo: 'administrativo' },
  { k: 'fiscal', t: 'Impuestos sobre ventas (IIBB y DReI)', rubros: ['iibb', 'drei'], color: '#64748b', grupo: 'fiscal' },
]

/** Un sujeto: la empresa (suma de sus clientes) o un cliente del mes. */
export interface Sujeto { nombre: string; horas: number; ingresos: number; costo: number; rubros: Record<Rubro, number>; tarifaHora: number | null; nat: string; contribucion: number }
export function sujetoDe(c: CalculoMes, cliente: string): Sujeto | null {
  if (cliente !== EMPRESA) {
    const x = c.clientes.find((y) => y.cliente === cliente)
    if (!x) return null
    return { nombre: x.cliente, horas: x.horas, ingresos: x.ingresos, costo: x.costo, rubros: x.rubros, tarifaHora: x.tarifaHora, nat: x.nat, contribucion: contribucionCliente(x).contribucion }
  }
  const rubros = Object.fromEntries(RUBROS.map((r) => [r.k, suma(c.clientes, (x) => x.rubros[r.k])])) as Record<Rubro, number>
  const conTarifa = c.clientes.filter((x) => x.tarifaHora != null && x.horas > 0)
  const hT = suma(conTarifa, (x) => x.horas)
  return {
    nombre: 'Promedio de la empresa', horas: c.costo.horas, ingresos: suma(c.clientes, (x) => x.ingresos), costo: suma(c.clientes, (x) => x.costo), rubros,
    tarifaHora: hT ? suma(conTarifa, (x) => x.tarifaHora! * x.horas) / hT : null, nat: c.costo.nat,
    contribucion: suma(c.clientes.map(contribucionCliente), (x) => x.contribucion),
  }
}
export const valor = (s: Sujeto, k: Clave) => suma(CONCEPTOS.find((x) => x.k === k)!.rubros, (r) => s.rubros[r])


/** Tarifa normal de un cliente (sin IVA): por hora o abono mensual, con su vigencia. */
export interface TarifaCliente { cliente: string; concepto: string; desde: string; hasta: string | null; precio_c: number }
/**
 * Precio pactado del mes y próximo aumento acordado (tarifa cargada con vigencia posterior al mes).
 * Sólo lee las tarifas cargadas en Facturación: si no hay una tarifa futura, no hay aumento acordado.
 */
export function aumentoAcordado(tarifas: TarifaCliente[], cliente: string, mes: string): { concepto: 'hora' | 'abono' | null; vigente: number | null; proximo: { desde: string; precio: number; variacion: number | null } | null } {
  const finMes = (m: string) => { const [a, mm] = m.slice(0, 7).split('-').map(Number); return `${m.slice(0, 7)}-${String(new Date(a, mm, 0).getDate()).padStart(2, '0')}` }
  const ini = mes.slice(0, 10), fin = finMes(mes)
  const xs = tarifas.filter((t) => t.cliente === cliente && (t.concepto === 'abono' || t.concepto === 'hora' || t.concepto === 'hora_diurna'))
  const abono = xs.some((t) => t.concepto === 'abono' && t.desde <= fin && (!t.hasta || t.hasta >= ini))
  const tipo = abono ? 'abono' : xs.length ? 'hora' : null
  if (!tipo) return { concepto: null, vigente: null, proximo: null }
  const deTipo = xs.filter((t) => (tipo === 'abono' ? t.concepto === 'abono' : t.concepto !== 'abono'))
  // Importes en centavos, como todo el modelo.
  const prom = (ys: TarifaCliente[]) => (ys.length ? ys.reduce((a, t) => a + t.precio_c, 0) / ys.length : null)
  // Abonos: suma de las sedes vigentes; por hora: promedio de las tarifas vigentes.
  const valor = (ys: TarifaCliente[]) => (tipo === 'abono' ? (ys.length ? ys.reduce((a, t) => a + t.precio_c, 0) : null) : prom(ys))
  const vig = deTipo.filter((t) => t.desde <= fin && (!t.hasta || t.hasta >= ini))
  const futuras = deTipo.filter((t) => t.desde > fin).sort((a, b) => a.desde.localeCompare(b.desde))
  const vigente = valor(vig)
  if (!futuras.length) return { concepto: tipo, vigente, proximo: null }
  const desde = futuras[0].desde
  // Lo vigente a partir de esa fecha (las sedes sin tarifa nueva siguen con la suya).
  const enton = deTipo.filter((t) => t.desde <= desde && (!t.hasta || t.hasta >= desde))
  const precio = valor(enton) ?? valor(futuras.filter((t) => t.desde === desde))!
  return { concepto: tipo, vigente, proximo: { desde, precio, variacion: vigente ? precio / vigente - 1 : null } }
}

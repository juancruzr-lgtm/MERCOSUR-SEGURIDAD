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


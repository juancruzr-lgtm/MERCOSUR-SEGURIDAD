/**
 * Finanzas — fórmulas de costo, equilibrio y proyección (sin datos). ÚNICO módulo de fórmulas
 * que usan Finanzas y Precios y paritarias (no duplicar en otro lado).
 *
 * Criterios del titular (06/12): el aguinaldo lo calcula él y se carga como importe (no hay
 * cálculo automático acá); estructura = gastos reales del mes; cargas = F.931 real (si falta,
 * estimado y rotulado). La proyección indexa cada componente por separado.
 */

/** Equilibrio REAL de un mes (método del análisis). Todos los importes en $ del mes. */
export interface CostoMes { horas: number; ingreso: number; sueldo: number; extras: number; cargas: number; aguinaldo: number; otros: number; indirecto: number; estructura: number; drei: number; iibb: number }

export function equilibrioReal(c: CostoMes) {
  const costo = c.sueldo + c.extras + c.cargas + c.aguinaldo + c.otros + c.indirecto + c.estructura + c.drei + c.iibb
  const precio = c.ingreso / c.horas, equilibrio = costo / c.horas
  return { costo, precio, equilibrio, margen: (c.ingreso - costo) / c.ingreso, subaNecesaria: equilibrio / precio - 1 }
}

export interface Base { horas: number; sueldoRem: number; sueldoNr: number; extras: number; cargas: number; aguinaldo: number; otros: number; indirecto: number; estructura: number; tIibb: number; tDrei: number }
export interface Supuestos { subaRem: number; subaNr?: number; extrasIndexa?: boolean; nrLlevaCargas?: boolean; otrosIndexa?: boolean; subaEstructura?: number; horas?: number }

export function equilibrioBase(b: Base) {
  const c = b.sueldoRem + b.sueldoNr + b.extras + b.cargas + b.aguinaldo + b.otros + b.indirecto + b.estructura
  return { costoSinImpuestos: c, equilibrio: c / (1 - b.tIibb - b.tDrei) / b.horas }
}

/**
 * Equilibrio PROYECTADO tras una paritaria: la suba NO se aplica a todo el costo.
 * Remunerativo × (1+subaRem); no remunerativo × (1+subaNr); extras siguen al básico (parámetro);
 * cargas y aguinaldo sólo con la base remunerativa; indirecto con la masa directa; otros y
 * estructura por su parámetro; DReI e IIBB son alícuotas: P = C / (1 − tIibb − tDrei).
 */
export function equilibrioProyectado(b: Base, s: Supuestos) {
  const p = { subaNr: s.subaRem, extrasIndexa: true, nrLlevaCargas: false, otrosIndexa: false, subaEstructura: 0, ...s }
  const rem = b.sueldoRem * (1 + p.subaRem)
  const nr = b.sueldoNr * (1 + p.subaNr)
  const extras = b.extras * (1 + (p.extrasIndexa ? p.subaRem : 0))
  const base0 = b.sueldoRem + b.extras + (p.nrLlevaCargas ? b.sueldoNr : 0)
  const base1 = rem + extras + (p.nrLlevaCargas ? nr : 0)
  const fBase = base0 ? base1 / base0 : 1
  const cargas = b.cargas * fBase, aguinaldo = b.aguinaldo * fBase
  const masa0 = b.sueldoRem + b.sueldoNr + b.extras, masa1 = rem + nr + extras
  const indirecto = b.indirecto * (masa0 ? masa1 / masa0 : 1)
  const otros = b.otros * (1 + (p.otrosIndexa ? p.subaRem : 0))
  const estructura = b.estructura * (1 + p.subaEstructura)
  const horas = p.horas ?? b.horas
  const q = horas / b.horas
  const costoSinImpuestos = (rem + nr + extras + cargas + aguinaldo + otros + indirecto) * q + estructura
  const t = b.tIibb + b.tDrei
  if (t >= 1) throw new Error('alícuotas ≥ 100 %')
  const ingresoEq = costoSinImpuestos / (1 - t)
  return {
    componentes: { rem, nr, extras, cargas, aguinaldo, otros, indirecto, estructura },
    costoSinImpuestos, impuestos: ingresoEq * t, equilibrio: ingresoEq / horas,
    factor: ingresoEq / horas / equilibrioBase(b).equilibrio,
  }
}

/** Método simplificado del informe del 05/12 — sólo para reproducir sus cifras. */
export const equilibrioInforme = (equilibrio: number, suba: number, participacionLaboral: number) => equilibrio * (1 + suba * participacionLaboral)

/** Cargas del mes: F.931 real si está; si no, la tasa del último real aplicada al sueldo, rotulada «estimado». */
export function cargasDelMes(sueldoNeto: number, f931: number | null, tasaUltimaReal: number | null): { valor: number | null; naturaleza: 'real' | 'estimado' | 'falta' } {
  if (f931 != null) return { valor: f931, naturaleza: 'real' }
  if (tasaUltimaReal != null) return { valor: sueldoNeto * tasaUltimaReal, naturaleza: 'estimado' }
  return { valor: null, naturaleza: 'falta' }
}

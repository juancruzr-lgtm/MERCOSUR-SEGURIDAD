/**
 * lib/facturacion/comprobantes.ts
 *
 * Comprobantes fiscales. Identidad = emisor + tipo + punto de venta + número
 * (lo que ARCA considera único). Un comprobante autorizado no se modifica:
 * toda corrección es una nota de crédito/débito vinculada.
 */

export type ClaseComprobante = 'factura' | 'nota_debito' | 'nota_credito'

export type TipoComprobante = {
  codigo: number
  letra: 'A' | 'B' | 'C'
  clase: ClaseComprobante
  fce: boolean
  nombre: string
}

// Códigos de la tabla de tipos de comprobante de ARCA (FEParamGetTiposCbte).
export const TIPOS_COMPROBANTE: Record<number, TipoComprobante> = {
  1: { codigo: 1, letra: 'A', clase: 'factura', fce: false, nombre: 'Factura A' },
  2: { codigo: 2, letra: 'A', clase: 'nota_debito', fce: false, nombre: 'Nota de Débito A' },
  3: { codigo: 3, letra: 'A', clase: 'nota_credito', fce: false, nombre: 'Nota de Crédito A' },
  6: { codigo: 6, letra: 'B', clase: 'factura', fce: false, nombre: 'Factura B' },
  7: { codigo: 7, letra: 'B', clase: 'nota_debito', fce: false, nombre: 'Nota de Débito B' },
  8: { codigo: 8, letra: 'B', clase: 'nota_credito', fce: false, nombre: 'Nota de Crédito B' },
  201: { codigo: 201, letra: 'A', clase: 'factura', fce: true, nombre: 'Factura de Crédito Electrónica MiPyMEs A' },
  202: { codigo: 202, letra: 'A', clase: 'nota_debito', fce: true, nombre: 'Nota de Débito Electrónica MiPyMEs A' },
  203: { codigo: 203, letra: 'A', clase: 'nota_credito', fce: true, nombre: 'Nota de Crédito Electrónica MiPyMEs A' },
}

export function tipoComprobante(codigo: number): TipoComprobante {
  const t = TIPOS_COMPROBANTE[codigo]
  if (!t) throw new Error(`Tipo de comprobante no contemplado: ${codigo}`)
  return t
}

/** +1 factura / ND (aumentan deuda), -1 NC (la reducen). */
export function signoComprobante(codigo: number): 1 | -1 {
  return tipoComprobante(codigo).clase === 'nota_credito' ? -1 : 1
}

/** Las NC/ND deben ir a un comprobante de la misma letra y familia (FCE con FCE). */
export function tipoAsociadoValido(codigoNota: number, codigoAsociado: number): boolean {
  const n = tipoComprobante(codigoNota)
  const a = tipoComprobante(codigoAsociado)
  return n.clase !== 'factura' && a.clase === 'factura' && n.letra === a.letra && n.fce === a.fce
}

export function limpiarCuit(cuit: string | null | undefined): string {
  return String(cuit ?? '').replace(/\D/g, '')
}

/** Dígito verificador de CUIT (módulo 11). */
export function cuitValido(cuit: string | null | undefined): boolean {
  const c = limpiarCuit(cuit)
  if (c.length !== 11) return false
  const pesos = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2]
  const suma = pesos.reduce((acc, p, i) => acc + p * Number(c[i]), 0)
  let dv = 11 - (suma % 11)
  if (dv === 11) dv = 0
  if (dv === 10) return false
  return dv === Number(c[10])
}

export type IdentidadComprobante = {
  cuitEmisor: string
  tipo: number
  puntoVenta: number
  numero: number
}

export function claveComprobante(c: IdentidadComprobante): string {
  return `${limpiarCuit(c.cuitEmisor)}-${String(c.tipo).padStart(3, '0')}-${String(c.puntoVenta).padStart(5, '0')}-${String(c.numero).padStart(8, '0')}`
}

/** 'A 0001-00002047' para mostrar. */
export function numeroVisible(c: { tipo: number; puntoVenta: number; numero: number }): string {
  const t = TIPOS_COMPROBANTE[c.tipo]
  const pre = t ? `${t.clase === 'factura' ? 'FC' : t.clase === 'nota_credito' ? 'NC' : 'ND'} ${t.letra}` : `T${c.tipo}`
  return `${pre} ${String(c.puntoVenta).padStart(4, '0')}-${String(c.numero).padStart(8, '0')}`
}

/**
 * Una NC sobre una factura: total si deja el saldo FISCAL de la factura en
 * cero, parcial si no. Rechaza la NC que excede lo que queda por acreditar
 * (considerando las NC anteriores a esa misma factura).
 */
export function clasificarNotaCredito(
  totalFactura: number,
  ncPreviasCentavos: number[],
  totalNc: number,
): { ok: true; alcance: 'total' | 'parcial'; saldoFiscal: number } | { ok: false; motivo: string } {
  if (totalNc <= 0) return { ok: false, motivo: 'La nota de crédito debe tener importe positivo.' }
  const previas = ncPreviasCentavos.reduce((a, b) => a + b, 0)
  const disponible = totalFactura - previas
  if (totalNc > disponible) {
    return { ok: false, motivo: `La nota de crédito (${totalNc}) supera lo que queda por acreditar de la factura (${disponible}).` }
  }
  const saldoFiscal = disponible - totalNc
  return { ok: true, alcance: saldoFiscal === 0 ? 'total' : 'parcial', saldoFiscal }
}

export type Movimiento = { importe: number; revertido?: boolean }

/**
 * Saldo pendiente de un comprobante de deuda: total + ND − NC − aplicaciones
 * vigentes (cobros y retenciones con certificado). Las aplicaciones
 * revertidas no cuentan.
 */
export function saldoComprobante(input: {
  total: number
  notasDebito?: number[]
  notasCredito?: number[]
  aplicaciones?: Movimiento[]
}): number {
  const nd = (input.notasDebito ?? []).reduce((a, b) => a + b, 0)
  const nc = (input.notasCredito ?? []).reduce((a, b) => a + b, 0)
  const ap = (input.aplicaciones ?? []).filter(x => !x.revertido).reduce((a, b) => a + b.importe, 0)
  return input.total + nd - nc - ap
}

const PORCENTAJES_IVA = ['21', '10.5', '27']

/** Alícuota única a partir de neto e IVA (las tarifas del contrato llevan una sola). null = no se puede deducir. */
export function alicuotaDe(netoC: number, ivaC: number): string | null {
  if (ivaC === 0) return '0'
  for (const p of PORCENTAJES_IVA) if (Math.abs(Math.round(netoC * Number(p) / 100) - ivaC) <= 1) return p
  return null
}

export type ImportesNota = { neto_c: number; iva_c: number; total_c: number; alicuota: string }

/**
 * Importes de una NC/ND con la MISMA alícuota que su factura. ARCA exige el IVA discriminado también en
 * las notas B (aunque el PDF de una B muestre sólo el total): una NC B de $28.032.000 sobre una factura
 * neto + 21 % es neto 23.166.942,15 + IVA 4.865.057,85, no neto 28.032.000 sin IVA.
 * `conIva` = el importe cargado es el total (lo que se lee en una B); si no, es el neto.
 * null = la factura no tiene una alícuota única deducible (se cargan neto e IVA a mano).
 */
export function importesNota(factura: { neto_c: number; iva_c: number }, importeC: number, conIva: boolean): ImportesNota | null {
  const alicuota = alicuotaDe(Number(factura.neto_c), Number(factura.iva_c))
  if (alicuota == null || !Number.isInteger(importeC) || importeC <= 0) return null
  const f = Number(alicuota) / 100
  if (conIva) {
    const neto = Math.round(importeC / (1 + f))
    return { neto_c: neto, iva_c: importeC - neto, total_c: importeC, alicuota }
  }
  const iva = Math.round(importeC * f)
  return { neto_c: importeC, iva_c: iva, total_c: importeC + iva, alicuota }
}

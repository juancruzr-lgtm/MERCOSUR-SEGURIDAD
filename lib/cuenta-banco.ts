// lib/cuenta-banco.ts
//
// El batch de Galicia acredita a CUENTAS de Galicia (numéricas, hasta ~14 dígitos).
// Un CBU (22 dígitos) o cuenta de otro banco NO se puede acreditar por ese archivo
// → se deja afuera y se avisa para pagarla por separado. (Caso ALMARA: CBU 072…)
export const esCuentaGalicia = (c: string): boolean => /^\d{6,18}$/.test(c) && c.length !== 22

// Galicia muestra las cuentas sin los ceros de la izquierda, así que a veces
// quedan cargadas cortas (ej. 407097512209 en vez de 00407097512209). El archivo
// de acreditación pide 14 dígitos, así que completamos con ceros adelante. No toca
// CBU ni cuentas de otros bancos (sólo normaliza una cuenta de Galicia < 14).
export const normalizarCuentaGalicia = (c: string): string =>
  esCuentaGalicia(c) && c.length < 14 ? c.padStart(14, '0') : c

// ── CBU / CVU (transferencias a otros bancos) ────────────────────────────────
// 22 dígitos en dos bloques con dígito verificador cada uno (norma BCRA):
// bloque 1 = entidad (3) + sucursal (4) + DV; bloque 2 = cuenta (13) + DV.
// Un CVU (billetera virtual) usa el mismo formato y empieza con 000.

const soloDigitos = (c: string) => String(c ?? '').replace(/\D/g, '')

function dvBloque(digitos: string, pesos: number[]): number {
  let suma = 0
  for (let i = 0; i < digitos.length; i++) suma += Number(digitos[i]) * pesos[i]
  return (10 - (suma % 10)) % 10
}

/** ¿Es un CBU/CVU de 22 dígitos con los dos dígitos verificadores correctos? */
export function cbuValido(c: string): boolean {
  const d = soloDigitos(c)
  if (d.length !== 22) return false
  const dv1 = dvBloque(d.slice(0, 7), [7, 1, 3, 9, 7, 1, 3])
  const dv2 = dvBloque(d.slice(8, 21), [3, 9, 7, 1, 3, 9, 7, 1, 3, 9, 7, 1, 3])
  return dv1 === Number(d[7]) && dv2 === Number(d[21])
}

// Código de entidad (3 primeros dígitos del CBU) → banco. Sólo los habituales;
// el resto se muestra como "Banco cód. NNN".
const ENTIDADES: Record<string, string> = {
  '007': 'Galicia', '011': 'Nación', '014': 'Provincia de Buenos Aires', '015': 'ICBC',
  '017': 'BBVA', '020': 'Provincia de Córdoba', '027': 'Supervielle', '029': 'Ciudad de Buenos Aires',
  '034': 'Patagonia', '044': 'Hipotecario', '045': 'San Juan', '060': 'Tucumán', '065': 'Municipal de Rosario',
  '072': 'Santander', '083': 'Chubut', '086': 'Santa Cruz', '093': 'La Pampa', '094': 'Corrientes',
  '097': 'Neuquén', '143': 'Brubank', '150': 'HSBC', '191': 'Credicoop', '259': 'Itaú',
  '268': 'Tierra del Fuego', '285': 'Macro', '299': 'Comafi', '309': 'Rioja', '311': 'Chaco',
  '315': 'Formosa', '321': 'Santiago del Estero', '322': 'Industrial', '330': 'Santa Fe',
  '386': 'Entre Ríos', '389': 'Columbia',
}

/** Banco o billetera de un CBU/CVU, para la planilla de transferencias. */
export function bancoDeCbu(c: string): string {
  const d = soloDigitos(c)
  if (d.length !== 22) return '—'
  if (d.startsWith('000')) return d.startsWith('0000003') ? 'Mercado Pago (CVU)' : 'Billetera virtual (CVU)'
  const ent = d.slice(0, 3)
  return ENTIDADES[ent] ? `Banco ${ENTIDADES[ent]}` : `Banco cód. ${ent}`
}

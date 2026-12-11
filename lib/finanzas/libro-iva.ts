// Lector del Libro IVA Digital de ARCA: el zip trae libro_iva.xml, comprobantes_ventas.csv y
// comprobantes_compras.csv. Es puro: no cifra ni guarda nada. El servidor pasa `huella` (HMAC del
// CUIT) y `cifrar` (denominación de la contraparte) para que ningún dato de terceros quede en claro.
//
// Criterios:
//   · Los CSV vienen en latin-1, separados por «;», con decimales en coma. Las columnas se buscan
//     por el nombre del encabezado, no por la posición.
//   · Los importes se guardan en centavos con el signo de ARCA (las notas de crédito ya vienen en
//     negativo). Si un comprobante está en otra moneda, se convierte con su tipo de cambio.
//   · Control bloqueante, el mismo que hace la base al guardar: los comprobantes deben sumar el
//     débito y el crédito fiscal del XML.
//       débito  = IVA de las ventas positivas + IVA de las notas de crédito de compras
//       crédito = crédito computable de las compras positivas + IVA de las notas de crédito de ventas

export type LibroIva = 'ventas' | 'compras'
export type FilaIva = {
  libro: LibroIva; n: number; clave: string; fecha: string; tipo: number; punto_venta: number; numero: number; numero_hasta: number | null
  cuit_hmac: string | null; contraparte_cifrada: string | null; moneda: string; cotizacion: number
  neto_c: number; iva_c: number; credito_computable_c: number | null; no_gravado_c: number; exento_c: number
  perc_iva_c: number; perc_nacionales_c: number; perc_iibb_c: number; municipales_c: number; internos_c: number; otros_tributos_c: number
  total_c: number; alicuotas: { alicuota: number; neto_c: number; iva_c: number }[]
}
export type CabeceraIva = { periodo: string; secuencia: number; debito_fiscal_c: number; credito_fiscal_c: number; compras_no_fiscal_c: number; totales: Record<string, unknown> }
export type LecturaIva = { cabecera: CabeceraIva; filas: FilaIva[]; control: { debito_c: number; credito_c: number; cuadra: boolean; percepciones_iva_c: number; repetidos: string[] } }

/** «1.234,56» o «1234,56» → centavos. Vacío → 0. */
export function centavosAr(s: string | undefined): number {
  const t = (s ?? '').trim()
  if (!t) return 0
  const v = Number(t.replace(/\./g, '').replace(',', '.'))
  if (!isFinite(v)) throw new Error(`Importe ilegible: ${t}`)
  return Math.round(v * 100)
}

function leerCsv(texto: string): Record<string, string>[] {
  const lineas = texto.replace(/^﻿/, '').replace(/\r/g, '').split('\n').filter((l) => l.trim())
  if (!lineas.length) return []
  const campos = (l: string) => l.split(';').map((x) => x.trim().replace(/^"|"$/g, ''))
  const cab = campos(lineas[0])
  return lineas.slice(1).map((l) => { const c = campos(l); const o: Record<string, string> = {}; cab.forEach((k, i) => { o[k] = c[i] ?? '' }); return o })
}
/** Valor de la primera columna cuyo encabezado cumple el patrón (los acentos pueden venir rotos). */
const col = (o: Record<string, string>, re: RegExp) => { const k = Object.keys(o).find((x) => re.test(x)); return k == null ? '' : o[k] }

const ALICUOTAS: [number, RegExp, RegExp][] = [
  [0, /^Neto Gravado IVA 0%$/, /^$/], [2.5, /^Neto Gravado IVA 2,5%$/, /^Importe IVA 2,5%$/], [5, /^Neto Gravado IVA 5%$/, /^Importe IVA 5%$/],
  [10.5, /^Neto Gravado IVA 10,5%$/, /^Importe IVA 10,5%$/], [21, /^Neto Gravado IVA 21%$/, /^Importe IVA 21%$/], [27, /^Neto Gravado IVA 27%$/, /^Importe IVA 27%$/],
]

function xmlNum(xml: string, ruta: string[]): number | null {
  let s = xml
  for (const t of ruta.slice(0, -1)) { const i = s.indexOf(`<${t}>`); if (i < 0) return null; s = s.slice(i, s.indexOf(`</${t}>`, i)) }
  const m = s.match(new RegExp(`<${ruta[ruta.length - 1]}>([^<]*)</${ruta[ruta.length - 1]}>`))
  return m ? Math.round(Number(m[1]) * 100) : null
}

export function leerLibroIva(
  archivos: { xml: string; ventas: string; compras: string },
  opciones: { huella?: (cuit: string) => string; cifrar?: (texto: string) => string } = {},
): LecturaIva {
  const { xml } = archivos
  const periodoTxt = xml.match(/<periodo>(\d{6})<\/periodo>/)?.[1]
  const secuencia = Number(xml.match(/<secuencia>(\d+)<\/secuencia>/)?.[1])
  const debito = xmlNum(xml, ['total_debito_fiscal']), credito = xmlNum(xml, ['total_credito_fiscal'])
  if (!periodoTxt || !isFinite(secuencia) || debito == null || credito == null) throw new Error('El XML no es un Libro IVA Digital (faltan período, secuencia o totales)')
  const periodo = `${periodoTxt.slice(0, 4)}-${periodoTxt.slice(4)}-01`
  const totales: Record<string, unknown> = {}
  for (const m of Array.from(xml.matchAll(/<(total_[a-z0-9_]+|totales_[A-Za-z0-9_]+)>([-0-9.]+)<\/\1>/g))) totales[m[1]] = (totales[m[1]] as number ?? 0) + Number(m[2])

  const filas: FilaIva[] = []
  const repetidos: string[] = []
  for (const libro of ['ventas', 'compras'] as const) {
    const vistas = new Set<string>()
    leerCsv(libro === 'ventas' ? archivos.ventas : archivos.compras).forEach((o, i) => {
      const cot = Number(col(o, /^Tipo de Cambio$/).replace(/\./g, '').replace(',', '.')) || 1
      const c = (re: RegExp) => Math.round(centavosAr(col(o, re)) * cot)
      const tipo = Number(col(o, /^Tipo de Comprobante$/)), pv = Number(col(o, /^Punto de Venta$/)), numero = Number(col(o, /^N.mero de Comprobante$/))
      const cuit = col(o, libro === 'ventas' ? /^Nro\. Doc\. Comprador$/ : /^Nro\. Doc\. Vendedor$/)
      const cuitHmac = cuit && opciones.huella ? opciones.huella(cuit.replace(/\D/g, '')) : null
      const clave = libro === 'ventas' ? `${tipo}|${pv}|${numero}` : `${tipo}|${pv}|${numero}|${cuitHmac ?? cuit}`
      if (vistas.has(clave)) repetidos.push(`${libro} ${tipo}-${pv}-${numero}`)
      vistas.add(clave)
      const denominacion = col(o, libro === 'ventas' ? /^Denominaci.n Comprador$/ : /^Denominaci.n Vendedor$/)
      const fecha = col(o, /^Fecha de Emisi.n$/)
      if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || !tipo || !numero) throw new Error(`Fila ${i + 2} de ${libro}: fecha o comprobante ilegible`)
      filas.push({
        libro, n: i + 1, clave, fecha, tipo, punto_venta: pv, numero, numero_hasta: Number(col(o, /^N.mero de Comprobante Hasta$/)) || null,
        cuit_hmac: cuitHmac, contraparte_cifrada: denominacion && opciones.cifrar ? opciones.cifrar(denominacion) : null,
        moneda: col(o, /^Moneda Original$/) || 'PES', cotizacion: cot,
        neto_c: c(/^Total Neto Gravado$/), iva_c: c(/^Total IVA$/),
        credito_computable_c: libro === 'compras' ? c(/^Cr.dito Fiscal Computable$/) : null,
        no_gravado_c: c(/^Importe No Gravado$/), exento_c: c(/^Importe Exento$/),
        perc_iva_c: libro === 'compras' ? c(/Percepciones o Pagos a Cuenta de IVA$/) : 0,
        perc_nacionales_c: c(/Otros Imp\. Nac\.$/), perc_iibb_c: c(/Percepciones de Ingresos Brutos$/), municipales_c: c(/Impuestos Municipales$/),
        internos_c: c(/Impuestos Internos$/), otros_tributos_c: c(/^Importe Otros Tributos$/) + c(/^Percepci.n a No Categorizados$/),
        total_c: c(/^Importe Total$/),
        alicuotas: ALICUOTAS.map(([alicuota, rn, ri]) => ({ alicuota, neto_c: c(rn), iva_c: alicuota === 0 ? 0 : c(ri) })).filter((a) => a.neto_c || a.iva_c),
      })
    })
  }
  const sum = (f: (x: FilaIva) => number) => filas.reduce((a, x) => a + f(x), 0)
  const debito_c = sum((x) => (x.libro === 'ventas' && x.iva_c > 0 ? x.iva_c : x.libro === 'compras' && x.iva_c < 0 ? -x.iva_c : 0))
  const credito_c = sum((x) => (x.libro === 'compras' && (x.credito_computable_c ?? 0) > 0 ? x.credito_computable_c! : x.libro === 'ventas' && x.iva_c < 0 ? -x.iva_c : 0))
  return {
    cabecera: { periodo, secuencia, debito_fiscal_c: debito, credito_fiscal_c: credito, compras_no_fiscal_c: xmlNum(xml, ['total_compras_no_fiscal']) ?? 0, totales },
    filas,
    control: { debito_c, credito_c, cuadra: debito_c === debito && credito_c === credito, percepciones_iva_c: sum((x) => x.perc_iva_c), repetidos },
  }
}

// Lector de la declaración jurada de IVA de ARCA (F.2051, comprobante «DJ IVA - SIMPLE» en PDF).
// Recibe el texto del PDF (lo extrae el navegador) y devuelve cabecera y conceptos en centavos.
// No supone nada: cada renglón reconocido lleva su importe y los controles verifican que la
// determinación y la posición mensual cierren al centavo. Si algo no se reconoce, no se carga.

export type ConceptoDdjj =
  | 'debito_fiscal' | 'credito_fiscal' | 'saldo_tecnico_anterior' | 'impuesto_determinado' | 'saldo_tecnico_a_favor_siguiente'
  | 'saldo_ld_anterior' | 'ret_perc_pagos_a_cuenta' | 'saldo_ld_siguiente' | 'saldo_a_pagar'

export type LecturaDdjj = {
  cabecera: { impuesto: 'iva'; formulario: string; periodo: string; secuencia: number; presentada_el: string | null; transaccion: string | null } | null
  conceptos: { concepto: ConceptoDdjj; importe_c: number }[]
  errores: string[]
}

const sinTildes = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

// Renglones del formulario, del más específico al más general (se buscan en ese orden en cada posición).
const RENGLONES: { re: RegExp; concepto: ConceptoDdjj }[] = [
  { re: /total del debito fiscal del periodo/, concepto: 'debito_fiscal' },
  { re: /total del credito fiscal del periodo/, concepto: 'credito_fiscal' },
  { re: /saldo tecnico a favor del contribuyente del periodo anterior/, concepto: 'saldo_tecnico_anterior' },
  { re: /saldo tecnico a favor del contribuyente del periodo/, concepto: 'saldo_tecnico_a_favor_siguiente' },
  { re: /saldo tecnico a favor de (arca|afip)/, concepto: 'impuesto_determinado' },
  { re: /saldo a favor de libre disponibilidad del periodo anterior/, concepto: 'saldo_ld_anterior' },
  { re: /total de retenciones, percepciones y pagos a cuenta/, concepto: 'ret_perc_pagos_a_cuenta' },
  { re: /saldo de libre disponibilidad a favor del contribuyente del periodo/, concepto: 'saldo_ld_siguiente' },
  { re: /saldo (del |de )?impuesto a favor de (arca|afip)/, concepto: 'saldo_a_pagar' },
]
const PESOS = /\$\s*(-?[\d.]+,\d{2})/g
const centavos = (s: string) => Math.round(Number(s.replace(/\./g, '').replace(',', '.')) * 100)

export function leerDdjjIva(texto: string): LecturaDdjj {
  const errores: string[] = []
  const t = sinTildes(texto)
  if (!/impuesto al valor agregado/.test(t)) return { cabecera: null, conceptos: [], errores: ['No es una declaración jurada de IVA'] }
  const periodo = /periodo\s*\n?\s*(\d{4})(\d{2})\b/.exec(t)
  const form = /\bf\.?\s?(\d{4})\b/.exec(t)
  const fecha = /fecha de presentacion\s*\n?\s*(\d{2})\/(\d{2})\/(\d{4})/.exec(t)
  const sec = /secuencia\s*\n?\s*(original|rectificativa\s*(?:n[°ºo.]*\s*)?(\d+))/.exec(t)
  const trx = /nro\.? de transaccion\s*\n?\s*(\d+)/.exec(t)
  if (!periodo) errores.push('No se encontró el período')
  if (!sec) errores.push('No se encontró la secuencia (original o rectificativa)')

  // Renglones y montos en el orden del texto. El formulario tiene un importe por renglón, así que se
  // emparejan por posición: funciona igual si el PDF pone el importe en la misma línea o en otra.
  const cuerpo = t.slice(Math.max(0, t.indexOf('determinacion del impuesto')))
  const declaro = cuerpo.indexOf('declaro que los datos')
  const zona = declaro > 0 ? cuerpo.slice(0, declaro) : cuerpo
  const marcas: { pos: number; concepto: ConceptoDdjj }[] = []
  for (const linea of zona.split('\n').reduce<{ pos: number; l: string }[]>((acc, l) => { const pos = acc.length ? acc[acc.length - 1].pos + acc[acc.length - 1].l.length + 1 : 0; acc.push({ pos, l }); return acc }, [])) {
    let resto = linea.l, base = linea.pos
    for (;;) {
      let mejor: { i: number; len: number; concepto: ConceptoDdjj } | null = null
      for (const r of RENGLONES) {
        const m = r.re.exec(resto)
        if (m && (!mejor || m.index < mejor.i)) mejor = { i: m.index, len: m[0].length, concepto: r.concepto }
      }
      if (!mejor) break
      marcas.push({ pos: base + mejor.i, concepto: mejor.concepto })
      resto = resto.slice(mejor.i + mejor.len); base += mejor.i + mejor.len
    }
  }
  const montos = Array.from(zona.matchAll(PESOS)).map((m) => centavos(m[1]))
  if (!marcas.length) errores.push('No se reconocieron los renglones del formulario')
  if (marcas.length !== montos.length) errores.push(`Se reconocieron ${marcas.length} renglones y ${montos.length} importes: el formato no coincide`)

  const valores = new Map<ConceptoDdjj, number>()
  if (!errores.length) {
    marcas.forEach((m, i) => {
      const v = montos[i]
      if (v < 0) errores.push(`Importe negativo en ${m.concepto}`)
      const ya = valores.get(m.concepto)
      if (ya != null && ya !== v) errores.push(`El renglón ${m.concepto} aparece dos veces con importes distintos`)
      valores.set(m.concepto, v)
    })
  }
  const v = (c: ConceptoDdjj) => valores.get(c) ?? 0
  if (!errores.length) {
    for (const c of ['debito_fiscal', 'credito_fiscal', 'saldo_ld_anterior', 'ret_perc_pagos_a_cuenta'] as const)
      if (!valores.has(c)) errores.push(`Falta el renglón ${c}`)
    // Determinación del impuesto: débito − crédito − saldo técnico anterior = a favor de ARCA (o del contribuyente).
    const st = v('debito_fiscal') - v('credito_fiscal') - v('saldo_tecnico_anterior')
    if (st !== v('impuesto_determinado') - v('saldo_tecnico_a_favor_siguiente')) errores.push('La determinación del impuesto no cierra (débito − crédito − saldo técnico anterior)')
    // Posición mensual: saldo técnico − libre disponibilidad anterior − retenciones/percepciones/pagos a cuenta = a pagar − libre disponibilidad siguiente.
    const pos = v('impuesto_determinado') - v('saldo_ld_anterior') - v('ret_perc_pagos_a_cuenta')
    if (pos !== v('saldo_a_pagar') - v('saldo_ld_siguiente')) errores.push('La posición mensual no cierra (saldo técnico − saldos a favor − retenciones = saldo a pagar)')
    if (!valores.has('saldo_a_pagar') && !valores.has('saldo_ld_siguiente')) errores.push('No se encontró el resultado de la posición mensual')
  }
  const cabecera = periodo && sec ? {
    impuesto: 'iva' as const, formulario: form ? `F.${form[1]}` : 'F.2051',
    periodo: `${periodo[1]}-${periodo[2]}-01`, secuencia: sec[1] === 'original' ? 0 : Number(sec[2] ?? NaN),
    presentada_el: fecha ? `${fecha[3]}-${fecha[2]}-${fecha[1]}` : null, transaccion: trx ? trx[1] : null,
  } : null
  if (cabecera && !Number.isInteger(cabecera.secuencia)) errores.push('Secuencia ilegible')
  return { cabecera: errores.length ? null : cabecera, conceptos: errores.length ? [] : Array.from(valores, ([concepto, importe_c]) => ({ concepto, importe_c })), errores }
}

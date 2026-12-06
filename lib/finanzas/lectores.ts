/**
 * Finanzas — lectores de extractos y listados (sin dependencias, sin datos reales).
 *
 * Todos devuelven importes y saldos en centavos (enteros con signo) y fechas ISO.
 * La identidad de un movimiento la pone `numerar` (dedup.ts): cuenta|fecha|importe|n.
 *
 * PDF de Galicia: el texto lo extrae el NAVEGADOR con pdf.js (el mismo que ya usa la app,
 * lib/pdf-imagen.ts) en orden de contenido, con un salto de línea donde pdf.js marca fin de
 * línea (hasEOL). Ese texto tiene la misma forma que `pdftotext -raw`, con la que se armó el
 * lector en F0. Si la extracción saliera mal, los controles de saldo y de totales lo detectan
 * y el archivo no se importa.
 */

export interface MovLeido {
  fecha: string // aaaa-mm-dd
  importe: number // centavos, con signo
  saldo: number | null
  descripcion: string // "TIPO | línea 2 | línea 3"
  tipo: string
  codigo?: string | null // Banco Municipal: código de operación
  comprobante?: string | null
  origenArchivo: 'galicia_pdf' | 'galicia_csv' | 'municipal_csv' | 'municipal_pdf'
}

export interface Lectura {
  movimientos: MovLeido[]
  errores: string[]
  control: {
    n: number
    okSaldo: number
    creditos: number
    debitos: number
    saldoInicial: number | null
    saldoFinal: number | null
    totalesDelBanco?: { creditos: number; debitos: number; saldo: number } | null
    acuerdo?: { monto: number | null; tasa: string | null; vence: string | null } | null
    /** Período que declara el resumen (puede empezar antes del primer movimiento): decide la cobertura del mes. */
    periodo?: { desde: string; hasta: string } | null
  }
}

export function aCentavos(s: string): number {
  let t = String(s).trim().replace(/\$/g, '').replace(/\s/g, '')
  if (/^[\d.]+,\d{2}-$/.test(t)) t = '-' + t.slice(0, -1) // saldo deudor con el signo al final
  if (!/^-?[\d.]*\d(,\d{1,2})?$/.test(t)) throw new Error(`Importe ilegible: "${s}"`)
  const neg = t.startsWith('-')
  const [ent, dec = '0'] = t.replace('-', '').split(',')
  const c = Number(ent.replace(/\./g, '')) * 100 + Number(dec.padEnd(2, '0'))
  return neg ? -c : c
}

const fechaIso = (d: string, m: string, a: string) => `${a.length === 2 ? '20' + a : a}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`
const normH = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()

/** Control de saldo línea a línea en el orden dado. */
function controlarSaldo(movs: MovLeido[], errores: string[]) {
  let saldo = movs.length && movs[0].saldo != null ? movs[0].saldo - movs[0].importe : null
  const saldoInicial = saldo
  let ok = 0
  for (let k = 0; k < movs.length; k++) {
    const m = movs[k]
    if (m.saldo == null) { saldo = null; continue }
    if (saldo != null && saldo + m.importe !== m.saldo) errores.push(`El saldo no cierra en el movimiento ${k + 1} (${m.fecha})`)
    else ok++
    saldo = m.saldo
  }
  return { saldoInicial, saldoFinal: saldo, ok }
}

// ---------- Galicia PDF (texto de pdf.js / pdftotext -raw) ----------
const RE_FECHA = /^(\d{2})\/(\d{2})\/(\d{2}) ?(.*)$/
const RE_IMPORTES = /^(.*?)\s*(-?[\d.]+,\d{2}) (-?[\d.]+,\d{2}-?)$/
const RUIDO = [/^Resumen de Cuenta Corriente/, /^P.gina \d+/, /^\d+H$/, /^Fecha Descripci/]

export function leerGaliciaPdfTexto(texto: string): Lectura {
  const lineas = texto.split(/\r?\n/)
  const errores: string[] = []
  const iMov = lineas.findIndex((l) => /^Movimientos\s*$/.test(l.trim()))
  const vacio: Lectura = { movimientos: [], errores, control: { n: 0, okSaldo: 0, creditos: 0, debitos: 0, saldoInicial: null, saldoFinal: null } }
  if (iMov < 0) { errores.push('No se encontró la sección «Movimientos»: ¿es un resumen de cuenta de Galicia?'); return vacio }
  const cab = lineas.slice(0, iMov).join('\n')
  type Cur = { fecha: string; lineas: string[]; importe: number | null; saldo: number | null }
  const movs: MovLeido[] = []
  let cur: Cur | null = null
  let totales: { creditos: number; debitos: number; saldo: number } | null = null
  const cerrar = () => {
    if (cur) {
      if (cur.importe == null) errores.push(`Movimiento sin importe el ${cur.fecha}`)
      else movs.push({ fecha: cur.fecha, importe: cur.importe, saldo: cur.saldo, tipo: cur.lineas[0] ?? '', descripcion: cur.lineas.join(' | '), origenArchivo: 'galicia_pdf' })
    }
    cur = null
  }
  for (let i = iMov + 1; i < lineas.length; i++) {
    const l = lineas[i].trim()
    if (!l || RUIDO.some((r) => r.test(l))) continue
    const tot = l.match(/^Total \$ ?(-?[\d.]+,\d{2}) -?\$ ?(-?[\d.]+,\d{2}) -?\$ ?(-?[\d.]+,\d{2}-?)$/)
    if (tot) { cerrar(); totales = { creditos: aCentavos(tot[1]), debitos: -Math.abs(aCentavos(tot[2])), saldo: aCentavos(tot[3]) }; break }
    const f = l.match(RE_FECHA)
    if (f) {
      cerrar()
      const nuevo: Cur = { fecha: fechaIso(f[1], f[2], f[3]), lineas: [], importe: null, saldo: null }
      let resto = f[4]
      const im = resto.match(RE_IMPORTES)
      if (im) { resto = im[1]; nuevo.importe = aCentavos(im[2]); nuevo.saldo = aCentavos(im[3]) }
      if (resto) nuevo.lineas.push(resto.trim())
      cur = nuevo
      if (nuevo.importe != null) cerrar()
      continue
    }
    if (!cur) continue
    const c: Cur = cur
    const im = l.match(RE_IMPORTES)
    if (im) {
      const pre = im[1].trim()
      if (pre && !/^\d{4}$/.test(pre)) c.lineas.push(pre) // 4 dígitos = sucursal de origen
      c.importe = aCentavos(im[2]); c.saldo = aCentavos(im[3])
      cerrar()
      continue
    }
    c.lineas.push(l)
  }
  cerrar()
  const s = controlarSaldo(movs, errores)
  const creditos = movs.filter((m) => m.importe > 0).reduce((a, m) => a + m.importe, 0)
  const debitos = movs.filter((m) => m.importe < 0).reduce((a, m) => a + m.importe, 0)
  if (totales) {
    if (totales.creditos !== creditos) errores.push('El total de créditos no coincide con el del resumen')
    if (totales.debitos !== debitos) errores.push('El total de débitos no coincide con el del resumen')
    if (totales.saldo !== s.saldoFinal) errores.push('El saldo final no coincide con el del resumen')
  } else errores.push('No se encontró la línea «Total» del resumen')
  // Acuerdo en descubierto (cabecera), para el detector correspondiente.
  const ac = cab.match(/Acuerdo[^\n]*?\$\s?([\d.]+,\d{2})/i)
  const tasa = cab.match(/T\.?N\.?A\.?[^\d]*([\d.,]+ ?%)/i)?.[1] ?? null
  const vence = cab.match(/[Vv]encimiento[^\d]*(\d{2}\/\d{2}\/\d{4})/)?.[1] ?? null
  return {
    movimientos: movs, errores,
    control: { n: movs.length, okSaldo: s.ok, creditos, debitos, saldoInicial: s.saldoInicial, saldoFinal: s.saldoFinal, totalesDelBanco: totales,
      acuerdo: ac || tasa || vence ? { monto: ac ? aCentavos(ac[1]) : null, tasa, vence } : null },
  }
}

// ---------- CSV ----------
export function parseCsv(texto: string, sep?: string): string[][] {
  const t = texto.replace(/^﻿/, '')
  const primera = t.split('\n')[0]
  const s = sep ?? ((primera.match(/;/g) || []).length >= (primera.match(/,/g) || []).length ? ';' : ',')
  const filas: string[][] = []
  let fila: string[] = [], campo = '', q = false
  for (let i = 0; i < t.length; i++) {
    const c = t[i]
    if (q) { if (c === '"') { if (t[i + 1] === '"') { campo += '"'; i++ } else q = false } else campo += c; continue }
    if (c === '"') q = true
    else if (c === s) { fila.push(campo); campo = '' }
    else if (c === '\n') { fila.push(campo); filas.push(fila); fila = []; campo = '' }
    else if (c !== '\r') campo += c
  }
  if (campo || fila.length) { fila.push(campo); filas.push(fila) }
  return filas.map((f) => f.map((x) => x.trim()))
}

/** Galicia CSV de Online Banking (Fecha, Descripción, …, Débitos, Créditos | Importe, Saldo, Leyendas). */
export function leerGaliciaCsv(texto: string): Lectura {
  const filas = parseCsv(texto)
  const errores: string[] = []
  const iH = filas.findIndex((f) => f.some((x) => /^fecha/.test(normH(x))))
  if (iH < 0) return { movimientos: [], errores: ['Sin encabezado «Fecha»'], control: { n: 0, okSaldo: 0, creditos: 0, debitos: 0, saldoInicial: null, saldoFinal: null } }
  const h = filas[iH].map(normH)
  const ix = (...res: RegExp[]) => { for (const re of res) { const k = h.findIndex((x) => re.test(x)); if (k >= 0) return k } return -1 }
  const c = { fecha: ix(/^fecha$/, /fecha/), desc: ix(/^descripcion$/, /descripcion/, /^concepto$/), deb: ix(/debito/), cred: ix(/credito/), imp: ix(/^importe$/), saldo: ix(/^saldo$/),
    ley: h.map((x, k) => (/leyenda/.test(x) ? k : -1)).filter((k) => k >= 0), estado: ix(/^tipo de movimiento$/) }
  const out: MovLeido[] = []
  let pendientes = 0
  for (let i = iH + 1; i < filas.length; i++) {
    const f = filas[i]; const fe = f[c.fecha]; if (!fe) continue
    // «Pendiente» (p. ej. cheque 48 hs en proceso) todavía no es un movimiento de la cuenta: el banco lo
    // imputa después, a veces con otra fecha. Se importa cuando aparezca como «Imputado».
    if (c.estado >= 0 && /^pendiente/i.test((f[c.estado] ?? '').trim())) { pendientes++; continue }
    const p = fe.split(/[/-]/); if (p.length !== 3) { errores.push(`Fecha inválida en la fila ${i + 1}`); continue }
    const fecha = p[0].length === 4 ? `${p[0]}-${p[1]}-${p[2]}` : fechaIso(p[0], p[1], p[2])
    let importe: number
    try {
      importe = c.imp >= 0 && f[c.imp] ? aCentavos(f[c.imp]) : (f[c.cred] ? Math.abs(aCentavos(f[c.cred])) : 0) - (f[c.deb] ? Math.abs(aCentavos(f[c.deb])) : 0)
    } catch { errores.push(`Importe ilegible en la fila ${i + 1}`); continue }
    if (!importe) continue
    const saldo = c.saldo >= 0 && f[c.saldo] ? aCentavos(f[c.saldo]) : null
    const partes = [f[c.desc], ...c.ley.map((k) => f[k])].filter(Boolean)
    out.push({ fecha, importe, saldo, tipo: f[c.desc] ?? '', descripcion: partes.join(' | '), origenArchivo: 'galicia_csv' })
  }
  if (pendientes) errores.push(`${pendientes} movimiento(s) «Pendiente» no se importan: entran cuando el banco los impute`)
  const movs = cronologico(out)
  const s = controlarSaldo(movs, errores)
  return { movimientos: movs, errores, control: { n: movs.length, okSaldo: s.ok, creditos: movs.filter((m) => m.importe > 0).reduce((a, m) => a + m.importe, 0),
    debitos: movs.filter((m) => m.importe < 0).reduce((a, m) => a + m.importe, 0), saldoInicial: s.saldoInicial, saldoFinal: s.saldoFinal } }
}

/** Banco Municipal: BEE_Reporte_<id>.csv (Latin-1, «;», relleno con espacios, «código-texto»). Recibe el texto ya decodificado. */
export function leerMunicipalBee(texto: string): Lectura {
  const filas = parseCsv(texto, ';')
  const errores: string[] = []
  const h = (filas[0] ?? []).map(normH)
  const ix = (re: RegExp) => h.findIndex((x) => re.test(x))
  const c = { fecha: ix(/^fecha/), monto: ix(/^monto/), comp: ix(/comprobante/), desc: ix(/descripcion/), saldo: ix(/^saldo/) }
  if (c.fecha < 0 || c.monto < 0 || c.desc < 0) return { movimientos: [], errores: ['No parece un reporte BEE del Banco Municipal'], control: { n: 0, okSaldo: 0, creditos: 0, debitos: 0, saldoInicial: null, saldoFinal: null } }
  // Un listado sin saldo (p. ej. el reporte de acreditaciones) no es un extracto: no se puede controlar ni completar.
  if (c.saldo < 0) return { movimientos: [], errores: ['El reporte no trae saldo: exportá desde BEE el reporte de movimientos con saldo'], control: { n: 0, okSaldo: 0, creditos: 0, debitos: 0, saldoInicial: null, saldoFinal: null } }
  // BEE exporta en dos órdenes de fecha: DD/MM/AAAA y MM/DD/AAAA (reportes con «Fecha Valor»). Se decide con los datos.
  const partes = filas.slice(1).map((f) => (f[c.fecha] ?? '').split('/')).filter((x) => x.length === 3)
  const mesPrimero = partes.some((x) => Number(x[1]) > 12) || (!partes.some((x) => Number(x[0]) > 12) && h.some((x) => /^fecha valor/.test(x)))
  const out: MovLeido[] = []
  for (let i = 1; i < filas.length; i++) {
    const f = filas[i]; if (!f[c.fecha]) continue
    const x = f[c.fecha].split('/')
    const [d, m, a] = mesPrimero ? [x[1], x[0], x[2]] : x
    const fecha = a ? fechaIso(d, m, a) : ''
    if (!a || Number(m) < 1 || Number(m) > 12 || Number(d) < 1 || Number(d) > 31 || Number.isNaN(Date.parse(fecha + 'T00:00:00Z'))) { errores.push(`Fecha ilegible en la fila ${i + 1}`); continue }
    const desc = f[c.desc] ?? ''
    out.push({ fecha, importe: aCentavos(f[c.monto]), saldo: f[c.saldo] ? aCentavos(f[c.saldo]) : null,
      tipo: desc.replace(/^\d+\s*-\s*/, ''), descripcion: desc, codigo: desc.match(/^(\d+)\s*-/)?.[1] ?? null, comprobante: (c.comp >= 0 && f[c.comp]) || null, origenArchivo: 'municipal_csv' })
  }
  const movs = cronologico(out)
  const s = controlarSaldo(movs, errores)
  return { movimientos: movs, errores, control: { n: movs.length, okSaldo: s.ok, creditos: movs.filter((m) => m.importe > 0).reduce((a, m) => a + m.importe, 0),
    debitos: movs.filter((m) => m.importe < 0).reduce((a, m) => a + m.importe, 0), saldoInicial: s.saldoInicial, saldoFinal: s.saldoFinal } }
}

/**
 * Banco Municipal: «Resumen de Cuenta Corriente» mensual en PDF (texto de pdf.js / pdftotext -raw).
 *
 * Cada movimiento empieza con «dd/mm/aaaa comprobante» y termina con «importe saldo»; el concepto
 * ocupa 0 a 3 renglones y a veces queda pegado al importe o cortado por el pie de hoja. Por eso no
 * se lee por renglones: se quitan encabezado y pie de cada hoja, se corta el texto en cada inicio
 * de movimiento y de cada trozo se toman los DOS últimos importes. No hay columna de débito/crédito:
 * el signo sale del saldo anterior (el del encabezado para el primero). Controles bloqueantes:
 * saldo encadenado, saldo final y cantidades/importes del pie («Débitos / Créditos»).
 */
/** Resumen mensual: desde el día siguiente al «saldo anterior» hasta fin de ese mes (o el último movimiento, si es posterior). */
function periodoMensual(anterior: string, movs: MovLeido[]): { desde: string; hasta: string } {
  const d = new Date(anterior + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 1)
  const desde = d.toISOString().slice(0, 10)
  const f = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).toISOString().slice(0, 10)
  const ult = movs.length ? movs[movs.length - 1].fecha : f
  return { desde, hasta: ult > f ? ult : f }
}
const IMP = /-?\d{1,3}(?:\.\d{3})*,\d{2}-?/g
export function leerMunicipalPdfTexto(texto: string): Lectura {
  const errores: string[] = []
  const vacio = (e: string): Lectura => ({ movimientos: [], errores: [e], control: { n: 0, okSaldo: 0, creditos: 0, debitos: 0, saldoInicial: null, saldoFinal: null } })
  let t = texto.replace(/\r/g, '')
  const ant = t.match(/Saldo resumen anterior al:\s*(\d{2})\/(\d{2})\/(\d{4})\s+(-?[\d.]+,\d{2}-?)/)
  if (!/Resumen de Cuenta Corriente/.test(t) || !ant) return vacio('No parece un resumen de cuenta del Banco Municipal (no se encontró «Saldo resumen anterior al»)')
  const saldoInicial = aCentavos(ant[4])
  // Pie y encabezado de cada hoja (el encabezado se repite igual en todas).
  t = t.replace(/C\.U\.I\.T\.:[\s\S]{0,160}?P.gina\s*\d+\s*\/\s*\d+/g, '\n')
  t = t.replace(/Resumen de Cuenta Corriente[\s\S]*?Fecha\s+Comprobante\s+Concepto\s+D.bitos\s+Cr.ditos\s+Saldos/g, '\n')
  // Cortes intermedios: algunos resúmenes cierran «Saldo: X» a mitad del documento y siguen con un
  // encabezado parcial («Saldo resumen anterior al: X», a veces sin fecha). pdf.js y pdftotext no
  // ponen esos textos en el mismo orden ni en el mismo renglón, así que no se depende del orden:
  // un «Saldo:» con movimientos después es un corte; el primero sin movimientos después es el fin.
  // El saldo encadenado de los movimientos controla igual que no falte nada en el corte.
  const SALDO = /(?:^|\s)Saldo:\s*(-?[\d.]+,\d{2}-?)/g
  const MOV = /(?:^|\s)\d{2}\/\d{2}\/\d{4}\s+\d{1,12}(?=\s)/
  let fin: RegExpMatchArray | null = null
  for (const s of Array.from(t.matchAll(SALDO))) {
    const despues = t.slice(s.index! + s[0].length)
    if (!MOV.test(despues)) { fin = s; break }
    const cont = despues.slice(0, 3000).match(/Saldo resumen anterior al:\s*(?:\d{2}\/\d{2}\/\d{4}\s+)?(-?[\d.]+,\d{2}-?)/)
    if (cont && aCentavos(cont[1]) !== aCentavos(s[1])) errores.push(`El saldo no cierra en un corte intermedio del resumen (${s[1]} contra ${cont[1]})`)
  }
  if (!fin || fin.index == null) return vacio('No se encontró la línea «Saldo:» al final de los movimientos')
  const cuerpo = t.slice(0, fin.index)
    .replace(SALDO, '\n')
    .replace(/Saldo resumen anterior al:\s*(?:\d{2}\/\d{2}\/\d{4}\s+)?-?[\d.]+,\d{2}-?/g, '\n')
    .replace(/HOJA Nro:\s*\d+/g, '\n')
    .replace(/Fecha\s+Comprobante\s+Concepto\s+D.bitos\s+Cr.ditos\s+Saldos/g, '\n')
  const pie = t.slice(fin.index).match(/Importe\s+Cantidad\s+Importe\s+Cantidad\s+([\d.]+,\d{2})\s+(\d+)\s+([\d.]+,\d{2})\s+(\d+)/)
  const saldoPie = aCentavos(fin[1])

  const inicios = Array.from(cuerpo.matchAll(/(?:^|\s)(\d{2})\/(\d{2})\/(\d{4})\s+(\d{1,12})(?=\s)/g))
  const movs: MovLeido[] = []
  let saldo = saldoInicial, ok = 0
  inicios.forEach((m, k) => {
    const fecha = fechaIso(m[1], m[2], m[3])
    const desde = m.index! + m[0].length
    const trozo = cuerpo.slice(desde, k + 1 < inicios.length ? inicios[k + 1].index : cuerpo.length)
    const imps = Array.from(trozo.matchAll(IMP))
    if (imps.length < 2) { errores.push(`Movimiento sin importe el ${fecha}`); return }
    const [mi, ms] = imps.slice(-2)
    const importe = Math.abs(aCentavos(mi[0].replace(/-$/, '')))
    const s = aCentavos(ms[0])
    // Signo: el que encadena con el saldo anterior. Si ninguno encadena, error bloqueante.
    let imp: number | null = null, sal = s
    for (const cand of [s, -s]) {
      if (saldo + importe === cand) { imp = importe; sal = cand; break }
      if (saldo - importe === cand) { imp = -importe; sal = cand; break }
    }
    if (imp == null) { errores.push(`El saldo no cierra en el movimiento ${k + 1} (${fecha})`); imp = s - saldo >= 0 ? importe : -importe }
    else ok++
    saldo = sal
    const lineas = trozo.slice(0, mi.index).split('\n').map((l) => l.trim().replace(/\s+/g, ' ')).filter(Boolean)
    const primera = lineas[0] ?? ''
    const cod = primera.match(/^(\d+)\s*-\s*\1\s*-\s*/)
    const concepto = (cod ? primera.slice(cod[0].length) : primera).replace(/-\s*$/, '').trim()
    const resto = lineas.slice(1).map((l) => l.replace(/-\s*$/, '').trim()).filter(Boolean)
    movs.push({ fecha, importe: imp, saldo: sal, tipo: concepto, codigo: cod?.[1] ?? null, comprobante: m[4],
      descripcion: [cod ? `${cod[1]} - ${concepto}` : concepto, ...resto].join(' | '), origenArchivo: 'municipal_pdf' })
  })
  const creditos = movs.filter((x) => x.importe > 0).reduce((a, x) => a + x.importe, 0)
  const debitos = movs.filter((x) => x.importe < 0).reduce((a, x) => a + x.importe, 0)
  if (saldo !== saldoPie) errores.push('El saldo final no coincide con el del resumen')
  let totalesDelBanco: { creditos: number; debitos: number; saldo: number } | null = null
  if (pie) {
    const [dImp, dN, cImp, cN] = [aCentavos(pie[1]), Number(pie[2]), aCentavos(pie[3]), Number(pie[4])]
    totalesDelBanco = { creditos: cImp, debitos: -dImp, saldo: saldoPie }
    const nC = movs.filter((x) => x.importe > 0).length, nD = movs.filter((x) => x.importe < 0).length
    if (cImp !== creditos || cN !== nC) errores.push(`El total de créditos no coincide con el del resumen (${nC} leídos, el banco dice ${cN})`)
    if (dImp !== -debitos || dN !== nD) errores.push(`El total de débitos no coincide con el del resumen (${nD} leídos, el banco dice ${dN})`)
  }
  // Sin el cuadro del pie alcanza con el saldo encadenado de punta a punta (inicial del encabezado → «Saldo:»).
  return { movimientos: movs, errores, control: { n: movs.length, okSaldo: ok, creditos, debitos, saldoInicial, saldoFinal: saldo, totalesDelBanco, periodo: periodoMensual(fechaIso(ant[1], ant[2], ant[3]), movs) } }
}

/** Pone un archivo en orden cronológico (hay CSV del más nuevo al más viejo). En un solo día decide la continuidad del saldo. */
export function cronologico<T extends { fecha: string; importe: number; saldo: number | null }>(lista: T[]): T[] {
  if (lista.length < 2) return [...lista]
  if (lista[0].fecha > lista[lista.length - 1].fecha) return [...lista].reverse()
  if (lista[0].fecha < lista[lista.length - 1].fecha) return [...lista]
  const okAsc = lista.slice(1).every((m, k) => lista[k].saldo == null || m.saldo == null || lista[k].saldo! + m.importe === m.saldo)
  return okAsc ? [...lista] : [...lista].reverse()
}

// ---------- Listados de eCheqs (Galicia) ----------
export interface ChequeLeido { numero: string; contraparte: string; cuit: string | null; fechaPago: string | null; importe: number; estado: string | null }

/** ListadoChequesRecibidos / ListadoChequesEmitidos: UTF-8 BOM, «;», fila 1 agrupa columnas, fila 2 los nombres. */
export function leerListadoEcheqs(texto: string): { cheques: ChequeLeido[]; errores: string[] } {
  const filas = parseCsv(texto, ';')
  const iH = filas.findIndex((f) => f.some((x) => /^n.? ?de cheque|^nro\.? de cheque|^numero de cheque/.test(normH(x))))
  if (iH < 0) return { cheques: [], errores: ['No se encontró la columna «Nº de cheque»'] }
  const h = filas[iH].map(normH)
  const ix = (re: RegExp) => h.findIndex((x) => re.test(x))
  const c = { num: ix(/cheque/), quien: ix(/recibido de|emitido a|librador|beneficiario/), cuit: ix(/cuit/), fecha: ix(/fecha de pago/), imp: ix(/importe/), estado: ix(/^estado/) }
  const cheques: ChequeLeido[] = [], errores: string[] = []
  for (let i = iH + 1; i < filas.length; i++) {
    const f = filas[i]; if (!f[c.num]) continue
    try {
      const [d, m, a] = (f[c.fecha] ?? '').split('/')
      cheques.push({ numero: f[c.num].replace(/\D/g, ''), contraparte: f[c.quien] ?? '', cuit: (f[c.cuit] ?? '').replace(/\D/g, '') || null,
        fechaPago: a ? fechaIso(d, m, a) : null, importe: Math.abs(aCentavos(f[c.imp])), estado: c.estado >= 0 ? f[c.estado] || null : null })
    } catch { errores.push(`Fila ${i + 1} ilegible`) }
  }
  return { cheques, errores }
}

/** N° de cheque en la descripción de un depósito de eCheq de Galicia («G. DE ECHEQ … Q<nro>»). */
export function numeroChequeEnDescripcion(descripcion: string): string | null {
  const m = descripcion.match(/ECHEQ[^|]*?\bQ0*(\d{3,})/i) ?? descripcion.match(/\bCHEQUE[^|]*?\bN[°º.]? ?0*(\d{3,})/i)
  return m ? m[1] : null
}

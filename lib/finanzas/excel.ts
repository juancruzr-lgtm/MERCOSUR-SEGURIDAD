/**
 * Mis finanzas → Excel. Se arma en el navegador con los datos que ya están en pantalla y se descarga
 * directo: no pasa por el servidor ni por servicios externos, y no queda copia en el navegador.
 *
 * - Excel de una página: cada tabla visible (incluidas las de los desplegables) va a una hoja, con los
 *   números convertidos a números de Excel.
 * - Excel general: el modelo económico completo del período, con importes exactos (no redondeados).
 */
import type { CalculoMes } from './gerente'
import type { ModeloMes } from './modelo'
import { aumentoAcordado, type TarifaCliente } from './composicion-hora'

export type Valor = string | number | null
export interface Celda { v: Valor; fmt?: string; nota?: string }
export interface Hoja { nombre: string; filas: (Valor | Celda)[][] }

const PESOS = '#,##0;[Red]-#,##0'
const PCT = '0.0%;[Red]-0.0%'
const NUM = '#,##0.##'

/** Convierte un texto de pantalla («$ 13.723», «-2,2 M$», «15,9 %», «2.692») en número de Excel. */
export function aCelda(texto: string): Celda {
  const lineas = texto.split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean)
  if (!lineas.length) return { v: null }
  const primera = lineas[0]
  const resto = lineas.slice(1).join(' ')
  const pesos = primera.includes('$')
  let s = primera.replace(/−/g, '-').replace(/\u00a0/g, ' ').replace(/\/h$/, '').trim()
  const neg = /^[-(]|^\$ ?-/.test(s)
  s = s.replace(/[-+$\s()]/g, '')
  let mult = 1, fmt = pesos ? PESOS : NUM
  if (/%$/.test(s)) { s = s.slice(0, -1); mult = 0.01; fmt = PCT }
  else if (/M$/.test(s)) { s = s.slice(0, -1); mult = 1e6; fmt = PESOS }
  if (!/^(\d{1,3}(\.\d{3})+|\d+)(,\d+)?$/.test(s)) return { v: lineas.join(' ') }
  const n = Number(s.replace(/\./g, '').replace(',', '.')) * mult * (neg ? -1 : 1)
  return { v: Math.round(n * 1e6) / 1e6, fmt, nota: resto || undefined }
}

/** Título de una tabla: el encabezado o texto en negrita más cercano antes de ella. */
function tituloDe(tabla: HTMLElement): string {
  let n: Element | null = tabla
  for (let nivel = 0; n && nivel < 6; nivel++, n = n.parentElement) {
    let p: Element | null = n.previousElementSibling
    for (let i = 0; p && i < 6; i++, p = p.previousElementSibling) {
      const h = p.matches('h1,h2,h3,h4,b,strong,summary') ? p : p.querySelector('h1,h2,h3,h4,b,strong')
      const t = h?.textContent?.replace(/\s+/g, ' ').trim()
      if (t && t.length > 2) return t
    }
    const s = n.parentElement?.matches('details') ? n.parentElement.querySelector('summary')?.textContent?.trim() : null
    if (s) return s
  }
  return 'Tabla'
}

/** Todas las tablas de la página, una por hoja. */
export function hojasDeLaPagina(raiz: HTMLElement, pagina: string): Hoja[] {
  const hojas: Hoja[] = []
  raiz.querySelectorAll('table').forEach((tabla) => {
    const filas: (Valor | Celda)[][] = []
    tabla.querySelectorAll('tr').forEach((tr) => {
      const fila: (Valor | Celda)[] = []
      Array.from(tr.cells).forEach((td) => {
        const texto = (td as HTMLElement).innerText ?? td.textContent ?? ''
        const enc = td.tagName === 'TH' || !!td.closest('thead')
        fila.push(enc ? texto.replace(/\s+/g, ' ').trim() : aCelda(texto))
        for (let k = 1; k < (td as HTMLTableCellElement).colSpan; k++) fila.push(null)
      })
      if (fila.some((x) => x !== null && x !== '')) filas.push(fila)
    })
    if (filas.length) hojas.push({ nombre: tituloDe(tabla as HTMLElement), filas: [[`Mis finanzas · ${pagina}`], [], ...filas] })
  })
  if (!hojas.length) hojas.push({ nombre: pagina, filas: [[`Mis finanzas · ${pagina}`], ['Esta página no tiene tablas para exportar (sólo gráficos o tarjetas). Usá el Excel general.']] })
  return hojas
}

const $ = (c: number | null | undefined): Celda => ({ v: c == null ? null : Math.round(c) / 100, fmt: PESOS })
const p = (x: number | null | undefined): Celda => ({ v: x == null ? null : x, fmt: PCT })
const h = (x: number | null | undefined): Celda => ({ v: x == null ? null : Math.round(x * 100) / 100, fmt: NUM })
const NAT: Record<string, string> = { real: 'documentado', provisionado: 'provisionado', estimado: 'estimado sin respaldo', pendiente: 'pendiente de asignar' }

/** Excel general: el modelo económico completo del período, importes exactos en pesos sin IVA. */
export function hojasGenerales(modelos: ModeloMes[], calculos: CalculoMes[], tarifas: TarifaCliente[] = []): Hoja[] {
  const ms = [...modelos].sort((a, b) => a.mes.localeCompare(b.mes))
  const cs = [...calculos].sort((a, b) => a.costo.mes.localeCompare(b.costo.mes))
  const mes = (m: string) => m.slice(0, 7)
  const res: Hoja = {
    nombre: 'Resultado por mes',
    filas: [
      ['Mis finanzas · resultado por mes (pesos sin IVA)'], [],
      ['Mes', 'Datos del mes', 'Horas', 'Ingresos', 'Con comprobante', 'Sin facturar (tarifa vigente)', 'Costo total', 'Costo documentado', 'Provisionado (devengado)', 'Pendiente de asignar', 'Estimado sin respaldo',
        'Resultado documentado', 'Resultado provisional', 'Resultado proyectado', 'Rango mínimo', 'Rango máximo', 'Precio por hora', 'Costo por hora', 'Margen por hora'],
      ...ms.map((m) => [mes(m.mes), m.nat === 'real' ? 'costos del mes' : 'costo medio de otro mes', h(m.horas), $(m.ingresos), $(m.ingresosConfirmados), $(m.ingresosEstimados), $(m.costo), $(m.costoConfirmado),
        $(m.costoProvisionado), $(m.costoPendiente), $(m.costoEstimado), $(m.resultados.documentado), $(m.resultados.provisional), $(m.resultados.proyectado), $(m.rango.min), $(m.rango.max),
        $(m.porHora.precio), $(m.porHora.total), $(m.porHora.margen)]),
    ],
  }
  const grupos: Hoja = {
    nombre: 'Costos por concepto',
    filas: [['Mis finanzas · composición del costo por mes, con su respaldo'], [], ['Mes', 'Grupo', 'Concepto', 'Respaldo', 'Importe', 'Fuente'],
      ...cs.flatMap((c) => c.costo.grupos.map((g) => [mes(c.costo.mes), g.grupo, g.sub, NAT[g.nat] ?? g.nat, $(g.importe), g.fuente]))],
  }
  const cli: Hoja = {
    nombre: 'Clientes por mes',
    filas: [['Mis finanzas · precio, costo y resultado por cliente'], [], ['Mes', 'Cliente', 'Modalidad', 'Horas', 'Facturado', 'Ajuste', 'A facturar (estimado)', 'Ingresos', 'Precio por hora', 'Tarifa contractual por hora',
      'Costo directo', 'Costo indirecto', 'Costo total', 'Costo por hora', 'Gana o pierde por hora', 'Resultado', 'Margen'],
      ...cs.flatMap((c) => c.clientes.filter((x) => x.horas > 0 || x.ingresos).map((x) => [mes(x.mes), x.cliente, x.modalidad ?? '', h(x.horas), $(x.facturado), $(x.ajuste), $(x.aFacturar), $(x.ingresos),
        $(x.precioHora), $(x.tarifaHora), $(x.directo), $(x.indirecto), $(x.costo), $(x.costoHora), $(x.margenHora), $(x.margen), p(x.margenPct)]))],
  }
  const ultimo = cs.length ? cs[cs.length - 1] : null
  const aum: Hoja = {
    nombre: 'Aumentos acordados',
    filas: [[`Mis finanzas · tarifas cargadas con vigencia posterior a ${ultimo ? mes(ultimo.costo.mes) : '—'}`], [], ['Cliente', 'Tipo', 'Precio vigente', 'Próximo precio', 'Desde', 'Variación', 'Costo por hora del mes'],
      ...(ultimo ? ultimo.clientes.filter((x) => x.horas > 0 || x.ingresos).map((x) => {
        const a = aumentoAcordado(tarifas, x.cliente, ultimo.costo.mes)
        return [x.cliente, a.concepto ?? 'sin tarifa', $(a.vigente), $(a.proximo?.precio), a.proximo?.desde ?? 'sin aumento cargado', p(a.proximo?.variacion), $(x.costoHora)]
      }) : [])],
  }
  const sd: Hoja = {
    nombre: 'Sin determinar',
    filas: [['Mis finanzas · lo que falta documentar (no está en el costo) y lo excluido por no tener respaldo'], [], ['Mes', 'Tipo', 'Concepto', 'Horas', 'Importe o incidencia', 'Fuente'],
      ...ms.flatMap((m) => m.sinDeterminar.map((x) => [mes(m.mes), 'sin determinar', x.concepto, h(x.horas), $(x.incidencia), x.fuente])),
      ...cs.flatMap((c) => (c.costo.excluidos ?? []).map((x) => [mes(c.costo.mes), 'excluido sin respaldo', x.concepto, null, $(x.importe), x.fuente]))],
  }
  return [res, grupos, cli, aum, sd]
}

/** Arma el .xlsx y lo descarga. */
export async function descargarExcel(nombreArchivo: string, hojas: Hoja[]): Promise<void> {
  const XLSX = await import('xlsx')
  const wb = XLSX.utils.book_new()
  const usados = new Set<string>()
  for (const hoja of hojas) {
    let base = hoja.nombre.replace(/[[\]:*?/\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 28) || 'Hoja'
    let nombre = base, i = 2
    while (usados.has(nombre.toLowerCase())) nombre = `${base.slice(0, 25)} ${i++}`
    usados.add(nombre.toLowerCase())
    const aoa = hoja.filas.map((f) => f.map((c) => (c !== null && typeof c === 'object' ? c.v : c)))
    const ws = XLSX.utils.aoa_to_sheet(aoa)
    hoja.filas.forEach((f, r) => f.forEach((c, k) => {
      if (c === null || typeof c !== 'object') return
      const ref = XLSX.utils.encode_cell({ r, c: k })
      const cell = ws[ref] as { t?: string; z?: string; c?: { a: string; t: string }[] } | undefined
      if (!cell) return
      if (c.fmt && typeof c.v === 'number') cell.z = c.fmt
      if (c.nota) cell.c = [{ a: 'Mis finanzas', t: c.nota }]
    }))
    const anchos: number[] = []
    aoa.forEach((f, r) => { if (r < 2) return; f.forEach((v, k) => { anchos[k] = Math.max(anchos[k] ?? 8, Math.min(48, String(v ?? '').length + 2)) }) })
    ws['!cols'] = anchos.map((w) => ({ wch: w }))
    XLSX.utils.book_append_sheet(wb, ws, nombre)
  }
  const buf = XLSX.write(wb, { bookType: 'xlsx', type: 'array' })
  const url = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }))
  const a = document.createElement('a')
  a.href = url; a.download = nombreArchivo.endsWith('.xlsx') ? nombreArchivo : `${nombreArchivo}.xlsx`
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

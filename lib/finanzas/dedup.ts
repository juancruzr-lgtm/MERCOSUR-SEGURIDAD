/**
 * Finanzas — identidad y unión de movimientos de varios archivos (PDF y/o CSV, períodos
 * superpuestos) de UNA cuenta, sin duplicar ni perder movimientos reales.
 *
 * Identidad: cuenta | fecha | importe | n, donde n es el número de aparición de ese
 * (fecha, importe) dentro del día, en orden cronológico. NO usa el saldo (un débito, un
 * crédito y otro débito iguales repiten saldo; hay CSV sin saldo) ni la descripción (PDF y
 * CSV la escriben distinto: por eso el hash de Cobranzas, que incluye el concepto, no sirve).
 * El saldo VERIFICA: mismo movimiento con saldo distinto en dos archivos = conflicto.
 * Requisito: cada archivo cubre días completos. Si un día aparece en dos archivos con distinta
 * cantidad de movimientos → «día con contenido distinto»; se conserva la versión más completa.
 */
import { cronologico } from './lectores'

export interface ConIdentidad { fecha: string; importe: number; saldo: number | null; n: number; clave: string; origenArchivo?: string }

export function numerar<T extends { fecha: string; importe: number }>(lista: T[], cuenta = ''): (T & { n: number; clave: string })[] {
  const vistos = new Map<string, number>()
  return lista.map((m) => {
    const base = `${cuenta}|${m.fecha}|${m.importe}`
    const n = (vistos.get(base) ?? 0) + 1
    vistos.set(base, n)
    return { ...m, n, clave: `${base}|${n}` }
  })
}

export interface Union<T> {
  movimientos: T[]
  duplicados: { clave: string; conservado?: string; descartado?: string }[]
  conflictos: { clave: string; saldos: [number, number] }[]
  diasDistintos: { dia: string; cantidades: [number, number] }[]
  cortes: { despuesDe: string; en: string }[]
}

export function unir<T extends { fecha: string; importe: number; saldo: number | null; origenArchivo?: string }>(listas: T[][], cuenta = ''): Union<T & { n: number; clave: string }> {
  type M = T & { n: number; clave: string }
  const preparadas = listas.filter((l) => l.length).map((l) => numerar(cronologico(l), cuenta))
  preparadas.sort((a, b) => a[0].fecha.localeCompare(b[0].fecha))
  const porClave = new Map<string, M>(), porDia = new Map<string, M[]>()
  const out: Union<M> = { movimientos: [], duplicados: [], conflictos: [], diasDistintos: [], cortes: [] }
  for (const lista of preparadas) {
    const dias = new Map<string, M[]>()
    for (const m of lista) { if (!dias.has(m.fecha)) dias.set(m.fecha, []); dias.get(m.fecha)!.push(m) }
    for (const [dia, movs] of Array.from(dias)) {
      const previo = porDia.get(dia)
      if (!previo) { porDia.set(dia, movs); for (const m of movs) porClave.set(m.clave, m); continue }
      for (const m of movs) {
        const p = porClave.get(m.clave)
        if (!p) continue
        out.duplicados.push({ clave: m.clave, conservado: p.origenArchivo, descartado: m.origenArchivo })
        if (p.saldo != null && m.saldo != null && p.saldo !== m.saldo) out.conflictos.push({ clave: m.clave, saldos: [p.saldo, m.saldo] })
      }
      if (movs.length !== previo.length || movs.some((m) => !porClave.has(m.clave))) {
        out.diasDistintos.push({ dia, cantidades: [previo.length, movs.length] })
        if (movs.length > previo.length) {
          for (const m of previo) porClave.delete(m.clave)
          porDia.set(dia, movs)
          for (const m of movs) porClave.set(m.clave, m)
        }
      }
    }
  }
  out.movimientos = Array.from(porDia.keys()).sort().flatMap((d) => porDia.get(d)!)
  for (let k = 1; k < out.movimientos.length; k++) {
    const a = out.movimientos[k - 1], b = out.movimientos[k]
    if (a.saldo != null && b.saldo != null && a.saldo + b.importe !== b.saldo) out.cortes.push({ despuesDe: a.clave, en: b.clave })
  }
  return out
}

/**
 * Finanzas — de un archivo leído a las filas que se guardan (puro: sin red ni base).
 * El servidor lo usa en /api/finanzas/importar; las pruebas, con datos ficticios.
 */
import { clasificar, contraparte, cuitsEn, type Clasificacion, type Regla } from './clasificador'
import { numerar } from './dedup'
import type { Lectura, MovLeido } from './lectores'

export interface Cifrador { cifrar: (t: string) => string; huella: (t: string) => string }

export interface FilaGuardar {
  fecha: string; importe_c: number; n: number; saldo_c: number | null; codigo: string | null; comprobante: string | null
  descripcion_cifrada: string; contraparte_cifrada: string | null; cuit_hmac: string | null
  categoria: string | null; detalle: string | null; tratamiento: string; estado: 'clasificado' | 'bandeja'; origen: string | null
  regla_id: string | null; otras_reglas: string[]; motivo_bandeja: string | null; sugerencia: string | null
}

export interface DiaEnBase { fecha: string; cantidad: number }

export interface Preparado {
  filas: FilaGuardar[]
  desde: string | null
  hasta: string | null
  /** Días donde la base ya tiene MÁS movimientos que el archivo: el archivo está incompleto ese día. */
  diasDistintos: { dia: string; enBase: number; enArchivo: number }[]
  resumen: { leidos: number; clasificados: number; bandeja: number; importeAbs: number; importeBandejaAbs: number }
}

/** Errores de lectura que impiden importar (nada se guarda si alguno aparece). */
export function bloqueantes(l: Lectura): string[] {
  return l.errores.filter((e) => /saldo|total|no se encontr|sin importe|ilegible|no parece/i.test(e))
}

export function prepararLote(l: Lectura, banco: 'galicia' | 'municipal', reglas: Regla[], c: Cifrador, enBase: DiaEnBase[] = []): Preparado {
  const movs = numerar<MovLeido>(l.movimientos)
  const porDiaBase = new Map(enBase.map((d) => [d.fecha, d.cantidad]))
  const porDiaArchivo = new Map<string, number>()
  for (const m of movs) porDiaArchivo.set(m.fecha, (porDiaArchivo.get(m.fecha) ?? 0) + 1)
  const diasDistintos = Array.from(porDiaArchivo).filter(([d, n]) => (porDiaBase.get(d) ?? 0) > n).map(([dia, n]) => ({ dia, enBase: porDiaBase.get(dia)!, enArchivo: n }))
  const filas = movs.map((m) => {
    const k: Clasificacion = clasificar({ fecha: m.fecha, importe: m.importe, descripcion: m.descripcion, codigo: m.codigo }, reglas, banco)
    const cp = contraparte(m.descripcion)
    const cuit = cuitsEn(m.descripcion)[0] ?? null
    return {
      fecha: m.fecha, importe_c: m.importe, n: m.n, saldo_c: m.saldo, codigo: m.codigo ?? null, comprobante: m.comprobante ?? null,
      descripcion_cifrada: c.cifrar(m.descripcion), contraparte_cifrada: cp ? c.cifrar(cp) : null, cuit_hmac: cuit ? c.huella(cuit) : null,
      categoria: k.categoria, detalle: k.detalle, tratamiento: k.tratamiento, estado: k.estado, origen: k.estado === 'clasificado' ? 'regla' : null,
      regla_id: k.reglaId, otras_reglas: k.otrasReglas, motivo_bandeja: k.motivoBandeja, sugerencia: k.sugerencia,
    } satisfies FilaGuardar
  })
  const abs = (xs: FilaGuardar[]) => xs.reduce((a, f) => a + Math.abs(f.importe_c), 0)
  const enBandeja = filas.filter((f) => f.estado === 'bandeja')
  return {
    filas, diasDistintos,
    desde: movs[0]?.fecha ?? null, hasta: movs[movs.length - 1]?.fecha ?? null,
    resumen: { leidos: filas.length, clasificados: filas.length - enBandeja.length, bandeja: enBandeja.length, importeAbs: abs(filas), importeBandejaAbs: abs(enBandeja) },
  }
}

/**
 * Métricas de F0/F1 por cantidad y por importe: cobertura de importación (leídos con saldo
 * verificado / leídos), automatización (clasificados por regla, pareo o cruce / total) y
 * pendientes (bandeja). La exactitud se mide aparte contra el histórico (validador).
 */
export function metricas(movs: { importe_c: number; estado: string; origen: string | null }[], verificados: number) {
  const n = movs.length, abs = movs.reduce((a, m) => a + Math.abs(m.importe_c), 0)
  const auto = movs.filter((m) => m.estado === 'clasificado' && m.origen && m.origen !== 'manual')
  const pend = movs.filter((m) => m.estado === 'bandeja')
  const pct = (x: number, t: number) => (t ? Math.round((x / t) * 10000) / 100 : 0)
  const a = (xs: typeof movs) => xs.reduce((s, m) => s + Math.abs(m.importe_c), 0)
  return {
    cobertura: { n: pct(verificados, n) },
    automatizacion: { n: pct(auto.length, n), importe: pct(a(auto), abs) },
    pendientes: { n: pend.length, importe_abs_c: a(pend), pct_n: pct(pend.length, n), pct_importe: pct(a(pend), abs) },
  }
}

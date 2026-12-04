// Costos de supervisión: cuentas puras sobre lo que devuelve la RPC
// `costos_supervision_mes` (sin React ni Supabase, para poder probarlas).
//
// Lo que hay que tener presente al leer los números:
//   * Los km salen del GPS del celular, que graba de a ratos: son un PISO.
//     Por eso $/km es un TECHO (el costo real por km es menor).
//   * Horas activas = de la primera a la última actividad de cada día
//     (punto GPS o supervisión). No son horas de turno ni liquidables.

export type FilaCostoSupervision = {
  supervisor_id: string
  supervisor: string
  gastos_total: number
  gastos_cantidad: number
  supervisiones: number
  objetivos: number
  dias_actividad: number
  dias_gps: number
  km_gps: number
  horas_activas: number
}

export type Indicadores = {
  porKm: number | null
  porSupervision: number | null
  porHora: number | null
}

export type AlertaCosto = { tipo: 'sin_actividad' | 'gps_escaso' | 'costo_alto' | 'sin_gastos', texto: string }

const div = (a: number, b: number): number | null => (b > 0 && a > 0 ? a / b : null)

/** Normaliza una fila de la RPC (numeric llega como string). */
export function normalizarFila(r: any): FilaCostoSupervision {
  const n = (v: unknown) => (v == null || v === '' ? 0 : Number(v)) || 0
  return {
    supervisor_id: String(r.supervisor_id),
    supervisor: String(r.supervisor ?? 'Sin nombre'),
    gastos_total: n(r.gastos_total),
    gastos_cantidad: n(r.gastos_cantidad),
    supervisiones: n(r.supervisiones),
    objetivos: n(r.objetivos),
    dias_actividad: n(r.dias_actividad),
    dias_gps: n(r.dias_gps),
    km_gps: n(r.km_gps),
    horas_activas: n(r.horas_activas),
  }
}

export function indicadores(f: Pick<FilaCostoSupervision, 'gastos_total' | 'km_gps' | 'supervisiones' | 'horas_activas'>): Indicadores {
  return {
    porKm: div(f.gastos_total, f.km_gps),
    porSupervision: div(f.gastos_total, f.supervisiones),
    porHora: div(f.gastos_total, f.horas_activas),
  }
}

/**
 * Total de la empresa. Los indicadores del total sólo cuentan a quienes
 * tienen gastos Y la medida correspondiente, para que un supervisor sin
 * gastos cargados no abarate el promedio (ni uno sin GPS lo encarezca).
 */
export function totalEmpresa(filas: FilaCostoSupervision[]): FilaCostoSupervision & Indicadores {
  const suma = (k: keyof FilaCostoSupervision, f = filas) => f.reduce((a, x) => a + (x[k] as number), 0)
  const conGastos = filas.filter(f => f.gastos_total > 0)
  const conKm = conGastos.filter(f => f.km_gps > 0)
  const conSup = conGastos.filter(f => f.supervisiones > 0)
  const conHoras = conGastos.filter(f => f.horas_activas > 0)
  return {
    supervisor_id: 'total', supervisor: 'Total',
    gastos_total: suma('gastos_total'), gastos_cantidad: suma('gastos_cantidad'),
    supervisiones: suma('supervisiones'), objetivos: 0, dias_actividad: 0, dias_gps: 0,
    km_gps: suma('km_gps'), horas_activas: suma('horas_activas'),
    porKm: div(suma('gastos_total', conKm), suma('km_gps', conKm)),
    porSupervision: div(suma('gastos_total', conSup), suma('supervisiones', conSup)),
    porHora: div(suma('gastos_total', conHoras), suma('horas_activas', conHoras)),
  }
}

/**
 * Avisos para Gerencia. No acusan a nadie: marcan lo que conviene preguntar.
 *   - gastos sin actividad registrada (menos de 5 supervisiones en el mes);
 *   - GPS con pocos días frente a los días con actividad (km poco confiables);
 *   - $/supervisión más del doble que el de la empresa;
 *   - supervisiones sin ningún gasto cargado (¿falta la planilla?).
 */
export function alertas(f: FilaCostoSupervision, empresa: Indicadores): AlertaCosto[] {
  const out: AlertaCosto[] = []
  const ind = indicadores(f)
  if (f.gastos_total > 0 && f.supervisiones < 5) {
    out.push({ tipo: 'sin_actividad', texto: `Gastos con sólo ${f.supervisiones} supervisiones en el mes` })
  }
  if (f.dias_actividad > 0 && f.dias_gps < f.dias_actividad * 0.6) {
    out.push({ tipo: 'gps_escaso', texto: `GPS en ${f.dias_gps} de ${f.dias_actividad} días: los km quedan cortos` })
  }
  if (ind.porSupervision != null && empresa.porSupervision != null && f.supervisiones >= 5
      && ind.porSupervision > empresa.porSupervision * 2) {
    out.push({ tipo: 'costo_alto', texto: 'Costo por supervisión más del doble que el promedio' })
  }
  if (f.gastos_total === 0 && f.supervisiones >= 5) {
    out.push({ tipo: 'sin_gastos', texto: 'Supervisa pero no tiene gastos cargados' })
  }
  return out
}

export function pesos(v: number | null, decimales = 0): string {
  if (v == null || !Number.isFinite(v)) return '—'
  return '$ ' + v.toLocaleString('es-AR', { minimumFractionDigits: decimales, maximumFractionDigits: decimales })
}

export function numero(v: number, decimales = 0): string {
  return v.toLocaleString('es-AR', { minimumFractionDigits: decimales, maximumFractionDigits: decimales })
}

/** Primer mes con gastos importados. */
export const PRIMER_MES_COSTOS = '2026-11'

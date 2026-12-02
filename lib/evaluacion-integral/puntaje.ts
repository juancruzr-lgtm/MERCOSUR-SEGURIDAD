/**
 * lib/evaluacion-integral/puntaje.ts
 *
 * Puntaje integral y categoría ABC de un vigilador (§4, §5, §11).
 *
 * ── Fórmula exacta ──────────────────────────────────────────────────────────
 *
 * 1) Nota de cada FUENTE (sobre 10). Cada fuente aporta notas 1-10 por
 *    competencia (o «sin evaluar» = null). La nota de la fuente es el promedio
 *    ponderado por el peso de la competencia, SÓLO entre las competencias que
 *    esa fuente evaluó:
 *
 *        nota_f = Σ_c (w_c · v_fc) / Σ_c w_c        (c con v_fc ≠ null)
 *
 *    Una competencia sin evaluar NO cuenta como cero: sale del numerador y del
 *    denominador.
 *
 * 2) Puntaje integral (sobre 100). Promedio ponderado por el peso de la
 *    fuente, SÓLO entre las fuentes con nota, llevado a 100:
 *
 *        puntaje = 10 · Σ_f (W_f · nota_f) / Σ_f W_f    (f con nota)
 *
 *    Con las cuatro fuentes es exactamente Adm×4 + Sup×3 + Op×2 + App×1.
 *
 *    Cada peso se aplica UNA sola vez: el de competencia dentro de la fuente,
 *    el de fuente sobre la nota de la fuente. El puntaje integral nunca vuelve
 *    a pasar por los pesos de competencia.
 *
 * 3) Cobertura = Σ W_f de las fuentes con nota (Adm 40 + Sup 30 + Op 20 +
 *    App 10 = 100 %). Debajo de `coberturaMinimaVigilador` → «Sin evaluar».
 *    Entre el mínimo y 100 % → PROVISIONAL. 100 % → completa. Aparte se
 *    informa qué porción de las competencias cubrió cada fuente.
 *
 * 4) Perfil por competencia (para compatibilidad, no para el puntaje):
 *        perfil_c = Σ_f (W_f · v_fc) / Σ_f W_f      (f que evaluó c)
 *
 * 5) Categoría calculada por umbrales; luego los antecedentes graves
 *    CONFIRMADOS y VIGENTES pueden bajarla (tope), nunca subirla. Se muestran
 *    las dos y el motivo.
 */

import {
  CLAVES_COMPETENCIA,
  CONFIG_INICIAL,
  type Categoria,
  type Competencia,
  type ConfigEvaluacionIntegral,
  type Fuente,
  etiquetaFuente,
} from './config'

export type NotasCompetencias = Partial<Record<Competencia, number | null>>

export interface NotaFuente {
  fuente: Fuente
  competencias: NotasCompetencias
  /** Quién y cuándo (trazabilidad: se conservan las evaluaciones individuales). */
  responsable?: string | null
  fecha?: string | null
  /** Cantidad de evaluaciones individuales combinadas (p. ej. dos supervisores). */
  cantidad?: number
}

export interface ResultadoFuente {
  fuente: Fuente
  nota: number | null
  /** Porción (0-1) del peso de competencias que esta fuente cubrió. */
  coberturaCompetencias: number
  evaluadas: Competencia[]
}

export type GravedadAntecedente = 'leve' | 'grave'
export type EstadoAntecedente = 'a_verificar' | 'confirmado' | 'descartado'

export interface Antecedente {
  id: string
  tipo: string
  gravedad: GravedadAntecedente
  estado: EstadoAntecedente
  fecha_hecho: string
  vigente_hasta: string | null
  bajo_seguimiento?: boolean
}

export interface CategoriaAsignada {
  categoria: 'A' | 'B' | 'C'
  motivo: string
  hasta?: string | null
}

export interface ResultadoIntegral {
  puntaje: number | null
  cobertura: number
  provisional: boolean
  categoriaCalculada: Categoria
  categoria: Categoria
  motivosAjuste: string[]
  fuentes: ResultadoFuente[]
  perfil: Record<Competencia, number | null>
  diferencias: DiferenciaFuentes[]
  configVersion: number
}

export interface DiferenciaFuentes {
  competencia: Competencia | 'global'
  fuenteAlta: Fuente
  fuenteBaja: Fuente
  diferencia: number
}

const r2 = (x: number) => Math.round(x * 100) / 100

export function notaValida(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 1 && v <= 10
}

/** Nota de una fuente (paso 1). */
export function notaDeFuente(n: NotaFuente, cfg: ConfigEvaluacionIntegral = CONFIG_INICIAL): ResultadoFuente {
  let num = 0
  let den = 0
  const evaluadas: Competencia[] = []
  for (const c of CLAVES_COMPETENCIA) {
    const v = n.competencias[c]
    if (!notaValida(v)) continue
    const w = cfg.pesosCompetencias[c] || 0
    num += w * v
    den += w
    evaluadas.push(c)
  }
  return {
    fuente: n.fuente,
    nota: den > 0 ? r2(num / den) : null,
    coberturaCompetencias: r2(den),
    evaluadas,
  }
}

export function categoriaPorPuntaje(puntaje: number | null, cfg: ConfigEvaluacionIntegral = CONFIG_INICIAL): Categoria {
  if (puntaje === null) return 'sin_evaluar'
  if (puntaje >= cfg.umbrales.A) return 'A'
  if (puntaje >= cfg.umbrales.B) return 'B'
  return 'C'
}

const ORDEN_CAT: Record<'A' | 'B' | 'C', number> = { A: 0, B: 1, C: 2 }

/** La peor (más baja) de dos categorías. «Sin evaluar» no se topea. */
export function topeCategoria(cat: Categoria, tope: 'A' | 'B' | 'C'): Categoria {
  if (cat === 'sin_evaluar') return cat
  return ORDEN_CAT[cat] >= ORDEN_CAT[tope] ? cat : tope
}

/** Vigente = confirmado y (sin vencimiento o vence después de `fecha`). */
export function antecedenteVigente(a: Antecedente, fechaIso: string): boolean {
  if (a.estado !== 'confirmado') return false
  if (!a.vigente_hasta) return true
  return a.vigente_hasta.slice(0, 10) >= fechaIso.slice(0, 10)
}

/**
 * Tope por antecedentes (§11). Sólo cuentan los GRAVES, CONFIRMADOS y
 * VIGENTES: una observación «a verificar» nunca topea.
 *   1 grave vigente           → tope `graveVigente` (B)
 *   2 o más graves vigentes   → tope `reincidenciaGrave` (C)
 */
export function topePorAntecedentes(
  antecedentes: Antecedente[],
  fechaIso: string,
  cfg: ConfigEvaluacionIntegral = CONFIG_INICIAL,
): { tope: 'A' | 'B' | 'C' | null; motivo: string | null; graves: Antecedente[] } {
  const graves = antecedentes.filter(a => a.gravedad === 'grave' && antecedenteVigente(a, fechaIso))
  if (graves.length >= 2) {
    return { tope: cfg.topes.reincidenciaGrave, motivo: `Reincidencia grave vigente (${graves.length} antecedentes confirmados)`, graves }
  }
  if (graves.length === 1) {
    return { tope: cfg.topes.graveVigente, motivo: `Antecedente grave vigente: ${graves[0].tipo}`, graves }
  }
  return { tope: null, motivo: null, graves }
}

/** Diferencias relevantes entre fuentes (global y por competencia). */
export function diferenciasEntreFuentes(
  notas: NotaFuente[],
  resultados: ResultadoFuente[],
  cfg: ConfigEvaluacionIntegral = CONFIG_INICIAL,
): DiferenciaFuentes[] {
  const salida: DiferenciaFuentes[] = []
  const conNota = resultados.filter(r => r.nota !== null)
  if (conNota.length >= 2) {
    const orden = conNota.slice().sort((a, b) => (b.nota as number) - (a.nota as number))
    const d = (orden[0].nota as number) - (orden[orden.length - 1].nota as number)
    if (d >= cfg.diferenciaRelevante) {
      salida.push({ competencia: 'global', fuenteAlta: orden[0].fuente, fuenteBaja: orden[orden.length - 1].fuente, diferencia: r2(d) })
    }
  }
  for (const c of CLAVES_COMPETENCIA) {
    const vals = notas
      .map(n => ({ f: n.fuente, v: n.competencias[c] }))
      .filter((x): x is { f: Fuente; v: number } => notaValida(x.v))
      .sort((a, b) => b.v - a.v)
    if (vals.length < 2) continue
    const d = vals[0].v - vals[vals.length - 1].v
    if (d >= cfg.diferenciaRelevante) {
      salida.push({ competencia: c, fuenteAlta: vals[0].f, fuenteBaja: vals[vals.length - 1].f, diferencia: r2(d) })
    }
  }
  return salida
}

/** Evaluación integral completa de un vigilador. */
export function evaluarVigilador(p: {
  notas: NotaFuente[]
  antecedentes?: Antecedente[]
  fechaIso: string
  cfg?: ConfigEvaluacionIntegral
  /** Categoría fijada por Administración/Gerencia. Prevalece la PEOR: limita, nunca sube. */
  categoriaAsignada?: CategoriaAsignada | null
}): ResultadoIntegral {
  const cfg = p.cfg ?? CONFIG_INICIAL
  // Una fuente puede venir repetida (dos evaluadores): se promedian por competencia
  // ANTES de pesar, para que la fuente pese una sola vez.
  const porFuente = combinarPorFuente(p.notas)
  const fuentes = porFuente.map(n => notaDeFuente(n, cfg))

  let num = 0
  let den = 0
  let cobertura = 0
  for (const r of fuentes) {
    if (r.nota === null) continue
    const W = cfg.pesosFuentes[r.fuente] || 0
    num += W * r.nota
    den += W
    cobertura += W
  }
  cobertura = r2(cobertura)
  const suficiente = den > 0 && cobertura + 1e-9 >= cfg.coberturaMinimaVigilador
  const puntaje = suficiente ? r2((10 * num) / den) : null
  const categoriaCalculada = categoriaPorPuntaje(puntaje, cfg)

  const motivosAjuste: string[] = []
  let categoria = categoriaCalculada
  const t = topePorAntecedentes(p.antecedentes || [], p.fechaIso, cfg)
  if (t.tope) {
    const ajustada = topeCategoria(categoriaCalculada, t.tope)
    if (ajustada !== categoriaCalculada) {
      motivosAjuste.push(`${t.motivo}: categoría máxima ${t.tope}.`)
      categoria = ajustada
    } else if (categoriaCalculada === 'sin_evaluar') {
      // Sin evaluar no se inventa una categoría, pero el antecedente se informa.
      motivosAjuste.push(`${t.motivo}: se aplicará tope ${t.tope} cuando haya evaluación suficiente.`)
    }
  }
  const asig = p.categoriaAsignada
  if (asig && (!asig.hasta || asig.hasta >= p.fechaIso)) {
    if (categoria === 'sin_evaluar') {
      categoria = asig.categoria
      motivosAjuste.push(`Categoría asignada por Administración: ${asig.categoria} (${asig.motivo}).`)
    } else if (ORDEN_CAT[asig.categoria] > ORDEN_CAT[categoria]) {
      categoria = asig.categoria
      motivosAjuste.push(`Categoría asignada por Administración: ${asig.categoria}, aunque la calculada es ${categoriaCalculada} (${asig.motivo}).`)
    } else if (ORDEN_CAT[asig.categoria] < ORDEN_CAT[categoria]) {
      motivosAjuste.push(`Administración asignó ${asig.categoria}, pero la asignación sólo limita: se mantiene ${categoria}.`)
    }
  }

  const perfil = {} as Record<Competencia, number | null>
  for (const c of CLAVES_COMPETENCIA) {
    let n2 = 0
    let d2 = 0
    for (const n of porFuente) {
      const v = n.competencias[c]
      if (!notaValida(v)) continue
      const W = cfg.pesosFuentes[n.fuente] || 0
      n2 += W * v
      d2 += W
    }
    perfil[c] = d2 > 0 ? r2(n2 / d2) : null
  }

  return {
    puntaje,
    cobertura,
    provisional: puntaje !== null && cobertura < 0.999,
    categoriaCalculada,
    categoria,
    motivosAjuste,
    fuentes,
    perfil,
    diferencias: diferenciasEntreFuentes(porFuente, fuentes, cfg),
    configVersion: cfg.version,
  }
}

/** Agrupa varias evaluaciones de la misma fuente: promedio simple por competencia. */
export function combinarPorFuente(notas: NotaFuente[]): NotaFuente[] {
  const grupos: Record<string, NotaFuente[]> = {}
  for (const n of notas) (grupos[n.fuente] = grupos[n.fuente] || []).push(n)
  return Object.keys(grupos).map(f => {
    const lista = grupos[f]
    if (lista.length === 1) return lista[0]
    const comp: NotasCompetencias = {}
    for (const c of CLAVES_COMPETENCIA) {
      const vals = lista.map(n => n.competencias[c]).filter(notaValida)
      comp[c] = vals.length ? r2(vals.reduce((a, b) => a + b, 0) / vals.length) : null
    }
    return {
      fuente: f as Fuente,
      competencias: comp,
      cantidad: lista.reduce((a, n) => a + (n.cantidad ?? 1), 0),
      fecha: lista.map(n => n.fecha || '').sort().pop() || null,
      responsable: null,
    }
  })
}

export const ETIQUETA_CATEGORIA: Record<Categoria, string> = {
  A: 'A · Alta confiabilidad',
  B: 'B · Aceptable con seguimiento',
  C: 'C · Seguimiento especial',
  sin_evaluar: 'Sin evaluar',
}

/** Texto corto para la pantalla: «72,5 · B (provisional, 60 %)». */
export function resumenIntegral(r: ResultadoIntegral): string {
  if (r.puntaje === null) return `Sin evaluar (cobertura ${Math.round(r.cobertura * 100)} %)`
  const p = String(r.puntaje).replace('.', ',')
  const prov = r.provisional ? `provisional, ${Math.round(r.cobertura * 100)} %` : 'completa'
  const ajuste = r.categoria !== r.categoriaCalculada ? ` → ${r.categoria}` : ''
  return `${p} · ${r.categoriaCalculada}${ajuste} (${prov})`
}

export function describirDiferencia(d: DiferenciaFuentes): string {
  const que = d.competencia === 'global' ? 'Nota global' : d.competencia
  return `${que}: ${etiquetaFuente(d.fuenteAlta)} ${String(d.diferencia).replace('.', ',')} puntos por encima de ${etiquetaFuente(d.fuenteBaja)}`
}

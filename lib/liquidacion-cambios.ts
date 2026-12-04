// lib/liquidacion-cambios.ts
//
// Detección READ-ONLY de cambios operativos posteriores al archivo enviado a
// Visual. NO reabre, NO reconsolida, NO modifica liquidacion_enviado_visual, NO
// regenera desde vivo: sólo informa. La re-descarga del Visual sigue saliendo
// del enviado histórico (regenerarVisualDesdeEnviado).
//
// Compara, por (CUIL, código), lo que se ENVIÓ (liquidacion_enviado_visual,
// congelado) contra lo que se enviaría HOY (lineasVisualEnVivo, recomputado con
// la preparación única). El comparador es PURO para poder testearse sin mocks.

export interface LineaComparable {
  cuil: string
  codigo: string
  cantidad: number | null
  importe: number | null
}

export interface DiferenciaLinea {
  cuil: string
  codigo: string
  tipo: 'agregado' | 'quitado' | 'modificado'
  campo?: 'cantidad' | 'importe'
  antes?: number | null
  ahora?: number | null
  /** Apellido y nombre (sólo para mostrar; el pareo es por CUIL). */
  nombre?: string | null
}

export interface DiffCambios {
  hayCambios: boolean
  cantidad: number   // nº de líneas con diferencia
  personas: number   // nº de CUIL afectados
  detalle: DiferenciaLinea[]
}

const clave = (cuil: string, codigo: string) => `${String(cuil ?? '').trim()}|${String(codigo ?? '').trim()}`
const casiIgual = (a: number, b: number) => Math.abs(a - b) < 0.005  // tolerancia de centavo

/**
 * Agrega por (cuil, código) sumando cantidad/importe. Normaliza ambos lados de la
 * misma forma para que la comparación sea simétrica y no dependa de cómo se
 * hayan partido las líneas.
 */
function agrupar(lineas: LineaComparable[]): Map<string, { cuil: string; codigo: string; cantidad: number; importe: number }> {
  const m = new Map<string, { cuil: string; codigo: string; cantidad: number; importe: number }>()
  for (const l of lineas) {
    const k = clave(l.cuil, l.codigo)
    const acc = m.get(k) ?? { cuil: String(l.cuil ?? '').trim(), codigo: String(l.codigo ?? '').trim(), cantidad: 0, importe: 0 }
    acc.cantidad += Number(l.cantidad ?? 0)
    acc.importe += Number(l.importe ?? 0)
    m.set(k, acc)
  }
  return m
}

/**
 * Diff PURO entre lo enviado (congelado) y lo actual (vivo). Determinístico y
 * sin IO: apto para tests. `enviado` = liquidacion_enviado_visual; `actual` =
 * lineasVisualEnVivo.
 */
export function compararEnviadoVsActual(enviado: LineaComparable[], actual: LineaComparable[]): DiffCambios {
  const e = agrupar(enviado)
  const a = agrupar(actual)
  const detalle: DiferenciaLinea[] = []
  const personas = new Set<string>()

  // Líneas que estaban y cambiaron o se quitaron.
  for (const [k, ev] of Array.from(e.entries())) {
    const av = a.get(k)
    if (!av) {
      detalle.push({ cuil: ev.cuil, codigo: ev.codigo, tipo: 'quitado', campo: 'importe', antes: ev.importe, ahora: null })
      personas.add(ev.cuil)
      continue
    }
    if (!casiIgual(ev.cantidad, av.cantidad)) {
      detalle.push({ cuil: ev.cuil, codigo: ev.codigo, tipo: 'modificado', campo: 'cantidad', antes: ev.cantidad, ahora: av.cantidad })
      personas.add(ev.cuil)
    }
    if (!casiIgual(ev.importe, av.importe)) {
      detalle.push({ cuil: ev.cuil, codigo: ev.codigo, tipo: 'modificado', campo: 'importe', antes: ev.importe, ahora: av.importe })
      personas.add(ev.cuil)
    }
  }
  // Líneas nuevas que hoy aparecerían y no se habían enviado.
  for (const [k, av] of Array.from(a.entries())) {
    if (e.has(k)) continue
    detalle.push({ cuil: av.cuil, codigo: av.codigo, tipo: 'agregado', campo: 'importe', antes: null, ahora: av.importe })
    personas.add(av.cuil)
  }

  return { hayCambios: detalle.length > 0, cantidad: detalle.length, personas: personas.size, detalle }
}

const soloDig = (v: unknown) => String(v ?? '').replace(/\D/g, '')

/**
 * ¿El valor que hoy se enviaría YA está en el resultado de Visual? Compara por
 * TOTAL: Visual devuelve el importe total, mientras que el feriado (006) se manda
 * como Cantidad × Importe UNITARIO. Sin importe (000 DÍAS) se compara la cantidad.
 */
function coincideConVisual(
  actual: { cantidad: number; importe: number },
  visual: { cantidad: number; importe: number },
): boolean {
  if (casiIgual(actual.importe, 0)) return casiIgual(actual.cantidad, visual.cantidad)
  // Cantidad > 1 (feriados): la cantidad tiene que coincidir; el importe, como
  // unitario o como total. Si no, 1 × $día viejo pasaría por 2 × $día nuevo.
  if (actual.cantidad > 1) {
    return casiIgual(actual.cantidad, visual.cantidad)
      && (casiIgual(actual.importe, visual.importe) || casiIgual(actual.cantidad * actual.importe, visual.importe))
  }
  return casiIgual(actual.importe, visual.importe)
}

/**
 * Saca del diff lo que ya está en el resultado VIGENTE de Visual: un cambio que se
 * bajó con "sólo los cambios", se importó a Visual y volvió en la planilla ya no es
 * un pendiente. Sin resultado importado (null) el diff queda igual. PURO.
 *   · agregado/modificado → pendiente sólo si Visual no tiene ese valor.
 *   · quitado             → pendiente sólo si Visual todavía lo tiene con importe.
 */
export function descartarYaEnVisual(
  diff: DiffCambios,
  actual: LineaComparable[],
  resultadoVisual: LineaComparable[] | null,
): DiffCambios & { yaEnVisual: number } {
  if (!resultadoVisual) return { ...diff, yaEnVisual: 0 }
  const norm = (ls: LineaComparable[]) => agrupar(ls.map(l => ({ ...l, cuil: soloDig(l.cuil) })))
  const A = norm(actual)
  const R = norm(resultadoVisual)
  const detalle = diff.detalle.filter(d => {
    const k = clave(soloDig(d.cuil), d.codigo)
    const r = R.get(k)
    if (d.tipo === 'quitado') return Boolean(r) && !casiIgual(r!.importe, 0)
    const a = A.get(k)
    return !(a && r && coincideConVisual(a, r))
  })
  const personas = new Set(detalle.map(d => soloDig(d.cuil))).size
  return { hayCambios: detalle.length > 0, cantidad: detalle.length, personas, detalle, yaEnVisual: diff.detalle.length - detalle.length }
}

/** Líneas del resultado de Visual VIGENTE del período; null si todavía no se importó. */
export async function cargarResultadoVigente(client: any, periodoId: string): Promise<LineaComparable[] | null> {
  const { data: ver } = await client.from('liquidacion_resultado_visual')
    .select('id').eq('periodo_id', periodoId).eq('vigente', true).maybeSingle()
  if (!ver) return null
  const { data, error } = await client.from('liquidacion_resultado_concepto')
    .select('cuil, codigo, cantidad, importe').eq('resultado_id', (ver as any).id)
  if (error) return null
  return ((data ?? []) as any[]).map(x => ({
    cuil: String(x.cuil ?? ''), codigo: String(x.codigo ?? '').trim(),
    cantidad: x.cantidad == null ? null : Number(x.cantidad), importe: x.importe == null ? null : Number(x.importe),
  }))
}

/**
 * CUIL (sólo dígitos) → "APELLIDO, Nombre", para mostrar quién es cada cambio.
 * El CUIL no se lee de `usuarios` desde el navegador (F-06): sale de la RPC con
 * permiso `usuarios_datos_personales`; el nombre, de `usuarios` por id.
 */
export async function nombresPorCuil(client: any, cuils: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  const buscados = new Set(cuils.map(soloDig).filter(Boolean))
  if (buscados.size === 0) return out
  const { cargarDatosPersonales } = await import('@/lib/usuarios-columnas')
  const { porId } = await cargarDatosPersonales(client, null)
  const idPorCuil = new Map<string, string>()
  porId.forEach((d, id) => { const c = soloDig(d.cuil); if (c && buscados.has(c)) idPorCuil.set(c, id) })
  const ids = Array.from(idPorCuil.values())
  if (ids.length === 0) return out
  const { data } = await client.from('usuarios').select('id, apellido, nombre').in('id', ids)
  const nombrePorId = new Map<string, string>()
  for (const u of (data ?? []) as any[]) nombrePorId.set(String(u.id), [u.apellido, u.nombre].filter(Boolean).join(', '))
  idPorCuil.forEach((id, c) => { const n = nombrePorId.get(id); if (n) out.set(c, n) })
  return out
}

/**
 * Orquesta la detección (sólo lectura): lee lo enviado y recomputa lo actual, y
 * devuelve el diff. No escribe nada. Pensada para el banner de un período ya
 * exportado/liquidado. Lo que ya volvió en el resultado vigente de Visual no se
 * cuenta como pendiente (yaEnVisual dice cuántos se descartaron por eso).
 */
export async function detectarCambiosPosteriores(
  client: any,
  periodo: { id: string; mes: string },
): Promise<DiffCambios & { yaEnVisual: number; error: string | null }> {
  const vacio: DiffCambios & { yaEnVisual: number; error: string | null } = { hayCambios: false, cantidad: 0, personas: 0, detalle: [], yaEnVisual: 0, error: null }
  const envR = await client.from('liquidacion_enviado_visual')
    .select('cuil, codigo, cantidad, importe').eq('periodo_id', periodo.id)
  if (envR.error) return { ...vacio, error: envR.error.message }
  const enviado: LineaComparable[] = ((envR.data ?? []) as any[]).map(x => ({
    cuil: String(x.cuil ?? ''), codigo: String(x.codigo), cantidad: x.cantidad, importe: x.importe,
  }))

  const { lineasVisualEnVivo } = await import('@/lib/visual-generar')
  const vivo = await lineasVisualEnVivo(client, periodo)
  if (vivo.error) return { ...vacio, error: vivo.error }
  const actual: LineaComparable[] = vivo.lineas.map(l => ({ cuil: l.cuil, codigo: l.codigo, cantidad: l.cantidad, importe: l.importe }))

  const pendientes = descartarYaEnVisual(compararEnviadoVsActual(enviado, actual), actual, await cargarResultadoVigente(client, periodo.id))
  const nombres = await nombresPorCuil(client, pendientes.detalle.map(d => d.cuil))
  const detalle = pendientes.detalle.map(d => ({ ...d, nombre: nombres.get(soloDig(d.cuil)) ?? null }))
  return { ...pendientes, detalle, error: null }
}

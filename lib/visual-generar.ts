// lib/visual-generar.ts
//
// LIQ2G — Orquestador del archivo Visual completo. Parte del PADRÓN DE
// LIQUIDACIÓN (liquidacion_persona: personas liquidables con o sin usuario),
// arma las líneas por política del concepto (haberes valor + 000 días editable +
// estructurales 0/0 + calculados individuales + expedientes → slots 111/993),
// corre la validación pre-export y escribe el .xls nativo. No calcula fórmulas
// legales: Visual las calcula con "Recalc. Todos".
//
// LIQ · PREVALIDACIÓN (ETAPA 1): la MISMA regla (construirLineasVisual) se corre
// ANTES de Consolidar, sobre el snapshot en vivo, para decir LISTO / FALTAN DATOS
// sin lógica divergente. Consolidar sólo se habilita si la prevalidación está OK.

import {
  construirLineasVisual, escribirLibroVisualXls, clasificarBloqueados,
  CODIGOS_SOBRE_BASICO, CODIGOS_REMUNERATIVO_OS,
  type ConceptoCfg, type PersonaPadron, type HaberLinea, type PermanenteLinea, type ExpedienteLinea,
  type ResultadoLineas, type Hallazgo, type FilaVisual,
} from '@/lib/visual-export'
import { cargarParametrosDelMes, jornadasPorUsuarioDelMes, prepararLiquidacionDelMes, type FilaConsolidada } from '@/lib/excel-trabajo-liquidacion'
import { PARAMETROS_PLANTILLA } from '@/lib/resumen-guardia'

function limitesMes(mes: string): { desde: string; hasta: string } {
  const [y, m] = mes.split('-').map(Number)
  const ultimo = new Date(y, m, 0).getDate()
  return { desde: `${mes}-01`, hasta: `${mes}-${String(ultimo).padStart(2, '0')}` }
}
const vigente = (desde: string | null, hasta: string | null, dDesde: string, dHasta: string) =>
  (!desde || String(desde) <= dHasta) && (!hasta || String(hasta) >= dDesde)

/** Fila de haber (código/cantidad/importe) keyed por usuario (empleado_id). */
export interface HaberRow {
  empleado_id: string; codigo: string; cantidad: number | null; importe: number | null
  /** Identidad de la planilla (columnas A/B/D): para incluir por CUIL a quien no está en el padrón. */
  cuil?: string | null; legajo_visual?: string | null; nombre?: string | null
}

/** Haberes de la planilla con la identidad de cada fila (fuente única para las 4 llamadas). */
export function haberesDeSnapshot(filas: FilaConsolidada[]): HaberRow[] {
  return filas.map(f => ({
    empleado_id: f.empleado_id, codigo: String(f.codigo), cantidad: f.cantidad, importe: f.importe,
    cuil: f.cuil, legajo_visual: f.legajo_visual, nombre: f.nombre,
  }))
}

/**
 * REGLA (JC 04/12/2026): cuenta el CUIL; nadie con haberes en la planilla queda
 * afuera de Visual por no estar en el padrón (liquidacion_persona). Antes, quien
 * entraba a trabajar y no tenía fila en el padrón se descartaba EN SILENCIO
 * (noviembre 2026: cuatro personas con turnos no se mandaron). Ahora, a cada
 * usuario con haberes y sin vínculo al padrón:
 *   - si su CUIL ya está en el padrón, se lo vincula a esa persona (cuenta el CUIL);
 *   - si no, entra con la identidad de la planilla (CUIL + legajo) y se avisa para
 *     darlo de alta en el padrón. Si le falta legajo o el CUIL es inválido, la
 *     validación de identidad lo FRENA con el motivo (no se lo saltea).
 * PURO: no escribe nada. Devuelve las personas agregadas y los avisos.
 */
export function completarPadronPorCuil(
  personas: any[],
  personaPorUsuario: Map<string, any>,
  haberRows: HaberRow[],
): { agregadas: any[]; avisos: Hallazgo[] } {
  const dig = (v: any) => String(v ?? '').replace(/\D/g, '')
  const personaPorCuil = new Map<string, any>()
  for (const p of personas) { const c = dig(p.cuil); if (c.length === 11 && !personaPorCuil.has(c)) personaPorCuil.set(c, p) }
  const agregadas: any[] = []
  const avisos: Hallazgo[] = []
  const vistos = new Set<string>()
  for (const r of haberRows) {
    const uid = r.empleado_id
    if (!uid || personaPorUsuario.has(uid) || vistos.has(uid)) continue
    vistos.add(uid)
    const cuil = dig(r.cuil)
    const nombre = String(r.nombre ?? '').trim() || uid
    const existente = cuil.length === 11 ? personaPorCuil.get(cuil) : undefined
    if (existente) {
      personaPorUsuario.set(uid, existente)
      avisos.push({ persona_id: existente.id, cuil, tipo: 'vinculado_por_cuil', detalle: `${nombre}: se tomó por CUIL la persona del padrón "${existente.nombre}" (el usuario no estaba vinculado).` })
      continue
    }
    const nueva = {
      id: `usuario:${uid}`, usuario_id: uid, cuil: cuil || (r.cuil ?? null), nombre,
      cod_interno: String(r.legajo_visual ?? '').trim() || null, estado_liquidable: 'activo', motivo: null,
    }
    agregadas.push(nueva)
    personaPorUsuario.set(uid, nueva)
    if (cuil.length === 11) personaPorCuil.set(cuil, nueva)
    avisos.push({ persona_id: nueva.id, cuil: cuil || null, tipo: 'fuera_del_padron', detalle: `${nombre}: tiene horas en la planilla y no estaba en el padrón de Visual; se incluye por CUIL. Darlo de alta en el padrón.` })
  }
  return { agregadas, avisos }
}

export interface GenerarVisualResultado { bytes: Uint8Array | null; resultado: ResultadoLineas | null; error: string | null }

/**
 * Carga los insumos del padrón (personas, catálogo, permanentes, expedientes,
 * 000 días) y corre `construirLineasVisual` con los HABERES provistos. Es la
 * fuente ÚNICA de la regla: la usan tanto la generación del .xls como la
 * prevalidación (con haberes del snapshot en vivo). Sin lógica duplicada.
 */
async function cargarYConstruirVisual(
  client: any,
  periodo: { id: string; mes: string },
  haberRows: HaberRow[],
  jornadasInject?: Map<string, number>,
): Promise<{ resultado: ResultadoLineas | null; personas: number; error: string | null }> {
  const { desde, hasta } = limitesMes(periodo.mes)
  const [personasR, catR, permR, expR, diasR] = await Promise.all([
    client.from('liquidacion_persona').select('id, usuario_id, cuil, nombre, cod_interno, estado_liquidable, motivo').in('estado_liquidable', ['activo', 'excluido']),
    client.from('liquidacion_concepto_catalogo').select('codigo_visual, politica, entrada, categoria'),
    client.from('liquidacion_concepto_permanente').select('empleado_id, persona_id, importe, activo, vigencia_desde, vigencia_hasta, concepto:concepto_id(codigo_visual)').eq('activo', true),
    client.from('liquidacion_expediente').select('persona_id, referencia, importe, slot_preferido, estado, vigencia_desde, vigencia_hasta').eq('estado', 'activo'),
    client.from('liquidacion_dias').select('persona_id, dias, origen').eq('periodo_id', periodo.id),
  ])
  const err = personasR.error || catR.error || permR.error || expR.error || diasR.error
  if (err) return { resultado: null, personas: 0, error: err.message || String(err) }

  const personas = (personasR.data ?? []) as any[]
  if (personas.length === 0) return { resultado: null, personas: 0, error: 'No hay personas liquidables (padrón vacío).' }

  const personaPorUsuario = new Map<string, any>()
  for (const p of personas) if (p.usuario_id) personaPorUsuario.set(p.usuario_id, p)
  // Cuenta el CUIL: quien tiene haberes y no está en el padrón entra igual (ver completarPadronPorCuil).
  const { agregadas, avisos: avisosPadron } = completarPadronPorCuil(personas, personaPorUsuario, haberRows)
  personas.push(...agregadas)

  // Mensualizado por usuario (regla 000, caso D): supervisor/jefe/dir.operativa/
  // administración/gerencia. Operativo (vigilador) o persona sin usuario = false.
  const MENSUALIZADOS = ['supervisor', 'jefe_supervisores', 'direccion_operativa', 'administracion', 'gerencia']
  const mensualizadoPorUsuario = new Map<string, boolean>()
  const usuarioIds = personas.map(p => p.usuario_id).filter(Boolean)
  if (usuarioIds.length > 0) {
    const { data: us } = await client.from('usuarios').select('id, puesto_organizacional').in('id', usuarioIds)
    for (const u of (us ?? []) as any[]) {
      mensualizadoPorUsuario.set(String(u.id), MENSUALIZADOS.includes(String(u.puesto_organizacional ?? '')))
    }
  }

  const padron: PersonaPadron[] = personas.map(p => ({
    persona_id: p.id, cod_interno: p.cod_interno ?? null, cuil: p.cuil ?? null,
    nombre: p.nombre ?? '', esPrueba: false, tieneUsuario: Boolean(p.usuario_id),
    excluido: p.estado_liquidable === 'excluido', motivoExcluido: p.motivo ?? null,
    mensualizado: p.usuario_id ? (mensualizadoPorUsuario.get(String(p.usuario_id)) ?? false) : false,
  }))

  const catalogo = new Map<string, ConceptoCfg>(); const lineaCero: string[] = []
  for (const c of (catR.data ?? []) as any[]) {
    if (!c.codigo_visual) continue
    catalogo.set(String(c.codigo_visual), { politica: c.politica, entrada: c.entrada, categoria: c.categoria })
    if (c.politica === 'linea_cero') lineaCero.push(String(c.codigo_visual))
  }

  // Haberes (usuario-keyed) → por persona.
  const haberes = new Map<string, HaberLinea[]>()
  for (const r of haberRows) {
    const persona = personaPorUsuario.get(r.empleado_id); if (!persona) continue
    const arr = haberes.get(persona.id) ?? []
    arr.push({ codigo: String(r.codigo), cantidad: r.cantidad == null ? null : Number(r.cantidad), importe: r.importe == null ? null : Number(r.importe) })
    haberes.set(persona.id, arr)
  }

  const permanentes = new Map<string, PermanenteLinea[]>()
  for (const p of (permR.data ?? []) as any[]) {
    if (!vigente(p.vigencia_desde, p.vigencia_hasta, desde, hasta)) continue
    const codigo = p.concepto?.codigo_visual; if (!codigo) continue
    const personaId = p.persona_id ?? personaPorUsuario.get(p.empleado_id)?.id; if (!personaId) continue
    const arr = permanentes.get(personaId) ?? []
    arr.push({ codigo: String(codigo), importe: p.importe == null ? null : Number(p.importe) })
    permanentes.set(personaId, arr)
  }

  const expedientes = new Map<string, ExpedienteLinea[]>()
  for (const e of (expR.data ?? []) as any[]) {
    if (!vigente(e.vigencia_desde, e.vigencia_hasta, desde, hasta)) continue
    const arr = expedientes.get(e.persona_id) ?? []
    arr.push({ referencia: e.referencia ?? null, importe: e.importe == null ? null : Number(e.importe), slot_preferido: (e.slot_preferido ?? null) as any })
    expedientes.set(e.persona_id, arr)
  }

  // 000 DÍAS por persona. Prioridad: override MANUAL > jornadas reales de la
  // planilla (operativos) > null = PENDIENTE (no se inventa).
  // Preparación única: si el que exporta ya calculó las jornadas desde el mismo
  // resumen, se INYECTAN (no se relee operativo entre snapshot y Visual).
  const jornadasPorUsuario = jornadasInject
    ?? (await jornadasPorUsuarioDelMes(client, { id: periodo.id, mes: periodo.mes })).jornadas
  const manual = new Map<string, number | null>()
  for (const d of (diasR.data ?? []) as any[]) {
    if (d.origen === 'manual' && d.dias != null) manual.set(d.persona_id, Number(d.dias))
  }
  const dias = new Map<string, number | null>()
  for (const p of personas) {
    if (manual.has(p.id)) { dias.set(p.id, manual.get(p.id)!); continue }
    const j = p.usuario_id ? (jornadasPorUsuario.get(p.usuario_id) ?? 0) : 0
    dias.set(p.id, j > 0 ? j : null)
  }

  // Básico de ESTA liquidación: decide el 050/133 ANTES de exportar. Si el
  // remunerativo previsto de los conceptos a exportar supera este Básico, Visual
  // calcularía la diferencia de O.S. en negativo, así que el 133 se omite por
  // completo (no se manda en cero). La comparación es por IMPORTES (ver
  // construirLineasVisual), no usa horas ni el imponible de un resultado importado.
  // Es el Básico DEL MES (el que Juan dejó en B1 del Excel de trabajo), no un fijo.
  const basicoLiquidacion = (await cargarParametrosDelMes(client, periodo.mes)).basico

  const resultado = construirLineasVisual({ padron, catalogo, haberes, dias, permanentes, expedientes, lineaCero, basicoLiquidacion })
  resultado.advertencias.push(...avisosPadron)
  return { resultado, personas: personas.length, error: null }
}

export interface ExportarVisualResultado {
  bytes: Uint8Array | null
  resultado: ResultadoLineas | null
  consolidada: FilaConsolidada[]   // snapshot para congelar liquidacion_consolidada
  enviado: { cuil: string; cod_interno: string; codigo: string; cantidad: number | null; importe: number | null }[]
  bloqueado: boolean               // hay críticos/bloqueados: NO escribir DB
  error: string | null
}

/**
 * Prepara el archivo Visual desde UNA sola preparación (prepararLiquidacionDelMes)
 * y devuelve TODO lo necesario para exportar SIN tocar la DB:
 *   - bytes del .xls (generados EN MEMORIA: si esto falla, cero escrituras);
 *   - snapshot consolidado (los MISMOS datos que alimentan el .xls);
 *   - líneas 'enviado' para registrar.
 * La prevalidación autoritativa vive acá: si hay críticos o bloqueados (identidad
 * faltante, 000 requerido, expedientes/conceptos bloqueantes), marca `bloqueado`
 * y NO genera bytes → el llamador aborta sin escribir nada.
 * No se relee operativo entre el snapshot y el .xls: `jornadas` viene de la misma
 * preparación (se inyecta a cargarYConstruirVisual).
 */
export async function exportarVisualCompleto(
  client: any,
  periodo: { id: string; mes: string },
): Promise<ExportarVisualResultado> {
  const vacio = {
    bytes: null, resultado: null,
    consolidada: [] as FilaConsolidada[],
    enviado: [] as ExportarVisualResultado['enviado'],
    bloqueado: false,
  }
  const prep = await prepararLiquidacionDelMes(client, periodo)
  if (prep.error || !prep.plantilla) return { ...vacio, error: prep.error || 'sin preparación' }

  const haberRows: HaberRow[] = haberesDeSnapshot(prep.snapshotFilas)
  const { resultado, error } = await cargarYConstruirVisual(client, periodo, haberRows, prep.jornadas)
  if (error || !resultado) return { ...vacio, error: error || 'sin resultado' }

  // Prevalidación autoritativa: críticos O bloqueados abortan la exportación.
  if (resultado.criticos.length > 0 || resultado.bloqueados.length > 0) {
    return { ...vacio, resultado, bloqueado: true, error: null }
  }
  if (resultado.lineas.length === 0) {
    return { ...vacio, resultado, error: 'No hay líneas exportables (revisá pendientes: 000, COD_INTERNO, expedientes).' }
  }

  // Bytes EN MEMORIA antes de cualquier escritura: si tira error, no se persiste nada.
  const bytes = await escribirLibroVisualXls(resultado.lineas)
  const enviado = resultado.lineas.map(l => ({
    cuil: String(l.cuil ?? ''), cod_interno: String(l.legajo ?? ''), codigo: String(l.codigo),
    cantidad: l.cantidad ?? null, importe: l.importe ?? null,
  }))
  return { bytes, resultado, consolidada: prep.snapshotFilas, enviado, bloqueado: false, error: null }
}

export interface ExportarEmpleadoResultado {
  bytes: Uint8Array | null
  lineas: FilaVisual[]      // líneas de ese empleado (preview + control)
  nombre: string | null
  bloqueado: boolean        // la persona quedó bloqueada (identidad / >2 expedientes)
  error: string | null
}

/**
 * Exporta el .xls de Visual de UN SOLO empleado (editor por empleado, JC 04/11).
 * Corre la MISMA preparación y la MISMA regla que el archivo completo
 * (prepararLiquidacionDelMes + construirLineasVisual), EN VIVO: toma los
 * expedientes/conceptos/000 actuales, así refleja una corrección recién hecha
 * (p.ej. dar de baja un embargo). Se queda sólo con las líneas de ese CUIL /
 * COD_INTERNO. NO persiste nada (no toca consolidada ni enviado): es una
 * re-descarga puntual para controlar y reimportar a Visual una corrección
 * individual. Para el archivo del mes completo se sigue usando exportarVisualCompleto.
 */
export async function exportarVisualDeEmpleado(
  client: any,
  periodo: { id: string; mes: string },
  filtro: { cuil?: string | null; codInterno?: string | null },
): Promise<ExportarEmpleadoResultado> {
  const vacio = { bytes: null as Uint8Array | null, lineas: [] as FilaVisual[], nombre: null as string | null, bloqueado: false }
  const soloDig = (v: any) => String(v ?? '').replace(/\D/g, '')
  const cuilF = soloDig(filtro.cuil)
  const codF = String(filtro.codInterno ?? '').trim()
  if (!cuilF && !codF) return { ...vacio, error: 'Falta identificar al empleado (CUIL o COD_INTERNO).' }

  const prep = await prepararLiquidacionDelMes(client, periodo)
  if (prep.error || !prep.plantilla) return { ...vacio, error: prep.error || 'sin preparación' }
  const haberRows: HaberRow[] = haberesDeSnapshot(prep.snapshotFilas)
  const { resultado, error } = await cargarYConstruirVisual(client, periodo, haberRows, prep.jornadas)
  if (error || !resultado) return { ...vacio, error: error || 'sin resultado' }
  // Críticos = configuración del catálogo mal: el archivo saldría mal para
  // CUALQUIERA, así que también se aborta la exportación individual.
  if (resultado.criticos.length > 0) {
    return { ...vacio, bloqueado: true, error: `Hay ${resultado.criticos.length} error(es) crítico(s) de configuración del catálogo; resolvelos antes de exportar.` }
  }
  const lineas = resultado.lineas.filter(l =>
    (cuilF ? soloDig(l.cuil) === cuilF : true) &&
    (codF ? String(l.legajo).trim() === codF : true),
  )
  if (lineas.length === 0) {
    // ¿La persona quedó bloqueada por su cuenta (identidad faltante / >2 exp)?
    // Devolver esa causa en lugar de un genérico.
    const blo = resultado.bloqueados.find(b => cuilF && soloDig(b.cuil) === cuilF)
    return { ...vacio, bloqueado: Boolean(blo), error: blo ? blo.detalle : 'Ese empleado no tiene líneas exportables en el período (revisá 000 / conceptos / expedientes / vigencia).' }
  }
  const nombre = lineas.find(l => l.nombre)?.nombre ?? null
  const bytes = await escribirLibroVisualXls(lineas)
  return { bytes, lineas, nombre, bloqueado: false, error: null }
}

/**
 * Reconstruye el .xls Visual EXCLUSIVAMENTE desde `liquidacion_enviado_visual`
 * (lo registrado como enviado). NO relee turnos/planillas/novedades ni recalcula
 * 000: representa exactamente las líneas enviadas. La columna G (nombre, sólo
 * referencia, no liquidable) no se persiste en enviado_visual y queda vacía; los
 * campos obligatorios (COD_INTERNO, CUIL, código, cantidad, importe) son idénticos
 * a los enviados. Uso: re-descarga del archivo Visual en período ya exportado.
 */
export async function regenerarVisualDesdeEnviado(
  client: any,
  periodoId: string,
): Promise<{ bytes: Uint8Array | null; lineas: number; error: string | null }> {
  const r = await client.from('liquidacion_enviado_visual')
    .select('cod_interno, cuil, codigo, cantidad, importe').eq('periodo_id', periodoId)
  if (r.error) return { bytes: null, lineas: 0, error: r.error.message }
  // Depuración del 050/133 con la MISMA regla que la exportación (JC 06/10): se
  // omiten donde el REMUNERATIVO (sólo las horas, 001) supera el Básico. El enviado
  // histórico puede traer el 133 para todos; acá se re-aplica la regla para que la
  // re-descarga también salga depurada.
  const soloDig = (v: any) => String(v ?? '').replace(/\D/g, '')
  const remunerativoPorCuil = new Map<string, number>()
  for (const x of (r.data ?? []) as any[]) {
    if (!CODIGOS_REMUNERATIVO_OS.has(String(x.codigo))) continue   // sólo horas (001)
    const c = soloDig(x.cuil)
    remunerativoPorCuil.set(c, (remunerativoPorCuil.get(c) ?? 0) + Number(x.importe ?? 0))
  }
  // Básico del mes del período (el guardado desde el Excel de trabajo).
  const { data: perRows } = await client.from('liquidacion_periodo').select('mes').eq('id', periodoId).limit(1)
  const per = ((perRows ?? []) as any[])[0]
  const basicoLiquidacion = per?.mes ? (await cargarParametrosDelMes(client, String(per.mes))).basico : PARAMETROS_PLANTILLA.basico
  const filas = ((r.data ?? []) as any[])
    .filter(x => !(CODIGOS_SOBRE_BASICO.has(String(x.codigo)) && (remunerativoPorCuil.get(soloDig(x.cuil)) ?? 0) > basicoLiquidacion))
    .map(x => ({
      legajo: String(x.cod_interno ?? ''), cuil: String(x.cuil ?? ''), codigo: String(x.codigo),
      cantidad: x.cantidad == null ? null : Number(x.cantidad),
      importe: x.importe == null ? null : Number(x.importe),
      nombre: '',
    }))
  if (filas.length === 0) return { bytes: null, lineas: 0, error: 'No hay líneas registradas como enviadas a Visual.' }
  const bytes = await escribirLibroVisualXls(filas)
  return { bytes, lineas: filas.length, error: null }
}

/**
 * Líneas Visual que se enviarían HOY (estado operativo actual), en forma
 * comparable (cuil/cod_interno/codigo/cantidad/importe). Usa la misma
 * preparación única. Sólo lectura; sirve para detectar cambios posteriores a la
 * exportación (comparar contra liquidacion_enviado_visual). Devuelve las líneas
 * aunque haya bloqueados: un bloqueo nuevo TAMBIÉN es un cambio posterior.
 */
export async function lineasVisualEnVivo(
  client: any,
  periodo: { id: string; mes: string },
): Promise<{ lineas: { cuil: string; cod_interno: string; codigo: string; cantidad: number | null; importe: number | null }[]; error: string | null }> {
  const prep = await prepararLiquidacionDelMes(client, periodo)
  if (prep.error || !prep.plantilla) return { lineas: [], error: prep.error || 'sin preparación' }
  const haberRows: HaberRow[] = haberesDeSnapshot(prep.snapshotFilas)
  const { resultado, error } = await cargarYConstruirVisual(client, periodo, haberRows, prep.jornadas)
  if (error || !resultado) return { lineas: [], error: error || 'sin resultado' }
  const lineas = resultado.lineas.map(l => ({
    cuil: String(l.cuil ?? ''), cod_interno: String(l.legajo ?? ''), codigo: String(l.codigo),
    cantidad: l.cantidad ?? null, importe: l.importe ?? null,
  }))
  return { lineas, error: null }
}

// ── EXPORTAR SÓLO LOS CAMBIOS (delta a Visual) ───────────────────────────────
export interface ExportarCambiosResultado {
  bytes: Uint8Array | null
  lineasCambio: number                         // líneas incluidas (agregadas + modificadas)
  personas: number                             // CUIL afectados por esas líneas
  quitados: { cuil: string; codigo: string }[] // enviados que hoy ya NO corresponden
  error: string | null
}

/**
 * Archivo .xls de Visual con SÓLO los conceptos que cambiaron respecto de lo ya
 * enviado (liquidacion_enviado_visual): las líneas AGREGADAS y MODIFICADAS, con
 * su valor ACTUAL (recomputado en vivo con la misma preparación única que la
 * exportación completa). Sirve para no reimportar todo el mes cuando sólo cambió
 * un concepto para unas pocas personas (p.ej. un feriado agregado, código 006, o
 * una corrección de horas). Como Visual importa POR (legajo, concepto) y
 * "Recalc. Todos" recalcula los derivados, alcanza con mandar esas líneas.
 *
 * READ-ONLY: igual que el banner de cambios y la re-descarga, NO reabre, NO
 * reconsolida, NO toca liquidacion_enviado_visual. Sólo genera el archivo.
 *
 * Los conceptos QUITADOS (estaban enviados y hoy ya no corresponden) NO se
 * incluyen: no se pueden quitar por importación (mandarlos en 0 rompería la regla
 * del 133, que se OMITE y no se manda en cero). Se devuelven aparte para avisar
 * que se revisen a mano en Visual.
 */
/** Línea Visual en vivo (lo que se enviaría hoy), forma de lineasVisualEnVivo. */
export interface LineaVivoVisual { cuil: string; cod_interno: string; codigo: string; cantidad: number | null; importe: number | null }

/**
 * Selección PURA del delta: dadas las líneas ENVIADAS y las que se enviarían HOY,
 * devuelve las filas Visual a reimportar (sólo las AGREGADAS o MODIFICADAS, con su
 * valor ACTUAL) y los conceptos QUITADOS (para avisar; no se exportan). Determinística
 * y sin IO, para testear sin mocks. La clave es (CUIL dígitos, código) en ambos
 * lados, así el pareo no depende del formato del CUIL.
 */
export function seleccionarLineasCambio(
  enviado: { cuil: string; codigo: string; cantidad: number | null; importe: number | null }[],
  vivo: LineaVivoVisual[],
  compararFn: (e: typeof enviado, a: { cuil: string; codigo: string; cantidad: number | null; importe: number | null }[]) => { hayCambios: boolean; detalle: { cuil: string; codigo: string; tipo: 'agregado' | 'quitado' | 'modificado' }[] },
): { filas: FilaVisual[]; quitados: { cuil: string; codigo: string }[] } {
  const soloDig = (v: any) => String(v ?? '').replace(/\D/g, '')
  const clave = (cuil: any, codigo: any) => `${soloDig(cuil)}|${String(codigo ?? '').trim()}`
  const diff = compararFn(enviado, vivo.map(l => ({ cuil: l.cuil, codigo: l.codigo, cantidad: l.cantidad, importe: l.importe })))
  const aExportar = new Set<string>()
  const quitados: { cuil: string; codigo: string }[] = []
  for (const d of diff.detalle) {
    if (d.tipo === 'quitado') { if (!quitados.some(q => clave(q.cuil, q.codigo) === clave(d.cuil, d.codigo))) quitados.push({ cuil: d.cuil, codigo: d.codigo }) }
    else aExportar.add(clave(d.cuil, d.codigo))
  }
  const filas: FilaVisual[] = vivo
    .filter(l => aExportar.has(clave(l.cuil, l.codigo)))
    .map(l => ({ legajo: String(l.cod_interno ?? ''), cuil: String(l.cuil ?? ''), codigo: String(l.codigo), cantidad: l.cantidad ?? null, importe: l.importe ?? null, nombre: '' }))
  return { filas, quitados }
}

export async function exportarCambiosVisual(
  client: any,
  periodo: { id: string; mes: string },
): Promise<ExportarCambiosResultado> {
  const vacio: ExportarCambiosResultado = { bytes: null, lineasCambio: 0, personas: 0, quitados: [], error: null }
  const soloDig = (v: any) => String(v ?? '').replace(/\D/g, '')

  const envR = await client.from('liquidacion_enviado_visual')
    .select('cuil, codigo, cantidad, importe').eq('periodo_id', periodo.id)
  if (envR.error) return { ...vacio, error: envR.error.message }
  const enviado = ((envR.data ?? []) as any[]).map(x => ({
    cuil: String(x.cuil ?? ''), codigo: String(x.codigo),
    cantidad: x.cantidad == null ? null : Number(x.cantidad),
    importe: x.importe == null ? null : Number(x.importe),
  }))

  const vivo = await lineasVisualEnVivo(client, periodo)
  if (vivo.error) return { ...vacio, error: vivo.error }

  const { compararEnviadoVsActual, descartarYaEnVisual, cargarResultadoVigente } = await import('@/lib/liquidacion-cambios')
  // Lo que ya volvió en el resultado vigente de Visual (p.ej. un archivo de cambios
  // anterior ya importado) no se vuelve a mandar.
  const resultadoVisual = await cargarResultadoVigente(client, periodo.id)
  const comparar = (e: typeof enviado, a: typeof enviado) => descartarYaEnVisual(compararEnviadoVsActual(e, a), a, resultadoVisual)
  const { filas, quitados } = seleccionarLineasCambio(enviado, vivo.lineas, comparar as any)

  if (filas.length === 0) return { ...vacio, quitados, error: null }
  const personas = new Set(filas.map(f => soloDig(f.cuil))).size
  const bytes = await escribirLibroVisualXls(filas)
  return { bytes, lineasCambio: filas.length, personas, quitados, error: null }
}

// ── PREVALIDACIÓN (ETAPA 1) ──────────────────────────────────────────────────
export interface Prevalidacion {
  listo: boolean                 // sin críticos y sin bloqueados por persona
  totalPersonas: number
  exportan: number               // personas que exportarían OK
  criticos: Hallazgo[]           // estructurales: impiden generar el archivo
  identidadFaltante: Hallazgo[]  // CUIL / COD_INTERNO faltante (no está en Visual)
  diasRequerido: Hallazgo[]      // 000 pendiente (cargar; manual si es mensualizado)
  otros: Hallazgo[]              // p.ej. >2 expedientes
  advertencias: Hallazgo[]
  error: string | null
}

/**
 * Prevalida un período con la MISMA regla y la MISMA preparación única que después
 * usa la exportación (prepararLiquidacionDelMes → construirLineasVisual), sobre el
 * estado EN VIVO. Devuelve LISTO o el detalle de FALTANTES por causa/persona.
 * Es un PREVIEW: la exportación vuelve a correr esta validación de forma
 * autoritativa antes de escribir nada (no confía en que el usuario prevalidó).
 */
export async function prevalidarVisual(
  client: any,
  periodo: { id: string; mes: string },
): Promise<Prevalidacion> {
  const vacio: Prevalidacion = { listo: false, totalPersonas: 0, exportan: 0, criticos: [], identidadFaltante: [], diasRequerido: [], otros: [], advertencias: [], error: null }
  // Preparación única en vivo: haberes = snapshot que la exportación congelaría,
  // jornadas del mismo resumen (sin releer operativo).
  const prep = await prepararLiquidacionDelMes(client, periodo)
  if (prep.error) return { ...vacio, error: prep.error }
  const haberRows: HaberRow[] = haberesDeSnapshot(prep.snapshotFilas)

  const { resultado, personas, error } = await cargarYConstruirVisual(client, periodo, haberRows, prep.jornadas)
  if (error || !resultado) return { ...vacio, error: error || 'sin resultado' }

  const b = clasificarBloqueados(resultado.bloqueados)
  const exportan = resultado.padron.filter(x => x.estado === 'exporta').length
  // 000 ya NO bloquea (regla JC 05/10). `listo` sólo mira críticos e identidad/
  // expedientes. Los mensualizados sin 000 son PENDIENTES informativos (D), no
  // frenan el archivo: se listan en diasRequerido desde las advertencias.
  const diasRequerido = resultado.advertencias.filter(a => a.tipo === 'dias_pendiente_mensualizado')
  const listo = resultado.criticos.length === 0 && resultado.bloqueados.length === 0
  return {
    listo, totalPersonas: personas, exportan,
    criticos: resultado.criticos,
    identidadFaltante: b.identidadFaltante,
    diasRequerido,
    otros: b.otros,
    advertencias: resultado.advertencias.filter(a => a.tipo !== 'dias_pendiente_mensualizado'),
    error: null,
  }
}

import { supabase } from '@/lib/supabase'
import {
  REINTENTOS_IDEMPOTENTES,
  TIMEOUT_RPC_MS,
  TIMEOUT_SUBIDA_MS,
  esFallaDeRed,
  registrarErrorRed,
  reintentar,
  senalConTimeout,
  sha256Hex,
  type PasoRondaRed,
} from '@/lib/red-resiliente'
import { leerFotoPendiente } from '@/lib/pendientes-camara'
import {
  encolarEvidencia,
  entradaEnCola,
  procesarColaEvidencias,
  quitarDeCola,
  type EntradaColaEvidencia,
  type ResultadoSincronizacion,
} from '@/lib/rondas-cola-evidencias'
import type { CausaPausa } from '@/lib/rondas-causas'
import type { ModoQr } from '@/lib/rondas-qr'
import type { MotivoIntervencion, ResultadoIntervencion } from '@/lib/alertas-ronda-intervencion'

export const RONDA_INTERVALO_MINIMO = 15
export const RONDA_INTERVALO_MAXIMO = 10080

export type OrigenPosicion = 'gps' | 'manual' | null

/**
 * Exigencia de foto por punto. Reemplaza al booleano `foto_requerida`, que
 * sobrevive como columna derivada por compatibilidad.
 *
 *   obligatoria   sin foto no se registra el punto.
 *   opcional      se puede registrar sin foto; si la saca, se guarda igual.
 *   solo_novedad  se puede registrar sin foto, salvo que el vigilador declare
 *                 una novedad: ahí la foto pasa a ser obligatoria.
 */
export type PoliticaFoto = 'obligatoria' | 'opcional' | 'solo_novedad'

export const POLITICAS_FOTO: readonly PoliticaFoto[] =
  ['obligatoria', 'opcional', 'solo_novedad'] as const

export function etiquetaPoliticaFoto(politica: PoliticaFoto): string {
  switch (politica) {
    case 'obligatoria':  return 'Foto obligatoria'
    case 'opcional':     return 'Foto opcional'
    case 'solo_novedad': return 'Foto sólo si hay novedad'
  }
}

export function ayudaPoliticaFoto(politica: PoliticaFoto): string {
  switch (politica) {
    case 'obligatoria':  return 'El vigilador no puede avanzar sin sacar la foto.'
    case 'opcional':     return 'Puede avanzar sin foto. Si la saca, queda registrada igual.'
    case 'solo_novedad': return 'Puede avanzar sin foto, salvo que marque que hay una novedad.'
  }
}

/** Única regla de "la foto bloquea". El servidor aplica exactamente la misma. */
export function fotoEsObligatoria(politica: PoliticaFoto, hayNovedad: boolean): boolean {
  return politica === 'obligatoria' || (politica === 'solo_novedad' && hayNovedad)
}

// ── Control por reincidencia GPS (20261205130000) ─────────────────────────────
// Tras N registros GPS seguidos fuera del radio en el mismo punto (umbral del
// servidor, 2 por defecto), la siguiente visita nace con `foto_control_gps =
// true` en su snapshot. Es un PEDIDO, no un bloqueo: el GPS del celular falla
// (JC, 20/10/2026) y la ronda nunca se traba por esto. Si el punto se registra
// sin foto, el pedido sigue para la próxima visita. El contador y la decisión
// viven en el servidor; el cliente sólo muestra el pedido que el snapshot trae.
// No es una política del punto ni la modifica.

export const MENSAJE_FOTO_CONTROL_GPS =
  'Se pide una foto de control: este punto se registró fuera del radio en las últimas visitas. Si no podés sacarla, registrá el punto igual.'

/**
 * ¿Se le pide al vigilador la foto de control en esta visita? Un QR ya
 * verificado prueba la presencia y cierra el ciclo: ahí no se pide.
 * Nunca bloquea: la exigencia que bloquea sigue siendo sólo `fotoEsObligatoria`.
 */
export function fotoControlPedidaEnVisita(fotoControlGps: boolean, qrVerificado: boolean): boolean {
  return fotoControlGps && !qrVerificado
}

export interface RondaBase {
  id: string
  objetivo_id: string
  puesto_id: string
  nombre: string
  descripcion: string | null
  intervalo_minutos: number
  hora_inicio: string | null
  activo: boolean
  version: number
  creado_por: string | null
  actualizado_por: string | null
  created_at: string
  updated_at: string
}

export interface RondaBaseResumen extends RondaBase {
  cantidad_puntos: number
}

export interface RondaPunto {
  id: string
  ronda_base_id: string
  nombre: string
  descripcion: string | null
  orden: number
  /** Derivada de `politica_foto` por trigger. Leer, no escribir. */
  foto_requerida: boolean
  politica_foto: PoliticaFoto
  gps_requerido: boolean
  latitud: number | null
  longitud: number | null
  precision_metros: number | null
  radio_metros: number | null
  origen_posicion: OrigenPosicion
  posicion_capturada_at: string | null
  /** Validación física por QR del punto. Ver lib/rondas-qr.ts. */
  qr_modo: ModoQr
  activo: boolean
  created_at: string
  updated_at: string
}

export interface NuevaRondaBase {
  objetivo_id: string
  puesto_id: string
  nombre: string
  descripcion?: string | null
  intervalo_minutos: number
  hora_inicio?: string | null
  activo?: boolean
}

export interface ActualizarRondaBase {
  nombre?: string
  descripcion?: string | null
  intervalo_minutos?: number
  hora_inicio?: string | null
  activo?: boolean
}

export interface PuestoRonda {
  id: string
  objetivo_id: string
  nombre: string
  activo: boolean
  orden: number | null
}

export type MotivoAccesoRondas =
  | 'administrador'
  | 'supervisor_en_zona'
  | 'objetivo_sin_zona'
  | 'fuera_de_zona'
  | 'sin_permiso'

export interface AccesoRondasObjetivo {
  puede_administrar: boolean
  motivo: MotivoAccesoRondas
  cantidad_rondas: number | null
}

export interface NuevoRondaPunto {
  nombre: string
  descripcion?: string | null
  politica_foto: PoliticaFoto
  /** Compatibilidad: si se omite, el servidor lo deriva de `politica_foto`. */
  foto_requerida?: boolean
  gps_requerido: boolean
  latitud?: number | null
  longitud?: number | null
  precision_metros?: number | null
  radio_metros?: number | null
  origen_posicion?: OrigenPosicion
  /** Fecha/hora real de captura de la posición (ISO). null si no hay posición. */
  posicion_capturada_at?: string | null
  /**
   * Sólo para actualizarPunto (grant de UPDATE por columna): el alta siempre
   * nace con QR desactivado y la activación es una decisión posterior.
   */
  qr_modo?: ModoQr
  activo?: boolean
}

export type ActualizarRondaPunto = Partial<NuevoRondaPunto>

/** Distancia mínima permitida entre dos puntos activos de una misma ronda (m). */
export const RONDA_PUNTO_DISTANCIA_MINIMA = 3

/** Haversine en metros (misma fórmula que rondas_distancia_metros en el server). */
export function distanciaMetros(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000
  const r = Math.PI / 180
  const dLat = (lat2 - lat1) * r
  const dLng = (lng2 - lng1) * r
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

/** Devuelve el punto activo cuya posición está a < RONDA_PUNTO_DISTANCIA_MINIMA, o null. */
export function puntoDuplicadoCercano(
  latitud: number,
  longitud: number,
  puntos: RondaPunto[],
  exceptoId?: string,
): RondaPunto | null {
  for (const p of puntos) {
    if (!p.activo || p.id === exceptoId) continue
    if (p.latitud === null || p.longitud === null) continue
    if (distanciaMetros(latitud, longitud, p.latitud, p.longitud) < RONDA_PUNTO_DISTANCIA_MINIMA) {
      return p
    }
  }
  return null
}

export const MENSAJE_RONDA_PUNTO_DUPLICADO =
  'Esta ubicación coincide con otro punto de la ronda. Debés trasladarte hasta el nuevo punto y volver a obtener el GPS.'

export type ResultadoRondas<T> =
  | { data: T; error: null }
  | { data: null; error: string }

interface ErrorSupabase {
  message?: string
  code?: string
  details?: string
  hint?: string
}

const COLS_RONDA_BASE =
  'id, objetivo_id, puesto_id, nombre, descripcion, intervalo_minutos, hora_inicio, activo, version, creado_por, actualizado_por, created_at, updated_at'
const COLS_RONDA_PUNTO =
  'id, ronda_base_id, nombre, descripcion, orden, foto_requerida, politica_foto, gps_requerido, latitud, longitud, precision_metros, radio_metros, origen_posicion, posicion_capturada_at, qr_modo, activo, created_at, updated_at'
const MENSAJE_CONFIGURACION_GPS_INCOMPLETA =
  'Si el GPS es obligatorio, marcá el punto en el mapa y definí un radio válido.'

function validarConfiguracionGpsObligatoria(
  datos: Partial<Pick<NuevoRondaPunto, 'gps_requerido' | 'latitud' | 'longitud' | 'radio_metros'>>,
): string | null {
  if (!datos.gps_requerido) return null

  const tieneValor = (valor: unknown): boolean =>
    valor !== null && valor !== undefined && valor !== ''
  const radioValido =
    typeof datos.radio_metros === 'number' &&
    Number.isFinite(datos.radio_metros) &&
    datos.radio_metros > 0

  return tieneValor(datos.latitud) && tieneValor(datos.longitud) && radioValido
    ? null
    : MENSAJE_CONFIGURACION_GPS_INCOMPLETA
}

function mensajeError(error: ErrorSupabase | null, fallback: string): string {
  if (!error?.message) return fallback
  if (/ronda_punto_duplicado/i.test(error.message)) {
    return MENSAJE_RONDA_PUNTO_DUPLICADO
  }
  if (error.code === '42703' && /origen_posicion/i.test(error.message)) {
    return 'No se pueden administrar los puntos porque falta aplicar la actualización de origen de posición en la base de datos.'
  }
  if (/null value in column ["']?puesto_id|rondas_base_puesto_id_not_null/i.test(error.message)) {
    return 'Seleccioná el puesto al que pertenece la ronda.'
  }
  if (/rondas_base_objetivo_nombre_activo_unique/i.test(error.message)) {
    return 'Ya existe una ronda activa con ese nombre en el objetivo.'
  }
  if (/rondas_base_puesto_nombre_activo_unique/i.test(error.message)) {
    return 'Ya existe una ronda activa con ese nombre en el puesto.'
  }
  if (/rondas_base_puesto_objetivo_fkey/i.test(error.message)) {
    return 'El puesto seleccionado no pertenece a este objetivo.'
  }
  if (/rondas_base_intervalo_valido/i.test(error.message)) {
    return 'El intervalo debe estar entre 15 minutos y 7 días.'
  }
  if (/rondas_base_nombre_no_vacio|ronda_puntos_nombre_no_vacio/i.test(error.message)) {
    return 'El nombre es obligatorio.'
  }
  if (/politica_foto_valida/i.test(error.message)) {
    return 'La política de foto debe ser obligatoria, opcional o sólo si hay novedad.'
  }
  if (/ronda_puntos_gps_config_completa/i.test(error.message)) {
    return MENSAJE_CONFIGURACION_GPS_INCOMPLETA
  }
  if (/ronda_puntos_(latitud|longitud|coordenadas_completas)/i.test(error.message)) {
    return 'Las coordenadas no son válidas o están incompletas.'
  }
  if (/ronda_puntos_(precision|radio)_valida/i.test(error.message)) {
    return 'La precisión o el radio configurado no es válido.'
  }
  if (/foreign key|violates foreign key/i.test(error.message)) {
    return 'La operación referencia un registro inexistente o que ya no está disponible.'
  }
  if (/ronda_puntos_ronda_orden_unique|duplicate key/i.test(error.message)) {
    return 'La ronda cambió al mismo tiempo desde otro dispositivo. Recargá los puntos e intentá nuevamente.'
  }
  if (/La ronda cambio mientras se reordenaba/i.test(error.message)) {
    return 'La ronda cambió mientras la reordenabas. Se recargaron los puntos; intentá nuevamente.'
  }
  if (/row-level security|permission denied/i.test(error.message)) {
    return 'No tenés permiso para administrar rondas de este objetivo.'
  }
  return fallback
}

function registrarErrorSupabase(contexto: string, error: ErrorSupabase): void {
  console.error(`[rondas] ${contexto}`, {
    message: error.message,
    code: error.code,
    details: error.details,
    hint: error.hint,
  })
}

/**
 * Cierre estándar de una llamada fallida: detalle técnico a la consola y mensaje
 * legible al usuario. Las dos mitades tienen que ir siempre juntas —un log sin
 * mensaje deja al vigilador sin saber qué pasó, y un mensaje sin log deja al
 * diagnóstico sin nada— así que se resuelven en un solo lugar.
 */
function fallaRpc<T>(contexto: string, error: ErrorSupabase, fallback: string): ResultadoRondas<T> {
  registrarErrorSupabase(contexto, error)
  return { data: null, error: mensajeError(error, fallback) }
}

// ── Red del flujo del vigilador (auditoría PWA oct-2026) ─────────────────────
// Timeout por llamada, reintento acotado SÓLO para RPC idempotentes y SÓLO ante
// fallas de red, y telemetría `ronda_red_error` acotada. Antes: sin timeout
// (pantalla colgada en "Subiendo y validando…") y sólo console.error.

export const MENSAJE_SIN_RED_RONDA = 'Sin conexión o la señal está muy lenta. Revisá la red e intentá de nuevo: lo que ya registraste no se pierde.'

export interface ResultadoRpcRed {
  data: unknown
  error: ErrorSupabase | null
  status: number
  vencida: boolean
}

export async function rpcRondaConRed(
  paso: PasoRondaRed,
  nombre: string,
  args: Record<string, unknown> | undefined,
  opciones: { idempotente: boolean; ejecucionPuntoId?: string | null; timeoutMs?: number },
): Promise<ResultadoRpcRed> {
  const inicio = Date.now()
  const llamar = async (): Promise<ResultadoRpcRed> => {
    const senal = senalConTimeout(opciones.timeoutMs ?? TIMEOUT_RPC_MS)
    try {
      const builder = supabase.rpc(nombre, args) as any
      const r = await (typeof builder?.abortSignal === 'function' ? builder.abortSignal(senal.signal) : builder)
      return { data: r.data, error: r.error, status: r.status ?? 200, vencida: senal.vencida() }
    } catch (e) {
      return { data: null, error: { message: String((e as Error)?.message ?? e) } as ErrorSupabase, status: 0, vencida: senal.vencida() }
    } finally {
      senal.liberar()
    }
  }
  const codigo = (r: ResultadoRpcRed) => (r.vencida ? 'timeout' : 'red')
  const resultado = await reintentar(llamar, {
    intentos: opciones.idempotente ? REINTENTOS_IDEMPOTENTES : 1,
    reintentarSi: r => !!r.error && esFallaDeRed(r.error, r.status),
    alReintentar: (intento, r) => registrarErrorRed(paso, {
      err_code: codigo(r), err_message: r.error?.message, intento: intento - 1,
      duracion_ms: Date.now() - inicio, http_status: r.status, ejecucion_punto_id: opciones.ejecucionPuntoId,
    }),
  })
  if (resultado.error && esFallaDeRed(resultado.error, resultado.status)) {
    registrarErrorRed(paso, {
      err_code: `${codigo(resultado)}_final`, err_message: resultado.error.message,
      duracion_ms: Date.now() - inicio, http_status: resultado.status, ejecucion_punto_id: opciones.ejecucionPuntoId,
    })
  }
  return resultado
}

function esResultadoSinRed(r: ResultadoRpcRed): boolean {
  return !!r.error && esFallaDeRed(r.error, r.status)
}

export function validarRondaBase(
  datos: Pick<NuevaRondaBase, 'nombre' | 'intervalo_minutos' | 'puesto_id'>,
): string | null {
  if (!datos.nombre.trim()) return 'El nombre de la ronda es obligatorio.'
  if (typeof datos.puesto_id !== 'string' || !datos.puesto_id.trim()) {
    return 'El puesto de la ronda es obligatorio.'
  }
  if (!Number.isInteger(datos.intervalo_minutos)) return 'El intervalo debe expresarse en minutos enteros.'
  if (
    datos.intervalo_minutos < RONDA_INTERVALO_MINIMO ||
    datos.intervalo_minutos > RONDA_INTERVALO_MAXIMO
  ) {
    return 'El intervalo debe estar entre 15 minutos y 7 días.'
  }
  return null
}

export function validarRondaPunto(datos: NuevoRondaPunto): string | null {
  if (!datos.nombre.trim()) return 'El nombre del punto es obligatorio.'

  const tieneValor = (valor: unknown): boolean =>
    valor !== null && valor !== undefined && valor !== ''
  const tieneLatitud = tieneValor(datos.latitud)
  const tieneLongitud = tieneValor(datos.longitud)
  const errorConfiguracionGps = validarConfiguracionGpsObligatoria(datos)
  if (errorConfiguracionGps) return errorConfiguracionGps
  if (tieneLatitud !== tieneLongitud) return 'La latitud y la longitud deben guardarse juntas.'
  if (!tieneLatitud && datos.origen_posicion) return 'Un punto sin coordenadas no puede tener origen de posición.'
  if (
    !tieneLatitud &&
    datos.precision_metros !== null &&
    datos.precision_metros !== undefined
  ) {
    return 'Un punto sin coordenadas no puede conservar precisión GPS.'
  }
  if (
    datos.origen_posicion !== undefined &&
    datos.origen_posicion !== null &&
    datos.origen_posicion !== 'gps' &&
    datos.origen_posicion !== 'manual'
  ) {
    return 'El origen de la posición no es válido.'
  }
  if (
    datos.origen_posicion === 'manual' &&
    datos.precision_metros !== null &&
    datos.precision_metros !== undefined
  ) {
    return 'Una posición corregida manualmente no conserva la precisión GPS.'
  }
  if (tieneLatitud && (datos.latitud! < -90 || datos.latitud! > 90)) return 'La latitud no es válida.'
  if (tieneLongitud && (datos.longitud! < -180 || datos.longitud! > 180)) return 'La longitud no es válida.'
  if (
    datos.precision_metros !== null &&
    datos.precision_metros !== undefined &&
    datos.precision_metros < 0
  ) {
    return 'La precisión GPS no puede ser negativa.'
  }
  if (datos.radio_metros !== null && datos.radio_metros !== undefined && datos.radio_metros <= 0) {
    return 'El radio permitido debe ser mayor que cero.'
  }
  return null
}

export function presentarIntervalo(minutos: number): string {
  if (minutos % 1440 === 0) {
    const dias = minutos / 1440
    return dias === 1 ? 'Cada día' : `Cada ${dias} días`
  }
  if (minutos % 60 === 0) {
    const horas = minutos / 60
    return horas === 1 ? 'Cada hora' : `Cada ${horas} horas`
  }
  return `Cada ${minutos} minutos`
}

export async function obtenerRondasPorObjetivo(
  objetivoId: string,
): Promise<ResultadoRondas<RondaBaseResumen[]>> {
  const rondasRes = await supabase
    .from('rondas_base')
    .select(COLS_RONDA_BASE)
    .eq('objetivo_id', objetivoId)
    .order('activo', { ascending: false })
    .order('nombre', { ascending: true })

  if (rondasRes.error) {
    return { data: null, error: mensajeError(rondasRes.error, 'No se pudieron cargar las rondas.') }
  }

  const rondas = (rondasRes.data ?? []) as RondaBase[]
  if (rondas.length === 0) return { data: [], error: null }

  const puntosRes = await supabase
    .from('ronda_puntos')
    .select('id, ronda_base_id')
    .in('ronda_base_id', rondas.map(ronda => ronda.id))
    .eq('activo', true)

  if (puntosRes.error) {
    return { data: null, error: mensajeError(puntosRes.error, 'No se pudieron contar los puntos.') }
  }

  const cantidades = new Map<string, number>()
  for (const punto of (puntosRes.data ?? []) as Array<{ id: string; ronda_base_id: string }>) {
    cantidades.set(punto.ronda_base_id, (cantidades.get(punto.ronda_base_id) ?? 0) + 1)
  }

  return {
    data: rondas.map(ronda => ({
      ...ronda,
      cantidad_puntos: cantidades.get(ronda.id) ?? 0,
    })),
    error: null,
  }
}

export async function obtenerPuestosRonda(
  objetivoId: string,
): Promise<ResultadoRondas<PuestoRonda[]>> {
  const { data, error } = await supabase
    .from('puestos')
    .select('id, objetivo_id, nombre, activo, orden')
    .eq('objetivo_id', objetivoId)
    .eq('activo', true)
    .order('activo', { ascending: false })
    .order('orden', { ascending: true, nullsFirst: false })
    .order('nombre', { ascending: true })

  if (error) return { data: null, error: mensajeError(error, 'No se pudieron cargar los puestos.') }
  return { data: (data ?? []) as PuestoRonda[], error: null }
}

export async function obtenerAccesoRondasObjetivo(
  objetivoId: string,
): Promise<ResultadoRondas<AccesoRondasObjetivo>> {
  const { data, error } = await supabase
    .rpc('estado_acceso_rondas_objetivo', { p_objetivo_id: objetivoId })
    .single()

  if (error) return { data: null, error: mensajeError(error, 'No se pudo verificar el permiso de rondas.') }
  return { data: data as AccesoRondasObjetivo, error: null }
}

export async function obtenerRondaConPuntos(
  rondaBaseId: string,
): Promise<ResultadoRondas<{ ronda: RondaBase; puntos: RondaPunto[] }>> {
  const [rondaRes, puntosRes] = await Promise.all([
    supabase.from('rondas_base').select(COLS_RONDA_BASE).eq('id', rondaBaseId).single(),
    supabase.from('ronda_puntos').select(COLS_RONDA_PUNTO)
      .eq('ronda_base_id', rondaBaseId)
      .order('orden', { ascending: true }),
  ])

  const error = rondaRes.error ?? puntosRes.error
  if (error) {
    return fallaRpc('obtenerRondaConPuntos', error, 'No se pudo cargar la ronda.')
  }

  return {
    data: {
      ronda: rondaRes.data as RondaBase,
      puntos: (puntosRes.data ?? []) as RondaPunto[],
    },
    error: null,
  }
}

export async function crearRondaBase(
  datos: NuevaRondaBase,
): Promise<ResultadoRondas<RondaBase>> {
  const errorValidacion = validarRondaBase(datos)
  if (errorValidacion) return { data: null, error: errorValidacion }
  const puestoId = datos.puesto_id.trim()

  const { data, error } = await supabase
    .from('rondas_base')
    .insert({
      objetivo_id: datos.objetivo_id,
      puesto_id: puestoId,
      nombre: datos.nombre.trim(),
      descripcion: datos.descripcion?.trim() || null,
      intervalo_minutos: datos.intervalo_minutos,
      hora_inicio: datos.hora_inicio || null,
      // Una ronda nace como BORRADOR. Antes nacia operativa y empezaba a exigir
      // en el mismo instante en que se creaba, cuando todavia no tenia ni un
      // punto cargado. Se activa desde el editor, una vez configurada.
      activo: datos.activo ?? false,
    })
    .select(COLS_RONDA_BASE)
    .single()

  if (error) return { data: null, error: mensajeError(error, 'No se pudo crear la ronda.') }
  return { data: data as RondaBase, error: null }
}

export async function actualizarRondaBase(
  rondaBaseId: string,
  cambios: ActualizarRondaBase,
): Promise<ResultadoRondas<RondaBase>> {
  if (cambios.nombre !== undefined && !cambios.nombre.trim()) {
    return { data: null, error: 'El nombre de la ronda es obligatorio.' }
  }
  if (
    cambios.intervalo_minutos !== undefined &&
    (
      !Number.isInteger(cambios.intervalo_minutos) ||
      cambios.intervalo_minutos < RONDA_INTERVALO_MINIMO ||
      cambios.intervalo_minutos > RONDA_INTERVALO_MAXIMO
    )
  ) {
    return { data: null, error: 'El intervalo debe estar entre 15 minutos y 7 días.' }
  }

  const payload: ActualizarRondaBase = { ...cambios }
  if (payload.nombre !== undefined) payload.nombre = payload.nombre.trim()
  if (payload.descripcion !== undefined) payload.descripcion = payload.descripcion?.trim() || null

  const { data, error } = await supabase
    .from('rondas_base')
    .update(payload)
    .eq('id', rondaBaseId)
    .select(COLS_RONDA_BASE)
    .single()

  if (error) return { data: null, error: mensajeError(error, 'No se pudo actualizar la ronda.') }
  return { data: data as RondaBase, error: null }
}

export type ContextoEliminarRonda =
  | 'ok'
  | 'sin_usuario'
  | 'sin_permiso'
  | 'ronda_no_encontrada'
  /** Ya tiene ejecuciones: no se borra, se archiva. */
  | 'tiene_historia'

export interface ResultadoEliminarRonda {
  contexto: ContextoEliminarRonda
  ronda_nombre?: string
  ejecuciones?: number
  activa?: boolean
  puntos_eliminados?: number
  alertas_eliminadas?: number
  pausas_eliminadas?: number
}

/**
 * Elimina una ronda SOLO si nunca tuvo ejecuciones.
 *
 * Con ejecuciones devuelve `tiene_historia` y no borra nada: esas ejecuciones
 * son el registro de que una persona recorrio el objetivo y saco las fotos, y
 * eso no se tira para limpiar una pantalla. Ahi corresponde desactivar.
 */
export async function eliminarRondaBase(
  rondaBaseId: string,
  motivo?: string | null,
): Promise<ResultadoRondas<ResultadoEliminarRonda>> {
  const { data, error } = await supabase.rpc('eliminar_ronda_base', {
    p_ronda_base_id: rondaBaseId,
    p_motivo: motivo ?? null,
  })
  if (error) return fallaRpc('eliminar_ronda_base', error, 'No se pudo eliminar la ronda.')
  return { data: (data ?? {}) as ResultadoEliminarRonda, error: null }
}

export function mensajeContextoEliminarRonda(r: ResultadoEliminarRonda): string | null {
  switch (r.contexto) {
    case 'ok':                  return null
    case 'sin_usuario':         return 'Tu sesión venció. Volvé a ingresar.'
    case 'sin_permiso':         return 'No tenés permiso para eliminar rondas de este objetivo.'
    case 'ronda_no_encontrada': return 'No se encontró la ronda.'
    case 'tiene_historia':
      return `Esta ronda ya tiene ${r.ejecuciones} ejecución(es) registradas, así que no se borra: `
        + 'ese historial es el registro de que alguien la recorrió. '
        + (r.activa ? 'Desactivala para sacarla de operación.' : 'Ya está desactivada.')
    default:                    return 'No se pudo eliminar la ronda.'
  }
}

export function cambiarEstadoRonda(
  rondaBaseId: string,
  activo: boolean,
): Promise<ResultadoRondas<RondaBase>> {
  return actualizarRondaBase(rondaBaseId, { activo })
}

export async function agregarPunto(
  rondaBaseId: string,
  datos: NuevoRondaPunto,
): Promise<ResultadoRondas<RondaPunto>> {
  const errorValidacion = validarRondaPunto(datos)
  if (errorValidacion) return { data: null, error: errorValidacion }

  const { data, error } = await supabase
    .rpc('agregar_ronda_punto', {
      p_ronda_base_id: rondaBaseId,
      p_nombre: datos.nombre.trim(),
      p_descripcion: datos.descripcion?.trim() || '',
      p_foto_requerida: datos.foto_requerida ?? (datos.politica_foto === 'obligatoria'),
      p_politica_foto: datos.politica_foto,
      p_gps_requerido: datos.gps_requerido,
      p_latitud: datos.latitud ?? null,
      p_longitud: datos.longitud ?? null,
      p_precision_metros: datos.precision_metros ?? null,
      p_radio_metros: datos.radio_metros ?? null,
      p_origen_posicion: datos.origen_posicion ?? null,
      p_activo: datos.activo ?? true,
      p_posicion_capturada_at: datos.posicion_capturada_at ?? null,
    })
    .single()

  if (error) {
    return fallaRpc('agregar_ronda_punto', error, 'No se pudo agregar el punto.')
  }
  return { data: data as RondaPunto, error: null }
}

/**
 * Contexto del cambio. Viaja en el mismo UPDATE, en dos columnas de transporte
 * que el trigger `trg_ronda_puntos_zz_auditoria` consume y deja en NULL antes
 * de persistir: nunca quedan guardadas en el punto.
 *
 * Si no se manda, el cambio queda auditado como modificación manual. Sólo se
 * usa al aplicar una sugerencia del diagnóstico GPS.
 */
export interface ContextoCambioPunto {
  origen: 'diagnostico_gps'
  /** Firma del diagnóstico que originó la sugerencia (`dg1:<md5>`). */
  firma: string
}

export async function actualizarPunto(
  puntoId: string,
  cambios: ActualizarRondaPunto,
  contexto?: ContextoCambioPunto,
): Promise<ResultadoRondas<RondaPunto>> {
  if (cambios.gps_requerido === true) {
    const errorConfiguracionGps = validarConfiguracionGpsObligatoria(cambios)
    if (errorConfiguracionGps) return { data: null, error: errorConfiguracionGps }
  }

  const cambiaLatitud = Object.prototype.hasOwnProperty.call(cambios, 'latitud')
  const cambiaLongitud = Object.prototype.hasOwnProperty.call(cambios, 'longitud')
  if (cambiaLatitud !== cambiaLongitud) {
    return { data: null, error: 'La latitud y la longitud deben actualizarse juntas.' }
  }
  if (
    cambiaLatitud &&
    ((cambios.latitud === null) !== (cambios.longitud === null))
  ) {
    return { data: null, error: 'La latitud y la longitud deben guardarse juntas.' }
  }
  if (cambios.nombre !== undefined && !cambios.nombre.trim()) {
    return { data: null, error: 'El nombre del punto es obligatorio.' }
  }
  if (cambios.latitud !== undefined && cambios.latitud !== null && (cambios.latitud < -90 || cambios.latitud > 90)) {
    return { data: null, error: 'La latitud no es válida.' }
  }
  if (cambios.longitud !== undefined && cambios.longitud !== null && (cambios.longitud < -180 || cambios.longitud > 180)) {
    return { data: null, error: 'La longitud no es válida.' }
  }
  if (cambios.precision_metros !== undefined && cambios.precision_metros !== null && cambios.precision_metros < 0) {
    return { data: null, error: 'La precisión GPS no puede ser negativa.' }
  }
  if (cambios.radio_metros !== undefined && cambios.radio_metros !== null && cambios.radio_metros <= 0) {
    return { data: null, error: 'El radio permitido debe ser mayor que cero.' }
  }
  if (
    cambios.origen_posicion !== undefined &&
    cambios.origen_posicion !== null &&
    cambios.origen_posicion !== 'gps' &&
    cambios.origen_posicion !== 'manual'
  ) {
    return { data: null, error: 'El origen de la posición no es válido.' }
  }
  if (
    cambios.origen_posicion === 'manual' &&
    cambios.precision_metros !== undefined &&
    cambios.precision_metros !== null
  ) {
    return { data: null, error: 'Una posición corregida manualmente no conserva la precisión GPS.' }
  }

  const payload: ActualizarRondaPunto = { ...cambios }
  if (payload.nombre !== undefined) payload.nombre = payload.nombre.trim()
  if (payload.descripcion !== undefined) payload.descripcion = payload.descripcion?.trim() || null
  if (cambiaLatitud && payload.latitud === null && payload.longitud === null) {
    payload.origen_posicion = null
    payload.precision_metros = null
  } else if (payload.origen_posicion === 'manual') {
    payload.precision_metros = null
  }

  // Las columnas de contexto no forman parte del punto: son transporte para el
  // trigger de auditoría, que las lee y las anula antes de guardar.
  const payloadConContexto: Record<string, unknown> = { ...payload }
  if (contexto) {
    payloadConContexto.ctx_cambio_origen = contexto.origen
    payloadConContexto.ctx_cambio_firma = contexto.firma
  }

  const { data, error } = await supabase
    .from('ronda_puntos')
    .update(payloadConContexto)
    .eq('id', puntoId)
    .select(COLS_RONDA_PUNTO)
    .single()

  if (error) return { data: null, error: mensajeError(error, 'No se pudo actualizar el punto.') }
  return { data: data as RondaPunto, error: null }
}

export function desactivarPunto(
  puntoId: string,
): Promise<ResultadoRondas<RondaPunto>> {
  return actualizarPunto(puntoId, { activo: false })
}

// ── Diagnóstico GPS de un punto ──────────────────────────────────────────────
// Compara la configuración del punto contra dónde marcaron realmente los
// vigiladores en sus visitas. No modifica nada: propone. Aplicar la propuesta
// es una decisión de la persona, y queda registrada en la auditoría.

export type RecomendacionGps =
  | 'sin_datos'
  | 'sin_cambios'
  | 'ajustar_radio'
  | 'recentrar'
  | 'recentrar_y_radio'

export interface DiagnosticoGpsPunto {
  id: string
  ronda_punto_id: string
  firma: string
  dias_analizados: number
  visitas_consideradas: number
  radio_actual: number | null
  latitud_actual: number | null
  longitud_actual: number | null
  latitud_sugerida: number | null
  longitud_sugerida: number | null
  radio_sugerido: number | null
  distancia_p50: number | null
  distancia_p90: number | null
  distancia_max: number | null
  desplazamiento_metros: number | null
  recomendacion: RecomendacionGps
  created_at: string
}

/** ¿La recomendación propone un cambio concreto que se pueda aplicar? */
export function sugerenciaAplicable(diagnostico: DiagnosticoGpsPunto): boolean {
  return (
    diagnostico.recomendacion !== 'sin_datos' &&
    diagnostico.recomendacion !== 'sin_cambios' &&
    diagnostico.latitud_sugerida !== null &&
    diagnostico.longitud_sugerida !== null &&
    diagnostico.radio_sugerido !== null
  )
}

/** Frase corta para mostrar al lado del punto, en criollo. */
export function resumenSugerenciaGps(diagnostico: DiagnosticoGpsPunto): string {
  const corrido = diagnostico.desplazamiento_metros
  const metros = corrido === null ? null : Math.round(corrido)

  switch (diagnostico.recomendacion) {
    case 'sin_datos':
      return `Sin datos suficientes (${diagnostico.visitas_consideradas} visitas con GPS en ${diagnostico.dias_analizados} días).`
    case 'sin_cambios':
      return `Bien configurado según ${diagnostico.visitas_consideradas} visitas reales.`
    case 'ajustar_radio':
      return `El radio conviene que sea ${diagnostico.radio_sugerido} m (hoy ${diagnostico.radio_actual ?? '—'} m), según ${diagnostico.visitas_consideradas} visitas.`
    case 'recentrar':
      return `El punto está ${metros} m corrido de donde marcan los vigiladores, según ${diagnostico.visitas_consideradas} visitas.`
    case 'recentrar_y_radio':
      return metros === null
        ? `El punto no tiene ubicación; se sugiere ubicarlo y usar radio ${diagnostico.radio_sugerido} m, según ${diagnostico.visitas_consideradas} visitas.`
        : `El punto está ${metros} m corrido y el radio conviene que sea ${diagnostico.radio_sugerido} m, según ${diagnostico.visitas_consideradas} visitas.`
  }
}

/**
 * Pide el diagnóstico de un punto. Es idempotente del lado del servidor: un
 * diagnóstico idéntico dentro de las 24 h devuelve el mismo, no crea otro.
 */
export async function diagnosticarGpsPunto(
  puntoId: string,
  dias = 90,
): Promise<ResultadoRondas<DiagnosticoGpsPunto>> {
  const { data, error } = await supabase.rpc('diagnosticar_gps_ronda_punto', {
    p_ronda_punto_id: puntoId,
    p_dias: dias,
  })

  if (error) {
    return { data: null, error: mensajeError(error, 'No se pudo analizar el GPS del punto.') }
  }
  return { data: data as DiagnosticoGpsPunto, error: null }
}

/**
 * Aplica la sugerencia al punto. Manda el contexto para que la auditoría
 * registre que el cambio vino del diagnóstico y con qué firma, en lugar de
 * quedar como una edición manual más.
 */
export async function aplicarSugerenciaGps(
  diagnostico: DiagnosticoGpsPunto,
): Promise<ResultadoRondas<RondaPunto>> {
  if (!sugerenciaAplicable(diagnostico)) {
    return { data: null, error: 'Este diagnóstico no propone ningún cambio para aplicar.' }
  }

  return actualizarPunto(
    diagnostico.ronda_punto_id,
    {
      latitud: diagnostico.latitud_sugerida,
      longitud: diagnostico.longitud_sugerida,
      radio_metros: diagnostico.radio_sugerido,
      // La coordenada sale del promedio de mediciones GPS reales, no de una
      // corrección escrita a mano. Que venga de una sugerencia lo registra la
      // auditoría, no esta columna.
      origen_posicion: 'gps',
    },
    { origen: 'diagnostico_gps', firma: diagnostico.firma },
  )
}

export async function reordenarPuntos(
  rondaBaseId: string,
  puntoIds: string[],
): Promise<ResultadoRondas<true>> {
  if (new Set(puntoIds).size !== puntoIds.length) {
    return { data: null, error: 'La lista contiene puntos duplicados.' }
  }

  const { error } = await supabase.rpc('reordenar_ronda_puntos', {
    p_ronda_base_id: rondaBaseId,
    p_punto_ids: puntoIds,
  })

  if (error) return { data: null, error: mensajeError(error, 'No se pudieron reordenar los puntos.') }
  return { data: true, error: null }
}

// ── Etapa 2 — Configuración de rondas: lectura por puesto ─────────────────────
// La ronda no se asigna manualmente: se resuelve desde el turno vigente en el
// servidor (RPC obtener_rondas_guardia_actual). El cliente no envía guardia_id,
// puesto_id, objetivo_id ni ronda_id; toda la identidad sale de auth.uid().

export type ContextoRondasGuardia =
  | 'ok'
  | 'sin_usuario'
  | 'sin_turno_vigente'
  | 'turno_sin_puesto'
  | 'puesto_sin_rondas'

export interface RondaGuardiaPunto {
  id: string
  orden: number
  nombre: string
  latitud: number | null
  longitud: number | null
  radio_metros: number | null
  origen_posicion: OrigenPosicion
  /** Derivado: `politica_foto === 'obligatoria'`. Se conserva por compatibilidad. */
  requiere_foto: boolean
  politica_foto: PoliticaFoto
  requiere_gps: boolean
}

export type EstadoEjecucionRonda = 'en_curso' | 'finalizada' | 'cancelada'
// 'pendiente_validacion' (regla aprobada, migración 20261120120000): el punto
// ya se registró y su única evidencia es una foto que la IA todavía no
// analizó. No es cumplido ni incumplido. Una ronda recorrida entera cuyo único
// pendiente es ése queda con resultado 'pendiente_validacion', no 'incompleta'.
export type ResultadoEjecucionRonda = 'completa' | 'incompleta' | 'pendiente_validacion'
export type EstadoEjecucionPunto = 'pendiente' | 'cumplido' | 'incumplido' | 'omitido' | 'pendiente_validacion'

// Estado de un punto dentro de una ejecución. `ronda_punto_id` referencia la
// definición en ronda_puntos; el resto son valores del snapshot tomado al
// iniciar, no la configuración vigente: si el supervisor mueve o renombra un
// punto después, la ejecución conserva las reglas que regían en su momento.
export interface RondaEjecucionPuntoEstado {
  ronda_punto_id: string
  estado: EstadoEjecucionPunto
  completado_at: string | null
  // ── Añadidos en Etapa 3.1 — Backend ──
  ejecucion_punto_id: string
  orden: number
  nombre: string
  /** Derivado: `politica_foto === 'obligatoria'`. Se conserva por compatibilidad. */
  requiere_foto: boolean
  // ── Añadidos por la política de foto ──
  politica_foto: PoliticaFoto
  hay_novedad: boolean
  /**
   * La visita nació con foto de control por reincidencia GPS (snapshot del
   * servidor). Independiente de `politica_foto`: distingue la foto automática
   * de la configurada manualmente.
   */
  foto_control_gps: boolean
  requiere_gps: boolean
  latitud: number | null
  longitud: number | null
  radio_metros: number | null
  // ── Añadidos por la validación QR (snapshot + estado de la visita) ──
  /** Modo QR congelado al iniciar la ronda. */
  qr_modo: ModoQr
  /** El escaneo de esta visita ya fue validado por el servidor. */
  qr_verificado: boolean
  /** El punto tiene una credencial QR activa (sin ella la exigencia no aplica). */
  qr_disponible: boolean
}

// La Etapa 3.1 — Backend define este contrato y lo expone mediante
// iniciarRonda() y obtenerEjecucionActual(). obtenerRondasGuardiaActual()
// continúa entregando ejecucion_actual: null hasta la Etapa 3.2 — App Vigilador.
// El "estado" de ejecución (acá) es distinto de estado_temporal (reloj/config).
export interface RondaEjecucionActual {
  id: string
  estado: EstadoEjecucionRonda
  hora_inicio: string | null
  hora_fin: string | null
  porcentaje: number
  puntos_completados: number
  punto_actual_id: string | null
  puntos: RondaEjecucionPuntoEstado[]
  // ── Añadidos en Etapa 3.1 — Backend ──
  puntos_total: number
  puede_continuar: boolean
  resultado: ResultadoEjecucionRonda | null
  ronda_base_id: string
  ronda_nombre: string
  fecha_operativa: string
  fuera_horario: boolean
}

export interface RondaGuardia {
  ronda_id: string
  ronda_nombre: string
  descripcion: string | null
  hora_inicio: string | null
  intervalo_minutos: number
  activa: boolean
  cantidad_puntos: number
  puntos: RondaGuardiaPunto[]
  // Próxima ventana exigible del turno vigente. La calcula
  // rondas_ventanas_programadas en el servidor —la misma fuente que las
  // alertas—: acá no se deriva nada. `null` cuando al turno no le queda
  // ninguna ventana por delante.
  ventana_inicio?: string | null
  ventana_fin?: string | null
  vencimiento_at?: string | null
  /** 'HH:MM' en hora Argentina, ya formateado por la RPC. */
  ventana_inicio_hhmm?: string | null
  /** La ventana está abierta en este momento: se puede arrancar ya. */
  habilitada_ahora?: boolean
  // Placeholder para Etapa 3.2 — App Vigilador. Permanece `null` en Etapa 3.1.
  ejecucion_actual: RondaEjecucionActual | null
}

export interface RondasGuardiaActual {
  contexto: ContextoRondasGuardia
  turno_id: string | null
  objetivo_id: string | null
  objetivo_nombre: string | null
  puesto_id: string | null
  puesto_nombre: string | null
  rondas: RondaGuardia[]
}

export type EstadoTemporalRonda = 'disponible' | 'proxima' | 'fuera_horario' | 'sin_horario'

// Estado temporal de una ronda para orientar al vigilador. Función pura y
// testeable. LIMITACIÓN documentada: sin seguimiento de ejecuciones/repeticiones
// no se calcula cada ventana del día; con hora_inicio configurada la ronda es
// 'proxima' antes de esa hora y 'disponible' a partir de ella. 'fuera_horario'
// solo se produce si se provee el fin real de la cobertura (turnoFin); la RPC ya
// entrega rondas únicamente cuando el turno está vigente, por lo que en esta
// fase el panel no fuerza ese estado. 'sin_horario' cuando la ronda no tiene
// hora_inicio: se muestra igual, nunca se bloquea la visualización.
export function calcularEstadoTemporalRonda(
  horaInicio: string | null,
  ahora: Date = new Date(),
  turnoFin: Date | null = null,
): EstadoTemporalRonda {
  if (!horaInicio) return 'sin_horario'

  const [h, m] = horaInicio.split(':').map(Number)
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 'sin_horario'

  if (turnoFin && ahora.getTime() > turnoFin.getTime()) return 'fuera_horario'

  const inicioMinutos = h * 60 + m
  const ahoraMinutos = ahora.getHours() * 60 + ahora.getMinutes()
  return ahoraMinutos < inicioMinutos ? 'proxima' : 'disponible'
}

/**
 * Completa `politica_foto` cuando el servidor todavía no la manda.
 *
 * La RPC la incluye desde 20260729200000. Mientras la migración no esté aplicada
 * —o si se revierte— se deriva del booleano `requiere_foto`, que reproduce
 * exactamente lo que se mostraba antes: obligatoria u opcional, sin distinguir
 * `solo_novedad`. Así el cliente nunca queda con la política en `undefined`.
 */
function normalizarPuntoGuardia(punto: RondaGuardiaPunto): RondaGuardiaPunto {
  if (punto.politica_foto) return punto
  return { ...punto, politica_foto: punto.requiere_foto ? 'obligatoria' : 'opcional' }
}

function normalizarRondasGuardia(bruto: Partial<RondasGuardiaActual> | null): RondasGuardiaActual {
  const rondas = Array.isArray(bruto?.rondas) ? (bruto!.rondas as RondaGuardia[]) : []
  return {
    contexto: (bruto?.contexto ?? 'sin_turno_vigente') as ContextoRondasGuardia,
    turno_id: bruto?.turno_id ?? null,
    objetivo_id: bruto?.objetivo_id ?? null,
    objetivo_nombre: bruto?.objetivo_nombre ?? null,
    puesto_id: bruto?.puesto_id ?? null,
    puesto_nombre: bruto?.puesto_nombre ?? null,
    rondas: rondas.map(ronda => ({
      ...ronda,
      puntos: Array.isArray(ronda.puntos)
        ? [...ronda.puntos].sort((a, b) => a.orden - b.orden).map(normalizarPuntoGuardia)
        : [],
      // Etapa 3.1: null. La Etapa 3.2 la poblará y este cliente la propagará.
      ejecucion_actual: ronda.ejecucion_actual ?? null,
    })),
  }
}

export async function obtenerRondasGuardiaActual(): Promise<ResultadoRondas<RondasGuardiaActual>> {
  const { data, error } = await supabase.rpc('obtener_rondas_guardia_actual')

  if (error) {
    return fallaRpc('obtener_rondas_guardia_actual', error, 'No se pudieron cargar las rondas del puesto.')
  }

  return { data: normalizarRondasGuardia(data as Partial<RondasGuardiaActual> | null), error: null }
}

// ── Etapa 3.1 — Ejecución de rondas: Backend ──────────────────────────────────
// Base transaccional: iniciar/recuperar una ejecución y consultar la actual.
// Todavía no hay registro de puntos, finalización, cancelación ni fotos.
//
// El cliente sólo envía `ronda_base_id`, y el servidor valida que pertenezca al
// puesto de su turno vigente. Guardia, turno, objetivo, puesto y fecha operativa
// se derivan de auth.uid(); nunca viajan desde acá.

export type ContextoIniciarRonda =
  | 'iniciada'            // se creó una ejecución nueva
  | 'recuperada'          // ya existía una en curso de este guardia y turno
  | 'otra_ronda_en_curso' // existe otra ronda abierta; se devuelve sin mutarla
  | 'sin_turno_vigente'
  | 'turno_sin_puesto'
  | 'ronda_no_disponible' // no existe, está inactiva o es de otro puesto
  | 'ronda_sin_puntos'

export type ContextoEjecucionActual =
  | 'ok'
  | 'sin_usuario'
  | 'sin_turno_vigente'
  | 'sin_ejecucion'

export interface RespuestaIniciarRonda {
  contexto: ContextoIniciarRonda
  ejecucion: RondaEjecucionActual | null
}

export interface RespuestaEjecucionActual {
  contexto: ContextoEjecucionActual
  ejecucion: RondaEjecucionActual | null
}

export type ContextoRegistrarPunto =
  | 'registrado'
  | 'ya_registrado'
  | 'sin_turno_vigente'
  | 'punto_no_disponible'
  | 'ejecucion_cerrada'
  | 'fuera_de_secuencia'
  | 'gps_invalido'
  | 'configuracion_gps_invalida'
  | 'foto_pendiente'

export interface GpsPuntoRonda {
  latitud: number
  longitud: number
  precision_metros: number | null
}

export interface VeredictoPuntoRonda {
  ejecucion_punto_id: string
  orden?: number
  estado: EstadoEjecucionPunto
  gps_ok?: boolean | null
  dentro_radio?: boolean | null
  foto_ok?: boolean | null
  hay_novedad?: boolean
  politica_foto?: PoliticaFoto
  /** La visita exigía foto de control por reincidencia GPS. */
  foto_control_gps?: boolean
  distancia_metros?: number | null
  /** Modo QR congelado en el snapshot de la visita. */
  qr_modo?: ModoQr
  /** El QR fue verificado por el servidor en esta visita. */
  qr_verificado?: boolean
  /** La exigencia QR aplicaba (modo obligatorio + credencial activa). */
  qr_exigible?: boolean
  /** Qué evidencia validó el punto (regla aprobada): gps | qr | foto_ia | revision. */
  validado_por?: 'gps' | 'qr' | 'foto_ia' | 'revision' | null
  /** La foto espera la IA: el punto no es cumplido ni incumplido todavía. */
  pendiente_validacion?: boolean
}

export interface RespuestaRegistrarPunto {
  contexto: ContextoRegistrarPunto
  punto: VeredictoPuntoRonda | null
  ejecucion: RondaEjecucionActual | null
}

export interface EvidenciaPuntoRonda {
  id: string
  proceso_id: string
  bucket: string
  storage_path: string
  created_at: string
}

export function normalizarEjecucion(bruto: any): RondaEjecucionActual | null {
  if (!bruto) return null
  const puntos: RondaEjecucionPuntoEstado[] = Array.isArray(bruto.puntos) ? bruto.puntos : []
  return {
    ...bruto,
    puntos: [...puntos]
      .sort((a, b) => a.orden - b.orden)
      // Un servidor sin la migración de control GPS o la de QR no manda las
      // claves: se normalizan a los valores que reproducen el comportamiento
      // previo (sin foto de control, sin QR).
      .map(p => ({
        ...p,
        foto_control_gps: (p as any).foto_control_gps ?? false,
        qr_modo: (p as any).qr_modo ?? 'desactivado',
        qr_verificado: (p as any).qr_verificado ?? false,
        qr_disponible: (p as any).qr_disponible ?? false,
      })),
  } as RondaEjecucionActual
}

/**
 * Inicia una ronda o devuelve la que ya está en curso.
 *
 * Idempotente: dos toques seguidos no crean dos ejecuciones. Distinguir
 * 'iniciada' de 'recuperada' sirve para el mensaje al usuario, no para el flujo.
 */
export async function iniciarRonda(
  rondaBaseId: string,
): Promise<ResultadoRondas<RespuestaIniciarRonda>> {
  // Idempotente (devuelve la ejecución en curso si ya existe): se puede reintentar.
  const r = await rpcRondaConRed('iniciar_ronda', 'iniciar_ronda', {
    p_ronda_base_id: rondaBaseId,
  }, { idempotente: true })
  const { data, error } = r

  if (error) {
    if (esResultadoSinRed(r)) return { data: null, error: MENSAJE_SIN_RED_RONDA }
    return fallaRpc('iniciar_ronda', error, 'No se pudo iniciar la ronda.')
  }

  const bruto = data as any
  return {
    data: {
      contexto: (bruto?.contexto ?? 'sin_turno_vigente') as ContextoIniciarRonda,
      ejecucion: normalizarEjecucion(bruto?.ejecucion),
    },
    error: null,
  }
}

/**
 * Ejecución en curso del guardia autenticado, si existe.
 *
 * Es la fuente de verdad para recuperar el estado: la aplicación no guarda nada
 * en localStorage. Conviene llamarla al montar, al volver del segundo plano y al
 * recuperar conexión.
 *
 * Ante un reemplazo de guardia devuelve únicamente la ejecución propia: la del
 * guardia anterior sobre el mismo turno nunca se expone ni se continúa.
 */
export async function obtenerEjecucionActual(): Promise<ResultadoRondas<RespuestaEjecucionActual>> {
  const r = await rpcRondaConRed('obtener_ejecucion_actual', 'obtener_ejecucion_actual', undefined, { idempotente: true })
  const { data, error } = r

  if (error) {
    if (esResultadoSinRed(r)) return { data: null, error: MENSAJE_SIN_RED_RONDA }
    return fallaRpc('obtener_ejecucion_actual', error, 'No se pudo consultar la ronda en curso.')
  }

  const bruto = data as any
  return {
    data: {
      contexto: (bruto?.contexto ?? 'sin_ejecucion') as ContextoEjecucionActual,
      ejecucion: normalizarEjecucion(bruto?.ejecucion),
    },
    error: null,
  }
}

export const MENSAJE_FOTO_PENDIENTE_SINCRONIZAR =
  'La foto quedó guardada en el teléfono, pendiente de sincronizar: se reintenta sola cuando vuelva la señal. El punto todavía NO quedó registrado.'

/** Resultado de subir la foto. `pendienteSincronizar`: quedó en la cola local. */
export type ResultadoSubidaFoto =
  | { data: EvidenciaPuntoRonda; error: null; pendienteSincronizar?: false }
  | { data: null; error: string; pendienteSincronizar?: boolean }

interface RespuestaPostEvidencia {
  ok: boolean
  status: number
  body: any
  vencida: boolean
  errorRed: string | null
}

async function tokenSesionRonda(): Promise<string | null> {
  try {
    const { data, error } = await supabase.auth.getSession()
    if (error) return null
    return data.session?.access_token ?? null
  } catch {
    return null
  }
}

/** POST a /api/rondas/evidencia. Con `foto` null pide "sólo vincular". Nunca lanza. */
async function postEvidenciaRonda(
  token: string,
  ejecucionPuntoId: string,
  foto: File | null,
  timeoutMs: number,
): Promise<RespuestaPostEvidencia> {
  const form = new FormData()
  form.append('ejecucionPuntoId', ejecucionPuntoId)
  if (foto) form.append('foto', foto, 'punto.jpg')
  else form.append('soloVincular', '1')
  const senal = senalConTimeout(timeoutMs)
  try {
    const response = await fetch('/api/rondas/evidencia', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
      signal: senal.signal,
    })
    const body = await response.json().catch(() => null)
    return { ok: response.ok, status: response.status, body, vencida: false, errorRed: null }
  } catch (e) {
    return { ok: false, status: 0, body: null, vencida: senal.vencida(), errorRed: String((e as Error)?.message ?? e) }
  } finally {
    senal.liberar()
  }
}

/** Red caída, timeout o servidor (no un rechazo de la foto ni del punto). */
export function postEvidenciaTransitorio(status: number, codigo?: string | null): boolean {
  if (codigo === 'registro_rechazado') return false
  return status === 0 || status >= 500 || status === 408 || status === 429
}

function registrarFallaPost(paso: PasoRondaRed, r: RespuestaPostEvidencia, inicio: number, ejecucionPuntoId: string) {
  if (!postEvidenciaTransitorio(r.status, r.body?.codigo)) return
  registrarErrorRed(paso, {
    err_code: r.status === 0 ? (r.vencida ? 'timeout' : 'red') : `http_${r.status}`,
    err_message: r.status === 0 ? r.errorRed ?? undefined : r.body?.error,
    duracion_ms: Date.now() - inicio, http_status: r.status, ejecucion_punto_id: ejecucionPuntoId,
  })
}

/**
 * Vincula la foto que YA está en Storage con su fila (sin re-subirla), con
 * reintentos y backoff. `foto_no_encontrada`: no llegó; hay que subirla.
 */
export async function vincularEvidenciaPuntoRonda(
  ejecucionPuntoId: string,
  token: string,
  intentos = REINTENTOS_IDEMPOTENTES,
): Promise<ResultadoSincronizacion<EvidenciaPuntoRonda> & { fotoNoEncontrada?: boolean }> {
  const inicio = Date.now()
  const r = await reintentar(
    () => postEvidenciaRonda(token, ejecucionPuntoId, null, TIMEOUT_RPC_MS),
    {
      intentos,
      reintentarSi: x => !x.ok && postEvidenciaTransitorio(x.status, x.body?.codigo),
      alReintentar: (_i, x) => registrarFallaPost('vincular_evidencia', x, inicio, ejecucionPuntoId),
    },
  )
  if (r.ok && r.body?.evidencia) return { tipo: 'ok', evidencia: r.body.evidencia as EvidenciaPuntoRonda }
  if (r.status === 404 && r.body?.codigo === 'foto_no_encontrada') {
    return { tipo: 'transitorio', error: 'La foto no llegó al servidor.', fotoNoEncontrada: true }
  }
  registrarFallaPost('vincular_evidencia', r, inicio, ejecucionPuntoId)
  if (postEvidenciaTransitorio(r.status, r.body?.codigo)) {
    return { tipo: 'transitorio', error: r.body?.error || 'Sin conexión.' }
  }
  return { tipo: 'definitivo', error: r.body?.error || 'El servidor rechazó la foto.' }
}

/**
 * Sincroniza UNA entrada de la cola (lib/rondas-cola-evidencias). Idempotente:
 * 1) si la fila ya existe con la misma huella, listo;
 * 2) si la foto ya está en Storage, sólo se vincula;
 * 3) si no llegó, se sube la copia guardada en el teléfono (IndexedDB).
 * Nunca registra el punto: eso lo decide `registrar_punto_ronda`.
 */
export async function sincronizarEvidenciaPendiente(
  entrada: EntradaColaEvidencia,
): Promise<ResultadoSincronizacion<EvidenciaPuntoRonda>> {
  const id = entrada.ejecucion_punto_id
  const token = await tokenSesionRonda()
  if (!token) return { tipo: 'transitorio', error: 'Sesión no disponible.' }

  if (entrada.sha256) {
    const existente = await evidenciaExistentePorHuella(id, entrada.sha256)
    if (existente) return { tipo: 'ok', evidencia: existente }
  }

  const vinculo = await vincularEvidenciaPuntoRonda(id, token, 1)
  if (vinculo.tipo === 'ok' || vinculo.tipo === 'definitivo') return vinculo
  if (!vinculo.fotoNoEncontrada) return vinculo

  const foto = await leerFotoPendiente('ronda', id, 'punto', entrada.usuario_id)
  if (!foto) return { tipo: 'definitivo', error: 'La foto ya no está guardada en el teléfono: hay que sacarla de nuevo.' }

  const inicio = Date.now()
  const r = await postEvidenciaRonda(token, id, foto, TIMEOUT_SUBIDA_MS)
  if (r.ok && r.body?.evidencia) return { tipo: 'ok', evidencia: r.body.evidencia as EvidenciaPuntoRonda }
  registrarFallaPost('subir_foto_punto', r, inicio, id)
  if (postEvidenciaTransitorio(r.status, r.body?.codigo)) return { tipo: 'transitorio', error: r.body?.error || 'Sin conexión.' }
  return { tipo: 'definitivo', error: r.body?.error || 'El servidor rechazó la foto.' }
}

/** Procesa la cola de fotos pendientes (al volver la red, al abrir la ronda). */
export function sincronizarFotosPendientesRonda(opciones: { forzar?: boolean } = {}) {
  return procesarColaEvidencias(sincronizarEvidenciaPendiente, opciones)
}

/**
 * Sube la foto obligatoria del punto por la ruta autenticada de servidor.
 *
 * El servidor deriva guardia, turno, ejecución y objetivo desde la sesión y
 * valida que el punto sea pendiente y pertenezca a la ejecución vigente.
 *
 * Si la foto llega pero su fila no se registra (o la red corta a mitad de
 * camino), se reintenta la vinculación con backoff y, si sigue sin poder, el
 * pedido queda en la cola local (`pendienteSincronizar`): la foto no se pierde
 * y el punto NO se da por hecho.
 */
export async function subirFotoPuntoRonda(
  ejecucionPuntoId: string,
  foto: File,
): Promise<ResultadoSubidaFoto> {
  const token = await tokenSesionRonda()
  if (!token) {
    return { data: null, error: 'Tu sesión venció. Volvé a ingresar.' }
  }

  // Si una subida anterior llegó al servidor pero se perdió la respuesta, la
  // evidencia ya existe con la misma huella: se reutiliza en vez de volver a
  // mandar la foto entera por una red que ya demostró ser mala.
  const huella = await sha256Hex(foto)
  if (huella) {
    const existente = await evidenciaExistentePorHuella(ejecucionPuntoId, huella)
    if (existente) {
      quitarDeCola(ejecucionPuntoId)
      return { data: existente, error: null }
    }
  }

  // Ya estaba en la cola con esta misma foto: probablemente ya está en Storage.
  // Primero se intenta sólo vincular (barato); si no estaba, se sube.
  const enCola = entradaEnCola(ejecucionPuntoId)
  if (enCola && (enCola.sha256 ?? null) === (huella ?? null)) {
    const vinculo = await vincularEvidenciaPuntoRonda(ejecucionPuntoId, token, 1)
    if (vinculo.tipo === 'ok') {
      quitarDeCola(ejecucionPuntoId)
      return { data: vinculo.evidencia, error: null }
    }
  }

  const pendiente = (error: string): ResultadoSubidaFoto => {
    encolarEvidencia({ ejecucionPuntoId, sha256: huella, error })
    return { data: null, error, pendienteSincronizar: true }
  }

  // La subida completa NO se reintenta sola en línea: el body es grande. Si no
  // llega, la cola la reintenta después (con el chequeo de huella / vínculo).
  const inicio = Date.now()
  const r = await postEvidenciaRonda(token, ejecucionPuntoId, foto, TIMEOUT_SUBIDA_MS)

  if (r.ok && r.body?.evidencia) {
    quitarDeCola(ejecucionPuntoId)
    return { data: r.body.evidencia as EvidenciaPuntoRonda, error: null }
  }

  // 5xx/408/429/red: no es la foto. Se registra para el diagnóstico.
  registrarFallaPost('subir_foto_punto', r, inicio, ejecucionPuntoId)

  if (r.body?.codigo === 'registro_pendiente') {
    // La foto YA está en Storage: reintentar sólo la fila, con backoff.
    const vinculo = await vincularEvidenciaPuntoRonda(ejecucionPuntoId, token)
    if (vinculo.tipo === 'ok') {
      quitarDeCola(ejecucionPuntoId)
      return { data: vinculo.evidencia, error: null }
    }
    return pendiente(MENSAJE_FOTO_PENDIENTE_SINCRONIZAR)
  }

  if (r.status === 0) {
    return pendiente(r.vencida
      ? 'La subida de la foto tardó demasiado (señal débil). La foto quedó guardada en el teléfono y se reintenta sola: si ya había llegado, no se vuelve a subir.'
      : 'No hay conexión para subir la foto. La foto quedó guardada en el teléfono y se reintenta sola cuando vuelva la señal.')
  }

  if (postEvidenciaTransitorio(r.status, r.body?.codigo)) {
    return pendiente(MENSAJE_FOTO_PENDIENTE_SINCRONIZAR)
  }

  return {
    data: null,
    error: r.body?.error || 'No se pudo subir la foto del punto.',
  }
}

/**
 * Evidencia del punto ya registrada con esta huella (RLS: el guardia lee sus
 * propias evidencias). null si no existe, si la huella difiere o si la consulta
 * falla: en ese caso se sube normalmente.
 */
export async function evidenciaExistentePorHuella(
  ejecucionPuntoId: string,
  sha256: string,
): Promise<EvidenciaPuntoRonda | null> {
  const senal = senalConTimeout(TIMEOUT_RPC_MS)
  try {
    const { data, error, status } = await (supabase
      .from('evidencias')
      .select('id, proceso_id, bucket, storage_path, created_at, contenido_sha256')
      .eq('proceso_tipo', 'ronda')
      .eq('proceso_id', ejecucionPuntoId)
      .eq('tipo_evidencia', 'punto_control')
      .limit(1) as any)
      .abortSignal(senal.signal)
      .maybeSingle()
    if (error) {
      if (esFallaDeRed(error, status)) {
        registrarErrorRed('verificar_evidencia', {
          err_code: senal.vencida() ? 'timeout' : 'red', err_message: error.message,
          http_status: status, ejecucion_punto_id: ejecucionPuntoId,
        })
      }
      return null
    }
    if (!data || data.contenido_sha256 !== sha256) return null
    const { contenido_sha256: _omitida, ...evidencia } = data
    return evidencia as EvidenciaPuntoRonda
  } catch {
    return null
  } finally {
    senal.liberar()
  }
}

/**
 * Registra el punto actual. El servidor controla secuencia, GPS, evidencia,
 * veredicto y finalización; el cliente sólo aporta el ID del snapshot y el GPS.
 */
export async function registrarPuntoRonda(
  ejecucionPuntoId: string,
  gps: GpsPuntoRonda | null,
  hayNovedad = false,
): Promise<ResultadoRondas<RespuestaRegistrarPunto>> {
  // Idempotente en el servidor: un reintento tras una respuesta perdida
  // devuelve `ya_registrado` con la ejecución, sin volver a escribir.
  const r = await rpcRondaConRed('registrar_punto_ronda', 'registrar_punto_ronda', {
    p_ejecucion_punto_id: ejecucionPuntoId,
    p_latitud: gps?.latitud ?? null,
    p_longitud: gps?.longitud ?? null,
    p_precision_metros: gps?.precision_metros ?? null,
    p_hay_novedad: hayNovedad,
  }, { idempotente: true, ejecucionPuntoId })
  const { data, error } = r

  if (error) {
    if (esResultadoSinRed(r)) return { data: null, error: MENSAJE_SIN_RED_RONDA }
    return fallaRpc('registrar_punto_ronda', error, 'No se pudo registrar el punto.')
  }

  const bruto = data as any
  return {
    data: {
      contexto: (bruto?.contexto ?? 'punto_no_disponible') as ContextoRegistrarPunto,
      punto: bruto?.punto ?? null,
      ejecucion: normalizarEjecucion(bruto?.ejecucion),
    },
    error: null,
  }
}

export function mensajeContextoRegistrarPunto(contexto: ContextoRegistrarPunto): string | null {
  switch (contexto) {
    case 'registrado':
    case 'ya_registrado':
      return null
    case 'sin_turno_vigente':
      return 'Tu turno ya no está vigente.'
    case 'punto_no_disponible':
      return 'Ese punto no pertenece a tu ronda vigente.'
    case 'ejecucion_cerrada':
      return 'La ronda ya está cerrada.'
    case 'fuera_de_secuencia':
      return 'Tenés que completar primero el punto actual.'
    case 'gps_invalido':
      return 'La ubicación recibida no es válida.'
    case 'configuracion_gps_invalida':
      return 'Este punto tiene una configuración GPS inválida. Contactá al supervisor.'
    case 'foto_pendiente':
      return 'Este punto requiere una foto antes de continuar.'
  }
}

/** Mensaje para el vigilador según por qué no se pudo iniciar. */
export function mensajeContextoIniciar(contexto: ContextoIniciarRonda): string | null {
  switch (contexto) {
    case 'iniciada':
    case 'recuperada':
      return null
    case 'otra_ronda_en_curso':
      return 'Ya tenés otra ronda en curso. Finalizala antes de iniciar esta.'
    case 'sin_turno_vigente':
      return 'No tenés un turno vigente en este momento.'
    case 'turno_sin_puesto':
      return 'Tu turno vigente no tiene un puesto asignado.'
    case 'ronda_no_disponible':
      return 'Esa ronda no está disponible para tu puesto.'
    case 'ronda_sin_puntos':
      return 'La ronda no tiene puntos de control configurados.'
  }
}

// ── Cierre administrativo de una ronda bloqueada (C3 mínimo) ──────────────────
// Superficie de supervisión, no del vigilador. Una ejecución cuyo punto actual
// es inalcanzable queda `en_curso` para siempre y bloquea al guardia por el
// resto del turno; esto es la única salida que no requiere SQL manual.
//
// El cierre deja la ejecución en `finalizada` + `incompleta`, igual que una
// ronda que el vigilador terminó con incumplidos. Lo que las distingue es
// `cerrada_por`: todo reporte de cumplimiento debe filtrar por esa columna.

/** Mínimo de caracteres del motivo. Coincide con la constraint de base. */
export const MOTIVO_CIERRE_MIN = 10

export type ContextoCerrarRonda =
  | 'cerrada'                 // se cerró ahora
  | 'ya_cerrada'              // reintento: devuelve el cierre original sin tocarlo
  | 'sin_usuario'
  | 'sin_permiso'
  | 'ejecucion_no_encontrada'
  | 'ejecucion_no_bloqueada'  // la terminó el vigilador: no se reescribe
  | 'motivo_invalido'
  | 'causa_invalida'

export type ContextoEjecucionesEnCurso = 'ok' | 'sin_usuario' | 'sin_permiso'

export interface EjecucionEnCurso {
  id: string
  ronda_id: string
  ronda_nombre: string
  guardia_nombre: string
  puesto_nombre: string
  fecha_operativa: string
  iniciada_at: string
  puntos_total: number
  puntos_pendientes: number
  /** La ventana del turno ya terminó: la ejecución está abandonada, no en progreso. */
  turno_vencido: boolean
}

export interface RespuestaEjecucionesEnCurso {
  contexto: ContextoEjecucionesEnCurso
  ejecuciones: EjecucionEnCurso[]
}

export interface CierreRondaBloqueada {
  id: string
  estado?: EstadoEjecucionRonda
  resultado?: ResultadoEjecucionRonda | null
  puntos_omitidos?: number
  puntos_conservados?: number
  cerrada_at?: string | null
  cerrada_motivo?: string | null
}

export interface RespuestaCerrarRonda {
  contexto: ContextoCerrarRonda
  ejecucion: CierreRondaBloqueada | null
}

/** Valida el motivo antes de salir a la red. Misma regla que la constraint. */
export function validarMotivoCierre(motivo: string): string | null {
  if (motivo.trim().length < MOTIVO_CIERRE_MIN) {
    return `El motivo es obligatorio y debe tener al menos ${MOTIVO_CIERRE_MIN} caracteres.`
  }
  return null
}

/** Ejecuciones en curso de un objetivo. Sólo admin y supervisor de la zona. */
export async function listarEjecucionesEnCursoObjetivo(
  objetivoId: string,
): Promise<ResultadoRondas<RespuestaEjecucionesEnCurso>> {
  const { data, error } = await supabase.rpc('listar_ejecuciones_en_curso_objetivo', {
    p_objetivo_id: objetivoId,
  })

  if (error) {
    return fallaRpc('listar_ejecuciones_en_curso_objetivo', error, 'No se pudieron cargar las rondas en curso.')
  }

  const bruto = data as any
  return {
    data: {
      contexto: (bruto?.contexto ?? 'sin_permiso') as ContextoEjecucionesEnCurso,
      ejecuciones: Array.isArray(bruto?.ejecuciones) ? bruto.ejecuciones : [],
    },
    error: null,
  }
}

/**
 * Cierra una ronda bloqueada dejando constancia de quién, cuándo y por qué.
 *
 * Idempotente: un reintento devuelve `ya_cerrada` con el cierre original, sin
 * pisar autor, hora ni motivo. Los puntos ya registrados —foto, GPS, veredicto
 * y snapshot— se conservan intactos; sólo los pendientes pasan a `omitido`.
 */
export async function cerrarRondaBloqueada(
  ejecucionId: string,
  motivo: string,
): Promise<ResultadoRondas<RespuestaCerrarRonda>> {
  const errorMotivo = validarMotivoCierre(motivo)
  if (errorMotivo) return { data: null, error: errorMotivo }

  const { data, error } = await supabase.rpc('cerrar_ronda_bloqueada', {
    p_ejecucion_id: ejecucionId,
    p_motivo: motivo.trim(),
  })

  if (error) {
    return fallaRpc('cerrar_ronda_bloqueada', error, 'No se pudo cerrar la ronda.')
  }

  const bruto = data as any
  return {
    data: {
      contexto: (bruto?.contexto ?? 'sin_permiso') as ContextoCerrarRonda,
      ejecucion: (bruto?.ejecucion ?? null) as CierreRondaBloqueada | null,
    },
    error: null,
  }
}

/** Mensaje para el supervisor. `null` cuando el cierre quedó firme. */
export function mensajeContextoCerrarRonda(contexto: ContextoCerrarRonda): string | null {
  switch (contexto) {
    case 'cerrada':
    case 'ya_cerrada':
      return null
    case 'sin_usuario':
      return 'No se pudo identificar tu usuario operativo.'
    case 'sin_permiso':
      return 'No tenés permiso para cerrar rondas de este objetivo.'
    case 'ejecucion_no_encontrada':
      return 'Esa ronda ya no existe.'
    case 'ejecucion_no_bloqueada':
      return 'Esa ronda no está en curso: la terminó el vigilador y su resultado no se modifica.'
    case 'motivo_invalido':
      return `El motivo es obligatorio y debe tener al menos ${MOTIVO_CIERRE_MIN} caracteres.`
  }
}

// ── Etapa 3.3 · B3: capa cliente de supervisión de rondas ─────────────────────
// Consume las RPC autorizadas de detalle (B1) e historial (B0′) y el endpoint de
// firma de evidencia (B2). Toda la autorización vive en el servidor; estas
// funciones solo tipan y normalizan la respuesta. No aceptan ni envían
// storage_path, ni guardia/puesto/objetivo de alcance fabricados por el cliente.

export type EstadoPuntoEjecucion = 'pendiente' | 'cumplido' | 'incumplido' | 'omitido' | 'pendiente_validacion'

// ── B1: detalle de una ejecución para supervisión ─────────────────────────────

export type ContextoDetalleEjecucion = 'ok' | 'sin_usuario' | 'no_encontrada' | 'sin_permiso'

export interface EvidenciaRefRonda {
  id: string
  tipo_evidencia: string
  bucket: string
  storage_path: string
  created_at: string
}

export interface PuntoEjecucionDetalle {
  ejecucion_punto_id: string
  ronda_punto_id: string
  orden: number
  nombre: string
  estado: EstadoPuntoEjecucion
  registrado_at: string | null
  comentario: string | null
  hay_novedad: boolean
  requiere_foto: boolean
  politica_foto: PoliticaFoto
  /** La visita nació con foto de control por reincidencia GPS. */
  foto_control_gps: boolean
  requiere_gps: boolean
  // Posición configurada al iniciar la ronda (snapshot inmutable).
  config_latitud: number | null
  config_longitud: number | null
  config_radio_metros: number | null
  // GPS real registrado por el vigilador.
  latitud: number | null
  longitud: number | null
  precision_metros: number | null
  distancia_metros: number | null
  gps_ok: boolean | null
  dentro_radio: boolean | null
  foto_ok: boolean | null
  // Hechos de la validación QR de la visita (null/0 en ejecuciones previas).
  qr_modo?: ModoQr
  qr_verificado_at?: string | null
  qr_distancia_metros?: number | null
  qr_precision_metros?: number | null
  qr_intentos_invalidos?: number
  // Referencias de evidencia (para firmar con firmarEvidenciaRonda). Sin URL.
  evidencias: EvidenciaRefRonda[]
}

export interface EjecucionDetalleSupervisor {
  id: string
  estado: EstadoEjecucionRonda
  resultado: ResultadoEjecucionRonda | null
  iniciada_at: string
  finalizada_at: string | null
  fecha_operativa: string
  iniciada_fuera_horario: boolean
  puntos_total: number
  puntos_completados: number
  porcentaje: number
  ronda_base_id: string
  ronda_nombre: string
  snap_intervalo_minutos: number
  snap_hora_inicio: string | null
  objetivo_id: string
  objetivo_nombre: string
  puesto_id: string
  puesto_nombre: string
  guardia_id: string
  guardia_nombre: string
  // Cierre administrativo: cerrada_por != null lo distingue de una ronda que el
  // vigilador terminó con incumplidos (mismo estado/resultado).
  cerrada_por: string | null
  cerrada_por_nombre: string | null
  cerrada_at: string | null
  cerrada_motivo: string | null
  es_cierre_administrativo: boolean
}

export interface DetalleEjecucionSupervisor {
  contexto: ContextoDetalleEjecucion
  ejecucion: EjecucionDetalleSupervisor | null
  puntos: PuntoEjecucionDetalle[]
}

/** Detalle completo de UNA ejecución. Solo admin/supervisor de la zona. */
export async function obtenerDetalleEjecucionSupervisor(
  ejecucionId: string,
): Promise<ResultadoRondas<DetalleEjecucionSupervisor>> {
  const { data, error } = await supabase.rpc('rondas_ejecucion_detalle_supervisor', {
    p_ejecucion_id: ejecucionId,
  })

  if (error) {
    return fallaRpc('rondas_ejecucion_detalle_supervisor', error, 'No se pudo cargar el detalle de la ronda.')
  }

  const bruto = (data ?? {}) as Partial<DetalleEjecucionSupervisor>
  return {
    data: {
      contexto: (bruto.contexto ?? 'no_encontrada') as ContextoDetalleEjecucion,
      ejecucion: (bruto.ejecucion ?? null) as EjecucionDetalleSupervisor | null,
      puntos: Array.isArray(bruto.puntos) ? (bruto.puntos as PuntoEjecucionDetalle[]) : [],
    },
    error: null,
  }
}

/** Mensaje para el supervisor según el contexto del detalle. */
export function mensajeContextoDetalleEjecucion(contexto: ContextoDetalleEjecucion): string | null {
  switch (contexto) {
    case 'ok':            return null
    case 'sin_usuario':   return 'No se pudo identificar tu usuario operativo.'
    case 'no_encontrada': return 'Esa ejecución ya no existe.'
    case 'sin_permiso':   return 'No tenés permiso para ver esta ronda.'
  }
}

// ── B0′: historial de ejecuciones finalizadas de un objetivo ──────────────────

export type ContextoEjecucionesObjetivo = 'ok' | 'sin_usuario' | 'rango_invalido' | 'sin_permiso'

export interface EjecucionHistorialItem {
  ejecucion_id: string
  ronda_id: string
  ronda_nombre: string
  puesto_id: string
  puesto_nombre: string
  guardia_id: string
  guardia_nombre: string
  estado: EstadoEjecucionRonda
  resultado: ResultadoEjecucionRonda | null
  iniciada_at: string
  finalizada_at: string | null
  puntos_total: number
  puntos_cumplidos: number
  puntos_incumplidos: number
  puntos_omitidos: number
  /** Puntos cuya foto espera la IA (migración 20261120120000). Ausente = 0. */
  puntos_pendientes_validacion?: number
  cerrada_por: string | null
  cerrada_at: string | null
  cerrada_motivo: string | null
  es_cierre_administrativo: boolean
}

export interface RespuestaEjecucionesObjetivo {
  contexto: ContextoEjecucionesObjetivo
  ejecuciones: EjecucionHistorialItem[]
}

/** Historial de ejecuciones FINALIZADas de un objetivo, en un rango de fechas. */
export async function listarEjecucionesObjetivo(
  objetivoId: string,
  desde: string,
  hasta: string,
): Promise<ResultadoRondas<RespuestaEjecucionesObjetivo>> {
  const { data, error } = await supabase.rpc('listar_ejecuciones_objetivo', {
    p_objetivo_id: objetivoId,
    p_desde: desde,
    p_hasta: hasta,
  })

  if (error) {
    return fallaRpc('listar_ejecuciones_objetivo', error, 'No se pudo cargar el historial de rondas.')
  }

  const bruto = (data ?? {}) as Partial<RespuestaEjecucionesObjetivo>
  return {
    data: {
      contexto: (bruto.contexto ?? 'sin_permiso') as ContextoEjecucionesObjetivo,
      ejecuciones: Array.isArray(bruto.ejecuciones)
        ? (bruto.ejecuciones as EjecucionHistorialItem[])
        : [],
    },
    error: null,
  }
}

/** Mensaje para el supervisor según el contexto del historial. */
export function mensajeContextoEjecucionesObjetivo(contexto: ContextoEjecucionesObjetivo): string | null {
  switch (contexto) {
    case 'ok':             return null
    case 'sin_usuario':    return 'No se pudo identificar tu usuario operativo.'
    case 'rango_invalido': return 'El rango de fechas no es válido.'
    case 'sin_permiso':    return 'No tenés permiso para ver el historial de este objetivo.'
  }
}

// ── Historial por ronda PROGRAMADA ────────────────────────────────────────────
// Responde "qué había que hacer y qué pasó con cada una", no "qué se ejecutó".
// Una ronda que nadie inició no tiene fila en `ronda_ejecuciones`: acá igual
// aparece, porque las filas salen de la programación.
//
// Independencia de las alertas: `estado`, `inicio_tardio` y
// `es_cierre_administrativo` se derivan de programación + ejecución. Los campos
// `alerta_*` son un anexo informativo —la suspensión declarada por el vigilador
// y las intervenciones del supervisor hoy solo se persisten ahí— y no
// condicionan qué filas existen ni en qué estado están.

export type EstadoRondaProgramada =
  | 'pendiente'    // sin ejecución, todavía en plazo
  | 'no_iniciada'  // sin ejecución y vencida
  | 'en_curso'
  | 'completada'
  | 'incompleta'
  | 'pausada'      // sin ejecución, ventana cubierta por pausa de supervisor
  | 'pendiente_validacion' // recorrida entera; algún punto espera la IA

export const ESTADOS_RONDA_PROGRAMADA: readonly EstadoRondaProgramada[] =
  ['pendiente', 'no_iniciada', 'en_curso', 'completada', 'incompleta', 'pausada', 'pendiente_validacion'] as const

export function etiquetaEstadoRondaProgramada(estado: EstadoRondaProgramada): string {
  switch (estado) {
    case 'pendiente':   return 'Pendiente'
    case 'no_iniciada': return 'No iniciada'
    case 'en_curso':    return 'En curso'
    case 'completada':  return 'Completada'
    case 'incompleta':  return 'Incompleta'
    case 'pausada':     return 'Pausada'
    case 'pendiente_validacion': return 'Pendiente de validación'
  }
}

// ═══ Modelo visual unificado de una ronda programada ═════════════════════════
//
// ÚNICA fuente de estado, etiqueta, color, ícono, orden y observaciones para
// todas las pantallas (Dashboard, pantalla global, historial, legajo, detalle).
// Ningún componente deriva nada por su cuenta: consumir estas funciones o nada.
//
// Dos ejes ORTOGONALES, nunca fundidos en una sola etiqueta:
//
//   Estado TÉCNICO   qué pasó con la obligación. Sale del motor (programación
//                    + ejecución + contadores por punto). La intervención de un
//                    supervisor jamás lo modifica.
//   Estado de ALERTA solo aplica a rondas no iniciadas —la única situación que
//                    genera alerta operativa—: pendiente (nadie la miró) o
//                    intervenida (un supervisor ya actuó).
//
// El estado técnico refina `EstadoRondaProgramada` (el crudo de la RPC) con los
// contadores que la misma fila ya trae, sin datos nuevos:
//
//   'pendiente' del motor  → proxima   si la ventana todavía no abrió
//                          → pendiente si está abierta y sin ejecución
//   'incompleta' del motor → incompleta          si hay puntos sin recorrer
//                            (omitidos o cierre administrativo): ronda
//                            abandonada a mitad de camino
//                          → cumplida_observada  si se recorrió todo pero con
//                            incumplimientos GPS: la ronda SE HIZO
//   'completada'           → cumplida_observada  si arrancó tarde
//                          → cumplida            si está limpia
//   'pendiente_validacion' → pendiente_validacion: se recorrió todo y algún
//                            punto espera la IA (regla aprobada, nov. 2026).
//                            No es incumplimiento: se resuelve sola cuando la
//                            IA acepta (cumplida) o rechaza (observada).
//
// La foto de control por reincidencia GPS NO aparece acá a propósito: es una
// exigencia de una visita puntual, no un estado de la ronda. La ronda se
// clasifica por su resultado técnico final.

export type EstadoTecnicoRonda =
  | 'proxima'
  | 'pendiente'
  | 'en_curso'
  | 'cumplida'
  | 'cumplida_observada'
  | 'incompleta'
  | 'no_iniciada'
  | 'pausada'
  | 'pendiente_validacion'

export type EstadoAlertaVisual = 'sin_alerta' | 'pendiente' | 'intervenida'

export const ETIQUETA_ESTADO_TECNICO: Record<EstadoTecnicoRonda, string> = {
  proxima:            'Próxima',
  pendiente:          'Pendiente',
  en_curso:           'En curso',
  cumplida:           'Cumplida',
  cumplida_observada: 'Cumplida con observaciones',
  incompleta:         'Incompleta',
  no_iniciada:        'No iniciada',
  pausada:            'Pausada',
  pendiente_validacion: 'Pendiente de validación',
}

/** Versión corta para superficies compactas (tarjeta de 200 px, chips). */
export const ETIQUETA_CORTA_ESTADO_TECNICO: Record<EstadoTecnicoRonda, string> = {
  proxima:            'Próxima',
  pendiente:          'Pendiente',
  en_curso:           'En curso',
  cumplida:           'Cumplida',
  cumplida_observada: 'Cumplida c/obs.',
  incompleta:         'Incompleta',
  no_iniciada:        'No iniciada',
  pausada:            'Pausada',
  pendiente_validacion: 'Por validar',
}

export const ETIQUETA_ESTADO_ALERTA: Record<EstadoAlertaVisual, string> = {
  sin_alerta:  'Sin alerta',
  pendiente:   'Pendiente',
  intervenida: 'Intervenida',
}

// Paleta única. El rojo queda reservado a la alerta pendiente por ronda no
// iniciada: es lo único que exige atención inmediata. Incompleta va en naranja
// para que una ronda iniciada y abandonada no se confunda con una que nadie
// arrancó.
export const COLOR_ESTADO_TECNICO: Record<EstadoTecnicoRonda, string> = {
  proxima:            '#94a3b8',  // gris
  pendiente:          '#94a3b8',  // gris (etiqueta propia, mismo tono)
  en_curso:           '#3b82f6',  // azul
  cumplida:           '#22c55e',  // verde
  cumplida_observada: '#86efac',  // verde claro
  incompleta:         '#f97316',  // naranja
  no_iniciada:        '#ef4444',  // rojo — solo mientras la alerta esté sin intervenir
  pausada:            '#f59e0b',  // ámbar
  pendiente_validacion: '#a78bfa', // violeta — espera la IA, no es falta
}

/** Verde lima: alerta intervenida. Distinto del verde y del verde claro. */
export const COLOR_ALERTA_INTERVENIDA = '#a3e635'

export const ICONO_ESTADO_TECNICO: Record<EstadoTecnicoRonda, string> = {
  proxima:            '🕒',
  pendiente:          '⏳',
  en_curso:           '▶',
  cumplida:           '✅',
  cumplida_observada: '✅',
  incompleta:         '⚠️',
  no_iniciada:        '❌',
  pausada:            '⏸',
  pendiente_validacion: '🔎',
}

function msRonda(iso: string): number {
  const t = new Date(iso).getTime()
  return Number.isNaN(t) ? 0 : t
}

/**
 * Estado técnico de la ronda. La separación próxima/pendiente compara contra
 * `ventana_inicio`, que es un instante absoluto (timestamptz): el huso del
 * navegador no puede correr el corte. El resto sale del estado del motor —que
 * ya comparó `now()` contra el vencimiento en el servidor— y de los contadores.
 */
export function estadoTecnicoRonda(r: RondaProgramada, ahora: number = Date.now()): EstadoTecnicoRonda {
  // `pausa_vigente`, no `pausada`: una pausa ya reanudada dejaba la tarjeta en
  // "Pausada" para siempre, mientras el panel de rondas pausadas —que sí mira
  // solo las activas— decía que no había ninguna. Las dos pantallas se
  // contradecían. El historial sigue en `pausada` y en los campos pausa_*.
  if (r.pausa_vigente && !r.ejecucion_id) return 'pausada'
  if (r.estado === 'pendiente') {
    return ahora < msRonda(r.ventana_inicio) ? 'proxima' : 'pendiente'
  }
  if (r.estado === 'en_curso')    return 'en_curso'
  if (r.estado === 'no_iniciada') return 'no_iniciada'

  // Ejecución finalizada. Puntos sin recorrer o cierre forzado: abandono.
  if (r.puntos_omitidos > 0 || r.es_cierre_administrativo) return 'incompleta'

  // Se recorrió todo. Un punto sin evidencia válida es observación, no abandono.
  if (r.puntos_incumplidos > 0) return 'cumplida_observada'
  // Algún punto espera la IA: no se adelanta ni el verde ni la observación.
  if (r.estado === 'pendiente_validacion' || (r.puntos_pendientes_validacion ?? 0) > 0) return 'pendiente_validacion'
  if (r.inicio_tardio) return 'cumplida_observada'
  if (r.estado === 'completada') return 'cumplida'

  // `incompleta` sin omitidos ni incumplidos no debería existir (el motor solo
  // finaliza con cero pendientes). Si aparece, la ronda igual se ejecutó: se
  // marca observada en vez de acusar un abandono que los contadores no avalan.
  return 'cumplida_observada'
}

/**
 * Estado de la alerta operativa. Solo las rondas no iniciadas tienen alerta:
 * cualquier otra situación devuelve 'sin_alerta', incluso si la fila trae un
 * anexo de alerta de criterios históricos.
 *
 * 'intervenida' cubre tanto la alerta resuelta como la que tiene intervenciones
 * abiertas (una llamada al vigilador, por ejemplo): en ambos casos un
 * supervisor ya actuó y el rojo deja de corresponder.
 */
export function estadoAlertaRonda(r: RondaProgramada): EstadoAlertaVisual {
  if (estadoTecnicoRonda(r) !== 'no_iniciada') return 'sin_alerta'
  return (r.alerta_estado === 'resuelta' || r.alerta_intervenciones > 0)
    ? 'intervenida'
    : 'pendiente'
}

/** Color final de la ronda: la intervención tiñe de lima; el resto, su estado. */
export function colorRondaProgramada(r: RondaProgramada): string {
  return estadoAlertaRonda(r) === 'intervenida'
    ? COLOR_ALERTA_INTERVENIDA
    : COLOR_ESTADO_TECNICO[estadoTecnicoRonda(r)]
}

/**
 * Orden operativo entre rondas (menor = más arriba). Único criterio para toda
 * pantalla que liste o priorice rondas.
 */
export function ordenOperativoRonda(r: RondaProgramada): number {
  const tecnico = estadoTecnicoRonda(r)
  if (tecnico === 'no_iniciada') {
    return estadoAlertaRonda(r) === 'pendiente' ? 1 : 3
  }
  switch (tecnico) {
    case 'en_curso':           return 2
    case 'incompleta':         return 4
    case 'cumplida_observada': return 5
    case 'pendiente_validacion': return 5
    case 'pendiente':          return 6
    case 'proxima':            return 7
    case 'cumplida':           return 8
    case 'pausada':            return 9
  }
}

/** Grupos cuyo empate se resuelve por lo más inminente (aún no ocurrieron). */
export function ordenRondaEsHaciaAdelante(orden: number): boolean {
  return orden === 6 || orden === 7
}

/**
 * Observaciones técnicas de una ronda finalizada, para mostrar como resumen
 * breve. Derivan solo de los contadores que la fila ya trae; lo que el motor no
 * expone (foto faltante, precisión GPS) no se inventa acá.
 *
 * Con la regla aprobada (nov. 2026) un punto incumplido es uno SIN NINGUNA
 * evidencia válida: ni GPS dentro del radio, ni QR verificado, ni foto
 * aceptada. Ya no es sinónimo de "fuera del radio" y así se rotula.
 */
export function observacionesRonda(r: RondaProgramada): string[] {
  const obs: string[] = []
  if (r.puntos_incumplidos > 0) {
    obs.push(`${r.puntos_incumplidos} punto(s) sin evidencia válida`)
  }
  if ((r.puntos_pendientes_validacion ?? 0) > 0) {
    obs.push(`${r.puntos_pendientes_validacion} punto(s) pendientes de validación`)
  }
  if (r.puntos_omitidos > 0) {
    obs.push(`${r.puntos_omitidos} punto(s) sin recorrer`)
  }
  if (r.inicio_tardio) obs.push('Inicio tardío')
  if (r.es_cierre_administrativo) obs.push('Cierre administrativo')
  return obs
}

/** Resumen de observaciones en una línea, o null si no hay. */
export function resumenObservacionesRonda(r: RondaProgramada): string | null {
  const obs = observacionesRonda(r)
  return obs.length > 0 ? obs.join(' · ') : null
}

/**
 * Una ronda programada cuenta como incumplida (filtro del historial y conteos).
 *
 * Delega en el estado técnico: no iniciada o abandonada. Una ronda recorrida
 * con observaciones GPS ya no cuenta como incumplida — antes sí, y por eso un
 * desvío de radio se pintaba igual que una ronda que nadie hizo.
 */
export function rondaProgramadaEsIncumplida(r: RondaProgramada): boolean {
  const tecnico = estadoTecnicoRonda(r)
  return tecnico === 'no_iniciada' || tecnico === 'incompleta'
}

/**
 * Estado técnico desde el contrato del DETALLE de ejecución (que no trae la
 * ventana programada ni la alerta: solo la ejecución y sus puntos). Mismas
 * reglas que `estadoTecnicoRonda`, con una limitación documentada: el inicio
 * tardío respecto de la ventana no es derivable acá, así que una completada
 * tardía se muestra 'cumplida' en esta vista.
 */
export function estadoTecnicoDetalleEjecucion(
  estado: EstadoEjecucionRonda,
  esCierreAdministrativo: boolean,
  puntos: { estado: EstadoPuntoEjecucion }[],
): EstadoTecnicoRonda {
  if (estado === 'en_curso') return 'en_curso'
  const omitidos = puntos.filter(p => p.estado === 'omitido').length
  const incumplidos = puntos.filter(p => p.estado === 'incumplido').length
  const porValidar = puntos.filter(p => p.estado === 'pendiente_validacion').length
  if (omitidos > 0 || esCierreAdministrativo) return 'incompleta'
  if (incumplidos > 0) return 'cumplida_observada'
  if (porValidar > 0) return 'pendiente_validacion'
  return 'cumplida'
}

/** Observaciones del detalle de ejecución, mismas frases que el resto. */
export function observacionesDetalleEjecucion(
  esCierreAdministrativo: boolean,
  puntos: { estado: EstadoPuntoEjecucion }[],
): string[] {
  const obs: string[] = []
  const incumplidos = puntos.filter(p => p.estado === 'incumplido').length
  const omitidos = puntos.filter(p => p.estado === 'omitido').length
  const porValidar = puntos.filter(p => p.estado === 'pendiente_validacion').length
  if (incumplidos > 0) obs.push(`${incumplidos} punto(s) sin evidencia válida`)
  if (porValidar > 0) obs.push(`${porValidar} punto(s) pendientes de validación`)
  if (omitidos > 0) obs.push(`${omitidos} punto(s) sin recorrer`)
  if (esCierreAdministrativo) obs.push('Cierre administrativo')
  return obs
}

export type OrigenVentanaRonda = 'capturada' | 'recalculada' | 'programada'

/** Texto para el detalle: de dónde sale la obligación y con qué frecuencia. */
export function etiquetaOrigenVentana(r: Pick<RondaProgramada, 'origen_ventana' | 'intervalo_minutos'>): string | null {
  if (!r.origen_ventana) return null
  const cada = r.intervalo_minutos ? ` (cada ${r.intervalo_minutos} min)` : ''
  switch (r.origen_ventana) {
    case 'capturada': return `Registrada al vencer${cada}`
    case 'recalculada': return `Recalculada con la configuración actual${cada}`
    case 'programada': return `Programada${cada}`
    default: return null
  }
}

export interface RondaProgramada {
  // Identidad de la obligación: existe haya o no ejecución.
  ronda_base_id: string
  ronda_nombre: string
  puesto_id: string
  puesto_nombre: string
  turno_id: string
  guardia_id: string
  guardia_nombre: string
  ventana_inicio: string
  ventana_fin: string
  vencimiento_at: string
  /**
   * De dónde sale la obligación (migración 20261122120000). Ausente = servidor
   * anterior a esa migración (equivale a 'recalculada').
   *  - capturada: foto tomada al vencer la ventana; no cambia aunque después se
   *    edite la ronda, se cargue un horario sin exigencia o se anule el turno.
   *  - recalculada: sin foto (historial anterior al despliegue): calculada con
   *    la configuración ACTUAL de la ronda.
   *  - programada: todavía no venció; configuración actual.
   */
  origen_ventana?: OrigenVentanaRonda
  estado_exigencia?: string
  intervalo_minutos?: number

  estado: EstadoRondaProgramada
  /** Se ejecutó, pero arrancó después del vencimiento de su ventana. */
  inicio_tardio: boolean

  ejecucion_id: string | null
  iniciada_at: string | null
  finalizada_at: string | null
  resultado: ResultadoEjecucionRonda | null
  puntos_total: number | null
  puntos_cumplidos: number
  puntos_incumplidos: number
  puntos_omitidos: number
  /** Puntos cuya foto espera la IA (migración 20261120120000). Ausente = 0. */
  puntos_pendientes_validacion?: number
  cerrada_por: string | null
  cerrada_at: string | null
  cerrada_motivo: string | null
  es_cierre_administrativo: boolean

  // Anexo de pausa. NO condiciona el estado técnico cuando hay ejecución.
  //
  // Son dos preguntas distintas y hay que elegir la correcta:
  //   pausada       — historial: esta ventana estuvo cubierta por una pausa,
  //                   aunque después se haya reanudado. Sirve para auditar.
  //   pausa_vigente — operativo: esa pausa sigue activa AHORA. Es la única que
  //                   puede afirmar "está pausada" en una pantalla de estado.
  pausada: boolean
  pausa_vigente: boolean
  pausa_id: string | null
  pausa_motivo: string | null
  pausa_desde: string | null
  pausa_hasta: string | null
  pausada_por_nombre: string | null

  // Anexo informativo. Nunca deriva el estado de arriba.
  alerta_id: string | null
  alerta_tipo: TipoRondaAlerta | null
  alerta_estado: EstadoRondaAlerta | null
  alerta_suspendida: boolean | null
  alerta_motivo_vigilador: string | null
  alerta_accion: AccionRondaAlerta | null
  alerta_comentario: string | null
  alerta_resuelta_por_nombre: string | null
  alerta_resuelta_at: string | null
  alerta_intervenciones: number
}

export interface RespuestaRondasProgramadas {
  contexto: ContextoEjecucionesObjetivo
  rondas: RondaProgramada[]
}

/** Historial completo: una fila por ronda programada del objetivo en el rango. */
export async function listarRondasProgramadasObjetivo(
  objetivoId: string,
  desde: string,
  hasta: string,
): Promise<ResultadoRondas<RespuestaRondasProgramadas>> {
  const { data, error } = await supabase.rpc('listar_rondas_programadas_objetivo', {
    p_objetivo_id: objetivoId,
    p_desde: desde,
    p_hasta: hasta,
  })

  if (error) {
    return fallaRpc('listar_rondas_programadas_objetivo', error, 'No se pudo cargar el historial de rondas.')
  }

  const bruto = (data ?? {}) as Partial<RespuestaRondasProgramadas>
  return {
    data: {
      contexto: (bruto.contexto ?? 'sin_permiso') as ContextoEjecucionesObjetivo,
      rondas: Array.isArray(bruto.rondas) ? (bruto.rondas as RondaProgramada[]) : [],
    },
    error: null,
  }
}

// ── Pausa de rondas ─────────────────────────────────────────────────────────────

export type ContextoPausa =
  | 'ok'
  | 'sin_usuario'
  | 'sin_permiso'
  | 'ronda_no_encontrada'
  | 'ya_pausada'
  | 'motivo_invalido'
  /** Falta la causa estructurada, o no es una de las seis válidas. */
  | 'causa_invalida'
  | 'hasta_invalido'
  | 'pausa_no_encontrada'
  | 'ya_reactivada'

// Mensaje para el usuario. 'ok' devuelve null: no hay nada que mostrar.
export function mensajeContextoPausa(contexto: ContextoPausa | undefined): string | null {
  switch (contexto) {
    case 'ok':                  return null
    case 'sin_usuario':         return 'Tu sesión venció. Volvé a ingresar.'
    case 'sin_permiso':         return 'No tenés permiso para pausar rondas de este objetivo.'
    case 'ronda_no_encontrada': return 'No se encontró la ronda o está desactivada.'
    case 'ya_pausada':          return 'Esta ronda ya tiene una pausa activa.'
    case 'motivo_invalido':     return 'El motivo debe tener al menos 5 caracteres.'
    case 'causa_invalida':      return 'Elegí una causa para la pausa: de eso depende si estas rondas se le cuentan o no al vigilador.'
    case 'hasta_invalido':      return 'La fecha de reactivación tiene que ser posterior a ahora.'
    case 'pausa_no_encontrada': return 'No se encontró la pausa indicada.'
    case 'ya_reactivada':       return 'Esa pausa ya fue reanudada.'
    default:                    return 'No se pudo completar la operación de pausa.'
  }
}

export interface RondaPausa {
  id: string
  ronda_base_id: string
  ronda_nombre: string
  objetivo_id: string
  objetivo_nombre: string
  puesto_id: string
  puesto_nombre: string
  pausada_por: string
  pausada_por_nombre: string
  pausada_at: string
  motivo: string
  /** Causa estructurada. null en las pausas anteriores a la clasificación. */
  causa: string | null
  hasta_at: string | null
  activa: boolean
  vigente: boolean
  reactivada_por: string | null
  reactivada_por_nombre: string | null
  reactivada_at: string | null
  reactivada_comentario: string | null
  reactivacion_automatica: boolean
}

/**
 * Pausar una ronda. La causa es OBLIGATORIA y no tiene default.
 *
 * No es un parametro opcional por descuido: de la causa depende si las ventanas
 * que cubra esta pausa se le cuentan al vigilador como no realizadas o salen
 * del universo. Un default habria contestado por quien pausa, que es el unico
 * que sabe la respuesta. La RPC de 3 argumentos —sin causa— quedo revocada.
 */
export async function pausarRonda(
  rondaBaseId: string,
  motivo: string,
  hastaAt: string | null,
  causa: CausaPausa,
): Promise<ResultadoRondas<{ contexto: ContextoPausa; pausa?: unknown; alertas_pendientes_anteriores?: number }>> {
  const params: Record<string, unknown> = {
    p_ronda_base_id: rondaBaseId,
    p_motivo: motivo,
    p_hasta_at: hastaAt ?? null,
    p_causa: causa,
  }

  const { data, error } = await supabase.rpc('pausar_ronda', params)
  if (error) return fallaRpc('pausar_ronda', error, 'No se pudo pausar la ronda.')
  const bruto = (data ?? {}) as { contexto: ContextoPausa; pausa?: unknown; alertas_pendientes_anteriores?: number }
  return { data: bruto, error: null }
}

export async function reanudarRonda(
  pausaId: string,
  comentario?: string | null,
): Promise<ResultadoRondas<{ contexto: ContextoPausa; pausa?: unknown }>> {
  const params: Record<string, unknown> = { p_pausa_id: pausaId }
  if (comentario) params.p_reactivada_comentario = comentario

  const { data, error } = await supabase.rpc('reanudar_ronda', params)
  if (error) return fallaRpc('reanudar_ronda', error, 'No se pudo reanudar la ronda.')
  const bruto = (data ?? {}) as { contexto: ContextoPausa; pausa?: unknown }
  return { data: bruto, error: null }
}

export async function listarRondasPausadas(
  objetivoId?: string | null,
  soloActivas: boolean = true,
): Promise<ResultadoRondas<{ contexto: ContextoPausa; pausas: RondaPausa[] }>> {
  const params: Record<string, unknown> = { p_solo_activas: soloActivas }
  if (objetivoId) params.p_objetivo_id = objetivoId

  const { data, error } = await supabase.rpc('listar_rondas_pausadas', params)
  if (error) return fallaRpc('listar_rondas_pausadas', error, 'No se pudo cargar las pausas.')
  const bruto = (data ?? {}) as { contexto?: ContextoPausa; pausas?: RondaPausa[] }
  return {
    data: {
      contexto: (bruto.contexto ?? 'sin_permiso') as ContextoPausa,
      pausas: Array.isArray(bruto.pausas) ? bruto.pausas : [],
    },
    error: null,
  }
}

// ── B2: URL firmada efímera para ver una foto de punto ────────────────────────

export type ContextoFirmaEvidencia =
  | 'ok'
  | 'sin_usuario'
  | 'parametro_invalido'
  | 'evidencia_no_encontrada'
  | 'sin_permiso'
  | 'error_firma'

export interface FirmaEvidenciaRonda {
  contexto: ContextoFirmaEvidencia
  /** URL firmada efímera. No persistir: caduca en `expira_en_s`. */
  url: string | null
  expira_en_s: number | null
}

interface RespuestaFirmaEndpoint {
  contexto?: string
  url?: string
  expira_en_s?: number
}

/** Fallback de contexto si el cuerpo no trae uno (según status HTTP). */
function contextoDesdeStatus(status: number): ContextoFirmaEvidencia {
  switch (status) {
    case 401: return 'sin_usuario'
    case 400: return 'parametro_invalido'
    case 404: return 'evidencia_no_encontrada'
    case 403: return 'sin_permiso'
    default:  return 'error_firma'   // incluye 502 y cualquier otro
  }
}

/**
 * Pide al servidor una URL firmada de corta duración para ver la foto de un
 * punto de ronda. Envía SOLO el id de la evidencia con Authorization Bearer; el
 * storage_path lo resuelve y valida el servidor. La URL es efímera: no se cachea
 * (fetch con `cache: 'no-store'`) y el llamador no debe persistirla.
 */
export async function firmarEvidenciaRonda(
  evidenciaId: string,
): Promise<ResultadoRondas<FirmaEvidenciaRonda>> {
  const { data: sesionData, error: sesionError } = await supabase.auth.getSession()
  const token = sesionData.session?.access_token

  if (sesionError || !token) {
    return { data: { contexto: 'sin_usuario', url: null, expira_en_s: null }, error: null }
  }

  let response: Response
  try {
    response = await fetch(
      `/api/rondas/evidencia?evidencia_id=${encodeURIComponent(evidenciaId)}`,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
        // Respuesta con URL firmada efímera: nunca se cachea.
        cache: 'no-store',
      },
    )
  } catch {
    return { data: null, error: 'No hay conexión para cargar la foto.' }
  }

  const body = (await response.json().catch(() => null)) as RespuestaFirmaEndpoint | null
  // El contexto lo dicta el servidor (mismo vocabulario en 200 y en errores).
  const contexto = (body?.contexto ?? contextoDesdeStatus(response.status)) as ContextoFirmaEvidencia

  return {
    data: {
      contexto,
      url: contexto === 'ok' ? body?.url ?? null : null,
      expira_en_s: contexto === 'ok' ? body?.expira_en_s ?? null : null,
    },
    error: null,
  }
}

/** Mensaje para el supervisor según el contexto de la firma de evidencia. */
export function mensajeContextoFirmaEvidencia(contexto: ContextoFirmaEvidencia): string | null {
  switch (contexto) {
    case 'ok':                     return null
    case 'sin_usuario':            return 'Tu sesión venció. Volvé a ingresar.'
    case 'parametro_invalido':     return 'La referencia de la foto no es válida.'
    case 'evidencia_no_encontrada':return 'No se encontró la foto de ese punto.'
    case 'sin_permiso':            return 'No tenés permiso para ver esta evidencia.'
    case 'error_firma':            return 'No se pudo generar el acceso a la foto. Probá de nuevo.'
  }
}

// ── Alertas de rondas (A4: capa cliente) ──────────────────────────────────────
// Lectura y resolución de alertas persistentes. La detección y el push viven en
// el evaluador SQL y el cron; acá solo se listan y se interviene.

export type TipoRondaAlerta = 'no_iniciada' | 'no_finalizada' | 'suspendida'
export type EstadoRondaAlerta = 'pendiente' | 'resuelta'
export type AccionRondaAlerta =
  | 'llamada_vigilador'
  | 'solicitud_cumplimiento'
  | 'justificacion'
  | 'cierre_administrativo'
  | 'resuelta'

export const ACCIONES_RONDA_ALERTA: readonly AccionRondaAlerta[] =
  ['llamada_vigilador', 'solicitud_cumplimiento', 'justificacion', 'cierre_administrativo', 'resuelta'] as const

/** Acciones que cierran la alerta (y exigen comentario). */
export function accionRondaAlertaCierra(accion: AccionRondaAlerta): boolean {
  return accion === 'justificacion' || accion === 'cierre_administrativo' || accion === 'resuelta'
}
export const accionRondaAlertaRequiereComentario = accionRondaAlertaCierra

/**
 * Cuánto hace que venció la ventana de la ronda, en minutos.
 *
 * Se mide contra `vencimiento_at` —el deadline con la tolerancia ya aplicada,
 * calculado en el servidor— y no contra `ventana_inicio`: la alerta nace recién
 * cuando pasa la tolerancia, así que contar desde el inicio previsto sumaría
 * siempre esos minutos de más. Ambos son timestamptz absolutos, de modo que el
 * huso del navegador no puede correr la cuenta.
 *
 * Devuelve 0 si todavía no venció: nunca se muestra una demora negativa.
 */
export function demoraAlertaMinutos(vencimientoAt: string, ahora: number = Date.now()): number {
  const vencimiento = msRonda(vencimientoAt)
  if (!vencimiento) return 0
  return Math.max(0, Math.floor((ahora - vencimiento) / 60000))
}

/** "1 h 20 min" · "45 min" · "recién vencida". */
export function etiquetaDemora(minutos: number): string {
  if (minutos <= 0) return 'recién vencida'
  const h = Math.floor(minutos / 60)
  const m = minutos % 60
  if (h === 0) return `${m} min`
  return m === 0 ? `${h} h` : `${h} h ${m} min`
}

export function etiquetaTipoRondaAlerta(tipo: TipoRondaAlerta): string {
  switch (tipo) {
    case 'no_iniciada':   return 'No iniciada'
    case 'no_finalizada': return 'Sin finalizar'
    case 'suspendida':    return 'Suspendida'
  }
}

export function etiquetaAccionRondaAlerta(accion: AccionRondaAlerta): string {
  switch (accion) {
    case 'llamada_vigilador':      return 'Llamada al vigilador'
    case 'solicitud_cumplimiento': return 'Solicitud de cumplimiento'
    case 'justificacion':          return 'Justificación'
    case 'cierre_administrativo':  return 'Cierre administrativo'
    case 'resuelta':               return 'Marcar resuelta'
  }
}

export interface RondaAlerta {
  id: string
  tipo: TipoRondaAlerta
  estado: EstadoRondaAlerta
  objetivo_id: string
  /**
   * Necesario cuando el listado mezcla objetivos (alcance completo). En las
   * respuestas por objetivo viene igual y es redundante, no ausente.
   */
  objetivo_nombre: string
  puesto_id: string
  puesto_nombre: string
  ronda_base_id: string
  ronda_nombre: string
  turno_id: string
  guardia_id: string
  guardia_nombre: string
  ejecucion_id: string | null
  ventana_inicio: string
  ventana_fin: string
  vencimiento_at: string
  detectada_at: string
  resuelta_por: string | null
  resuelta_por_nombre: string | null
  resuelta_at: string | null
  accion: AccionRondaAlerta | null
  comentario: string | null
  /** Motivo declarado por el vigilador al suspender (solo tipo 'suspendida'). */
  motivo_vigilador: string | null
  intervenciones: number
  // ── Resultado de la intervención (migración 20261115120000). Opcionales:
  // antes de aplicarla la RPC no los devuelve y la pantalla tiene que andar.
  resultado_intervencion?: ResultadoIntervencion | null
  motivo_intervencion?: MotivoIntervencion | null
  seguimiento_hasta?: string | null
  seguimiento_vencido?: boolean | null
  /** Ventanas posteriores de la misma ronda y turno agrupadas en esta alerta. */
  ventanas_adicionales?: number | null
  ultima_ventana_inicio?: string | null
  ultima_intervencion?: UltimaIntervencionAlerta | null
}

export interface UltimaIntervencionAlerta {
  accion: AccionRondaAlerta
  resultado: ResultadoIntervencion | null
  motivo: MotivoIntervencion | null
  origen: 'supervisor' | 'sistema' | null
  created_at: string
  supervisor_nombre: string | null
}

export type ContextoRondaAlertas = 'ok' | 'sin_usuario' | 'sin_permiso' | 'parametro_invalido'

export interface RespuestaRondaAlertas {
  contexto: ContextoRondaAlertas
  alertas: RondaAlerta[]
}

/**
 * Alertas de rondas de UN objetivo, o de todo el alcance del usuario.
 *
 * `objetivoId = null` pide el alcance completo: la misma RPC con el filtro
 * relajado, no otra consulta. El servidor resuelve qué objetivos entran (zona
 * del supervisor, o todos si es admin) y excluye los de prueba. Las alertas
 * vienen ordenadas por vencimiento: lo más atrasado primero.
 */
export async function listarRondaAlertasObjetivo(
  objetivoId: string | null,
  estado?: EstadoRondaAlerta,
): Promise<ResultadoRondas<RespuestaRondaAlertas>> {
  const { data, error } = await supabase.rpc('listar_ronda_alertas_objetivo', {
    p_objetivo_id: objetivoId,
    p_estado: estado ?? null,
  })

  if (error) {
    return fallaRpc('listar_ronda_alertas_objetivo', error, 'No se pudieron cargar las alertas de rondas.')
  }

  const bruto = (data ?? {}) as Partial<RespuestaRondaAlertas>
  return {
    data: {
      contexto: (bruto.contexto ?? 'sin_permiso') as ContextoRondaAlertas,
      alertas: Array.isArray(bruto.alertas) ? (bruto.alertas as RondaAlerta[]) : [],
    },
    error: null,
  }
}

/** Alertas de rondas de todos los objetivos del alcance del usuario. */
export function listarRondaAlertasAlcance(
  estado?: EstadoRondaAlerta,
): Promise<ResultadoRondas<RespuestaRondaAlertas>> {
  return listarRondaAlertasObjetivo(null, estado)
}

export interface ResumenRondasAlcance {
  /** Alertas pendientes: todo lo que espera intervención del supervisor. */
  pendientes: number
  /** Incumplimientos propiamente dichos: excluye las suspensiones declaradas. */
  incumplidas: number
  /** Suspensiones declaradas por el vigilador, todavía sin resolver. */
  suspendidas: number
  /** Objetivos distintos con al menos una alerta pendiente. */
  objetivosAfectados: number
}

/**
 * Indicadores de rondas del panel principal.
 *
 * Se derivan del mismo listado que alimenta el panel de pendientes, a propósito:
 * una RPC de resumen aparte sería una segunda fuente de verdad que podría
 * discrepar del detalle que el usuario ve al hacer clic.
 */
export function resumirRondasAlcance(alertas: RondaAlerta[]): ResumenRondasAlcance {
  const pendientes = alertas.filter(a => a.estado === 'pendiente')
  return {
    pendientes: pendientes.length,
    incumplidas: pendientes.filter(a => a.tipo !== 'suspendida').length,
    suspendidas: pendientes.filter(a => a.tipo === 'suspendida').length,
    objetivosAfectados: new Set(pendientes.map(a => a.objetivo_id)).size,
  }
}

export type ContextoResolverAlerta =
  | 'registrada'
  | 'resuelta'
  | 'ya_resuelta'
  | 'sin_usuario'
  | 'no_encontrada'
  | 'sin_permiso'
  | 'accion_invalida'
  | 'comentario_requerido'
  | 'cierre_no_aplicable'
  // Propagados desde cerrar_ronda_bloqueada al delegar el cierre administrativo.
  | 'motivo_invalido'
  | 'ejecucion_no_bloqueada'
  | 'ejecucion_no_encontrada'
  // Resultado de la intervención (migración 20261115120000).
  | 'seguimiento'
  | 'duplicada'
  | 'conflicto'
  | 'requiere_resultado_definitivo'
  | 'resultado_invalido'
  | 'motivo_requerido'
  | 'motivo_invalido_resultado'
  | 'combinacion_invalida'
  | 'seguimiento_invalido'

export interface RespuestaResolverAlerta {
  contexto: ContextoResolverAlerta
  alerta_id: string | null
  /** En 'conflicto' y 'ya_resuelta': quién intervino último y qué decidió. */
  ultima_intervencion?: UltimaIntervencionAlerta | null
  seguimiento_hasta?: string | null
}

export interface OpcionesResultadoIntervencion {
  resultado: ResultadoIntervencion
  motivo: MotivoIntervencion
  /** Sólo con resultado 'seguimiento': 15 a 240 minutos (120 por defecto). */
  seguimientoMin?: number | null
  /**
   * Cuántas intervenciones tenía la alerta cuando se abrió el formulario. Si
   * cambió (otro supervisor intervino o la cerró), el servidor devuelve
   * 'conflicto' y no pisa lo que hizo el otro.
   */
  intervencionesEsperadas?: number | null
}

/**
 * Registra una intervención. Sin `opciones` es la llamada histórica (acción +
 * comentario); con `opciones` exige resultado y motivo.
 */
export async function resolverRondaAlerta(
  alertaId: string,
  accion: AccionRondaAlerta,
  comentario?: string,
  opciones?: OpcionesResultadoIntervencion,
): Promise<ResultadoRondas<RespuestaResolverAlerta>> {
  const args: Record<string, unknown> = {
    p_alerta_id: alertaId,
    p_accion: accion,
    p_comentario: comentario ?? null,
  }
  if (opciones) {
    args.p_resultado = opciones.resultado
    args.p_motivo = opciones.motivo
    args.p_seguimiento_minutos = opciones.resultado === 'seguimiento' ? (opciones.seguimientoMin ?? null) : null
    args.p_intervenciones_esperadas = opciones.intervencionesEsperadas ?? null
  }
  const { data, error } = await supabase.rpc('resolver_ronda_alerta', args)

  if (error) {
    return fallaRpc('resolver_ronda_alerta', error, 'No se pudo registrar la intervención.')
  }

  const bruto = (data ?? {}) as Partial<RespuestaResolverAlerta>
  return {
    data: {
      contexto: (bruto.contexto ?? 'no_encontrada') as ContextoResolverAlerta,
      alerta_id: bruto.alerta_id ?? null,
      ultima_intervencion: bruto.ultima_intervencion ?? null,
      seguimiento_hasta: bruto.seguimiento_hasta ?? null,
    },
    error: null,
  }
}

/** Mensaje para el supervisor tras intervenir. `null` cuando fue exitoso. */
export function mensajeContextoResolverAlerta(contexto: ContextoResolverAlerta): string | null {
  switch (contexto) {
    case 'registrada':
    case 'resuelta':
    case 'seguimiento':
    // El mismo clic llegó dos veces: la primera ya quedó registrada.
    case 'duplicada':
      return null
    case 'ya_resuelta':          return 'La alerta ya estaba resuelta.'
    case 'sin_usuario':          return 'No se pudo identificar tu usuario operativo.'
    case 'no_encontrada':        return 'Esa alerta ya no existe.'
    case 'sin_permiso':          return 'No tenés permiso para intervenir esta alerta.'
    case 'accion_invalida':      return 'La acción no es válida.'
    case 'comentario_requerido': return 'El comentario es obligatorio para esta acción.'
    case 'cierre_no_aplicable':  return 'El cierre administrativo requiere una ejecución asociada. Usá justificación o resuelta.'
    case 'motivo_invalido':      return 'El motivo del cierre debe tener al menos 10 caracteres.'
    case 'ejecucion_no_bloqueada': return 'La ronda no está en curso: la terminó el vigilador.'
    case 'ejecucion_no_encontrada': return 'La ejecución asociada ya no existe.'
    case 'conflicto':            return 'La alerta cambió mientras la mirabas: otra persona ya intervino. Revisá lo registrado antes de volver a intentar.'
    case 'requiere_resultado_definitivo': return 'Esta alerta ya tuvo un seguimiento: ahora corresponde un resultado definitivo (Resuelto o No resuelto).'
    case 'resultado_invalido':   return 'Elegí un resultado válido.'
    case 'motivo_requerido':     return 'Elegí el motivo.'
    case 'motivo_invalido_resultado': return 'El motivo no es válido.'
    case 'combinacion_invalida': return 'Ese motivo no corresponde a ese resultado.'
    case 'seguimiento_invalido': return 'El seguimiento puede durar entre 15 minutos y 4 horas.'
  }
}

/** "Ana Sup · Seguimiento · 14:05" — para el aviso de conflicto. */
export function describirUltimaIntervencion(
  u: UltimaIntervencionAlerta | null | undefined,
  horaDe: (iso: string) => string,
): string | null {
  if (!u) return null
  const quien = u.origen === 'sistema' ? 'Sistema' : (u.supervisor_nombre || 'Otro supervisor')
  const que = u.resultado === 'resuelto' ? 'Resuelto'
    : u.resultado === 'seguimiento' ? 'Seguimiento'
      : u.resultado === 'no_resuelto' ? 'No resuelto'
        : etiquetaAccionRondaAlerta(u.accion)
  return `${quien} · ${que} · ${horaDe(u.created_at)}`
}

// ── Suspender ronda (acción del vigilador) ────────────────────────────────────
// El vigilador declara que no puede realizar una ronda por una tarea, con motivo.
// Queda registrada como alerta 'suspendida' y el cron notifica al supervisor.

export type ContextoSuspenderRonda =
  | 'suspendida'
  | 'sin_turno_vigente'
  | 'motivo_invalido'
  | 'ronda_no_disponible'

export interface RespuestaSuspenderRonda {
  contexto: ContextoSuspenderRonda
  alerta_id: string | null
  ronda_nombre?: string | null
}

export async function suspenderRonda(
  rondaBaseId: string,
  motivo: string,
): Promise<ResultadoRondas<RespuestaSuspenderRonda>> {
  if (motivo.trim().length < 3) {
    return { data: null, error: 'Aclará brevemente la tarea que te impide hacer la ronda.' }
  }

  const { data, error } = await supabase.rpc('suspender_ronda', {
    p_ronda_base_id: rondaBaseId,
    p_motivo: motivo.trim(),
  })

  if (error) {
    return fallaRpc('suspender_ronda', error, 'No se pudo suspender la ronda.')
  }

  const bruto = (data ?? {}) as Partial<RespuestaSuspenderRonda>
  return {
    data: {
      contexto: (bruto.contexto ?? 'sin_turno_vigente') as ContextoSuspenderRonda,
      alerta_id: bruto.alerta_id ?? null,
      ronda_nombre: bruto.ronda_nombre ?? null,
    },
    error: null,
  }
}

export function mensajeContextoSuspenderRonda(contexto: ContextoSuspenderRonda): string | null {
  switch (contexto) {
    case 'suspendida':          return null
    case 'sin_turno_vigente':   return 'No tenés un turno vigente en este momento.'
    case 'motivo_invalido':     return 'Aclará brevemente la tarea que te impide hacer la ronda.'
    case 'ronda_no_disponible': return 'Esa ronda no corresponde a tu puesto actual.'
  }
}

// ── Acción principal de la recorrida (app del vigilador) ─────────────────────
//
// Para el vigilador iniciar una recorrida tiene que ser un toque, no un
// recorrido por tres pantallas. Esto decide qué dice y qué hace el botón
// principal de la tarjeta.
//
// NO decide si la ronda puede arrancar: eso lo resuelve iniciar_ronda() en el
// servidor, que sigue siendo la única autoridad sobre ventanas y pausas. Acá
// solo se elige el texto y si el botón está disponible, a partir de la ventana
// que ya vino calculada por rondas_ventanas_programadas.

export interface AccionRecorrida {
  /** Texto del botón o del aviso. */
  etiqueta: string
  /** false cuando todavía no corresponde arrancar o no hay nada que recorrer. */
  habilitada: boolean
  /** Motivo por el que no se puede arrancar, para mostrarlo al lado. */
  detalle: string | null
}

export function accionRecorrida(r: Pick<RondaGuardia,
  'cantidad_puntos' | 'habilitada_ahora' | 'ventana_inicio_hhmm'>): AccionRecorrida {
  if (r.cantidad_puntos === 0) {
    return {
      etiqueta: 'Sin puntos para recorrer',
      habilitada: false,
      detalle: 'Esta ronda todavía no tiene puntos cargados.',
    }
  }
  if (r.habilitada_ahora) {
    return { etiqueta: 'Iniciar recorrida', habilitada: true, detalle: null }
  }
  if (r.ventana_inicio_hhmm) {
    return {
      etiqueta: `Recorrida habilitada a las ${r.ventana_inicio_hhmm}`,
      habilitada: false,
      detalle: null,
    }
  }
  // Sin ventana por delante: al turno no le queda ninguna recorrida exigible.
  return {
    etiqueta: 'Sin recorridas pendientes',
    habilitada: false,
    detalle: 'No queda ninguna recorrida por hacer en este turno.',
  }
}

// ── Ventanas que genera una ronda ────────────────────────────────────────────
//
// Espejo en TypeScript de rondas_ventanas_programadas (Postgres). La autoridad
// sigue siendo la función SQL: esto NO genera obligaciones, sólo permite
// mostrarle al administrador qué va a producir su configuración antes de
// guardarla.
//
// La regla es: ventana = base + N·intervalo, mientras la ventana empiece antes
// de que termine el turno. `base` es la hora de inicio de la ronda reposicionada
// dentro del turno, o el inicio del turno si la ronda no tiene hora propia.
//
// Existe porque la pantalla decía que "Primera ronda" era una referencia futura
// que no generaba obligaciones — y era exactamente al revés: ancla todo el
// ciclo. Y porque una hora mal elegida puede dejar el turno sin ninguna ronda
// sin que nada avise.

export interface TurnoVentanaRonda {
  hora_inicio: string
  hora_fin: string
}

const minutosDelDia = (hora: string): number => {
  const [h, m] = hora.split(':').map(Number)
  return h * 60 + m
}

const comoHora = (minutos: number): string => {
  const m = ((minutos % 1440) + 1440) % 1440
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}

/**
 * Horarios ('HH:MM') que la ronda genera dentro de ese turno.
 *
 * Nocturnos: si el turno termina antes de empezar, el fin va al día siguiente;
 * y la hora base se empuja hacia adelante hasta caer dentro del turno. Es lo
 * mismo que hace el `while v_base < v_t_ini` de la función SQL.
 */
export function ventanasRondaEnTurno(
  turno: TurnoVentanaRonda,
  ronda: { hora_inicio?: string | null; intervalo_minutos: number },
): string[] {
  const intervalo = Number(ronda.intervalo_minutos)
  if (!Number.isFinite(intervalo) || intervalo <= 0) return []

  const inicioTurno = minutosDelDia(turno.hora_inicio)
  let finTurno = minutosDelDia(turno.hora_fin)
  if (finTurno <= inicioTurno) finTurno += 1440

  let base = ronda.hora_inicio ? minutosDelDia(ronda.hora_inicio) : inicioTurno
  while (base < inicioTurno) base += 1440

  const ventanas: string[] = []
  for (let n = 0; n <= 10000; n++) {
    const inicio = base + n * intervalo
    if (inicio >= finTurno) break
    ventanas.push(comoHora(inicio))
  }
  return ventanas
}

/**
 * Motivo por el que la configuración no generaría ninguna ronda, o null si
 * genera al menos una en algún turno de referencia.
 *
 * Sin turnos de referencia devuelve null: no se puede afirmar que esté mal una
 * configuración cuyo puesto todavía no tiene turnos.
 */
export function motivoRondaSinVentanas(
  ronda: { hora_inicio?: string | null; intervalo_minutos: number },
  turnos: TurnoVentanaRonda[],
): string | null {
  if (turnos.length === 0) return null
  const alguna = turnos.some(t => ventanasRondaEnTurno(t, ronda).length > 0)
  if (alguna) return null

  const ejemplo = turnos[0]
  const hora = ronda.hora_inicio ? ronda.hora_inicio.slice(0, 5) : 'el inicio del turno'
  return `Con esta configuración no se generaría ninguna ronda: la primera ronda (${hora}) `
    + `queda fuera del turno ${ejemplo.hora_inicio.slice(0, 5)}–${ejemplo.hora_fin.slice(0, 5)}. `
    + `Elegí una hora dentro del turno.`
}

// Vive en lib/coordenadas-mapa (sin dependencias de navegador) para poder
// usarse también desde /api/geo/ubicar.
export { parsearCoordenadasPegadas } from '@/lib/coordenadas-mapa'

// ── Regularización histórica de alertas de ronda ─────────────────────────────
//
// Cerrar en lote alertas viejas que son ciertas pero ya no son trabajo de hoy.
// No borra nada: cada cierre pasa por resolver_ronda_alerta, que deja su fila
// en ronda_alerta_intervenciones con actor, motivo y fecha.

/** Mínimo del motivo. Un "ok" no explica nada dentro de seis meses. */
export const REGULARIZACION_MOTIVO_MINIMO = 10

export function validarMotivoRegularizacion(motivo: string): string | null {
  const limpio = motivo.trim()
  if (limpio.length === 0) return 'El motivo es obligatorio.'
  if (limpio.length < REGULARIZACION_MOTIVO_MINIMO) {
    return `Explicá el motivo con al menos ${REGULARIZACION_MOTIVO_MINIMO} caracteres.`
  }
  return null
}

export type ContextoRegularizacion =
  | 'vista_previa'
  | 'aplicado'
  | 'sin_usuario'
  | 'fecha_requerida'
  | 'motivo_requerido'
  | 'tipo_invalido'

export interface ResumenRegularizacion {
  contexto: ContextoRegularizacion
  hasta: string | null
  total: number
  por_tipo: Record<string, number>
  por_objetivo: Record<string, number>
  regularizadas: number
  omitidas: number
}

export function mensajeContextoRegularizacion(contexto: ContextoRegularizacion): string | null {
  switch (contexto) {
    case 'sin_usuario':     return 'Tu sesión venció. Volvé a ingresar.'
    case 'fecha_requerida': return 'Elegí hasta qué fecha regularizar.'
    case 'motivo_requerido': return `El motivo es obligatorio y necesita al menos ${REGULARIZACION_MOTIVO_MINIMO} caracteres.`
    case 'tipo_invalido':   return 'Tipo de alerta no válido.'
    default:                return null
  }
}

/** Texto de la vista previa: qué se va a cerrar, antes de cerrarlo. */
export function resumenPrevioRegularizacion(r: ResumenRegularizacion): string {
  if (r.total === 0) return 'No hay alertas pendientes anteriores a esa fecha.'
  const tipos = Object.entries(r.por_tipo)
    .map(([tipo, n]) => `${n} ${etiquetaTipoRondaAlerta(tipo as TipoRondaAlerta)}`)
    .join(' · ')
  const objetivos = Object.keys(r.por_objetivo).length
  return `${r.total} alerta${r.total === 1 ? '' : 's'} en ${objetivos} objetivo${objetivos === 1 ? '' : 's'}`
    + (tipos ? ` — ${tipos}` : '')
}

function normalizarResumenRegularizacion(bruto: any): ResumenRegularizacion {
  return {
    contexto:      (bruto?.contexto ?? 'vista_previa') as ContextoRegularizacion,
    hasta:         bruto?.hasta ?? null,
    total:         Number(bruto?.total ?? 0),
    por_tipo:      (bruto?.por_tipo ?? {}) as Record<string, number>,
    por_objetivo:  (bruto?.por_objetivo ?? {}) as Record<string, number>,
    regularizadas: Number(bruto?.regularizadas ?? 0),
    omitidas:      Number(bruto?.omitidas ?? 0),
  }
}

/**
 * Vista previa (`soloConteo: true`, el default) o aplicación del lote.
 *
 * La vista previa NO modifica nada: sirve para mostrar a quién va a afectar
 * antes de confirmar. Aplicar exige motivo.
 */
/**
 * Cierra alertas pendientes vencidas dentro de un rango.
 *
 * Dos usos, el mismo acto: el saneamiento historico (sin `desde`) y el cierre
 * de la jornada (`desde` = hoy). Las rondas pendientes son un problema del dia,
 * no una deuda eterna, asi que lo normal es lo segundo.
 *
 * Cerrar NO dice que la ronda se haya hecho: la alerta conserva su tipo, que es
 * lo que despues alimenta "programadas vs realizadas vs no realizadas".
 */
export async function cerrarAlertasPendientes(params: {
  desde?: string | null
  hasta: string
  motivo?: string
  tipos?: TipoRondaAlerta[] | null
  objetivoId?: string | null
  soloConteo?: boolean
}): Promise<ResultadoRondas<ResumenRegularizacion>> {
  const soloConteo = params.soloConteo ?? true

  if (!soloConteo) {
    const errorMotivo = validarMotivoRegularizacion(params.motivo ?? '')
    if (errorMotivo) return { data: null, error: errorMotivo }
  }

  const { data, error } = await supabase.rpc('cerrar_ronda_alertas_pendientes', {
    p_desde:       params.desde ?? null,
    p_hasta:       params.hasta,
    p_motivo:      params.motivo ?? null,
    p_tipos:       params.tipos ?? null,
    p_objetivo_id: params.objetivoId ?? null,
    p_solo_conteo: soloConteo,
  })

  if (error) {
    return fallaRpc('cerrarAlertasPendientes', error, 'No se pudieron cerrar las alertas.')
  }

  const resumen = normalizarResumenRegularizacion(data)
  const mensaje = mensajeContextoRegularizacion(resumen.contexto)
  if (mensaje) return { data: null, error: mensaje }
  return { data: resumen, error: null }
}

// ── Centro de Rondas: una fila por ronda activa, sin entrar objetivo por objetivo ──
//
// Agrega lo que ya existe en vez de inventar una vista nueva: rondas_base,
// ronda_puntos, ronda_ejecuciones y ronda_alertas. Cuatro consultas para todo
// el alcance, no N por objetivo. Cada fila enlaza al MISMO editor de siempre.

export interface FilaCentroRondas {
  rondaId: string
  objetivoId: string
  objetivoNombre: string
  puestoId: string
  puestoNombre: string
  nombre: string
  activo: boolean
  cantidadPuntos: number
  intervaloMinutos: number
  /** null = sin hora fija: arranca con cada turno. */
  horaInicio: string | null
  ultimaEjecucion: string | null
  alertasPendientes: number
}

/** Cómo se lee el ancla del ciclo en la lista. */
export function etiquetaHoraInicioRonda(horaInicio: string | null): string {
  return horaInicio
    ? `Desde ${horaInicio.slice(0, 5)}`
    : 'Arranca con cada turno / mientras exista turno activo'
}

/**
 * Orden operativo del centro: primero lo que reclama atención.
 * Alertas pendientes, después las inactivas, después por objetivo y nombre.
 */
export function ordenarFilasCentroRondas(filas: FilaCentroRondas[]): FilaCentroRondas[] {
  return [...filas].sort((a, b) => {
    if (a.alertasPendientes !== b.alertasPendientes) return b.alertasPendientes - a.alertasPendientes
    if (a.activo !== b.activo) return a.activo ? -1 : 1
    const porObjetivo = a.objetivoNombre.localeCompare(b.objetivoNombre)
    if (porObjetivo !== 0) return porObjetivo
    return a.nombre.localeCompare(b.nombre)
  })
}

export async function listarCentroRondas(
  objetivoIds: string[],
): Promise<ResultadoRondas<FilaCentroRondas[]>> {
  if (objetivoIds.length === 0) return { data: [], error: null }

  const rondasRes = await supabase
    .from('rondas_base')
    .select('id, objetivo_id, puesto_id, nombre, intervalo_minutos, hora_inicio, activo, objetivo:objetivos(nombre), puesto:puestos(nombre)')
    .in('objetivo_id', objetivoIds)

  if (rondasRes.error) {
    return { data: null, error: mensajeError(rondasRes.error, 'No se pudieron cargar las rondas.') }
  }

  const rondas = (rondasRes.data ?? []) as any[]
  if (rondas.length === 0) return { data: [], error: null }
  const ids = rondas.map(r => r.id as string)

  // Puntos activos, alertas pendientes y última ejecución: en paralelo. Si
  // alguna falla se degrada a cero/null en vez de romper la pantalla entera —
  // ver la lista con un dato de menos es mejor que no verla.
  const [puntosRes, alertasRes, ejecRes] = await Promise.all([
    supabase.from('ronda_puntos').select('ronda_base_id').in('ronda_base_id', ids).eq('activo', true),
    supabase.from('ronda_alertas').select('ronda_base_id').in('ronda_base_id', ids).eq('estado', 'pendiente'),
    supabase.from('ronda_ejecuciones').select('ronda_base_id, iniciada_at').in('ronda_base_id', ids)
      .order('iniciada_at', { ascending: false }),
  ])

  const contar = (filas: any[] | null | undefined, campo = 'ronda_base_id'): Map<string, number> => {
    const m = new Map<string, number>()
    for (const fila of (filas ?? [])) {
      const k = fila[campo] as string
      m.set(k, (m.get(k) ?? 0) + 1)
    }
    return m
  }

  const puntos = contar(puntosRes.data as any[])
  const alertas = contar(alertasRes.data as any[])

  // Ya vienen ordenadas descendente: la primera de cada ronda es la última.
  const ultima = new Map<string, string>()
  for (const e of ((ejecRes.data ?? []) as any[])) {
    if (!ultima.has(e.ronda_base_id)) ultima.set(e.ronda_base_id, e.iniciada_at)
  }

  const filas: FilaCentroRondas[] = rondas.map(r => ({
    rondaId:           r.id,
    objetivoId:        r.objetivo_id,
    objetivoNombre:    r.objetivo?.nombre ?? '—',
    puestoId:          r.puesto_id,
    puestoNombre:      r.puesto?.nombre ?? '—',
    nombre:            r.nombre,
    activo:            Boolean(r.activo),
    cantidadPuntos:    puntos.get(r.id) ?? 0,
    intervaloMinutos:  Number(r.intervalo_minutos),
    horaInicio:        r.hora_inicio ?? null,
    ultimaEjecucion:   ultima.get(r.id) ?? null,
    alertasPendientes: alertas.get(r.id) ?? 0,
  }))

  return { data: ordenarFilasCentroRondas(filas), error: null }
}

export interface ResumenRondasObjetivo { total: number; activas: number }

/**
 * Cantidad de rondas (total y activas) por objetivo, para el control general
 * de Protocolos. RLS acota el alcance a lo que puede ver quien mira.
 */
export async function obtenerResumenRondasPorObjetivo(): Promise<ResultadoRondas<Record<string, ResumenRondasObjetivo>>> {
  const { data, error } = await supabase.from('rondas_base').select('objetivo_id, activo')
  if (error) {
    return { data: null, error: mensajeError(error, 'No se pudo cargar el resumen de rondas.') }
  }
  const resumen: Record<string, ResumenRondasObjetivo> = {}
  for (const fila of (data ?? []) as { objetivo_id: string | null; activo: boolean | null }[]) {
    if (!fila.objetivo_id) continue
    const r = resumen[fila.objetivo_id] ?? (resumen[fila.objetivo_id] = { total: 0, activas: 0 })
    r.total += 1
    if (fila.activo) r.activas += 1
  }
  return { data: resumen, error: null }
}

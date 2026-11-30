'use client'
import { useState, useEffect, useRef, useCallback } from 'react'
import { mensajeErrorFoto, prepararFotoOperativa } from '@/lib/comprimir-imagen'
import { useRouter } from 'next/navigation'
import { calcAlertaEntrada, calcDistancia, supabase } from '@/lib/supabase'
import { ESTADOS_SIN_OBLIGACION } from '@/lib/revision-operativa'
import NuevaPassword from '@/components/auth/NuevaPassword'
import { consultarCambioPassword } from '@/lib/acceso-password-dni'
import { activarNotificacionesPush } from '@/lib/push-client'
import { MINUTOS_AVISO_SALIDA_ANTICIPADA, minutosHastaFinDeTurno, textoAvisoSalidaAnticipada } from '@/lib/salida-anticipada'
import EstadoNotificaciones from '@/components/push/EstadoNotificaciones'
import AvisoEvaluacion from '@/components/desempeno/AvisoEvaluacion'
import AvisoEstatuto from '@/components/estatuto/AvisoEstatuto'
import AvisoDocumentacion from '@/components/documentacion/AvisoDocumentacion'
import CompletarLegajo from '@/components/guardia/CompletarLegajo'
import { cargarPendiente, type PendienteLegajo } from '@/lib/completar-legajo'
import PedidoCredencial from '@/components/guardia/PedidoCredencial'
import AvisoTramite from '@/components/guardia/AvisoTramite'
import { track, getDeviceContext, initTelemetry } from '@/lib/telemetry'
import {
  GPS_INGRESO_TIMEOUT_MS,
  TOPE_ESPERA_GPS_CONFIRMAR_MS,
  lanzarGpsEnSegundoPlano,
  type GpsEnSegundoPlano,
} from '@/lib/gps-ingreso'
import RondasGuardiaPanel from '@/components/rondas/RondasGuardiaPanel'
import ResumenJornadaModal from '@/components/guardia/ResumenJornadaModal'
import LectorProtocolo from '@/components/protocolos/LectorProtocolo'
import AvisoProtocoloIngreso from '@/components/protocolos/AvisoProtocoloIngreso'
import RondaGuiadaCaptura from '@/components/configuracion-guiada/RondaGuiadaCaptura'
import { configuracionGuiadaVisible } from '@/lib/tablero-gerencia/acceso'
import { limpiarProtocolosLocales, useProtocolosVigilador } from '@/components/protocolos/useProtocolosVigilador'
import { documentosDeTurno } from '@/lib/protocolos'
import TareasTurnoVigilador from '@/components/tareas/TareasTurnoVigilador'
import { progreso as progresoTareas } from '@/lib/tareas-turno'
import type { TareaDelTurno } from '@/lib/tareas-turno'
import { cargarMisTareas } from '@/lib/tareas-turno-datos'
import { normalizarTelefonoAr, mostrarTelefono } from '@/lib/telefono-ar'
import {
  COLUMNAS_REGISTRO_VIGILADOR, catalogoDesactualizado, leerCatalogoTurnos, type CatalogoTurnos,
} from '@/lib/catalogo-vigilador'
import { INTERVALO_PLANILLA_MS, registrarActualizacion } from '@/lib/refresco-movil'
import { useRefrescoAutomatico } from '@/components/movil/useRefrescoAutomatico'
import DiagnosticoDispositivo from '@/components/movil/DiagnosticoDispositivo'
import {
  borrarFlujo, borrarFotosDe, guardarFlujo, guardarFotoPendiente, leerFlujo, leerFotoPendiente, purgarFotosPendientes,
} from '@/lib/pendientes-camara'

// ── CONSTANTES ────────────────────────────────────────────────
const INGRESO_PENDIENTE_KEY = 'mercosur_ingreso_pendiente'
const INGRESO_EXPIRACION_MS = 30 * 60 * 1000

// ── TIPOS ─────────────────────────────────────────────────────
interface Turno {
  id: string
  guardia_id?: string | null
  guardia_original_id?: string | null
  fecha: string
  hora_inicio: string
  hora_fin: string
  objetivo_id: string
  puesto_id?: string | null
  estado: string
}

interface Objetivo {
  id: string
  nombre: string
  direccion?: string
  lat?: number
  lng?: number
  radio_metros?: number
  /** Objetivo pausado: el turno se conserva pero no se puede fichar el ingreso. */
  estado?: string | null
}

interface Puesto {
  id: string
  nombre: string
}

interface Registro {
  id: string
  turno_id: string
  guardia_id: string
  hora_entrada_real: string
  hora_salida_real?: string
  horas_trabajadas?: number
  latitud_ingreso?: number
  longitud_ingreso?: number
  precision_ingreso?: number
  latitud_egreso?: number
  longitud_egreso?: number
  precision_egreso?: number
  lat_entrada?: number
  lng_entrada?: number
  lat_salida?: number
  lng_salida?: number
  distancia_ingreso_metros?: number | null
  gps_ingreso_estado?: GpsEstadoRadio | string | null
  distancia_egreso_metros?: number | null
  gps_egreso_estado?: GpsEstadoRadio | string | null
}

interface GpsData {
  latitude: number
  longitude: number
  accuracy: number
}

type GpsPermissionState = 'checking' | 'granted' | 'prompt' | 'denied' | 'unsupported'
type GpsEstadoRadio = 'dentro_radio' | 'fuera_radio' | 'objetivo_sin_gps' | 'gps_no_disponible'
type IngresoFase = 'idle' | 'gps' | 'foto_libro' | 'foto_uniforme' | 'preview' | 'confirmando'

interface AuditoriaRadioGps {
  estado: GpsEstadoRadio
  distancia: number | null
  radio: number | null
}

// ── HELPERS ───────────────────────────────────────────────────
function calcHorasTrabajadas(entrada: string, salida: string): number {
  const [h1, m1] = entrada.split(':').map(Number)
  const [h2, m2] = salida.split(':').map(Number)
  let minutos = (h2 * 60 + m2) - (h1 * 60 + m1)
  if (minutos < 0) minutos += 1440
  return Math.round((minutos / 60) * 100) / 100
}

function fechaHoy(): string {
  return new Date().toLocaleDateString('sv-SE')
}

function fechaDDMMYYYY(fecha?: string | null): string {
  if (!fecha) return '—'

  const [year, month, day] = fecha.slice(0, 10).split('-')
  return year && month && day ? `${day}/${month}/${year}` : '—'
}

function fechaHoraTurno(fecha: string, hora: string): Date | null {
  const [year, month, day] = fecha.slice(0, 10).split('-').map(Number)
  const [hours, minutes, seconds = 0] = hora.split(':').map(Number)

  if (![year, month, day, hours, minutes, seconds].every(Number.isFinite)) return null

  return new Date(year, month - 1, day, hours, minutes, seconds)
}

function fechaFinTurno(turno: Turno): Date | null {
  const inicioTurno = fechaHoraTurno(turno.fecha, turno.hora_inicio)
  const finTurno = fechaHoraTurno(turno.fecha, turno.hora_fin)
  if (!inicioTurno || !finTurno) return null

  if (finTurno <= inicioTurno) {
    finTurno.setDate(finTurno.getDate() + 1)
  }

  return finTurno
}

function turnoFueReasignado(turno: Turno, guardiaId: string): boolean {
  return Boolean(
    turno.guardia_original_id &&
    turno.guardia_original_id === guardiaId &&
    turno.guardia_id &&
    turno.guardia_id !== guardiaId
  )
}

// Sólo decide sobre el INGRESO. El egreso va por otro camino a propósito: si
// pausan un objetivo con el vigilador adentro, ya fichado, tiene que poder
// registrar la salida igual. Bloquearlo lo dejaría sin cerrar el turno.
function mensajeBloqueoFichaje(
  turno: Turno,
  guardiaId: string,
  ahora: Date,
  objetivo?: { estado?: string | null } | null,
): string | null {
  if (turnoFueReasignado(turno, guardiaId)) {
    return 'Su turno fue reasignado por supervisión.'
  }

  // Objetivo pausado: el turno se conserva pero está fuera de operación. Mismo
  // criterio que el servidor (objetivos.estado = 'activo'). Sin el dato no se
  // bloquea: no dejar a nadie sin fichar por una consulta incompleta.
  if (objetivo && (objetivo.estado ?? 'activo') !== 'activo') {
    return 'Este objetivo está temporalmente fuera de servicio. Contacte al supervisor.'
  }

  const inicioTurno = fechaHoraTurno(turno.fecha, turno.hora_inicio)
  const finTurno = fechaFinTurno(turno)
  if (!inicioTurno || !finTurno) return 'No se pudo validar el horario del turno.'

  const desde = new Date(inicioTurno.getTime() - 30 * 60 * 1000)
  if (ahora < desde) return 'Fuera de horario de fichaje. Contacte al supervisor.'
  if (ahora > finTurno) return 'El turno ya finalizó. Contacte al supervisor.'

  return null
}

type EstadoTarjetaTurno =
  | 'pendiente'
  | 'cubierto'
  | 'ingreso_anticipado'
  | 'en_turno'
  | 'salida_pendiente'
  | 'completado'

// Estado que muestra la tarjeta del turno. El fichaje solo no alcanza: se puede
// dar presente hasta 30 minutos antes del inicio, y el registro queda abierto
// después del fin mientras no haya egreso. En esos dos tramos el turno no está
// vigente para el servidor, que habilita las rondas únicamente dentro de
// [hora_inicio, hora_fin); anunciar "En turno" ahí contradecía al panel de
// rondas. Se usan los mismos constructores de fecha/hora que el resto del
// componente para que el límite sea el mismo que ya valida el fichaje.
function estadoTarjetaTurno(turno: Turno, reg: Registro | undefined, ahora: Date): EstadoTarjetaTurno {
  if (reg?.hora_salida_real) return 'completado'

  if (reg) {
    const inicioTurno = fechaHoraTurno(turno.fecha, turno.hora_inicio)
    const finTurno = fechaFinTurno(turno)
    // Sin horario utilizable no se puede afirmar nada más preciso que el fichaje.
    if (!inicioTurno || !finTurno) return 'en_turno'

    if (ahora < inicioTurno) return 'ingreso_anticipado'
    if (ahora >= finTurno) return 'salida_pendiente'
    return 'en_turno'
  }

  return turno.estado === 'cubierto' ? 'cubierto' : 'pendiente'
}

async function consultarPermisoGps(): Promise<GpsPermissionState> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) return 'unsupported'

  try {
    if (!navigator.permissions?.query) return 'prompt'

    const status = await navigator.permissions.query({ name: 'geolocation' as PermissionName })
    return status.state as GpsPermissionState
  } catch {
    return 'prompt'
  }
}

// Resultado enriquecido de adquisición GPS: incluye causa del fallo y tiempo de adquisición.
type GpsAcquireResult =
  | { ok: true;  data: GpsData; acq_ms: number }
  | { ok: false; reason: 'denied' | 'timeout' | 'unavailable' | 'unsupported'; acq_ms: number }

function adquirirGps(timeoutMs = 10000): Promise<GpsAcquireResult> {
  const t0 = Date.now()
  if (typeof navigator === 'undefined' || !navigator.geolocation)
    return Promise.resolve({ ok: false, reason: 'unsupported', acq_ms: 0 })

  return new Promise(resolve => {
    navigator.geolocation.getCurrentPosition(
      pos => resolve({
        ok: true,
        data: { latitude: pos.coords.latitude, longitude: pos.coords.longitude, accuracy: pos.coords.accuracy },
        acq_ms: Date.now() - t0,
      }),
      err => {
        const reason = err.code === 1 ? 'denied' : err.code === 3 ? 'timeout' : 'unavailable'
        resolve({ ok: false, reason, acq_ms: Date.now() - t0 })
      },
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 0 }
    )
  })
}

function esErrorColumnaGps(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false

  const message = 'message' in error ? String((error as { message: unknown }).message) : ''
  const details = 'details' in error ? String((error as { details: unknown }).details) : ''
  const hint = 'hint' in error ? String((error as { hint: unknown }).hint) : ''

  return /latitud_ingreso|longitud_ingreso|precision_ingreso|latitud_egreso|longitud_egreso|precision_egreso|distancia_ingreso_metros|gps_ingreso_estado|distancia_egreso_metros|gps_egreso_estado/i
    .test(`${message} ${details} ${hint}`)
}

function numeroGps(value: unknown): number | null {
  const numero = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN
  return Number.isFinite(numero) ? numero : null
}

function gpsRegistro(registro: Registro | undefined, tipo: 'ingreso' | 'egreso') {
  if (!registro) return null

  const lat = tipo === 'ingreso'
    ? numeroGps(registro.latitud_ingreso ?? registro.lat_entrada)
    : numeroGps(registro.latitud_egreso ?? registro.lat_salida)
  const lng = tipo === 'ingreso'
    ? numeroGps(registro.longitud_ingreso ?? registro.lng_entrada)
    : numeroGps(registro.longitud_egreso ?? registro.lng_salida)
  const precision = tipo === 'ingreso'
    ? numeroGps(registro.precision_ingreso)
    : numeroGps(registro.precision_egreso)

  return lat !== null && lng !== null ? { lat, lng, precision } : null
}

function objetivoGps(objetivo?: Objetivo | null) {
  const lat = numeroGps(objetivo?.lat)
  const lng = numeroGps(objetivo?.lng)
  const radio = numeroGps(objetivo?.radio_metros)

  return lat !== null && lng !== null && radio !== null && radio > 0
    ? { lat, lng, radio }
    : null
}

function calcularAuditoriaRadioGps(gps: GpsData | null, objetivo?: Objetivo | null): AuditoriaRadioGps {
  if (!gps) return { estado: 'gps_no_disponible', distancia: null, radio: null }

  const destino = objetivoGps(objetivo)
  if (!destino) return { estado: 'objetivo_sin_gps', distancia: null, radio: null }

  const distancia = calcDistancia(gps.latitude, gps.longitude, destino.lat, destino.lng)

  return {
    estado: distancia <= destino.radio ? 'dentro_radio' : 'fuera_radio',
    distancia: Math.round(distancia),
    radio: destino.radio,
  }
}

function distanciaTexto(distancia?: number | null): string {
  const valor = numeroGps(distancia)
  return valor !== null ? `${Math.round(valor).toLocaleString('es-AR')} m` : '—'
}

function precisionTexto(precision?: number | null): string {
  const valor = numeroGps(precision)
  return valor !== null ? ` · Precisión ${Math.round(valor)} m` : ''
}

function mensajeAuditoriaRadio(auditoria: AuditoriaRadioGps, gps?: GpsData | null): string {
  const precision = precisionTexto(gps?.accuracy)

  if (auditoria.estado === 'dentro_radio') {
    return `GPS OK · Dentro del radio · Distancia ${distanciaTexto(auditoria.distancia)}${precision}`
  }

  if (auditoria.estado === 'fuera_radio') {
    return `GPS FUERA DEL OBJETIVO · Distancia ${distanciaTexto(auditoria.distancia)} · Radio permitido ${distanciaTexto(auditoria.radio)}${precision}`
  }

  if (auditoria.estado === 'objetivo_sin_gps') {
    return 'GPS registrado · Objetivo sin ubicación configurada'
  }

  return 'GPS no disponible, asistencia registrada sin ubicación.'
}

function estadoAuditoriaRegistro(registro: Registro | undefined, tipo: 'ingreso' | 'egreso'): GpsEstadoRadio | string | null | undefined {
  return tipo === 'ingreso' ? registro?.gps_ingreso_estado : registro?.gps_egreso_estado
}

function distanciaAuditoriaRegistro(registro: Registro | undefined, tipo: 'ingreso' | 'egreso'): number | null {
  return numeroGps(tipo === 'ingreso' ? registro?.distancia_ingreso_metros : registro?.distancia_egreso_metros)
}

function auditoriaGps(registro: Registro | undefined, tipo: 'ingreso' | 'egreso', objetivo?: Objetivo | null): string {
  const gps = gpsRegistro(registro, tipo)
  if (!gps) return '⚠ Sin GPS'

  const estado = estadoAuditoriaRegistro(registro, tipo)
  const distancia = distanciaAuditoriaRegistro(registro, tipo)
  const destino = objetivoGps(objetivo)
  const precision = precisionTexto(gps.precision)

  if (estado === 'dentro_radio') {
    return `📍 Dentro del radio · Distancia ${distanciaTexto(distancia)}${precision}`
  }

  if (estado === 'fuera_radio') {
    return `⚠ GPS fuera del objetivo · Distancia ${distanciaTexto(distancia)} · Radio ${distanciaTexto(destino?.radio)}${precision}`
  }

  if (estado === 'objetivo_sin_gps') {
    return '📍 GPS registrado · Objetivo sin ubicación configurada'
  }

  if (estado === 'gps_no_disponible') return '⚠ Sin GPS'

  return `📍 GPS registrado · Sin validación de radio${precision}`
}
// ── ESTILOS ───────────────────────────────────────────────────
const S: Record<string, React.CSSProperties> = {
  container: {
    minHeight: '100vh',
    background: '#0a0e1a',
    fontFamily: 'DM Sans, sans-serif',
    color: '#e2e8f0',
    paddingBottom: 32,
  },
  header: {
    background: '#111827',
    borderBottom: '1px solid #1e2d42',
    padding: '16px 20px',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  brand: {
    fontFamily: 'Syne, sans-serif',
    fontSize: 14,
    fontWeight: 800,
    color: '#f59e0b',
  },
  body: {
    padding: '20px 16px',
    maxWidth: 480,
    margin: '0 auto',
  },
  card: {
    background: '#111827',
    border: '1px solid #1e2d42',
    borderRadius: 14,
    padding: 20,
    marginBottom: 14,
  },
  label: {
    fontSize: 11,
    color: '#64748b',
    textTransform: 'uppercase' as const,
    letterSpacing: 1,
    fontWeight: 600,
    marginBottom: 4,
  },
  objetivo: {
    fontFamily: 'Syne, sans-serif',
    fontSize: 18,
    fontWeight: 800,
    color: '#e2e8f0',
    marginBottom: 4,
  },
  horario: {
    fontFamily: 'Syne, sans-serif',
    fontSize: 28,
    fontWeight: 800,
    color: '#f59e0b',
    marginBottom: 16,
  },
  btn: {
    width: '100%',
    padding: '16px',
    borderRadius: 12,
    fontSize: 16,
    fontWeight: 700,
    cursor: 'pointer',
    border: 'none',
    fontFamily: 'Syne, sans-serif',
    transition: 'opacity 0.15s',
  },
  btnPresente: {
    background: '#10b981',
    color: '#fff',
  },
  btnSalida: {
    background: '#f59e0b',
    color: '#000',
  },
  btnDisabled: {
    background: '#1e2d42',
    color: '#64748b',
    cursor: 'not-allowed',
  },
  input: {
    width: '100%',
    background: '#1a2235',
    border: '1px solid #1e2d42',
    borderRadius: 10,
    padding: '12px 14px',
    color: '#e2e8f0',
    fontSize: 14,
    outline: 'none',
  },
  badge: (tipo: string): React.CSSProperties => {
    const map: Record<string, { bg: string, color: string }> = {
      presente:   { bg: 'rgba(16,185,129,.15)',  color: '#10b981' },
      completado: { bg: 'rgba(16,185,129,.15)',  color: '#10b981' },
      programado: { bg: 'rgba(100,116,139,.15)', color: '#94a3b8' },
      cubierto:   { bg: 'rgba(16,185,129,.15)',  color: '#10b981' },
      en_turno:   { bg: 'rgba(16,185,129,.15)',  color: '#10b981' },
      // Ingreso registrado y salida disponible, pero el turno no está corriendo:
      // ámbar para que no se lea como "En turno".
      ingreso_anticipado: { bg: 'rgba(245,158,11,.15)', color: '#f59e0b' },
      salida_pendiente:   { bg: 'rgba(245,158,11,.15)', color: '#f59e0b' },
    }
    const c = map[tipo] || { bg: 'rgba(100,116,139,.15)', color: '#94a3b8' }
    return {
      display: 'inline-block',
      padding: '3px 10px',
      borderRadius: 20,
      fontSize: 11,
      fontWeight: 700,
      background: c.bg,
      color: c.color,
    }
  },
  row: {
    display: 'flex',
    gap: 12,
    marginBottom: 8,
  },
  col: {
    flex: 1,
    background: '#1a2235',
    borderRadius: 10,
    padding: '10px 14px',
  },
  colLabel: {
    fontSize: 10,
    color: '#64748b',
    textTransform: 'uppercase' as const,
    letterSpacing: 1,
    marginBottom: 4,
  },
  colValue: {
    fontFamily: 'Syne, sans-serif',
    fontSize: 16,
    fontWeight: 700,
    color: '#f59e0b',
  },
  alert: (tipo: 'ok' | 'warn' | 'error'): React.CSSProperties => ({
    padding: '12px 16px',
    borderRadius: 10,
    fontSize: 13,
    fontWeight: 500,
    marginBottom: 14,
    background: tipo === 'ok' ? 'rgba(16,185,129,.1)' : tipo === 'warn' ? 'rgba(245,158,11,.1)' : 'rgba(239,68,68,.1)',
    border: `1px solid ${tipo === 'ok' ? 'rgba(16,185,129,.3)' : tipo === 'warn' ? 'rgba(245,158,11,.3)' : 'rgba(239,68,68,.3)'}`,
    color: tipo === 'ok' ? '#10b981' : tipo === 'warn' ? '#f59e0b' : '#ef4444',
  }),
  empty: {
    textAlign: 'center' as const,
    padding: '48px 20px',
    color: '#64748b',
  },
  sinTurnos: {
    fontSize: 36,
    marginBottom: 12,
  },
  overlay: {
    position: 'fixed' as const,
    inset: 0,
    background: 'rgba(10,14,26,0.97)',
    zIndex: 1000,
    display: 'flex',
    alignItems: 'flex-start',
    justifyContent: 'center',
    padding: 20,
    overflowY: 'auto' as const,
  },
  overlayCard: {
    background: '#111827',
    border: '1px solid #1e2d42',
    borderRadius: 16,
    padding: 24,
    width: '100%',
    maxWidth: 420,
    marginTop: 'auto' as const,
    marginBottom: 'auto' as const,
  },
  overlayTitle: {
    fontFamily: 'Syne, sans-serif',
    fontSize: 20,
    fontWeight: 800,
    color: '#e2e8f0',
    marginBottom: 12,
  } as React.CSSProperties,
  overlayStep: {
    fontSize: 11,
    color: '#64748b',
    textTransform: 'uppercase' as const,
    letterSpacing: 1,
    fontWeight: 600,
    marginBottom: 6,
  },
}

// ── COMPONENTE PRINCIPAL ──────────────────────────────────────
export default function GuardiaMobile({ user }: { user: any }) {
  const router = useRouter()
  const [turnos, setTurnos]       = useState<Turno[]>([])
  const [objetivos, setObjetivos] = useState<Objetivo[]>([])
  const [registros, setRegistros] = useState<Registro[]>([])
  const [puestos, setPuestos]     = useState<Puesto[]>([])
  // Protocolo del objetivo (Etapa 1): lectura y confirmación por versión.
  // Nunca bloquea el fichaje; la base decide qué le corresponde a cada uno.
  const protocolos = useProtocolosVigilador(turnos.map(t => t.id).join(','))
  // Tareas del turno (desde el protocolo, activadas por Gerencia). Requieren
  // conexión; si fallan, no aparecen y el resto de la pantalla sigue igual.
  const [tareasPorTurno, setTareasPorTurno] = useState<Record<string, TareaDelTurno[]>>({})
  const [tareasAbiertas, setTareasAbiertas] = useState<string | null>(null)
  const recargarTareas = useCallback(async () => {
    const r = await cargarMisTareas()
    if (r.error || !r.data) return
    setTareasPorTurno(Object.fromEntries(r.data.map(t => [t.turno_id, t.tareas])))
  }, [])
  const claveTurnosTareas = turnos.map(t => t.id).join(',')
  useEffect(() => { void recargarTareas() }, [claveTurnosTareas, recargarTareas])
  // Resumen post-egreso (continuidad): se abre solo, apenas se registra la
  // salida. Si no se responde y se cierra la app, sigue disponible en Mi
  // Planilla — no hay otro lugar donde vivan estos datos.
  const [resumenTurnoId, setResumenTurnoId] = useState<string | null>(null)
  const [loading, setLoading]     = useState(true)
  const [fichando, setFichando]   = useState<string | null>(null)
  const [mensaje, setMensaje]     = useState<{ texto: string, tipo: 'ok' | 'warn' | 'error' } | null>(null)
  const [perfilAbierto, setPerfilAbierto] = useState(false)
  const [ahora, setAhora] = useState(() => new Date())
  const [permisoGps, setPermisoGps] = useState<GpsPermissionState>('checking')
  const [activandoPush, setActivandoPush] = useState(false)
  const [ingresoFase, setIngresoFase] = useState<IngresoFase>('idle')
  const [ingresoTurno, setIngresoTurno] = useState<Turno | null>(null)
  const [ingresoGps, setIngresoGps] = useState<GpsData | null>(null)
  // GPS del ingreso en segundo plano (lib/gps-ingreso): no bloquea las fotos.
  const [gpsIngresoEstado, setGpsIngresoEstado] = useState<'obteniendo' | 'ok' | 'sin_gps' | null>(null)
  const gpsIngresoRef = useRef<GpsEnSegundoPlano<GpsAcquireResult> | null>(null)
  const [fotoLibro, setFotoLibro] = useState<{ file: File; url: string } | null>(null)
  const [fotoUniforme, setFotoUniforme] = useState<{ file: File; url: string } | null>(null)
  // Versión ya preparada (comprimida) de cada foto, calculada apenas se saca y
  // guardada como pendiente en IndexedDB: si el sistema mata la pestaña al abrir
  // la otra cámara, la foto anterior no se pierde. `origen` es el File de la
  // cámara al que corresponde (si se retoma, deja de coincidir y se recalcula).
  const fotosPreparadasRef = useRef<{
    libro?: { origen: File; lista: File; comprimida: boolean }
    uniforme?: { origen: File; lista: File; comprimida: boolean }
  }>({})
  const inputLibroRef = useRef<HTMLInputElement>(null)
  const inputUniformeRef = useRef<HTMLInputElement>(null)
  const [ingresoRestaurado, setIngresoRestaurado] = useState(false)
  // Se incrementa al confirmar un ingreso: le pide al panel de rondas una única
  // recarga inmediata, sin agregar polling ni listeners.
  const [rondasRecarga, setRondasRecarga] = useState(0)
  const ingresoIntentoId = useRef<string | null>(null)
  const restorationAttempted = useRef(false)
  const ingresoStartTime = useRef<number | null>(null)
  const [refrescando, setRefrescando] = useState(false)
  const [errorCarga, setErrorCarga] = useState<string | null>(null)
  const [ultimaActualizacion, setUltimaActualizacion] = useState<Date | null>(null)

  // Deep link de ronda (WhatsApp/push → /dashboard?ronda=<id>…). El destino
  // sobrevive por el propio query param; sessionStorage es sólo respaldo por si
  // el flujo de login lo perdiera. Se lee una vez al montar.
  const [deepLinkRonda] = useState<string | null>(() => {
    try {
      const r = new URLSearchParams(window.location.search).get('ronda')
      if (r) { try { sessionStorage.setItem('deeplink_ronda', r) } catch {} ; return r }
      return sessionStorage.getItem('deeplink_ronda')
    } catch { return null }
  })

  // Captura de teléfono del vigilador (para avisos por WhatsApp). Decisión de
  // Juan (09/2026): es OBLIGATORIO y funciona como COMPUERTA. Si no hay número
  // válido, el modal se muestra y no se puede saltear —sin "más tarde", sin
  // snooze, sin cerrar. Lo ÚNICO que lo apaga es guardar un número válido
  // (`telValido`). La única excepción es AUTOMÁTICA: no se muestra mientras hay
  // un flujo crítico en curso (fichaje: `ingresoFase`/`fichando`), para no
  // interrumpirlo; al terminar, vuelve a exigirse (ver el render).
  const [telValido, setTelValido] = useState<boolean>(() => {
    // El teléfono propio llega por usuarios_datos_personales (F-06, AppShell). Si
    // la clave no está, no se pudo consultar: no se sabe, y no se exige (la
    // compuerta vuelve a evaluarse en el próximo ingreso).
    if (user?.telefono === undefined) return true
    try { return Boolean(normalizarTelefonoAr(user.telefono).e164) } catch { return true }
  })
  const [telModalAbierto, setTelModalAbierto] = useState(false)
  // Cambio obligatorio de la contraseña inicial (DNI). Si la consulta falla, no se pide.
  const [passModalAbierto, setPassModalAbierto] = useState(false)
  useEffect(() => {
    let vivo = true
    void consultarCambioPassword().then(p => { if (vivo && p?.obligatorio) setPassModalAbierto(true) })
    return () => { vivo = false }
  }, [])
  // "Primero tengo que fichar": el aviso se aparta para que pueda fichar y vuelve
  // al terminar el fichaje (o a los 15 minutos si no fichó). Nunca bloquea un fichaje.
  const [passPausado, setPassPausado] = useState(false)
  const passTimerRef = useRef<number | null>(null)
  const pausarPassParaFichar = useCallback(() => {
    setPassPausado(true)
    if (passTimerRef.current) window.clearTimeout(passTimerRef.current)
    passTimerRef.current = window.setTimeout(() => setPassPausado(false), 15 * 60 * 1000)
  }, [])
  useEffect(() => () => { if (passTimerRef.current) window.clearTimeout(passTimerRef.current) }, [])
  // "Completá tu legajo" (datos + DNI + credencial). Lo decide la base
  // (mi_legajo_pendiente); si la consulta falla, no se pide. "Más tarde" lo
  // cierra por esta sesión (máx. 3 veces, lo cuenta la base). Igual que la
  // contraseña: nunca durante un fichaje y "Primero tengo que fichar" lo aparta.
  const [legajoPendiente, setLegajoPendiente] = useState<PendienteLegajo | null>(null)
  const [legajoPausado, setLegajoPausado] = useState(false)
  useEffect(() => {
    let vivo = true
    let pospuesto = false
    try { pospuesto = sessionStorage.getItem('completar_legajo_pospuesto') === '1' } catch { /* sin almacenamiento */ }
    if (pospuesto) return
    void cargarPendiente().then(p => { if (vivo && p.pedir) setLegajoPendiente(p) })
    return () => { vivo = false }
  }, [])
  const cerrarCompletarLegajo = useCallback(() => {
    try { sessionStorage.setItem('completar_legajo_pospuesto', '1') } catch { /* nada */ }
    setLegajoPendiente(null)
  }, [])
  const legajoTimerRef = useRef<number | null>(null)
  const pausarLegajoParaFichar = useCallback(() => {
    setLegajoPausado(true)
    if (legajoTimerRef.current) window.clearTimeout(legajoTimerRef.current)
    legajoTimerRef.current = window.setTimeout(() => setLegajoPausado(false), 15 * 60 * 1000)
  }, [])
  useEffect(() => () => { if (legajoTimerRef.current) window.clearTimeout(legajoTimerRef.current) }, [])
  const fichajeEnCursoRef = useRef(false)
  useEffect(() => {
    const enCurso = ingresoFase !== 'idle' || fichando !== null
    // Terminó el fichaje que estaba haciendo: el aviso vuelve.
    if (fichajeEnCursoRef.current && !enCurso) { setPassPausado(false); setLegajoPausado(false) }
    fichajeEnCursoRef.current = enCurso
  }, [ingresoFase, fichando])
  const [telInput, setTelInput] = useState('')
  const [telPreview, setTelPreview] = useState<string | null>(null)
  const [telError, setTelError] = useState<string | null>(null)
  const [telGuardando, setTelGuardando] = useState(false)
  const [telListo, setTelListo] = useState(false)

  // Al entrar, si falta el número válido, se abre el pedido. Sin snooze: sólo
  // deja de pedirse cuando se guardó un número válido (telValido === true).
  useEffect(() => {
    if (!telValido) setTelModalAbierto(true)
  }, [telValido])

  const previsualizarTel = () => {
    const n = normalizarTelefonoAr(telInput)
    if (!n.e164) { setTelError('Número inválido, revisalo.'); setTelPreview(null); return }
    setTelError(null); setTelPreview(mostrarTelefono(n.e164))
  }
  const guardarTel = async () => {
    const n = normalizarTelefonoAr(telInput)
    if (!n.e164) { setTelError('Número inválido, revisalo.'); return }
    setTelGuardando(true); setTelError(null)
    try {
      const { data } = await supabase.auth.getSession()
      const res = await fetch('/api/perfil/telefono', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session?.access_token ?? ''}` },
        body: JSON.stringify({ telefono: telInput }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) { setTelError(json?.error || 'No se pudo guardar.'); return }
      user.telefono = json.telefono   // reflejar en memoria
      setTelValido(true)              // ÚNICO modo de apagar el pedido persistente
      setTelListo(true)
      setTimeout(() => setTelModalAbierto(false), 1200)
    } catch {
      setTelError('No se pudo guardar. Probá de nuevo.')
    } finally {
      setTelGuardando(false)
    }
  }
  // Impide recargas superpuestas: intervalo, focus y online pueden dispararse juntos.
  const cargaEnCursoRef = useRef(false)
  // Objetivos/puestos de los turnos del vigilador, en memoria (ver catalogoDesactualizado).
  const catalogoRef = useRef<CatalogoTurnos | null>(null)
  const marcarCargaRef = useRef<(() => void) | null>(null)
  // Un refresco de fondo no debe pisar el estado optimista durante un fichaje.
  const operacionEnCursoRef = useRef(false)
  // initTelemetry abre sesión y emite session_start: sólo una vez por montaje.
  const telemetriaIniciadaRef = useRef(false)

  const hoy = ahora.toLocaleDateString('sv-SE')
  const ayer = new Date(ahora.getTime() - 86400000).toLocaleDateString('sv-SE')

  const activarPush = async () => {
    setActivandoPush(true)
    try {
      const resultado = await activarNotificacionesPush()
      setMensaje({ texto: resultado.message, tipo: resultado.ok ? 'ok' : 'error' })
      setTimeout(() => setMensaje(null), 7000)
    } catch (error) {
      setMensaje({
        texto: error instanceof Error ? error.message : 'No se pudo activar notificaciones. Error desconocido.',
        tipo: 'error',
      })
    } finally {
      setActivandoPush(false)
    }
  }

  // Cargar datos — reutilizable: montaje, intervalo, visibilidad, focus, online y botón manual.
  // `silencioso` = disparo automático de fondo (no muestra el spinner del botón).
  const recargarDatos = useCallback(async (opciones?: { silencioso?: boolean }) => {
    const silencioso = opciones?.silencioso === true

    // Una sola carga a la vez.
    if (cargaEnCursoRef.current) return
    // Un refresco de fondo nunca interrumpe un fichaje en curso.
    if (silencioso && operacionEnCursoRef.current) return

    cargaEnCursoRef.current = true
    if (!silencioso) setRefrescando(true)

    try {
      // 1) Turnos de ayer y hoy (como antes).
      const turnosRes = await supabase
        .from('turnos')
        .select('*')
        .or(`guardia_id.eq.${user.id},guardia_original_id.eq.${user.id}`)
        .in('fecha', [ayer, hoy])
        .order('hora_inicio')

      if (turnosRes.error) {
        console.error('Error cargando datos del guardia', { turnos: turnosRes.error })
        setErrorCarga('No se pudieron actualizar los turnos')
        return
      }

      // Sólo mostrar turnos de ayer si son nocturnos (cruzan medianoche).
      // Un turno reemplazado, anulado o cancelado no se muestra: no hay que
      // cubrirlo ni se puede fichar en él (la base también lo rechaza).
      const filtrados = (turnosRes.data || []).filter((turno: Turno) => {
        if (ESTADOS_SIN_OBLIGACION.has(String(turno.estado ?? ''))) return false
        if (turno.fecha !== ayer) return true
        const [hI, mI] = turno.hora_inicio.split(':').map(Number)
        const [hF, mF] = turno.hora_fin.split(':').map(Number)
        return (hF * 60 + mF) <= (hI * 60 + mI)
      })

      // 2) Registros SÓLO de los turnos cargados (antes: todo el historial del
      //    vigilador con `select *`, ~100 KB promedio y hasta 260 KB por
      //    refresco). Todas las lecturas de `registros` en esta pantalla son
      //    por turno_id de estos turnos: tarjetas, ingreso/egreso, intento
      //    persistido en sessionStorage (turno de ayer/hoy) y resumen
      //    post-egreso. El historial vive en Mi Planilla (API del legajo).
      //    Se piden de TODOS los turnos devueltos (también los de ayer
      //    diurnos), así un ingreso restaurado nunca queda sin su registro.
      const turnoIds = (turnosRes.data || []).map((t: Turno) => t.id)
      const necesitaCatalogo = catalogoDesactualizado(
        catalogoRef.current,
        filtrados.map((t: Turno) => t.objetivo_id),
        filtrados.map((t: Turno) => t.puesto_id),
        Date.now(),
      )
      const [registrosRes, catalogo] = await Promise.all([
        turnoIds.length === 0
          ? Promise.resolve({ data: [] as Registro[], error: null })
          : supabase
            .from('registros_asistencia')
            .select(COLUMNAS_REGISTRO_VIGILADOR)
            .eq('guardia_id', user.id)
            .in('turno_id', turnoIds),
        // 3) Objetivos y puestos: sólo los de sus turnos, en memoria y
        //    renovados cada 30 min o cuando aparece uno nuevo (antes: TODOS
        //    los objetivos y TODOS los puestos cada 60 s).
        necesitaCatalogo
          ? leerCatalogoTurnos(
            supabase,
            filtrados.map((t: Turno) => t.objetivo_id),
            filtrados.map((t: Turno) => t.puesto_id),
          )
          : Promise.resolve(null),
      ])

      // Un error deja intactos los datos previos: la pantalla nunca se vacía.
      if (registrosRes.error || (catalogo && catalogo.error)) {
        console.error('Error cargando datos del guardia', {
          registros: registrosRes.error,
          catalogo: catalogo?.error,
        })
        setErrorCarga('No se pudieron actualizar los turnos')
        return
      }

      setTurnos(filtrados)
      if (catalogo) {
        catalogoRef.current = catalogo.cache
        setObjetivos(catalogo.cache.objetivos)
        setPuestos(catalogo.cache.puestos)
      }
      setRegistros(((registrosRes.data || []) as unknown) as Registro[])
      setErrorCarga(null)
      setUltimaActualizacion(new Date())
      registrarActualizacion()
    } catch (error) {
      console.error('Error cargando datos del guardia', error)
      setErrorCarga('No se pudieron actualizar los turnos')
    } finally {
      cargaEnCursoRef.current = false
      marcarCargaRef.current?.()
      setRefrescando(false)
      setLoading(false)

      if (!telemetriaIniciadaRef.current) {
        telemetriaIniciadaRef.current = true
        void initTelemetry(user.id, user.rol ?? 'guardia')
      }
    }
  }, [user.id, user.rol, hoy, ayer])

  // ── Turnos de la planilla sin revisar ──────────────────────────────────────
  //
  // El vigilador confirma su jornada en el resumen que aparece apenas marca la
  // salida. Si lo cierra sin responder —o si nunca marcó salida y el turno lo
  // cerró el cron, en cuyo caso el resumen no llegó a aparecer— la acción
  // queda en Mi Planilla, que es justo la pantalla donde no entra.
  //
  // Este contador trae ese número acá, a la pantalla que sí mira todos los
  // días. No calcula nada nuevo: es el mismo `pendientes_revision` que ya
  // devuelve la API del legajo.
  const [pendientesPlanilla, setPendientesPlanilla] = useState(0)
  // Cuántos de esos se pueden ACEPTAR. Un turno pasado sin fichaje espera
  // respuesta pero no admite aceptación: sólo se puede pedir un cambio. El
  // cartel contaba todo junto, así que podía anunciar 8 turnos y llevar a una
  // pantalla sin un solo botón "Aceptar" —que fue exactamente lo que pasó—.
  const [aceptablesPlanilla, setAceptablesPlanilla] = useState(0)

  const cargarPendientesPlanilla = useCallback(async () => {
    try {
      const { data: sessionData } = await supabase.auth.getSession()
      const token = sessionData?.session?.access_token
      if (!token) return
      const res = await fetch(`/api/legajo/${user.id}/planilla`, {
        headers: { Authorization: `Bearer ${token}` },
      })
      if (!res.ok) return
      const json = await res.json()
      setPendientesPlanilla(Number(json?.pendientes_revision) || 0)
      setAceptablesPlanilla(Number(json?.pendientes_aceptacion) || 0)
    } catch {
      // Un contador que no carga no puede romper la pantalla de fichaje:
      // se queda con el valor anterior y no muestra ningún error.
    }
  }, [user.id])

  // Antes se pedía con CADA refresco (cada 60 s se bajaba la planilla
  // completa del mes para leer dos números). Ahora: al montar, cada 15 min con
  // la pantalla visible, con el ↻ manual y al cerrar el resumen post-egreso,
  // que es cuando el número cambia por acción del propio vigilador.
  useEffect(() => {
    void cargarPendientesPlanilla()
    const t = window.setInterval(() => {
      if (document.visibilityState === 'visible') void cargarPendientesPlanilla()
    }, INTERVALO_PLANILLA_MS)
    return () => window.clearInterval(t)
  }, [cargarPendientesPlanilla])

  // Mantiene la bandera de "operación en curso" sin recrear recargarDatos.
  useEffect(() => {
    operacionEnCursoRef.current = ingresoFase !== 'idle' || fichando !== null
  }, [ingresoFase, fichando])

  // Carga inicial (y recarga automática al cambiar el día).
  useEffect(() => {
    void recargarDatos()
  }, [recargarDatos])

  // Refrescos automáticos: política única (lib/refresco-movil.ts). Intervalo
  // de 3 min con pantalla visible y un disparo compartido al volver a primer
  // plano (≥30 s desde la última carga; la reconexión dispara siempre).
  const recargaSilenciosa = useCallback(() => recargarDatos({ silencioso: true }), [recargarDatos])
  const { marcarCarga } = useRefrescoAutomatico(recargaSilenciosa)
  marcarCargaRef.current = marcarCarga

  useEffect(() => {
    const timer = window.setInterval(() => setAhora(new Date()), 30000)
    return () => window.clearInterval(timer)
  }, [])

  // Persiste el intento de ingreso en sessionStorage mientras el supervisor
  // está en la fase de captura de fotos. No persiste File/Blob.
  useEffect(() => {
    // El GPS puede no haber llegado todavía (corre en segundo plano): el intento
    // se persiste igual, con gps null, para no perder las fotos si se cierra.
    if (!ingresoTurno) return
    if (ingresoFase === 'idle' || ingresoFase === 'gps' || ingresoFase === 'confirmando') return

    // sessionStorage (como antes) + localStorage: si el sistema mata el proceso
    // entero al abrir la cámara, sessionStorage puede no volver.
    guardarFlujo(INGRESO_PENDIENTE_KEY, {
      turno_id: ingresoTurno.id,
      guardia_id: user.id,
      gps: ingresoGps,
      timestamp: Date.now(),
      intento_id: ingresoIntentoId.current,
    })
  }, [ingresoFase, ingresoTurno, ingresoGps, user.id])

  // Fotos pendientes vencidas (>24 h) o de más: se purgan al abrir la app.
  useEffect(() => { void purgarFotosPendientes() }, [])

  // Prepara (comprime) la foto apenas se saca y la guarda como pendiente.
  const prepararYGuardarFoto = useCallback((tipo: 'libro' | 'uniforme', file: File, turnoId: string | undefined) => {
    const perfil = tipo === 'libro' ? 'libro_guardia' : 'operativa'
    void prepararFotoOperativa(file, perfil)
      .then(async r => {
        fotosPreparadasRef.current[tipo] = { origen: file, lista: r.file, comprimida: r.comprimida }
        if (turnoId) await guardarFotoPendiente({ flujo: 'ingreso', refId: turnoId, tipo, usuarioId: user.id, archivo: r.file, nombre: `${tipo}.jpg` })
      })
      .catch(() => { /* se reintenta al confirmar, con el mensaje de error de siempre */ })
  }, [user.id])

  // Restaura un intento de ingreso pendiente después de que los datos carguen.
  // Solo corre una vez. Verifica que no exista ya un registro para evitar duplicados.
  useEffect(() => {
    if (loading || restorationAttempted.current) return
    restorationAttempted.current = true

    const stored = leerFlujo(INGRESO_PENDIENTE_KEY)
    if (!stored) return

    let parsed: { turno_id: string; guardia_id?: string; gps: GpsData | null; timestamp: number; intento_id: string | null }
    try {
      parsed = JSON.parse(stored)
    } catch {
      borrarFlujo(INGRESO_PENDIENTE_KEY)
      return
    }

    // Intento de otra persona que usó este teléfono: no se restaura.
    if (!parsed.turno_id || !parsed.timestamp || (parsed.guardia_id && parsed.guardia_id !== user.id)) {
      borrarFlujo(INGRESO_PENDIENTE_KEY)
      return
    }

    if (Date.now() - parsed.timestamp > INGRESO_EXPIRACION_MS) {
      borrarFlujo(INGRESO_PENDIENTE_KEY)
      return
    }

    const turno = turnos.find(t => t.id === parsed.turno_id)
    if (!turno) {
      borrarFlujo(INGRESO_PENDIENTE_KEY)
      return
    }

    const registroExistente = registros.find(r => r.turno_id === parsed.turno_id && r.hora_entrada_real)
    if (registroExistente) {
      borrarFlujo(INGRESO_PENDIENTE_KEY)
      return
    }

    ingresoIntentoId.current = parsed.intento_id
    setIngresoTurno(turno)
    setIngresoGps(parsed.gps ?? null)
    if (parsed.gps) {
      setGpsIngresoEstado('ok')
    } else {
      // Se cerró antes de que llegara el GPS: se vuelve a pedir en segundo plano.
      lanzarGpsIngreso(turno, parsed.intento_id)
    }
    setIngresoFase('foto_libro')
    setIngresoRestaurado(true)
    ingresoStartTime.current = Date.now()

    // Fotos ya sacadas antes de que se cerrara la pestaña (IndexedDB): se
    // recuperan y el flujo sigue desde el paso que faltaba.
    void Promise.all([
      leerFotoPendiente('ingreso', turno.id, 'libro', user.id),
      leerFotoPendiente('ingreso', turno.id, 'uniforme', user.id),
    ]).then(([libro, uniforme]) => {
      if (!libro) return
      fotosPreparadasRef.current.libro = { origen: libro, lista: libro, comprimida: true }
      setFotoLibro({ file: libro, url: URL.createObjectURL(libro) })
      if (uniforme) {
        fotosPreparadasRef.current.uniforme = { origen: uniforme, lista: uniforme, comprimida: true }
        setFotoUniforme({ file: uniforme, url: URL.createObjectURL(uniforme) })
      }
      setIngresoFase(uniforme ? 'preview' : 'foto_uniforme')
      track('fotos_pendientes_recuperadas', {
        screen: 'ingreso_flow',
        turno_id: turno.id,
        value_json: { intento_id: parsed.intento_id, libro: true, uniforme: Boolean(uniforme) },
      })
    })

    const ctx = getDeviceContext()
    track('pagina_restaurada', {
      screen: 'ingreso_flow',
      turno_id: turno.id,
      gps_lat: parsed.gps?.latitude,
      gps_lng: parsed.gps?.longitude,
      gps_accuracy_m: parsed.gps?.accuracy,
      value_json: {
        fase: 'foto_libro',
        intento_id: parsed.intento_id,
        age_ms: Date.now() - parsed.timestamp,
        browser: ctx.browser_name,
        os: ctx.os_name,
        memory_gb: typeof navigator !== 'undefined' ? (navigator as any).deviceMemory ?? null : null,
      },
    })
    track('intento_ingreso_recuperado', {
      screen: 'ingreso_flow',
      turno_id: turno.id,
      value_json: {
        intento_id: parsed.intento_id,
        timestamp_original: parsed.timestamp,
        age_ms: Date.now() - parsed.timestamp,
      },
    })
  }, [loading, turnos, registros])

  useEffect(() => {
    let activo = true
    let permissionStatus: PermissionStatus | null = null

    const verificarPermiso = async () => {
      const estado = await consultarPermisoGps()
      if (activo) setPermisoGps(estado)
    }

    verificarPermiso()

    if (typeof navigator !== 'undefined' && navigator.permissions?.query) {
      navigator.permissions.query({ name: 'geolocation' as PermissionName })
        .then(status => {
          permissionStatus = status
          if (activo) setPermisoGps(status.state as GpsPermissionState)
          status.onchange = () => {
            if (activo) setPermisoGps(status.state as GpsPermissionState)
          }
        })
        .catch(() => {
          if (activo) setPermisoGps('prompt')
        })
    }

    return () => {
      activo = false
      if (permissionStatus) permissionStatus.onchange = null
    }
  }, [])

  // Registro de este turno
  const registroDelTurno = (turnoId: string) =>
    registros.find(r => r.turno_id === turnoId)

  function horaActual(): string {
    return new Date().toLocaleTimeString('es-AR', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    })
  }

  const resetIngresoFlow = () => {
    setIngresoFase('idle')
    setIngresoTurno(null)
    setIngresoGps(null)
    setGpsIngresoEstado(null)
    gpsIngresoRef.current = null
    setFotoLibro(prev => { if (prev) URL.revokeObjectURL(prev.url); return null })
    setFotoUniforme(prev => { if (prev) URL.revokeObjectURL(prev.url); return null })
    setIngresoRestaurado(false)
    ingresoIntentoId.current = null
    ingresoStartTime.current = null
    fotosPreparadasRef.current = {}
    // Confirmado o cancelado: las fotos pendientes de este intento ya no sirven.
    if (ingresoTurno) void borrarFotosDe('ingreso', ingresoTurno.id)
    borrarFlujo(INGRESO_PENDIENTE_KEY)
  }

  const cancelarIngreso = () => {
    track('ingreso_cancelled', {
      screen: 'ingreso_flow',
      turno_id: ingresoTurno?.id,
      duration_ms: ingresoStartTime.current ? Date.now() - ingresoStartTime.current : undefined,
      value_json: { intento_id: ingresoIntentoId.current, fase: ingresoFase },
      result: 'cancelado',
    })
    resetIngresoFlow()
  }

  // Iniciar ingreso: valida, obtiene GPS, luego abre flujo de fotos
  const iniciarIngreso = async (turno: Turno) => {
    const bloqueo = mensajeBloqueoFichaje(turno, user.id, new Date(), getObjetivo(turno.objetivo_id))
    if (bloqueo) {
      setMensaje({ texto: bloqueo, tipo: 'error' })
      setTimeout(() => setMensaje(null), 4000)
      return
    }

    // Asignar intento_id antes del GPS para vincular todos los eventos al mismo intento
    const intentoId = `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`
    ingresoIntentoId.current = intentoId
    ingresoStartTime.current = Date.now()

    setIngresoTurno(turno)
    setIngresoFase('gps')
    setMensaje(null)

    track('ingreso_started', {
      screen: 'ingreso_flow',
      turno_id: turno.id,
      value_json: { intento_id: intentoId, permiso_gps: permisoGps, gps_modo: 'segundo_plano' },
    })

    track('gps_requested', {
      screen: 'ingreso_flow',
      turno_id: turno.id,
      value_json: { intento_id: intentoId, tipo: 'ingreso' },
    })

    // El GPS ya NO bloquea: arranca acá y corre mientras se sacan las fotos.
    // "Confirmar" lo espera como mucho TOPE_ESPERA_GPS_CONFIRMAR_MS.
    lanzarGpsIngreso(turno, intentoId)

    setIngresoFase('foto_libro')
  }

  // Lanza la captura de GPS del ingreso sin esperarla. El resultado emite la
  // misma telemetría y las mismas advertencias que antes (cuando bloqueaba).
  function lanzarGpsIngreso(turno: Turno, intentoId: string | null) {
    setGpsIngresoEstado('obteniendo')
    const enCurso = lanzarGpsEnSegundoPlano(() => adquirirGps(GPS_INGRESO_TIMEOUT_MS), intentoId)
    gpsIngresoRef.current = enCurso
    void enCurso.promesa.then(gpsResult => {
      // Intento cancelado, confirmado o reemplazado: el resultado ya no aplica.
      if (gpsIngresoRef.current !== enCurso) return
      procesarResultadoGpsIngreso(turno, intentoId, gpsResult)
    }, () => {
      if (gpsIngresoRef.current === enCurso) setGpsIngresoEstado('sin_gps')
    })
  }

  function procesarResultadoGpsIngreso(turno: Turno, intentoId: string | null, gpsResult: GpsAcquireResult) {
    if (!gpsResult.ok) {
      // GPS no disponible — modo degradado: advertencia, flujo continúa sin coordenadas.
      // Se registra gps_ingreso_estado = 'gps_no_disponible' al confirmar.
      const eventName = gpsResult.reason === 'denied' || gpsResult.reason === 'unsupported'
        ? 'gps_denied' : gpsResult.reason === 'timeout' ? 'gps_timeout' : 'gps_unavailable'
      track(eventName, {
        screen: 'ingreso_flow',
        turno_id: turno.id,
        duration_ms: gpsResult.acq_ms,
        err_code: gpsResult.reason,
        err_function: 'adquirirGps',
        value_json: { intento_id: intentoId, tipo: 'ingreso' },
      })
      const ctx = getDeviceContext()
      track('ingreso_flujo_iniciado', {
        screen: 'ingreso_flow',
        turno_id: turno.id,
        value_json: {
          intento_id: intentoId,
          gps_disponible: false,
          gps_razon: gpsResult.reason,
          browser: ctx.browser_name,
          os: ctx.os_name,
        },
      })
      setGpsIngresoEstado('sin_gps')
      setMensaje({ texto: 'GPS no disponible — podés continuar. El ingreso se registrará sin ubicación.', tipo: 'warn' })
      setTimeout(() => setMensaje(null), 5000)
    } else {
      const { data: gps, acq_ms } = gpsResult

      track('gps_success', {
        screen: 'ingreso_flow',
        turno_id: turno.id,
        gps_lat: gps.latitude,
        gps_lng: gps.longitude,
        gps_accuracy_m: gps.accuracy,
        gps_acq_ms: acq_ms,
        value_json: { intento_id: intentoId, tipo: 'ingreso' },
      })

      // Precisión baja: emitir evento pero no bloquear (negocio lo permite)
      if (gps.accuracy > 150) {
        track('gps_imprecise', {
          screen: 'ingreso_flow',
          turno_id: turno.id,
          gps_lat: gps.latitude,
          gps_lng: gps.longitude,
          gps_accuracy_m: gps.accuracy,
          value_json: { intento_id: intentoId, tipo: 'ingreso', umbral_m: 150 },
        })
      }

      setIngresoGps(gps)
      setGpsIngresoEstado('ok')

      const ctx = getDeviceContext()
      track('ingreso_flujo_iniciado', {
        screen: 'ingreso_flow',
        turno_id: turno.id,
        gps_lat: gps.latitude,
        gps_lng: gps.longitude,
        gps_accuracy_m: gps.accuracy,
        gps_acq_ms: acq_ms,
        value_json: {
          intento_id: intentoId,
          gps_disponible: true,
          browser: ctx.browser_name,
          os: ctx.os_name,
          memory_gb: typeof navigator !== 'undefined' ? (navigator as any).deviceMemory ?? null : null,
        },
      })
    }
  }

  // La compresión vive en lib/comprimir-imagen (una sola, con perfiles por uso).

  // Confirmar ingreso: INSERT registro → compresión → upload → UPDATE turno
  // Cada paso emite su propio evento con err_code específico para diagnóstico.
  const confirmarIngreso = async () => {
    if (!ingresoTurno || !fotoLibro || !fotoUniforme) return

    setIngresoFase('confirmando')

    const intentoId  = ingresoIntentoId.current
    const hora       = horaActual()
    const objetivo   = getObjetivo(ingresoTurno.objetivo_id)
    // GPS en segundo plano: si todavía no llegó, se espera un tope CORTO y, si
    // no, se sigue sin ubicación (el GPS sólo informa, no traba).
    let gpsIngreso: GpsData | null = ingresoGps
    const gpsEnCurso = gpsIngresoRef.current
    let gpsFallo: string | null = null
    if (!gpsIngreso && gpsEnCurso) {
      const esperaDesde = Date.now()
      const r = gpsEnCurso.resultado() ?? await gpsEnCurso.esperar(TOPE_ESPERA_GPS_CONFIRMAR_MS)
      if (r?.ok) gpsIngreso = r.data
      else if (r && 'reason' in r) gpsFallo = r.reason
      track('gps_espera_confirmar', {
        screen: 'ingreso_flow',
        turno_id: ingresoTurno.id,
        duration_ms: Date.now() - esperaDesde,
        value_json: {
          intento_id: intentoId,
          resultado: r ? (r.ok ? 'ok' : ('reason' in r ? r.reason : 'sin_lectura')) : 'sin_resultado_al_tope',
          tope_ms: TOPE_ESPERA_GPS_CONFIRMAR_MS,
        },
      })
    }
    // Evidencia GPS nunca peor que antes: si la captura en segundo plano no
    // llegó (p. ej. el celular la cortó al abrir la cámara), se hace una lectura
    // nueva con el mismo tope que tenía el ingreso antes de este cambio (10 s).
    // Sólo se omite si el permiso está denegado o no hay GPS en el equipo.
    if (!gpsIngreso && gpsFallo !== 'denied' && gpsFallo !== 'unsupported') {
      const reintentoDesde = Date.now()
      const r2 = await adquirirGps()
      if (r2.ok) gpsIngreso = r2.data
      track('gps_reintento_confirmar', {
        screen: 'ingreso_flow',
        turno_id: ingresoTurno.id,
        duration_ms: Date.now() - reintentoDesde,
        value_json: { intento_id: intentoId, resultado: r2.ok ? 'ok' : ('reason' in r2 ? r2.reason : 'sin_lectura') },
      })
    }
    const auditoria  = calcularAuditoriaRadioGps(gpsIngreso, objetivo)

    // ── PASO 1: Crear o reutilizar registro de asistencia ─────────────────────
    let registroId: string

    const { data: existente } = await supabase
      .from('registros_asistencia')
      .select('id')
      .eq('turno_id', ingresoTurno.id)
      .eq('guardia_id', user.id)
      .maybeSingle()

    if (existente) {
      registroId = existente.id
      track('registro_bd_existente', {
        screen: 'ingreso_flow',
        turno_id: ingresoTurno.id,
        registro_id: registroId,
        value_json: { intento_id: intentoId },
      })
    } else {
      const payloadBase = {
        guardia_id: user.id,
        turno_id: ingresoTurno.id,
        hora_entrada_real: hora,
        alerta_entrada: calcAlertaEntrada(ingresoTurno.hora_inicio, hora, ingresoTurno.hora_fin),
      }

      let { data, error } = await supabase
        .from('registros_asistencia')
        .insert({
          ...payloadBase,
          distancia_ingreso_metros: auditoria.distancia,
          gps_ingreso_estado: auditoria.estado,
          latitud_ingreso: gpsIngreso?.latitude,
          longitud_ingreso: gpsIngreso?.longitude,
          precision_ingreso: gpsIngreso?.accuracy,
        })
        .select('id')
        .single()

      let usedLegacyGps = false
      if (error && esErrorColumnaGps(error) && gpsIngreso) {
        const retry = await supabase
          .from('registros_asistencia')
          .insert({ ...payloadBase, lat_entrada: gpsIngreso.latitude, lng_entrada: gpsIngreso.longitude })
          .select('id')
          .single()
        data  = retry.data
        error = retry.error
        usedLegacyGps = true
      }

      if (error || !data) {
        track('ingreso_error', {
          screen: 'ingreso_flow',
          turno_id: ingresoTurno.id,
          err_code: 'bd_fallo',
          err_message: error?.message ?? 'Sin datos',
          err_function: 'crear_registro_asistencia',
          duration_ms: ingresoStartTime.current ? Date.now() - ingresoStartTime.current : undefined,
          value_json: { intento_id: intentoId },
        })
        setMensaje({ texto: 'Error al crear el registro. Intentá de nuevo.', tipo: 'error' })
        setTimeout(() => setMensaje(null), 5000)
        setIngresoFase('preview')
        return
      }

      registroId = data.id

      track('registro_bd_creado', {
        screen: 'ingreso_flow',
        turno_id: ingresoTurno.id,
        registro_id: registroId,
        gps_lat: gpsIngreso?.latitude,
        gps_lng: gpsIngreso?.longitude,
        gps_accuracy_m: gpsIngreso?.accuracy,
        gps_status: auditoria.estado,
        gps_distance_m: auditoria.distancia ?? undefined,
        value_json: { intento_id: intentoId, legacy_gps: usedLegacyGps },
      })

      if (usedLegacyGps) {
        track('gps_legacy_fallback', {
          screen: 'ingreso_flow',
          turno_id: ingresoTurno.id,
          registro_id: registroId,
          value_json: { intento_id: intentoId, tipo: 'ingreso' },
        })
      }
    }

    // ── PASO 2: Verificar sesión (token puede haber expirado durante el flujo) ─
    const { data: sessionData } = await supabase.auth.getSession()
    const token = sessionData?.session?.access_token
    if (!token) {
      track('ingreso_error', {
        screen: 'ingreso_flow',
        turno_id: ingresoTurno.id,
        registro_id: registroId,
        err_code: 'token_expirado',
        err_function: 'get_session',
        duration_ms: ingresoStartTime.current ? Date.now() - ingresoStartTime.current : undefined,
        value_json: { intento_id: intentoId },
      })
      setMensaje({ texto: 'Sesión expirada. Cerrá e iniciá sesión nuevamente.', tipo: 'error' })
      setTimeout(() => setMensaje(null), 6000)
      setIngresoFase('preview')
      return
    }

    // ── PASO 3: Compresión de fotos ────────────────────────────────────────────
    let libroComprimido: File
    let uniformeComprimido: File

    const compresionStart = Date.now()
    track('compresion_iniciada', {
      screen: 'ingreso_flow',
      turno_id: ingresoTurno.id,
      registro_id: registroId,
      value_json: {
        intento_id: intentoId,
        libro_original: fotoLibro.file.size,
        uniforme_original: fotoUniforme.file.size,
      },
    })

    try {
      // Cada foto por separado, para decir cuál falló. Si el celular no puede
      // comprimir pero la original es una foto válida, se usa la original (el
      // servidor la controla): un problema de cámara no debe impedir fichar.
      // Si ya se preparó al sacarla (y es la misma foto), no se comprime de nuevo.
      const yaLista = (tipo: 'libro' | 'uniforme', origen: File) => {
        const p = fotosPreparadasRef.current[tipo]
        return p && p.origen === origen ? { file: p.lista, comprimida: p.comprimida } : null
      }
      const libro = yaLista('libro', fotoLibro.file) ?? await prepararFotoOperativa(fotoLibro.file, 'libro_guardia').catch(e => { throw new Error('libro:' + (e instanceof Error ? e.message : '')) })
      const uniforme = yaLista('uniforme', fotoUniforme.file) ?? await prepararFotoOperativa(fotoUniforme.file, 'operativa').catch(e => { throw new Error('uniforme:' + (e instanceof Error ? e.message : '')) })
      libroComprimido = libro.file
      uniformeComprimido = uniforme.file
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'compresion_desconocido'
      track('compresion_error', {
        screen: 'ingreso_flow',
        turno_id: ingresoTurno.id,
        registro_id: registroId,
        err_code: errMsg,
        err_function: 'comprimirFotoOperativa',
        duration_ms: Date.now() - compresionStart,
        value_json: { intento_id: intentoId },
      })
      track('ingreso_error', {
        screen: 'ingreso_flow',
        turno_id: ingresoTurno.id,
        registro_id: registroId,
        err_code: 'compresion_fallo',
        err_message: errMsg,
        err_function: 'comprimirFotoOperativa',
        duration_ms: ingresoStartTime.current ? Date.now() - ingresoStartTime.current : undefined,
        value_json: { intento_id: intentoId },
      })
      const [cual, codigo] = errMsg.includes(':') ? errMsg.split(':') : ['', errMsg]
      const que = cual === 'libro' ? 'la foto del libro de guardia' : cual === 'uniforme' ? 'la foto del uniforme' : 'la foto'
      // Vuelve a la vista previa: ahí está "Retomar" para sacar de nuevo la que falló.
      setMensaje({ texto: mensajeErrorFoto(codigo, que), tipo: 'error' })
      setTimeout(() => setMensaje(null), 8000)
      setIngresoFase('preview')
      return
    }

    track('compresion_completada', {
      screen: 'ingreso_flow',
      turno_id: ingresoTurno.id,
      registro_id: registroId,
      duration_ms: Date.now() - compresionStart,
      value_json: {
        intento_id: intentoId,
        libro_original: fotoLibro.file.size,
        libro_comprimido: libroComprimido.size,
        uniforme_original: fotoUniforme.file.size,
        uniforme_comprimido: uniformeComprimido.size,
      },
    })

    // ── PASO 4: Upload de fotos y registro de evidencias ───────────────────────
    const formData = new FormData()
    formData.append('libro',      libroComprimido,    'libro.jpg')
    formData.append('uniforme',   uniformeComprimido, 'uniforme.jpg')
    formData.append('registroId', registroId)
    formData.append('turnoId',    ingresoTurno.id)
    formData.append('objetivoId', ingresoTurno.objetivo_id)

    const uploadStart = Date.now()
    track('upload_iniciado', {
      screen: 'ingreso_flow',
      turno_id: ingresoTurno.id,
      registro_id: registroId,
      value_json: {
        intento_id: intentoId,
        libro_size: libroComprimido.size,
        uniforme_size: uniformeComprimido.size,
      },
    })

    let uploadErrorTracked = false
    let uploadRes: Response
    try {
      uploadRes = await fetch('/api/upload-evidence', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
      })

      if (!uploadRes.ok) {
        const err = await uploadRes.json().catch(() => ({ error: 'Error subiendo fotos' }))
        track('ingreso_error', {
          screen: 'ingreso_flow',
          turno_id: ingresoTurno.id,
          registro_id: registroId,
          err_code: 'upload_fallo',
          err_message: err.error ?? 'HTTP error',
          err_function: 'upload_evidence',
          duration_ms: ingresoStartTime.current ? Date.now() - ingresoStartTime.current : undefined,
          value_json: { intento_id: intentoId, http_status: uploadRes.status, upload_ms: Date.now() - uploadStart },
        })
        uploadErrorTracked = true
        setMensaje({ texto: err.error || 'Error subiendo fotos. Intentá de nuevo.', tipo: 'error' })
        setTimeout(() => setMensaje(null), 5000)
        setIngresoFase('preview')
        return
      }
    } catch (err) {
      if (!uploadErrorTracked) {
        track('ingreso_error', {
          screen: 'ingreso_flow',
          turno_id: ingresoTurno.id,
          registro_id: registroId,
          err_code: 'red_fallo',
          err_message: err instanceof Error ? err.message : 'fetch error',
          err_function: 'upload_evidence',
          duration_ms: ingresoStartTime.current ? Date.now() - ingresoStartTime.current : undefined,
          value_json: { intento_id: intentoId, upload_ms: Date.now() - uploadStart },
        })
      }
      setMensaje({ texto: 'Error de red al subir fotos. Intentá de nuevo.', tipo: 'error' })
      setTimeout(() => setMensaje(null), 5000)
      setIngresoFase('preview')
      return
    }

    track('upload_completado', {
      screen: 'ingreso_flow',
      turno_id: ingresoTurno.id,
      registro_id: registroId,
      duration_ms: Date.now() - uploadStart,
      value_json: {
        intento_id: intentoId,
        libro_size: libroComprimido.size,
        uniforme_size: uniformeComprimido.size,
      },
    })

    // ── PASO 5: Actualizar estado del turno ────────────────────────────────────
    // No bloqueante: si falla, el ingreso ya está registrado igual.
    const { error: turnoError } = await supabase
      .from('turnos')
      .update({ estado: 'cubierto' })
      .eq('id', ingresoTurno.id)

    if (turnoError) {
      track('turno_actualizacion_error', {
        screen: 'ingreso_flow',
        turno_id: ingresoTurno.id,
        registro_id: registroId,
        err_message: turnoError.message,
        err_function: 'update_turno_cubierto',
        value_json: { intento_id: intentoId },
      })
    } else {
      track('turno_actualizado', {
        screen: 'ingreso_flow',
        turno_id: ingresoTurno.id,
        registro_id: registroId,
        value_json: { intento_id: intentoId },
      })
    }

    // ── PASO 6: Refrescar state local ─────────────────────────────────────────
    const { data: registroCompleto } = await supabase
      .from('registros_asistencia')
      .select(COLUMNAS_REGISTRO_VIGILADOR)
      .eq('id', registroId)
      .single()

    if (registroCompleto) {
      setRegistros(prev => [...prev.filter(r => r.turno_id !== ingresoTurno!.id), registroCompleto as unknown as Registro])
    }
    setTurnos(prev => prev.map(t => t.id === ingresoTurno!.id ? { ...t, estado: 'cubierto' } : t))

    // El panel de rondas resuelve el turno vigente en el servidor y por su cuenta
    // sólo se enteraría en su próximo refresco. Se le pide una recarga acá, con el
    // ingreso ya confirmado, para que las rondas aparezcan sin esperar un minuto.
    setRondasRecarga(n => n + 1)

    track('ingreso_confirmed', {
      screen: 'ingreso_flow',
      turno_id: ingresoTurno.id,
      registro_id: registroId,
      duration_ms: ingresoStartTime.current ? Date.now() - ingresoStartTime.current : undefined,
      gps_lat: gpsIngreso?.latitude,
      gps_lng: gpsIngreso?.longitude,
      gps_accuracy_m: gpsIngreso?.accuracy,
      gps_status: auditoria.estado,
      gps_distance_m: auditoria.distancia ?? undefined,
      result: 'exito',
      value_json: { intento_id: intentoId },
    })

    setMensaje({
      texto: `✓ Entrada registrada a las ${hora} · ${mensajeAuditoriaRadio(auditoria, gpsIngreso)}`,
      tipo: auditoria.estado === 'fuera_radio' ? 'warn' : 'ok',
    })
    setTimeout(() => setMensaje(null), 5000)
    const turnoIngresadoId = ingresoTurno.id
    resetIngresoFlow()
    // Aviso NO bloqueante del protocolo: aparece recién con el ingreso ya registrado.
    void protocolos.avisarTrasIngreso(turnoIngresadoId)
  }

  // Marcar salida — instrumentado con el mismo nivel que el ingreso
  const marcarSalida = async (turno: Turno, registro: Registro) => {
    // ── Salida muy anticipada: preguntar antes ──────────────────────────────
    // Un vigilador fichó la salida a las 08:14 de un turno que iba hasta las
    // 19:00 —una hora y cuarto después de entrar— y el turno quedó cerrado el
    // resto del día. Lo notó Administración recién a las 11, cuando la ventana
    // de 30 minutos para anular el egreso ya había pasado y hubo que corregirlo
    // en la base.
    //
    // El botón está al lado del de rondas y se toca sin querer. Un turno de 12
    // horas no se cierra a la hora y cuarto: si eso pasa, casi siempre es un
    // error, y basta con preguntar.
    //
    // No bloquea: una salida anticipada real —relevo, emergencia, licencia a
    // mitad de turno— existe y tiene que poder registrarse. Sólo pide confirmar.
    const faltan = minutosHastaFinDeTurno(turno)
    if (faltan !== null && faltan > MINUTOS_AVISO_SALIDA_ANTICIPADA) {
      const horas = Math.floor(faltan / 60)
      const mins = faltan % 60
      const cuanto = horas > 0 ? `${horas} h ${mins} min` : `${mins} min`
      const ok = window.confirm(
        `Tu turno termina a las ${(turno.hora_fin || '').slice(0, 5)} y todavía faltan ${cuanto}.\n\n`
        + '¿Seguro que querés registrar la salida ahora?\n\n'
        + 'Si te equivocaste, cancelá: podés seguir trabajando normalmente.',
      )
      if (!ok) {
        track('egreso_anticipado_cancelado', {
          screen: 'egreso_flow',
          turno_id: turno.id,
          registro_id: registro.id,
          value_json: { minutos_restantes: faltan },
        })
        return
      }
      track('egreso_anticipado_confirmado', {
        screen: 'egreso_flow',
        turno_id: turno.id,
        registro_id: registro.id,
        value_json: { minutos_restantes: faltan },
      })
    } else if (faltan !== null && faltan > 0) {
      // ── Salida antes del fin, aunque sea por un minuto ──────────────────────
      // Llegar antes no autoriza a irse antes y la tolerancia de 15 minutos no
      // es un permiso (Gerencia, 08/10/2026). No bloquea: avisa, y si confirma
      // la salida queda registrada tal cual y pasa a revisión de Supervisión.
      const aviso = textoAvisoSalidaAnticipada(turno)
      if (aviso && !window.confirm(aviso)) {
        track('egreso_antes_de_fin_cancelado', {
          screen: 'egreso_flow',
          turno_id: turno.id,
          registro_id: registro.id,
          value_json: { minutos_restantes: faltan },
        })
        return
      }
      track('egreso_antes_de_fin_confirmado', {
        screen: 'egreso_flow',
        turno_id: turno.id,
        registro_id: registro.id,
        value_json: { minutos_restantes: faltan },
      })
    }

    setFichando(turno.id)
    setMensaje(null)

    const egresoIntentoId = `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`
    const egresoStart     = Date.now()

    track('egreso_started', {
      screen: 'egreso_flow',
      turno_id: turno.id,
      registro_id: registro.id,
      value_json: { intento_id: egresoIntentoId },
    })

    // GPS del egreso
    track('gps_requested', {
      screen: 'egreso_flow',
      turno_id: turno.id,
      value_json: { intento_id: egresoIntentoId, tipo: 'egreso' },
    })

    const hora      = horaActual()
    const horas     = calcHorasTrabajadas(registro.hora_entrada_real, hora)
    const gpsResult = await adquirirGps()

    let gps: GpsData | null = null

    if (gpsResult.ok) {
      gps = gpsResult.data
      track('gps_success', {
        screen: 'egreso_flow',
        turno_id: turno.id,
        gps_lat: gps.latitude,
        gps_lng: gps.longitude,
        gps_accuracy_m: gps.accuracy,
        gps_acq_ms: gpsResult.acq_ms,
        value_json: { intento_id: egresoIntentoId, tipo: 'egreso' },
      })
      if (gps.accuracy > 150) {
        track('gps_imprecise', {
          screen: 'egreso_flow',
          turno_id: turno.id,
          gps_accuracy_m: gps.accuracy,
          value_json: { intento_id: egresoIntentoId, tipo: 'egreso', umbral_m: 150 },
        })
      }
    } else {
      const eventName = gpsResult.reason === 'denied' || gpsResult.reason === 'unsupported'
        ? 'gps_denied' : gpsResult.reason === 'timeout' ? 'gps_timeout' : 'gps_unavailable'
      track(eventName, {
        screen: 'egreso_flow',
        turno_id: turno.id,
        duration_ms: gpsResult.acq_ms,
        err_code: gpsResult.reason,
        err_function: 'adquirirGps',
        value_json: { intento_id: egresoIntentoId, tipo: 'egreso' },
      })
      // El egreso continúa sin GPS — se registra con gps_egreso_estado: 'gps_no_disponible'
    }

    const objetivo      = getObjetivo(turno.objetivo_id)
    const auditoriaEgreso = calcularAuditoriaRadioGps(gps, objetivo)

    const payloadBase = { hora_salida_real: hora, horas_trabajadas: horas }
    const payload     = {
      ...payloadBase,
      distancia_egreso_metros: auditoriaEgreso.distancia,
      gps_egreso_estado: auditoriaEgreso.estado,
    }
    const payloadConGps = gps
      ? { ...payload, latitud_egreso: gps.latitude, longitud_egreso: gps.longitude, precision_egreso: gps.accuracy }
      : payload
    const payloadConGpsLegacy = gps
      ? { ...payloadBase, lat_salida: gps.latitude, lng_salida: gps.longitude }
      : payloadBase

    let { error: egresoError } = await supabase
      .from('registros_asistencia')
      .update(payloadConGps)
      .eq('id', registro.id)

    let usedLegacyGps = false
    if (egresoError && esErrorColumnaGps(egresoError)) {
      const retry = await supabase
        .from('registros_asistencia')
        .update(payloadConGpsLegacy)
        .eq('id', registro.id)
      egresoError  = retry.error
      usedLegacyGps = true
    }

    // Reintento después de una respuesta perdida: la salida ya quedó registrada
    // y la base no deja reescribirla (FICHAJE_PROTEGIDO). Se confirma releyendo
    // el registro y se muestra la salida que ya estaba, sin error.
    if (egresoError && /FICHAJE_PROTEGIDO/.test(egresoError.message || '')) {
      const { data: yaRegistrado } = await supabase
        .from('registros_asistencia')
        .select('hora_salida_real, horas_trabajadas')
        .eq('id', registro.id)
        .maybeSingle()
      if (yaRegistrado?.hora_salida_real) {
        track('egreso_ya_registrado', {
          screen: 'egreso_flow',
          turno_id: turno.id,
          registro_id: registro.id,
          value_json: { intento_id: egresoIntentoId },
        })
        setRegistros(prev => prev.map(r => r.id === registro.id
          ? { ...r, hora_salida_real: yaRegistrado.hora_salida_real, horas_trabajadas: yaRegistrado.horas_trabajadas }
          : r))
        setMensaje({ texto: `✓ Tu salida ya estaba registrada a las ${String(yaRegistrado.hora_salida_real).slice(0, 5)}.`, tipo: 'ok' })
        setResumenTurnoId(turno.id)
        setFichando(null)
        setTimeout(() => setMensaje(null), 4000)
        return
      }
    }

    if (egresoError) {
      track('egreso_error', {
        screen: 'egreso_flow',
        turno_id: turno.id,
        registro_id: registro.id,
        err_code: 'bd_fallo',
        err_message: egresoError.message,
        err_function: 'update_registros_asistencia_egreso',
        duration_ms: Date.now() - egresoStart,
        value_json: { intento_id: egresoIntentoId },
      })
      setMensaje({ texto: 'Error al registrar salida. Intentá de nuevo.', tipo: 'error' })
    } else {
      if (usedLegacyGps) {
        track('gps_legacy_fallback', {
          screen: 'egreso_flow',
          turno_id: turno.id,
          registro_id: registro.id,
          value_json: { intento_id: egresoIntentoId, tipo: 'egreso' },
        })
      }
      track('egreso_confirmed', {
        screen: 'egreso_flow',
        turno_id: turno.id,
        registro_id: registro.id,
        duration_ms: Date.now() - egresoStart,
        gps_lat: gps?.latitude,
        gps_lng: gps?.longitude,
        gps_accuracy_m: gps?.accuracy,
        gps_status: auditoriaEgreso.estado,
        gps_distance_m: auditoriaEgreso.distancia ?? undefined,
        result: 'exito',
        value_json: { intento_id: egresoIntentoId },
      })
      setRegistros(prev =>
        prev.map(r => r.id === registro.id
          ? { ...r, ...payloadConGps, hora_salida_real: hora, horas_trabajadas: horas }
          : r
        )
      )
      setMensaje({
        texto: gps
          ? `✓ Salida registrada a las ${hora} — ${horas}h trabajadas · ${mensajeAuditoriaRadio(auditoriaEgreso, gps)}`
          : mensajeAuditoriaRadio(auditoriaEgreso, gps),
        tipo: auditoriaEgreso.estado === 'fuera_radio' || !gps ? 'warn' : 'ok',
      })
      // Resumen post-egreso (continuidad): aparece apenas se registra la
      // salida. Si el vigilador cierra la app sin responder, el mismo turno
      // queda disponible después en Mi Planilla.
      setResumenTurnoId(turno.id)
    }

    setFichando(null)
    setTimeout(() => setMensaje(null), 4000)
  }

  const puedeAnularEgreso = (reg: Registro): boolean => {
    if (!reg.hora_salida_real) return false
    const [h, m, s] = reg.hora_salida_real.split(':').map(Number)
    const now = new Date()
    const egreso = new Date()
    egreso.setHours(h, m, s, 0)
    const diffMs = now.getTime() - egreso.getTime()
    return diffMs >= 0 && diffMs <= 30 * 60 * 1000
  }

  const anularEgreso = async (turno: Turno, registro: Registro) => {
    setFichando(turno.id)
    setMensaje(null)
    const { error } = await supabase
      .from('registros_asistencia')
      .update({
        hora_salida_real: null,
        hora_salida_final: null,
        horas_trabajadas: null,
        alerta_salida: null,
        latitud_egreso: null,
        longitud_egreso: null,
        precision_egreso: null,
        distancia_egreso_metros: null,
        gps_egreso_estado: null,
      })
      .eq('id', registro.id)
    if (error) {
      setMensaje({ texto: 'Error al anular el egreso.', tipo: 'error' })
    } else {
      track('egreso_anulado', {
        screen: 'egreso_flow',
        turno_id: turno.id,
        registro_id: registro.id,
        value_json: { hora_salida_anulada: registro.hora_salida_real },
      })
      setRegistros(prev =>
        prev.map(r => r.id === registro.id
          ? { ...r, hora_salida_real: undefined, hora_salida_final: undefined, horas_trabajadas: undefined, alerta_salida: undefined, gps_egreso_estado: undefined }
          : r
        )
      )
      setMensaje({ texto: 'Egreso anulado. Podés registrar la salida cuando corresponda.', tipo: 'ok' })
    }
    setFichando(null)
    setTimeout(() => setMensaje(null), 5000)
  }

  const getObjetivo = (id: string) => objetivos.find(o => o.id === id)
  const getPuesto = (id?: string | null) => id ? puestos.find(p => p.id === id) : undefined

  // ── RENDER ────────────────────────────────────────────────
  return (
    <div style={S.container}>

      {/* Overlay flujo de ingreso con evidencias */}
      {ingresoFase !== 'idle' && (
        <div style={S.overlay}>
          <div style={S.overlayCard}>

            {mensaje && (
              <div style={{ ...S.alert(mensaje.tipo), marginBottom: 16 }}>{mensaje.texto}</div>
            )}

            {ingresoRestaurado && ingresoFase === 'foto_libro' && (
              <div style={{ ...S.alert('warn'), marginBottom: 12, fontSize: 13 }}>
                Tu ingreso quedó pendiente. Sacá las fotos nuevamente para confirmar.
              </div>
            )}

            {ingresoFase === 'gps' && (
              <>
                <div style={S.overlayTitle}>Obteniendo ubicación...</div>
                <div style={{ color: '#64748b', fontSize: 14 }}>Por favor aguardá un momento.</div>
              </>
            )}

            {(ingresoFase === 'foto_libro' || ingresoFase === 'foto_uniforme') && (
              <>
                <div style={S.overlayStep}>
                  {ingresoFase === 'foto_libro' ? 'Paso 1 de 2' : 'Paso 2 de 2'}
                </div>
                <div style={S.overlayTitle}>
                  {ingresoFase === 'foto_libro' ? 'Libro de guardia' : 'Uniforme'}
                </div>
                <div style={{ color: '#94a3b8', fontSize: 13, marginBottom: gpsIngresoEstado ? 8 : 24 }}>
                  {ingresoFase === 'foto_libro'
                    ? 'Tomá una foto del libro de guardia abierto en la página de hoy.'
                    : 'Tomá una foto de tu uniforme completo.'}
                </div>
                {gpsIngresoEstado && (
                  <div style={{ color: gpsIngresoEstado === 'sin_gps' ? '#fbbf24' : '#64748b', fontSize: 12, marginBottom: 16 }} role="status">
                    {gpsIngresoEstado === 'obteniendo'
                      ? 'Ubicación: obteniendo en segundo plano…'
                      : gpsIngresoEstado === 'ok'
                        ? 'Ubicación obtenida ✓'
                        : 'GPS no disponible — podés continuar. El ingreso se registrará sin ubicación.'}
                  </div>
                )}
                <button
                  style={{ ...S.btn, ...S.btnPresente, marginBottom: 10 }}
                  onClick={() => {
                    if (ingresoFase === 'foto_libro') {
                      track('camara_libro_abierta', { screen: 'ingreso_flow', turno_id: ingresoTurno?.id, value_json: { intento_id: ingresoIntentoId.current } })
                      inputLibroRef.current?.click()
                    } else {
                      track('camara_uniforme_abierta', { screen: 'ingreso_flow', turno_id: ingresoTurno?.id, value_json: { intento_id: ingresoIntentoId.current } })
                      inputUniformeRef.current?.click()
                    }
                  }}
                >
                  📷 Tomar foto
                </button>
                <button
                  style={{ ...S.btn, background: 'none', border: '1px solid #1e2d42', color: '#94a3b8' }}
                  onClick={cancelarIngreso}
                >
                  Cancelar
                </button>
              </>
            )}

            {ingresoFase === 'preview' && fotoLibro && fotoUniforme && (
              <>
                <div style={S.overlayTitle}>Revisá las fotos</div>
                <div style={{ display: 'flex', gap: 10, marginBottom: 18 }}>
                  <div style={{ flex: 1 }}>
                    <div style={{ ...S.colLabel, marginBottom: 6 }}>Libro de guardia</div>
                    <img
                      src={fotoLibro.url}
                      alt="Libro"
                      style={{ width: '100%', borderRadius: 8, objectFit: 'cover', aspectRatio: '1' }}
                    />
                    <button
                      style={{ ...S.btn, background: 'none', border: '1px solid #1e2d42', color: '#94a3b8', marginTop: 6, padding: '8px', fontSize: 12 }}
                      onClick={() => {
                        track('photo_retaken', { screen: 'ingreso_flow', turno_id: ingresoTurno?.id, value_json: { intento_id: ingresoIntentoId.current, tipo: 'libro' } })
                        URL.revokeObjectURL(fotoLibro.url)
                        setFotoLibro(null)
                        setIngresoFase('foto_libro')
                      }}
                    >
                      Retomar
                    </button>
                  </div>
                  <div style={{ flex: 1 }}>
                    <div style={{ ...S.colLabel, marginBottom: 6 }}>Uniforme</div>
                    <img
                      src={fotoUniforme.url}
                      alt="Uniforme"
                      style={{ width: '100%', borderRadius: 8, objectFit: 'cover', aspectRatio: '1' }}
                    />
                    <button
                      style={{ ...S.btn, background: 'none', border: '1px solid #1e2d42', color: '#94a3b8', marginTop: 6, padding: '8px', fontSize: 12 }}
                      onClick={() => {
                        track('photo_retaken', { screen: 'ingreso_flow', turno_id: ingresoTurno?.id, value_json: { intento_id: ingresoIntentoId.current, tipo: 'uniforme' } })
                        URL.revokeObjectURL(fotoUniforme.url)
                        setFotoUniforme(null)
                        setIngresoFase('foto_uniforme')
                      }}
                    >
                      Retomar
                    </button>
                  </div>
                </div>
                <button
                  style={{ ...S.btn, ...S.btnPresente, marginBottom: 10 }}
                  onClick={confirmarIngreso}
                >
                  ✓ Confirmar ingreso
                </button>
                <button
                  style={{ ...S.btn, background: 'none', border: '1px solid #1e2d42', color: '#94a3b8' }}
                  onClick={cancelarIngreso}
                >
                  Cancelar
                </button>
              </>
            )}

            {ingresoFase === 'confirmando' && (
              <>
                <div style={S.overlayTitle}>Confirmando ingreso...</div>
                <div style={{ color: '#64748b', fontSize: 14, marginBottom: 20 }}>Subiendo fotos y registrando asistencia.</div>
                <button
                  style={{ ...S.btn, background: 'none', border: '1px solid #1e2d42', color: '#64748b', fontSize: 13 }}
                  onClick={cancelarIngreso}
                >
                  Cancelar
                </button>
              </>
            )}

          </div>

          {/* File inputs ocultos para captura de cámara */}
          <input
            type="file"
            accept="image/*"
            capture="environment"
            style={{ display: 'none' }}
            ref={inputLibroRef}
            onChange={e => {
              const file = e.target.files?.[0]
              if (!file) return
              track('photo_taken', {
                screen: 'ingreso_flow',
                turno_id: ingresoTurno?.id,
                value_num: file.size,
                value_json: { intento_id: ingresoIntentoId.current, tipo: 'libro', mime: file.type || 'image/jpeg' },
              })
              if (fotoLibro) URL.revokeObjectURL(fotoLibro.url)
              setFotoLibro({ file, url: URL.createObjectURL(file) })
              setIngresoFase('foto_uniforme')
              prepararYGuardarFoto('libro', file, ingresoTurno?.id)
              e.target.value = ''
            }}
          />
          <input
            type="file"
            accept="image/*"
            capture="environment"
            style={{ display: 'none' }}
            ref={inputUniformeRef}
            onChange={e => {
              const file = e.target.files?.[0]
              if (!file) return
              track('photo_taken', {
                screen: 'ingreso_flow',
                turno_id: ingresoTurno?.id,
                value_num: file.size,
                value_json: { intento_id: ingresoIntentoId.current, tipo: 'uniforme', mime: file.type || 'image/jpeg' },
              })
              if (fotoUniforme) URL.revokeObjectURL(fotoUniforme.url)
              setFotoUniforme({ file, url: URL.createObjectURL(file) })
              setIngresoFase('preview')
              prepararYGuardarFoto('uniforme', file, ingresoTurno?.id)
              e.target.value = ''
            }}
          />
        </div>
      )}

      {/* Header */}
      <div style={S.header}>
        <div>
          <div style={S.brand}>🛡️ MERCOSUR</div>
          <div style={{ fontSize: 11, color: '#64748b' }}>Control Operativo</div>
        </div>
        <div style={{ textAlign: 'right' }}>
          <div style={{ fontSize: 13, fontWeight: 600 }}>{user.nombre} {user.apellido}</div>
          <div style={{ fontSize: 11, color: '#64748b' }}>Guardia · {user.legajo}</div>
          <button
            type="button"
            onClick={() => setPerfilAbierto(!perfilAbierto)}
            style={{ marginTop: 8, background: 'transparent', border: '1px solid #1e2d42', color: '#94a3b8', borderRadius: 8, padding: '5px 10px', fontSize: 12 }}
          >
            Perfil
          </button>
        </div>
      </div>

      <div style={S.body}>

        {/* Fecha */}
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, marginBottom: 20 }}>
          <div style={{ flex: 1 }}>
            <div style={{ fontFamily: 'Syne, sans-serif', fontSize: 22, fontWeight: 800, marginBottom: 2 }}>
              Mis Turnos
            </div>
            <div style={{ fontSize: 13, color: '#64748b' }}>
              {new Date().toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long' })}
            </div>
            <div style={{ fontSize: 11, color: '#64748b', marginTop: 4 }}>
              {ultimaActualizacion
                ? `Actualizado ${ultimaActualizacion.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false })}`
                : 'Sin actualizar'}
            </div>
          </div>
          <button
            type="button"
            onClick={() => { void recargarDatos(); void cargarPendientesPlanilla() }}
            disabled={refrescando}
            style={{
              background: 'transparent',
              border: '1px solid #1e2d42',
              color: '#94a3b8',
              borderRadius: 8,
              padding: '6px 12px',
              fontSize: 12,
              cursor: refrescando ? 'not-allowed' : 'pointer',
              opacity: refrescando ? 0.6 : 1,
              whiteSpace: 'nowrap',
            }}
          >
            {refrescando ? 'Actualizando...' : '↻ Actualizar'}
          </button>
        </div>

        {/* Diagnóstico del dispositivo + activar + prueba real, por el mismo
            Web Push de los recordatorios de turno/egreso/ronda. Reemplaza el
            botón suelto: ahora el vigilador ve si su teléfono está bien y
            qué tocar si no. */}
        <div style={{ marginBottom: 10 }}>
          <EstadoNotificaciones />
        </div>

        {/* Se muestra hasta que abra la evaluación, y ahí desaparece solo. De
            los 63 activos con evaluación publicada, 24 no tienen suscripción
            push: para ellos este cartel es el único aviso que existe. */}
        <AvisoEvaluacion
          empleadoId={user.id}
          onIr={() => router.push(`/guardias/${user.id}?seccion=desempeno`)}
        />

        {/* Estatuto Interno pendiente de aceptación: una tarjeta en el flujo que
            no se esconde mientras esté pendiente, y un cartel que se cierra con
            "Después" y vuelve al abrir la app y cada 4 horas (JC, 16/10). Nunca
            bloquea el fichaje ni los turnos. Va debajo de "Mis Turnos" y de las
            notificaciones, así lo urgente queda arriba. Sin versión publicada
            no aparece. */}
        <AvisoEstatuto
          empleadoId={user.id}
          destino={`/guardias/${user.id}?seccion=estatuto`}
        />

        {/* Trámite de credencial en curso: las gestiones personales que le faltan
            (DNI, antecedentes, fotos, Medicina Legal…). Tarjeta, no modal. */}
        <AvisoTramite empleadoId={user.id} />

        {/* Documentación del legajo: sólo aparece si Gerencia prendió el aviso
            a la persona (apagado por defecto) y hay algo que hacer. */}
        <AvisoDocumentacion destino={`/guardias/${user.id}?seccion=documentacion`} />

        {/* Sólo aparece si hay algo que hacer: un cartel permanente en cero se
            vuelve parte del fondo y deja de leerse. */}
        {pendientesPlanilla > 0 && (
          <button
            type="button"
            onClick={() => router.push(`/guardias/${user.id}?seccion=planilla`)}
            style={{
              ...S.btn,
              background: 'rgba(245,158,11,.12)',
              border: '1px solid rgba(245,158,11,.45)',
              color: '#fbbf24',
              marginBottom: 10,
              fontSize: 14,
              lineHeight: 1.35,
            }}
          >
            Tenés {pendientesPlanilla} turno{pendientesPlanilla === 1 ? '' : 's'} sin revisar en tu planilla
            <div style={{ fontSize: 12, color: '#d97706', marginTop: 2 }}>
              {aceptablesPlanilla > 0
                ? `${aceptablesPlanilla} para aceptar · tocá para revisarlos`
                : 'Ninguno tiene fichaje: solo podés pedir un cambio'}
            </div>
          </button>
        )}

        <button
          type="button"
          onClick={() => router.push(`/guardias/${user.id}`)}
          style={{ ...S.btn, background: 'none', border: '1px solid #334155', color: '#94a3b8', marginBottom: 14, fontSize: 14 }}
        >
          Mi Legajo
        </button>

        {perfilAbierto && (
          <div style={S.card}>
            <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginBottom: 16 }}>
              {user.foto_url && <img src={user.foto_url} alt="" style={{ width: 56, height: 56, borderRadius: '50%', objectFit: 'cover' }} />}
              <div>
                <div style={S.objetivo}>{user.nombre} {user.apellido}</div>
                <div style={{ fontSize: 12, color: '#94a3b8' }}>{user.rol} · Legajo {user.legajo || '—'}</div>
                <div style={{ fontSize: 12, color: '#94a3b8' }}>{user.email || 'Sin email cargado'}</div>
              </div>
            </div>

            <div style={S.alert('warn')}>
              Por seguridad, cambie su contraseña inicial si todavía usa su DNI.
            </div>

            <NuevaPassword
              estilos={{
                label: S.colLabel,
                input: { ...S.input, marginBottom: 12 },
                boton: { ...S.btn, ...S.btnSalida },
                mensaje: tipo => S.alert(tipo),
              }}
            />

            {/* Diagnóstico del teléfono: conexión, espacio, versión, pendientes. */}
            <DiagnosticoDispositivo ultimaActualizacion={ultimaActualizacion} />
          </div>
        )}

        {/* Mensaje (solo fuera del overlay) */}
        {mensaje && ingresoFase === 'idle' && (
          <div style={S.alert(mensaje.tipo)}>{mensaje.texto}</div>
        )}

        {permisoGps === 'checking' && (
          <div style={S.alert('warn')}>Verificando permiso de ubicación...</div>
        )}

        {permisoGps === 'prompt' && (
          <div style={S.alert('warn')}>Para fichar, permití la ubicación cuando el teléfono lo solicite.</div>
        )}

        {(permisoGps === 'denied' || permisoGps === 'unsupported') && (
          <div style={S.alert('error')}>Para registrar asistencia debe permitir ubicación</div>
        )}

        {/* Error de carga: conserva los datos anteriores y ofrece reintentar */}
        {errorCarga && (
          <div style={S.alert('error')}>
            <div style={{ marginBottom: 10 }}>{errorCarga}</div>
            <button
              type="button"
              onClick={() => { void recargarDatos(); void cargarPendientesPlanilla() }}
              disabled={refrescando}
              style={{
                background: 'transparent',
                border: '1px solid rgba(239,68,68,.4)',
                color: '#ef4444',
                borderRadius: 8,
                padding: '8px 16px',
                fontSize: 13,
                fontWeight: 600,
                cursor: refrescando ? 'not-allowed' : 'pointer',
                opacity: refrescando ? 0.6 : 1,
              }}
            >
              {refrescando ? 'Reintentando...' : 'Reintentar'}
            </button>
          </div>
        )}

        {/* Loading */}
        {loading && (
          <div style={S.empty}>
            <div style={{ color: '#64748b' }}>Cargando turnos...</div>
          </div>
        )}

        {/* Sin turnos — nunca se muestra si la última carga falló */}
        {!loading && !errorCarga && turnos.length === 0 && (
          <div style={S.card}>
            <div style={S.empty}>
              <div style={S.sinTurnos}>📅</div>
              <div style={{ fontSize: 15, fontWeight: 600, marginBottom: 6 }}>Sin turnos asignados hoy</div>
              <div style={{ fontSize: 13 }}>Consultá con tu supervisor si creés que hay un error.</div>
            </div>
          </div>
        )}

        {/* Turnos del día */}
        {!loading && turnos.map(turno => {
          const obj     = getObjetivo(turno.objetivo_id)
          const reg     = registroDelTurno(turno.id)
          const estadoTarjeta = estadoTarjetaTurno(turno, reg, ahora)
          const cargando = fichando === turno.id
          const bloqueoFichaje = mensajeBloqueoFichaje(turno, user.id, ahora, obj)
          const puedeDarPresente = !bloqueoFichaje
          const gpsBloqueaPresente = permisoGps === 'checking' || permisoGps === 'denied' || permisoGps === 'unsupported'
          const gpsIngreso = auditoriaGps(reg, 'ingreso', obj)
          const gpsEgreso = auditoriaGps(reg, 'egreso', obj)

          return (
            <div key={turno.id} style={S.card}>

              {/* Objetivo */}
              <div style={S.label}>Objetivo</div>
              <div style={S.objetivo}>{obj?.nombre || '—'}</div>
              {obj?.direccion && (
                <div style={{ fontSize: 12, color: '#64748b', marginBottom: 12 }}>{obj.direccion}</div>
              )}
              {reg && (
                <div style={{ fontSize: 12, color: '#94a3b8', marginBottom: 12 }}>
                  Fecha del turno: <strong style={{ color: '#e2e8f0' }}>{fechaDDMMYYYY(turno.fecha)}</strong>
                </div>
              )}

              {/* Horario */}
              <div style={S.row}>
                <div style={S.col}>
                  <div style={S.colLabel}>Entrada</div>
                  <div style={S.colValue}>{turno.hora_inicio}</div>
                </div>
                <div style={S.col}>
                  <div style={S.colLabel}>Salida</div>
                  <div style={S.colValue}>{turno.hora_fin}</div>
                </div>
              </div>

              {/* Estado del fichaje */}
              {reg && (
                <div style={{ marginBottom: 14 }}>
                  <div style={S.row}>
                    <div style={S.col}>
                      <div style={S.colLabel}>Entrada real</div>
                      <div style={{ ...S.colValue, color: '#10b981' }}>{reg.hora_entrada_real}</div>
                    </div>
                    {reg.hora_salida_real && (
                      <div style={S.col}>
                        <div style={S.colLabel}>Salida real</div>
                        <div style={{ ...S.colValue, color: '#10b981' }}>{reg.hora_salida_real}</div>
                      </div>
                    )}
                  </div>
                  {reg.horas_trabajadas && reg.horas_trabajadas > 0 && (
                    <div style={{ fontSize: 13, color: '#64748b', marginTop: 4 }}>
                      Total: <strong style={{ color: '#f59e0b' }}>{reg.horas_trabajadas}h trabajadas</strong>
                    </div>
                  )}
                  <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 8, lineHeight: 1.5 }}>
                    <div>GPS ingreso: <strong style={{ color: gpsIngreso.includes('Sin GPS') ? '#f59e0b' : '#10b981' }}>{gpsIngreso}</strong></div>
                    {reg.hora_salida_real && (
                      <div>GPS egreso: <strong style={{ color: gpsEgreso.includes('Sin GPS') ? '#f59e0b' : '#10b981' }}>{gpsEgreso}</strong></div>
                    )}
                  </div>
                </div>
              )}

              {/* Badge estado */}
              <div style={{ marginBottom: 14 }}>
                <span style={S.badge(estadoTarjeta)}>
                  {estadoTarjeta === 'completado' ? '✓ Turno completado'
                    : estadoTarjeta === 'salida_pendiente' ? '⏳ Turno finalizado · Salida pendiente'
                    : estadoTarjeta === 'ingreso_anticipado' ? `✓ Ingreso registrado · Comienza a las ${turno.hora_inicio.slice(0, 5)}`
                    : estadoTarjeta === 'en_turno' ? '● En turno'
                    : estadoTarjeta === 'cubierto' ? '✓ Cubierto'
                    : '○ Pendiente'}
                </span>
              </div>

              {/* Tareas del turno: se marcan desde acá; nunca condicionan el fichaje. */}
              {(tareasPorTurno[turno.id]?.length ?? 0) > 0 && (() => {
                const pt = progresoTareas(tareasPorTurno[turno.id])
                const completas = pt.marcadas === pt.total && pt.falta_foto === 0
                return (
                  <button
                    type="button"
                    onClick={() => setTareasAbiertas(turno.id)}
                    style={{
                      ...S.btn, marginBottom: 12, fontSize: 14, lineHeight: 1.35,
                      background: completas ? 'transparent' : 'rgba(34,197,94,.10)',
                      border: completas ? '1px solid #334155' : '1px solid rgba(34,197,94,.45)',
                      color: completas ? '#94a3b8' : '#86efac',
                    }}
                  >
                    ✅ Tareas del turno · {pt.marcadas} de {pt.total}
                    {pt.falta_foto > 0 && <div style={{ fontSize: 12, marginTop: 2, color: '#fbbf24' }}>Falta {pt.falta_foto} foto{pt.falta_foto === 1 ? '' : 's'}</div>}
                  </button>
                )
              })()}

              {/* Protocolo del objetivo: lectura completa, siempre disponible
                  durante el turno. No reemplaza ni condiciona el fichaje. */}
              {documentosDeTurno(protocolos.documentos, turno.id).map(doc => (
                <button
                  key={doc.version_id}
                  type="button"
                  onClick={() => { void protocolos.abrir(doc, turno.id) }}
                  style={{
                    ...S.btn, marginBottom: 12, fontSize: 14, lineHeight: 1.35,
                    background: doc.confirmado_at ? 'transparent' : 'rgba(59,130,246,.12)',
                    border: doc.confirmado_at ? '1px solid #334155' : '1px solid rgba(59,130,246,.5)',
                    color: doc.confirmado_at ? '#94a3b8' : '#93c5fd',
                  }}
                >
                  📋 Protocolo del objetivo{doc.puesto_nombre ? ` · ${doc.puesto_nombre}` : ''}
                  <div style={{ fontSize: 12, marginTop: 2, color: doc.confirmado_at ? '#64748b' : '#60a5fa' }}>
                    {doc.confirmado_at ? '✓ Leído · tocá para volver a verlo' : doc.cambio ? 'Cambió · volvé a leerlo' : doc.abierto_at ? 'Falta confirmar la lectura' : 'Sin leer · tocá para abrirlo'}
                  </div>
                </button>
              ))}

              {/* Botón acción */}
              {!reg && (
                <>
                  {!puedeDarPresente && (
                    <div style={S.alert('error')}>
                      {bloqueoFichaje}
                    </div>
                  )}
                  <button
                    style={{ ...S.btn, ...(puedeDarPresente && !gpsBloqueaPresente ? S.btnPresente : S.btnDisabled), opacity: ingresoFase !== 'idle' ? 0.6 : 1 }}
                    onClick={() => iniciarIngreso(turno)}
                    disabled={ingresoFase !== 'idle' || !puedeDarPresente || gpsBloqueaPresente}>
                    {ingresoFase !== 'idle' && ingresoTurno?.id === turno.id ? 'Procesando...' : '✅ Dar presente'}
                  </button>
                </>
              )}

              {reg && !reg.hora_salida_real && (
                <button
                  style={{ ...S.btn, ...S.btnSalida, opacity: cargando ? 0.6 : 1 }}
                  onClick={() => marcarSalida(turno, reg)}
                  disabled={cargando}>
                  {cargando ? 'Registrando...' : '🏁 Marcar salida'}
                </button>
              )}

              {reg?.hora_salida_real && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <button style={{ ...S.btn, ...S.btnDisabled }} disabled>
                    ✓ Turno finalizado
                  </button>
                  {puedeAnularEgreso(reg) && (
                    <button
                      style={{ ...S.btn, background: '#dc2626', color: '#fff', opacity: fichando === turno.id ? 0.6 : 1 }}
                      onClick={() => anularEgreso(turno, reg)}
                      disabled={fichando === turno.id}
                    >
                      Anular egreso
                    </button>
                  )}
                </div>
              )}

            </div>
          )
        })}

        {/* Rondas del puesto (Etapa 2 — solo lectura). Se resuelve por turno
            vigente desde el servidor; no se asigna manualmente. */}
        {!loading && (
          <RondasGuardiaPanel objetivos={objetivos} ahora={ahora} recargaSolicitada={rondasRecarga} abrirRondaId={deepLinkRonda} />
        )}

        {/* Cerrar sesión */}
        <div style={{ textAlign: 'center', marginTop: 24 }}>
          <button
            onClick={async () => { limpiarProtocolosLocales(); await supabase.auth.signOut(); window.location.reload() }}
            style={{ background: 'none', border: '1px solid #1e2d42', color: '#64748b', padding: '8px 20px', borderRadius: 8, cursor: 'pointer', fontSize: 13 }}>
            Cerrar sesión
          </button>
        </div>

      </div>

      {/* Resumen post-egreso (continuidad): aparece solo apenas se registra
          la salida. Reutiliza aceptar_turno_planilla / solicitar_modificacion_planilla. */}
      {resumenTurnoId && (() => {
        const turnoResumen = turnos.find(t => t.id === resumenTurnoId)
        const registroResumen = registros.find(r => r.turno_id === resumenTurnoId)
        if (!turnoResumen || !registroResumen) return null
        const objetivoResumen = getObjetivo(turnoResumen.objetivo_id)
        const puestoResumen = getPuesto(turnoResumen.puesto_id)
        return (
          <ResumenJornadaModal
            turnoId={turnoResumen.id}
            empleadoId={user.id}
            objetivoNombre={objetivoResumen?.nombre ?? null}
            puestoNombre={puestoResumen?.nombre ?? null}
            horaInicioProgramada={turnoResumen.hora_inicio?.slice(0, 5) ?? null}
            horaFinProgramada={turnoResumen.hora_fin?.slice(0, 5) ?? null}
            horaEntradaRegistrada={registroResumen.hora_entrada_real?.slice(0, 5) ?? null}
            horaSalidaRegistrada={registroResumen.hora_salida_real?.slice(0, 5) ?? null}
            horasTrabajadas={registroResumen.horas_trabajadas ?? null}
            salidaAutomatica={false}
            gpsIngresoEstado={registroResumen.gps_ingreso_estado ?? null}
            gpsEgresoEstado={registroResumen.gps_egreso_estado ?? null}
            estado="trabajado"
            estadoControlInicial="pendiente"
            permiteAceptar
            esTitular
            // Si acepta acá mismo, el contador tiene que bajar sin esperar al
            // próximo refresco: si no, el cartel lo sigue mandando a Mi Planilla
            // por un turno que acaba de confirmar.
            onCambio={() => { void cargarPendientesPlanilla() }}
            onClose={() => { setResumenTurnoId(null); void cargarPendientesPlanilla() }}
          />
        )
      })()}

      {/* Protocolo: el lector se abre sólo por un toque de la persona. El aviso
          posterior al ingreso no aparece durante un fichaje, sobre el resumen
          de la jornada ni sobre la compuerta del teléfono (que tiene prioridad). */}
      {tareasAbiertas && tareasPorTurno[tareasAbiertas] && (
        <TareasTurnoVigilador
          turnoId={tareasAbiertas}
          objetivoNombre={getObjetivo(turnos.find(t => t.id === tareasAbiertas)?.objetivo_id ?? '')?.nombre ?? null}
          tareas={tareasPorTurno[tareasAbiertas]}
          onCerrar={() => setTareasAbiertas(null)}
          onCambio={recargarTareas}
        />
      )}
      {protocolos.abierto && (
        <LectorProtocolo
          doc={protocolos.abierto.doc}
          desdeCopia={protocolos.desdeCopia}
          guardadoAt={protocolos.guardadoAt}
          onCerrar={protocolos.cerrar}
          onConfirmar={() => protocolos.confirmar(protocolos.abierto!.doc, protocolos.abierto!.turnoId)}
        />
      )}
      {protocolos.aviso && !protocolos.abierto && !telModalAbierto && !passModalAbierto && (!legajoPendiente || legajoPausado) && ingresoFase === 'idle' && fichando === null && !resumenTurnoId && (
        <AvisoProtocoloIngreso
          doc={protocolos.aviso.doc}
          onLeer={() => { void protocolos.abrir(protocolos.aviso!.doc, protocolos.aviso!.turnoId) }}
          onDespues={protocolos.posponerAviso}
        />
      )}

      {/* Pedido único de la credencial (frente y dorso, «en trámite» o «no tengo»).
          Nunca durante un fichaje y siempre después del teléfono; si el pedido está
          cerrado o falla, no se muestra. */}
      {!telModalAbierto && !passModalAbierto && !legajoPendiente && ingresoFase === 'idle' && fichando === null && user?.id && <PedidoCredencial empleadoId={user.id} />}

      {/* "Completá tu legajo": después del teléfono y la contraseña; nunca durante un fichaje. */}
      {legajoPendiente && !legajoPausado && !telModalAbierto && !passModalAbierto && ingresoFase === 'idle' && fichando === null && user?.id && (
        <CompletarLegajo empleadoId={user.id} inicial={legajoPendiente} onCerrar={cerrarCompletarLegajo} onPrimeroFichar={pausarLegajoParaFichar} />
      )}

      {/* Configuración guiada: si el jefe pidió la ronda del objetivo, el vigilador marca los dos extremos del puesto. */}
      {configuracionGuiadaVisible() && !telModalAbierto && !passModalAbierto && ingresoFase === 'idle' && fichando === null && <RondaGuiadaCaptura />}

      {/* Captura de teléfono del vigilador (avisos por WhatsApp). COMPUERTA dura
          y obligatoria: sin "Ahora no", sin snooze, sin cerrar ni saltear. La
          ÚNICA salida es guardar un número válido. Excepción SÓLO automática: se
          suprime mientras hay un flujo crítico en curso (fichaje: ingresoFase o
          fichando) para no interrumpirlo; al terminar, vuelve a exigirse. No hay
          deadlock: el input/confirmar/guardar del propio modal siempre funciona. */}
      {telModalAbierto && ingresoFase === 'idle' && fichando === null && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(2,6,23,0.7)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 20 }}>
          <div style={{ background: '#0f172a', border: '1px solid #1e2d42', borderRadius: 14, padding: 22, maxWidth: 380, width: '100%', color: '#e2e8f0' }}>
            <div style={{ fontSize: 17, fontWeight: 700, marginBottom: 6 }}>Tu número de celular</div>
            <div style={{ fontSize: 13, color: '#94a3b8', marginBottom: 14 }}>
              Lo necesitamos para enviarte avisos operativos por WhatsApp (por ejemplo, una ronda pendiente). Es obligatorio: cargalo para continuar.
            </div>

            {telListo ? (
              <div style={{ color: '#4ade80', fontSize: 14, padding: '8px 0' }}>✓ Número guardado. ¡Gracias!</div>
            ) : (
              <>
                <input
                  value={telInput}
                  onChange={e => { setTelInput(e.target.value); setTelPreview(null); setTelError(null) }}
                  placeholder="Ej: 0341 15 6123456"
                  inputMode="tel"
                  style={{ width: '100%', boxSizing: 'border-box', background: '#0a0e1a', border: '1px solid #1e2d42', color: '#e2e8f0', borderRadius: 8, padding: '10px 12px', fontSize: 15 }}
                />
                {telPreview && (
                  <div style={{ fontSize: 13, color: '#93c5fd', marginTop: 10 }}>
                    Vamos a guardar: <strong>{telPreview}</strong> — ¿es correcto?
                  </div>
                )}
                {telError && <div style={{ fontSize: 13, color: '#f87171', marginTop: 10 }}>{telError}</div>}

                <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
                  {!telPreview ? (
                    <button onClick={previsualizarTel} disabled={!telInput.trim()}
                      style={{ flex: 1, background: '#2563eb', color: '#fff', border: 'none', borderRadius: 8, padding: '10px', fontSize: 14, cursor: 'pointer', opacity: telInput.trim() ? 1 : 0.5 }}>
                      Continuar
                    </button>
                  ) : (
                    <button onClick={guardarTel} disabled={telGuardando}
                      style={{ flex: 1, background: '#16a34a', color: '#fff', border: 'none', borderRadius: 8, padding: '10px', fontSize: 14, cursor: 'pointer', opacity: telGuardando ? 0.6 : 1 }}>
                      {telGuardando ? 'Guardando…' : 'Confirmar y guardar'}
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Contraseña inicial = DNI: cambio OBLIGATORIO (lo decide la base:
          mi_acceso_password). Igual que la captura de teléfono: no se puede
          cerrar, pero NUNCA aparece durante un fichaje (ingresoFase/fichando),
          así no frena entradas, salidas, alertas ni rondas. Va después del
          teléfono. Al guardar, NuevaPassword registra el cambio y la base
          verifica que ya no es el DNI. */}
      {passModalAbierto && !passPausado && !telModalAbierto && ingresoFase === 'idle' && fichando === null && (
        <div role="dialog" aria-labelledby="pass-obligatoria-titulo" style={{ position: 'fixed', inset: 0, background: 'rgba(2,6,23,0.7)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1001, padding: 20 }}>
          <div style={{ background: '#0f172a', border: '1px solid #1e2d42', borderRadius: 14, padding: 22, maxWidth: 380, width: '100%', color: '#e2e8f0' }}>
            <div id="pass-obligatoria-titulo" style={{ fontSize: 17, fontWeight: 700, marginBottom: 6 }}>Elegí tu contraseña personal</div>
            <div style={{ fontSize: 13, color: '#94a3b8', marginBottom: 14 }}>
              Tu contraseña actual es tu DNI, un dato que conocen muchas personas. Elegí una propia para proteger tu cuenta: la vas a usar con tu email para ingresar.
              Si tenés que fichar, este aviso se oculta y vuelve al terminar.
            </div>
            <NuevaPassword dni={user?.dni} textoBoton="Guardar contraseña" onListo={() => { window.setTimeout(() => setPassModalAbierto(false), 1200) }}
              textoCancelar="Primero tengo que fichar" onCancelar={pausarPassParaFichar} />
          </div>
        </div>
      )}
    </div>
  )
}

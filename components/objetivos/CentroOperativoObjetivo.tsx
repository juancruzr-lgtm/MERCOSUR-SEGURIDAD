'use client'

// Centro Operativo del Objetivo — vista de detalle de un objetivo.
//
// Extraído de app/dashboard/AppClient.tsx sin cambios funcionales. Vivía como
// función local y por eso no podía reutilizarse desde SupervisorMobile, que es
// el motivo por el que hoy el supervisor no puede abrir el legajo del objetivo.
//
// Los estilos `S.btn*` de AppClient se reemplazaron por sus equivalentes de
// components/ui/base (mismos valores) y `Badge` se importa del mismo módulo.
//
// Los datos ya no llegan por props desde AppClient: el componente los pide a
// lib/legajo-objetivo.ts con el `objetivoId`. Es lo que le permite montarse
// desde cualquier pantalla sin arrastrar el estado global del panel de admin.

import { useCallback, useEffect, useState } from 'react'
import { supabase, headersSesion } from '@/lib/supabase'
import { Badge, btn, btnPrimary, btnSecondary } from '@/components/ui/base'
import RondasSupervisionPanel from '@/components/rondas/RondasSupervisionPanel'
import type { SeccionRondasPanel } from '@/components/rondas/RondasSupervisionPanel'
import ProtocoloObjetivoPanel from '@/components/protocolos/ProtocoloObjetivoPanel'
import TareasTurnoPanel from '@/components/tareas/TareasTurnoPanel'
import SelectorDiasMes from './SelectorDiasMes'
import { fechasDeAtajo, rangoDeSeleccion } from '@/lib/calendario-mes'
import styles from './CentroOperativoObjetivo.module.css'
import {
  cargarLegajoObjetivo, cargarRondasObjetivo, derivarEstadoObjetivo,
  indexarRegistrosPorTurno, turnoTieneEntrada, nombrePersona,
  presentacionSemaforo, fechaHoyLocal,
  cargarProgramacionMensualObjetivo, filtrarProgramacionMensual, origenTurno,
  ETIQUETA_SIN_ASIGNAR,
} from '@/lib/legajo-objetivo'
import type {
  FiltroAsignacion, LegajoObjetivo, ObjetivoLegajo, PersonaLegajo,
  RondaLegajo, TurnoLegajo, TurnoMensualLegajo,
} from '@/lib/legajo-objetivo'
import { diaSemanaCorto } from '@/lib/programacion'
import type { ResultadoCreacion, ResultadoPrevision } from '@/lib/programacion'
import {
  MENSAJE_BLOQUEO_COMPLETAR, MENSAJE_FUERA_DE_ZONA, avisoDivergenciaMesAnterior,
  motivoBloqueoConfirmar, payloadSeleccionServicios, previsionPorServicio,
  puedeUsarCompletarMes, resumenCompletarMes, seleccionInicialCompletar, totalesDeSeleccion,
} from '@/lib/completar-mes'
import { clasificarPuestos } from '@/lib/puestos'
import { analizarCoberturaHistorica } from '@/lib/cobertura-historica'
import { mesAnteriorDe } from '@/lib/logica-detectada'
import { fetchPaginadoResult } from '@/lib/fetch-paginado'
import {
  COLOR_CARACTERISTICA, ETIQUETA_CARACTERISTICA, MOTIVO_CAPACITACION,
  caracteristicaTurno, esCapacitacion, etiquetaCaracteristica,
} from '@/lib/caracteristica-turno'
import type { CaracteristicaTurno } from '@/lib/caracteristica-turno'
import { etiquetaTipoRondaAlerta, listarRondaAlertasObjetivo } from '@/lib/rondas'
import type { RondaAlerta } from '@/lib/rondas'
import { TEXTO_ORIGEN, instanteLocal, resolverResponsablesOperativos } from '@/lib/responsables-operativos'
import type { OrigenResolucion } from '@/lib/responsables-operativos'
import { formatFechaHora } from '@/lib/formato'
import {
  ETIQUETA_ESTADO_ASIGNACION, ETIQUETA_MOTIVO_OMISION,
  accionesCelda, armarGrillaMensual, celdaTieneAcciones,
  estadoAsignacion, esTurnoFuturo,
  filtrarGrillaMensual, mensajeConflictoAsignacion, normalizarFilasAsignacion,
  planificarAsignacionRango, resultadoAsignacionCelda,
  resumenAsignacionMensual, turnoVigente, turnosEnConflicto,
} from '@/lib/asignacion-mensual'
import type {
  EstadoAsignacion, FilaGrillaPosicion, FiltrosGrillaMensual,
  PlanAsignacion, TurnoGrilla, VigiladorGrilla,
} from '@/lib/asignacion-mensual'
import {
  ETIQUETA_GENERACION_CELDA, motivoBloqueoGeneracion,
  planificarGeneracionGrilla, resumenResultadoGeneracion,
} from '@/lib/generacion-grilla'
import type { PlanGeneracionGrilla, ResultadoGeneracionGrilla } from '@/lib/generacion-grilla'
import { puedePublicarProgramacion } from '@/lib/publicacion-programacion'
import {
  ETIQUETA_TIPO_CONFLICTO, decisionConflictos, describirConflicto, normalizarConflictos,
  normalizarConsultaConflictos,
} from '@/lib/conflictos-turno'
import type { ConflictoTurno, ConsultaConflictos } from '@/lib/conflictos-turno'
import {
  mensajeErrorCorreccion, normalizarEvidencia, opcionesCorreccion, resumenEvidencia,
} from '@/lib/correccion-turno'
import type { EvidenciaTurno } from '@/lib/correccion-turno'
import {
  TOPE_LOTE, agregarASeleccion, alternarSeleccion,
  planificarLoteGrilla, resumenOmitidos,
} from '@/lib/seleccion-grilla'
import type { AccionLote, PlanLoteGrilla } from '@/lib/seleccion-grilla'
import {
  SeccionUbicacion, SeccionAsistencias, SeccionRondas,
  SeccionSupervisiones, SeccionNovedades,
} from './LegajoSecciones'
import {
  cargarPosicionesOperativas, cargarDependenciasPosicion, cargarDependenciasEliminacion,
  crearPosicionOperativa, editarPosicionOperativa, duplicarPosicionOperativa, eliminarPosicionOperativa,
  construirCambiosEdicion, sugerirNombreDuplicado, motivoBloqueoDesactivar, motivoBloqueoEliminar,
  filtroConfigurarCobertura,
} from '@/lib/puestos'
import type { PosicionOperativa, DependenciasPosicion, DependenciasEliminacion } from '@/lib/puestos'
import { simulacionVisible } from '@/lib/evaluacion-integral/acceso'
import AdvertenciaAsignacion, { ESTADO_LIBRE, registrarExcepcionAsignacion, type EstadoAdvertencia } from '@/components/evaluacion-integral/AdvertenciaAsignacion'

const S = { btn, btnPrimary, btnSecondary }

// Mapeo temporal objetivo → URL rondas JWM.
// Indexado por nombre exacto del objetivo (case-sensitive).
// Reemplazar con tabla objetivo_integraciones cuando escale.
const JWM_RONDAS_URL: Record<string, string> = {
  'ACA':                'https://overseas.jwmyun.com/setup/dept',
  'Club Universitario': 'https://overseas.jwmyun.com/setup/dept',
  'PNC Remolques':      'https://overseas.jwmyun.com/setup/dept',
}

// Bloque plegable de la ficha (F y G). A nivel de módulo: definido dentro del
// componente se recrearía en cada render y desmontaría lo que contiene.
function Plegable({ titulo, resumen, abierto, onToggle, children }: {
  titulo: string
  resumen?: string
  abierto: boolean
  onToggle: () => void
  children: React.ReactNode
}) {
  return (
    <div style={{ marginBottom:16 }}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={abierto}
        style={{ width:'100%', display:'flex', alignItems:'center', flexWrap:'wrap', columnGap:10, rowGap:4, background:'#111827', border:'1px solid #1e2d42', borderRadius:12, padding:'12px 16px', cursor:'pointer', textAlign:'left', marginBottom: abierto ? 12 : 0 }}
      >
        <span style={{ fontFamily:'Syne,sans-serif', fontWeight:700, fontSize:14, color:'#e2e8f0', textTransform:'uppercase', letterSpacing:1 }}>{titulo}</span>
        {resumen && <span style={{ flex:'1 1 220px', fontSize:12, color:'#64748b' }}>{resumen}</span>}
        <span style={{ marginLeft:'auto', color:'#64748b', fontSize:12 }}>{abierto ? '▲' : '▼'}</span>
      </button>
      {abierto && children}
    </div>
  )
}

// ── CENTRO OPERATIVO DEL OBJETIVO ────────────────────────────────────
function CentroOperativoObjetivo({ objetivoId, onVolver, onNavigate, esAdmin, rolUsuario, puedeGestionarPuestos, puedeAdministrarRondas = false }: {
  objetivoId: string
  onVolver: () => void
  onNavigate?: (destino: string, filtro?: any) => void
  esAdmin?: boolean
  rolUsuario?: 'admin' | 'supervisor' | 'guardia' | 'vigilador'
  // Capacidad moderna (gestionar_objetivos_operativos): habilita escribir puestos.
  // La AUTORIZACIÓN real la hacen las RPC SECURITY DEFINER (es_operador + alcance)
  // y la RLS de puestos; esto sólo evita ofrecer una acción que va a fallar.
  puedeGestionarPuestos?: boolean
  // Capacidades (lib/capacidades: puedeAdministrarRondas), no el rol viejo:
  // ofrece la administración nativa de rondas. La base revalida el alcance.
  puedeAdministrarRondas?: boolean
}) {
  const hoy = fechaHoyLocal()

  // ── Datos del legajo ──
  const [datos, setDatos] = useState<LegajoObjetivo | null>(null)
  const [cargando, setCargando] = useState(true)
  const [rondasDirty, setRondasDirty] = useState(false)

  const recargar = useCallback(async () => {
    setCargando(true)
    setDatos(await cargarLegajoObjetivo(objetivoId, hoy))
    setCargando(false)
  }, [objetivoId, hoy])

  useEffect(() => { void recargar() }, [recargar])

  // Al actualizar la ubicación se parchea el objetivo en memoria en vez de
  // recargar el legajo entero: el resto de los datos no cambió y una recarga
  // cerraría las secciones que el usuario tenga abiertas.
  const aplicarObjetivo = useCallback((o: ObjetivoLegajo) => {
    setDatos(prev => prev ? { ...prev, objetivo: o } : prev)
  }, [])

  // Solo admin y supervisor escriben coordenadas. RLS lo vuelve a validar en el
  // servidor; esto evita ofrecer una acción que va a fallar.
  const puedeEditarUbicacion = rolUsuario === 'admin' || rolUsuario === 'supervisor' || esAdmin === true

  // ── Rondas nativas pendientes ──
  // La lista alimenta el contador de arriba y el bloque «Requiere
  // intervención»; la intervención en sí sigue en la pestaña Alertas de
  // RondasSupervisionPanel (Controles → Rondas). Sin permiso, lista vacía.
  const [alertasRonda, setAlertasRonda] = useState<RondaAlerta[] | null>(null)
  const rondasPendientes = alertasRonda?.length ?? null

  useEffect(() => {
    let vivo = true
    setAlertasRonda(null)
    void listarRondaAlertasObjetivo(objetivoId, 'pendiente').then(({ data }) => {
      if (!vivo) return
      setAlertasRonda(data?.contexto === 'ok' ? data.alertas : [])
    })
    return () => { vivo = false }
  }, [objetivoId])

  // ── Programación mensual (dentro de la sección de turnos) ──
  // Solo lectura por ahora: la asignación de vigiladores llega en el próximo
  // bloque y va a montarse sobre esta misma vista.
  const [mostrarMensual, setMostrarMensual] = useState(false)
  const [mesMensual, setMesMensual] = useState(() => hoy.slice(0, 7))
  const [turnosMensual, setTurnosMensual] = useState<TurnoMensualLegajo[]>([])
  const [personasMensual, setPersonasMensual] = useState<PersonaLegajo[]>([])
  const [mensualCargando, setMensualCargando] = useState(false)
  const [mensualError, setMensualError] = useState<string | null>(null)
  const [filtroPuestoMensual, setFiltroPuestoMensual] = useState('')
  const [filtroAsignacionMensual, setFiltroAsignacionMensual] = useState<FiltroAsignacion>('todos')

  const cargarMensual = useCallback(async () => {
    setMensualCargando(true)
    setMensualError(null)
    const res = await cargarProgramacionMensualObjetivo(objetivoId, mesMensual)
    setTurnosMensual(res.turnos)
    setPersonasMensual(res.personas)
    setMensualError(res.error)
    setMensualCargando(false)
  }, [objetivoId, mesMensual])

  useEffect(() => {
    if (!mostrarMensual) return
    void cargarMensual()
  }, [mostrarMensual, cargarMensual])

  // ── Asignación de vigiladores sobre la grilla mensual ──
  // Prototipo funcional (Bloque E): pasa turnos de Programado a Asignado.
  // No publica, no notifica. Vista Grilla (por defecto) o Lista (existente).
  const [vistaMensual, setVistaMensual] = useState<'grilla' | 'lista'>('grilla')

  // ── Completar mes desde la grilla (la experiencia principal) ──
  // La estructura declarada en servicios_objetivo es la única fuente; la
  // vista previa es previsualizarMes acotado a este objetivo y la creación
  // va por crear_turnos_programacion_parcial (idempotente, auditada, sin
  // vigilador). Desde acá NUNCA se infiere ni se declara estructura.
  const [serviciosDeclarados, setServiciosDeclarados] = useState<any[]>([])
  const [avisoMesAnterior, setAvisoMesAnterior] = useState<string | null>(null)
  const [completarPrevision, setCompletarPrevision] = useState<ResultadoPrevision | null>(null)
  // Qué patrones se completan ESTE mes (por servicio_objetivo.id). Se arma al
  // abrir el modal con todos los activos marcados y muere al cerrarlo: la
  // estructura habitual no se toca y el mes siguiente vuelve completa.
  const [seleccionCompletar, setSeleccionCompletar] = useState<Set<string>>(new Set())
  const [faseCompletar, setFaseCompletar] = useState<'previa' | 'creando' | 'resultado'>('previa')
  const [resultadoCompletar, setResultadoCompletar] = useState<ResultadoCreacion | null>(null)
  const [errorCompletar, setErrorCompletar] = useState('')
  // Zonas del supervisor logueado (solo cortesía de UI: la RPC revalida el
  // alcance en servidor con todo-o-nada). null = no cargadas todavía.
  const [zonasSupervisor, setZonasSupervisor] = useState<Set<string> | null>(null)

  useEffect(() => {
    if (rolUsuario !== 'supervisor') return
    let vivo = true
    void (async () => {
      const { data: au } = await supabase.auth.getUser()
      if (!vivo || !au?.user?.id) return
      const { data: yo } = await supabase.from('usuarios')
        .select('id').eq('auth_user_id', au.user.id).maybeSingle()
      if (!vivo || !yo?.id) { setZonasSupervisor(new Set()); return }
      // Solo zonas ACTIVAS: una asignación a zona inactiva no habilita nada
      // (misma regla que la RPC, que además la revalida en servidor).
      const { data: zs } = await supabase.from('supervisor_zonas')
        .select('zona_id, zona:zonas_operativas!inner(estado)')
        .eq('supervisor_id', yo.id)
        .eq('zona.estado', 'activo')
      if (!vivo) return
      setZonasSupervisor(new Set((zs ?? []).map((z: any) => z.zona_id)))
    })()
    return () => { vivo = false }
  }, [rolUsuario])

  const [vigiladoresActivos, setVigiladoresActivos] = useState<VigiladorGrilla[]>([])
  const [sugeridoPorPuesto, setSugeridoPorPuesto] = useState<Map<string, string>>(new Map())
  const [filtroEstadoMensual, setFiltroEstadoMensual] = useState<EstadoAsignacion | 'todos'>('todos')
  const [filtroGuardiaMensual, setFiltroGuardiaMensual] = useState('')
  const [filtroConflictoMensual, setFiltroConflictoMensual] = useState<'todos' | 'con' | 'sin'>('todos')

  useEffect(() => {
    if (!mostrarMensual) return
    let vivo = true
    void supabase.from('usuarios').select('id, nombre, apellido, estado, rol')
      .in('rol', ['guardia', 'vigilador']).eq('estado', 'activo').order('apellido')
      .then(({ data }) => {
        if (!vivo || !data) return
        setVigiladoresActivos(data.map((u: any) => ({ id: u.id, nombre: `${u.apellido}, ${u.nombre}`, estado: u.estado })))
      })
    // La estructura declarada completa: alimenta el sugerido por puesto (como
    // siempre) y el bloque "Completar mes" de arriba de la grilla.
    void supabase.from('servicios_objetivo')
      .select('id, objetivo_id, puesto_id, guardia_habitual_id, dias_semana, activo, turno_base:turnos_base(nombre, hora_inicio, hora_fin, activo), puesto:puestos(nombre)')
      .eq('objetivo_id', objetivoId).eq('activo', true)
      .then(({ data }) => {
        if (!vivo || !data) return
        setServiciosDeclarados(data as any[])
        const mapa = new Map<string, string>()
        for (const s of data as any[]) if (s.puesto_id && s.guardia_habitual_id) mapa.set(s.puesto_id, s.guardia_habitual_id)
        setSugeridoPorPuesto(mapa)
      })
    return () => { vivo = false }
  }, [mostrarMensual, objetivoId])

  // Chequeo contra el mes anterior: si lo declarado difiere de lo que
  // realmente se programó (p. ej. el mes pasado se quitó un turno), la grilla
  // avisa y manda a Lógica detectada. Aviso, nunca cambio automático.
  useEffect(() => {
    setAvisoMesAnterior(null)
    if (!mostrarMensual || !datos?.objetivo || serviciosDeclarados.length === 0) return
    const ref = mesAnteriorDe(mesMensual)
    if (!ref) return
    let vivo = true
    void (async () => {
      const { data } = await fetchPaginadoResult((desde, hasta) =>
        supabase.from('turnos')
          .select('id, objetivo_id, puesto_id, guardia_id, fecha, hora_inicio, hora_fin, estado, tipo_evento')
          .eq('objetivo_id', objetivoId)
          .gte('fecha', ref.desde).lte('fecha', ref.hasta)
          .order('id').range(desde, hasta))
      if (!vivo) return
      const analisis = analizarCoberturaHistorica({
        anio: ref.anio, mes: ref.mes, turnos: data ?? [],
        objetivos: [{ id: objetivoId, nombre: datos.objetivo.nombre, estado: datos.objetivo.estado, es_prueba: datos.objetivo.es_prueba }],
        servicios: serviciosDeclarados,
      }).objetivos[0] ?? null
      setAvisoMesAnterior(avisoDivergenciaMesAnterior(analisis))
    })()
    return () => { vivo = false }
  }, [mostrarMensual, mesMensual, objetivoId, serviciosDeclarados, datos?.objetivo])

  const confirmarCompletarMes = async () => {
    if (!completarPrevision || faseCompletar === 'creando') return
    if (motivoBloqueoConfirmar(completarPrevision.filas, seleccionCompletar)) return
    // Solo las filas válidas de los patrones marcados para este mes.
    const filas = payloadSeleccionServicios(completarPrevision.filas, seleccionCompletar)
    if (filas.length === 0) return
    setFaseCompletar('creando')
    setErrorCompletar('')
    const { data, error } = await supabase.rpc('crear_turnos_programacion_parcial', {
      p_operacion_id: crypto.randomUUID(),
      p_mes: mesMensual,
      p_filas: filas,
    })
    if (error) {
      setErrorCompletar(error.message)
      setFaseCompletar('previa')
      return
    }
    setResultadoCompletar(data as ResultadoCreacion)
    setFaseCompletar('resultado')
    // Los turnos nuevos aparecen en esta misma grilla, sin salir de acá.
    await cargarMensual()
  }

  const cerrarCompletar = () => {
    setCompletarPrevision(null)
    setSeleccionCompletar(new Set())
    setFaseCompletar('previa')
    setResultadoCompletar(null)
    setErrorCompletar('')
  }

  const nombreVigiladorGrilla = (id: string | null) => {
    if (!id) return null
    return vigiladoresActivos.find(v => v.id === id)?.nombre ?? nombrePersona(id, personasMensual)
  }

  // La grilla muestra TODOS los turnos del mes, cualquiera sea su
  // característica. Antes filtraba a 'normal' y el resultado era que una
  // capacitación o una cobertura no existían para quien programa: no se veían
  // acá y solo aparecían en la Vista Lista. Se distinguen por color, y lo que
  // no cambia es el dinero — una capacitación se paga y no se cobra.
  //
  // Efecto buscado con las coberturas: quedan apiladas en la misma celda que
  // el turno que reemplazaron (que se ve tachado, por su estado), así el
  // reemplazo se lee como tal en vez de desaparecer.
  const turnosGrilla: TurnoGrilla[] = turnosMensual
    .map(t => ({
    id: t.id, puesto_id: t.puesto_id, puesto_nombre: t.puesto_nombre,
    fecha: t.fecha, hora_inicio: t.hora_inicio, hora_fin: t.hora_fin,
    guardia_id: t.guardia_id, guardia_nombre: nombreVigiladorGrilla(t.guardia_id),
    guardia_habitual_id: t.puesto_id ? sugeridoPorPuesto.get(t.puesto_id) ?? null : null,
    estado: t.estado, tipo_evento: t.tipo_evento, publicado: t.publicado,
  }))

  const [anioMensual, mesNumMensual] = mesMensual.split('-').map(Number)
  const desdeMes = `${mesMensual}-01`
  const hastaMes = `${mesMensual}-${String(new Date(anioMensual, mesNumMensual, 0).getDate()).padStart(2, '0')}`
  const grillaMensual = armarGrillaMensual(turnosGrilla, desdeMes, hastaMes)
  // El conflicto se calcula sobre TODOS: nadie puede estar en una capacitación
  // y en un turno a la vez, aunque una de las dos cosas no se le cobre a nadie.
  const conflictosGrilla = turnosEnConflicto(turnosGrilla)
  const horaActualRef = new Date()
  const horaActualStr = `${String(horaActualRef.getHours()).padStart(2,'0')}:${String(horaActualRef.getMinutes()).padStart(2,'0')}`
  // Los chips cuentan trabajo de asignación —cuántos turnos futuros falta
  // cubrir— y eso incluye capacitaciones: alguien tiene que ir. Lo que sigue
  // contando solo turnos normales es la cobertura del objetivo, que vive en
  // otro lado (lib/programacion, lib/cobertura-historica) y no se toca acá.
  const resumenMensual = resumenAsignacionMensual(turnosGrilla, hoy, horaActualStr)
  const capacitacionesMes = turnosGrilla.filter(t => esCapacitacion(t.tipo_evento) && turnoVigente(t)).length

  // ── Modal: acciones sobre un turno (clic en celda) ──
  // Un solo modal con menú: asignar/cambiar/quitar vigilador, cambiar el
  // horario de ese día y anular. Las tres últimas van por /api/turnos/editar,
  // que ya audita el cambio y revalida en servidor qué se puede tocar según
  // el turno sea futuro, en curso o finalizado. No se creó ninguna RPC nueva.
  type ModoCelda = 'menu' | 'vigilador' | 'horario' | 'quitar' | 'anular' | 'corregir'
  const [celdaEditando, setCeldaEditando] = useState<TurnoGrilla | null>(null)
  const [modoCelda, setModoCelda] = useState<ModoCelda>('menu')
  const [guardiaCelda, setGuardiaCelda] = useState('')
  // Evaluación integral (§15): advierte; sólo exige excepción o bloquea con las reglas activas.
  const [estadoEval, setEstadoEval] = useState<EstadoAdvertencia>(ESTADO_LIBRE)
  const [horaInicioCelda, setHoraInicioCelda] = useState('')
  const [horaFinCelda, setHoraFinCelda] = useState('')
  const [motivoCelda, setMotivoCelda] = useState('')
  const [errorCelda, setErrorCelda] = useState('')
  const [asignandoCelda, setAsignandoCelda] = useState(false)
  // Conflictos del vigilador elegido en TODOS los objetivos (no solo la zona
  // visible). Se consultan al elegirlo y el servidor los revalida al guardar.
  const [consultaConflictos, setConsultaConflictos] = useState<ConsultaConflictos | null>(null)
  const [cargandoConflictos, setCargandoConflictos] = useState(false)
  const [confirmaConflicto, setConfirmaConflicto] = useState(false)
  const [motivoConflicto, setMotivoConflicto] = useState('')
  // Corrección de un turno ya iniciado: evidencia real y versión leída.
  type SubCorreccion = 'anular' | 'horario' | 'solicitar' | null
  const [evidenciaCelda, setEvidenciaCelda] = useState<EvidenciaTurno | null>(null)
  const [versionCelda, setVersionCelda] = useState<string | null>(null)
  const [cargandoEvidencia, setCargandoEvidencia] = useState(false)
  const [subCorreccion, setSubCorreccion] = useState<SubCorreccion>(null)

  // ── Modal: asignación por rango / por fila completa ──
  const [filaAsignando, setFilaAsignando] = useState<FilaGrillaPosicion | null>(null)
  const [modoFilaCompleta, setModoFilaCompleta] = useState(false)
  // ── Selección múltiple en la grilla ────────────────────────────────────────
  // Se entra en modo selección con un botón —como el selector de fotos del
  // teléfono— y recién ahí el clic marca en vez de abrir el menú de la celda.
  // Sin ese modo, arrastrar para seleccionar y tocar para editar se pisarían.
  const [modoSeleccion, setModoSeleccion] = useState(false)
  const [seleccion, setSeleccion] = useState<Set<string>>(new Set())
  const [arrastrando, setArrastrando] = useState(false)
  const [accionLote, setAccionLote] = useState<AccionLote | null>(null)
  const [motivoLote, setMotivoLote] = useState('')
  const [aplicandoLote, setAplicandoLote] = useState(false)
  const [errorLote, setErrorLote] = useState('')
  const [resultadoLote, setResultadoLote] = useState<string | null>(null)

  // El arrastre termina aunque se suelte el botón fuera de la tabla.
  useEffect(() => {
    if (!arrastrando) return
    const soltar = () => setArrastrando(false)
    window.addEventListener('pointerup', soltar)
    window.addEventListener('pointercancel', soltar)
    return () => {
      window.removeEventListener('pointerup', soltar)
      window.removeEventListener('pointercancel', soltar)
    }
  }, [arrastrando])

  const salirDeSeleccion = () => {
    setModoSeleccion(false)
    setSeleccion(new Set())
    setArrastrando(false)
    setAccionLote(null)
    setMotivoLote('')
    setErrorLote('')
  }

  const marcarCelda = (turnoId: string) => setSeleccion(s => alternarSeleccion(s, turnoId))
  const pintarCelda = (turnoId: string) => setSeleccion(s => agregarASeleccion(s, [turnoId]))

  const [rangoDias, setRangoDias] = useState<Set<string>>(new Set())
  const [rangoGuardia, setRangoGuardia] = useState('')
  const [asignandoRango, setAsignandoRango] = useState(false)
  const [resultadoRango, setResultadoRango] = useState<string | null>(null)

  const abrirCelda = (t: TurnoGrilla) => {
    setCeldaEditando(t)
    setModoCelda('menu')
    setGuardiaCelda(t.guardia_id ?? t.guardia_habitual_id ?? '')
    setHoraInicioCelda(t.hora_inicio)
    setHoraFinCelda(t.hora_fin)
    setMotivoCelda('')
    setErrorCelda('')
  }

  const cerrarCelda = () => {
    setCeldaEditando(null)
    setModoCelda('menu')
    setMotivoCelda('')
    setErrorCelda('')
    setConsultaConflictos(null)
    setConfirmaConflicto(false)
    setMotivoConflicto('')
    setEvidenciaCelda(null)
    setVersionCelda(null)
    setSubCorreccion(null)
  }

  // Al elegir vigilador (o cambiar el horario de un turno con vigilador) se
  // consultan sus otros turnos en todos los objetivos.
  const guardiaParaConflictos = modoCelda === 'vigilador'
    ? (guardiaCelda && guardiaCelda !== celdaEditando?.guardia_id ? guardiaCelda : '')
    : (modoCelda === 'horario' || (modoCelda === 'corregir' && subCorreccion === 'horario'))
      ? (celdaEditando?.guardia_id ?? '')
      : ''
  const horarioParaConflictos = modoCelda === 'vigilador' ? null : { hi: horaInicioCelda, hf: horaFinCelda }
  useEffect(() => {
    setConfirmaConflicto(false)
    setMotivoConflicto('')
    if (!celdaEditando || !guardiaParaConflictos) { setConsultaConflictos(null); return }
    if (horarioParaConflictos && (!horarioParaConflictos.hi || !horarioParaConflictos.hf)) { setConsultaConflictos(null); return }
    let vigente = true
    setCargandoConflictos(true)
    void (async () => {
      const { data, error } = await supabase.rpc('conflictos_turno_vigilador', {
        p_turno_id: celdaEditando.id,
        p_guardia_id: guardiaParaConflictos,
        p_hora_inicio: horarioParaConflictos?.hi ?? null,
        p_hora_fin: horarioParaConflictos?.hf ?? null,
      })
      if (!vigente) return
      setCargandoConflictos(false)
      // Si la consulta falla no se bloquea: el servidor revalida al guardar.
      setConsultaConflictos(error ? null : normalizarConsultaConflictos(data))
    })()
    return () => { vigente = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [celdaEditando?.id, guardiaParaConflictos, horarioParaConflictos?.hi, horarioParaConflictos?.hf, modoCelda, subCorreccion])

  const conflictosActuales: ConflictoTurno[] = consultaConflictos?.conflictos ?? []
  const decisionConflicto = decisionConflictos(conflictosActuales, {
    confirmado: confirmaConflicto,
    motivo: motivoConflicto,
  })

  const abrirCorreccion = async () => {
    if (!celdaEditando) return
    setModoCelda('corregir')
    setSubCorreccion(null)
    setErrorCelda('')
    setMotivoCelda('')
    setCargandoEvidencia(true)
    const { data, error } = await supabase.rpc('corregir_turno_programacion', {
      p_operacion_id: crypto.randomUUID(),
      p_turno_id: celdaEditando.id,
      p_accion: 'evaluar',
    })
    setCargandoEvidencia(false)
    if (error) { setErrorCelda(mensajeErrorCorreccion(error.message)); return }
    const r = data as { evidencia?: unknown; version?: string } | null
    setEvidenciaCelda(normalizarEvidencia(r?.evidencia))
    setVersionCelda(r?.version ?? null)
  }

  const ejecutarCorreccion = async (accion: 'anular' | 'modificar_horario' | 'solicitar_correccion') => {
    if (!celdaEditando || motivoCelda.trim().length < 5) return
    setAsignandoCelda(true)
    setErrorCelda('')
    const { error } = await supabase.rpc('corregir_turno_programacion', {
      p_operacion_id: crypto.randomUUID(),
      p_turno_id: celdaEditando.id,
      p_accion: accion,
      p_motivo: motivoCelda.trim(),
      p_hora_inicio: accion === 'modificar_horario' ? horaInicioCelda : null,
      p_hora_fin: accion === 'modificar_horario' ? horaFinCelda : null,
      p_version: versionCelda,
      p_confirmar_conflictos: accion === 'modificar_horario' && conflictosActuales.length > 0 && decisionConflicto.puedeGuardar,
    })
    setAsignandoCelda(false)
    if (error) { setErrorCelda(mensajeErrorCorreccion(error.message)); return }
    await cargarMensual()
    cerrarCelda()
  }

  /**
   * Cambios que no son "asignar sobre un turno vacío": los ejecuta
   * /api/turnos/editar, que audita y revalida en servidor. `snapshot` le
   * permite detectar que el turno cambió desde que se abrió el modal.
   */
  const editarTurnoCelda = async (
    cambios: Record<string, string | null>,
    comentario: string,
    snapshot: Record<string, string | null>,
  ): Promise<boolean> => {
    if (!celdaEditando) return false
    setAsignandoCelda(true)
    setErrorCelda('')
    try {
      const confirma = conflictosActuales.length > 0 && decisionConflicto.puedeGuardar
      const res = await fetch('/api/turnos/editar', {
        method: 'POST',
        headers: await headersSesion(),
        body: JSON.stringify({
          turno_id: celdaEditando.id, cambios, comentario, snapshot,
          confirmar_conflictos: confirma,
          motivo_conflicto: confirma ? motivoConflicto.trim() : undefined,
        }),
      })
      const result = await res.json()
      if (!res.ok) {
        // Conflicto que apareció entre la consulta y el guardado: se muestra.
        if (result.codigo === 'CONFLICTO_VIGILADOR') {
          setConsultaConflictos(c => c ? { ...c, conflictos: normalizarConflictos(result.conflictos) } : c)
        }
        throw new Error(result.error || 'No se pudo guardar el cambio')
      }
      await cargarMensual()
      cerrarCelda()
      return true
    } catch (e) {
      setErrorCelda(e instanceof Error ? e.message : 'No se pudo guardar el cambio')
      return false
    } finally {
      setAsignandoCelda(false)
    }
  }

  const confirmarHorarioCelda = async () => {
    if (!celdaEditando) return
    if (!horaInicioCelda || !horaFinCelda) { setErrorCelda('Completá el horario.'); return }
    if (horaInicioCelda === horaFinCelda) { setErrorCelda('El horario de fin no puede ser igual al de inicio.'); return }
    if (horaInicioCelda === celdaEditando.hora_inicio && horaFinCelda === celdaEditando.hora_fin) {
      setErrorCelda('El horario es el mismo que ya tenía.'); return
    }
    if (!decisionConflicto.puedeGuardar) {
      setErrorCelda(decisionConflicto.bloqueo ?? 'Revisá el conflicto y confirmá con motivo.'); return
    }
    await editarTurnoCelda(
      { hora_inicio: horaInicioCelda, hora_fin: horaFinCelda },
      `Cambio de horario desde la grilla: ${celdaEditando.hora_inicio}–${celdaEditando.hora_fin} → ${horaInicioCelda}–${horaFinCelda}`,
      { hora_inicio: celdaEditando.hora_inicio, hora_fin: celdaEditando.hora_fin },
    )
  }

  const confirmarQuitarVigilador = async () => {
    if (!celdaEditando || motivoCelda.trim().length < 3) return
    await editarTurnoCelda(
      { guardia_id: null },
      `Vigilador quitado desde la grilla: ${motivoCelda.trim()}`,
      { guardia_id: celdaEditando.guardia_id ?? null },
    )
  }

  const confirmarAnularCelda = async () => {
    if (!celdaEditando || motivoCelda.trim().length < 3) return
    await editarTurnoCelda(
      { estado: 'anulado' },
      `Anulación desde la grilla: ${motivoCelda.trim()}`,
      { estado: celdaEditando.estado },
    )
  }

  // Deshacer una anulación: vuelve a 'programado' conservando vigilador y
  // horario. No hace falta pedir motivo — reactivar no destruye nada.
  const confirmarReactivarCelda = async () => {
    if (!celdaEditando) return
    await editarTurnoCelda(
      { estado: 'programado' },
      `Reactivación desde la grilla (estaba ${celdaEditando.estado})`,
      { estado: celdaEditando.estado },
    )
  }

  // Turno PASADO anulado o cancelado por error que se trabajó igual (p. ej. el cliente suspendió y
  // después confirmó). Vuelve a contar para liquidación y facturación. La RPC exige motivo y evidencia
  // (fichaje de entrada y salida o carga manual con horas), rol admin o supervisor y la zona en alcance.
  const reactivarTrabajadoCelda = async () => {
    if (!celdaEditando) return
    const motivo = window.prompt(
      `REACTIVAR TURNO TRABAJADO\n\nEl turno del ${celdaEditando.fecha} está ${celdaEditando.estado}. Si se trabajó igual, vuelve a contar para sueldos y facturación.\n\nMotivo (mínimo 10 caracteres, queda en el historial):`,
      'Anulado por error: el servicio se prestó igual',
    )
    if (motivo == null) return
    if (motivo.trim().length < 10) { setErrorCelda('El motivo tiene que tener al menos 10 caracteres.'); return }
    const { data, error } = await supabase.rpc('reactivar_turno_anulado_trabajado', { p_turno_id: celdaEditando.id, p_motivo: motivo.trim() })
    if (error) { setErrorCelda(error.message); return }
    if ((data as any)?.estado === 'sin_cambios') { setErrorCelda('El turno ya no estaba anulado.'); return }
    await cargarMensual()
    setCeldaEditando(null)
  }

  const ejecutarAsignacion = async (
    turnoIds: string[], guardiaId: string, masiva: boolean,
    confirmacion?: { motivo: string },
  ): Promise<{ ok: boolean; error?: string; resumen?: string }> => {
    if (turnoIds.length === 0) return { ok: false, error: 'No hay turnos válidos para asignar.' }
    const { data, error } = await supabase.rpc('asignar_vigilador_turnos', {
      p_operacion_id: crypto.randomUUID(),
      p_guardia_id: guardiaId,
      p_turno_ids: turnoIds,
      p_masiva: masiva,
      p_confirmar_conflictos: !!confirmacion,
      p_motivo_conflicto: confirmacion?.motivo ?? null,
    })
    if (error) return { ok: false, error: error.message }
    await cargarMensual()
    const r = data as any
    const filas = normalizarFilasAsignacion(r?.filas)

    // La RPC valida turno por turno sin abortar el lote: puede volver sin error
    // y con todo omitido. Para una sola celda eso es un rechazo, no un éxito;
    // antes se cerraba el modal sin decir nada.
    if (turnoIds.length === 1) {
      const res = resultadoAsignacionCelda(filas)
      if (!res.ok) return { ok: false, error: res.error ?? 'No se pudo asignar.' }
    }

    // En el lote, el primer conflicto explica el resumen: repetir veinte veces
    // la misma superposición no agrega nada.
    const conflicto = filas.find(f => f.resultado === 'omitida' && f.conflicto)?.conflicto ?? null
    const detalle = conflicto
      ? ` · ${mensajeConflictoAsignacion(conflicto)}`
      : (filas.find(f => f.resultado === 'omitida' && f.motivo)?.motivo
          ? ` · ${filas.find(f => f.resultado === 'omitida' && f.motivo)!.motivo}`
          : '')

    return {
      ok: true,
      resumen: `${r.asignadas} asignado(s) · ${r.ya_asignadas} ya asignado(s) · ${r.omitidas} omitido(s)${detalle}`,
    }
  }

  const confirmarCelda = async () => {
    if (!celdaEditando || !guardiaCelda) return
    if (guardiaCelda === celdaEditando.guardia_id) { setErrorCelda('Ya está asignado a ese vigilador.'); return }
    if (!decisionConflicto.puedeGuardar) {
      setErrorCelda(decisionConflicto.bloqueo ?? 'Revisá el conflicto y confirmá con motivo.'); return
    }
    if (!estadoEval.puedeGuardar) { setErrorCelda(estadoEval.bloqueo ?? 'La evaluación integral no permite esta asignación.'); return }
    const excepcion = estadoEval.excepcion
    const turnoId = celdaEditando.id
    const confirmacion = conflictosActuales.length > 0 ? { motivo: motivoConflicto.trim() } : undefined

    // Turno vacío: la RPC de asignación, que además valida superposiciones del
    // vigilador. Turno que ya tiene a otro: reasignación por la vía auditada
    // (la RPC la rechaza a propósito y remite a la edición del turno).
    if (!celdaEditando.guardia_id) {
      setAsignandoCelda(true)
      setErrorCelda('')
      const res = await ejecutarAsignacion([celdaEditando.id], guardiaCelda, false, confirmacion)
      setAsignandoCelda(false)
      if (!res.ok) { setErrorCelda(res.error ?? 'No se pudo asignar.'); return }
      const errExc = await registrarExcepcionAsignacion(turnoId, guardiaCelda, excepcion)
      if (errExc) { setErrorCelda(`Asignado, pero la excepción no quedó registrada: ${errExc}`); return }
      cerrarCelda()
      return
    }

    const anterior = nombreVigiladorGrilla(celdaEditando.guardia_id) ?? 'sin asignar'
    const nuevo = nombreVigiladorGrilla(guardiaCelda) ?? guardiaCelda
    const ok = await editarTurnoCelda(
      { guardia_id: guardiaCelda },
      `Cambio de vigilador desde la grilla: ${anterior} → ${nuevo}`,
      { guardia_id: celdaEditando.guardia_id },
    )
    if (ok && excepcion) {
      const errExc = await registrarExcepcionAsignacion(turnoId, guardiaCelda, excepcion)
      if (errExc) setErrorCelda(`Cambio guardado, pero la excepción no quedó registrada: ${errExc}`)
    }
  }

  /**
   * Días de una fila que se pueden asignar al vigilador elegido. Sirve tanto
   * para pintar el calendario como para el atajo "Fila completa": una sola
   * definición de "este día se puede", en vez de dos que se desincronicen.
   */
  const estadoDiaAsignacion = (fila: FilaGrillaPosicion, guardiaId: string) => (fecha: string) => {
    // Un día puede tener varios turnos en la misma posición y horario: alcanza
    // con que UNO sea asignable para poder elegir el día.
    const delDia = fila.celdas.get(fecha) ?? []
    if (delDia.length === 0) return { habilitado: false, nota: 'Sin turno ese día' }

    const libre = delDia.find(t => turnoVigente(t) && esTurnoFuturo(t, hoy, horaActualStr) && !t.guardia_id)
    if (libre) {
      return delDia.length > 1
        ? { habilitado: true, nota: `${delDia.length} turnos ese día: se asigna el que está sin cubrir` }
        : { habilitado: true }
    }
    if (delDia.some(t => t.guardia_id === guardiaId)) {
      return { habilitado: false, yaResuelto: true, nota: 'Ya asignado a este vigilador' }
    }
    const conOtro = delDia.find(t => t.guardia_id)
    if (conOtro) return { habilitado: false, nota: `Asignado a ${conOtro.guardia_nombre ?? 'otro vigilador'}` }
    const anulado = delDia.find(t => !turnoVigente(t))
    if (anulado) return { habilitado: false, nota: `Turno ${anulado.estado}` }
    return { habilitado: false, nota: 'Ya empezó o es pasado' }
  }

  const abrirRango = (fila: FilaGrillaPosicion, filaCompleta: boolean) => {
    const guardia = sugeridoPorPuesto.get(fila.puesto_id) ?? ''
    setFilaAsignando(fila)
    setModoFilaCompleta(filaCompleta)
    setRangoGuardia(guardia)
    // "Fila completa" arranca con todo lo asignable ya marcado; "Rango" en
    // blanco, para que el usuario elija.
    setRangoDias(filaCompleta
      ? new Set(fechasDeAtajo(mesMensual, 'todos', f => estadoDiaAsignacion(fila, guardia)(f).habilitado))
      : new Set())
    setResultadoRango(null)
  }

  const rangoSeleccion = rangoDeSeleccion(rangoDias)

  const planRango: PlanAsignacion | null = filaAsignando && rangoGuardia && rangoSeleccion
    ? planificarAsignacionRango({
        fila: filaAsignando,
        desde: rangoSeleccion.desde,
        hasta: rangoSeleccion.hasta,
        guardiaId: rangoGuardia,
        patron: 'seleccion',
        diasSeleccionados: [...rangoDias],
        fechaActual: hoy,
        horaActual: horaActualStr,
        turnosVigilador: turnosGrilla.filter(t => t.guardia_id === rangoGuardia),
      })
    : null

  const confirmarRango = async () => {
    if (!planRango || !rangoGuardia || planRango.turno_ids.length === 0) return
    setAsignandoRango(true)
    setResultadoRango(null)
    const res = await ejecutarAsignacion(planRango.turno_ids, rangoGuardia, true)
    setAsignandoRango(false)
    if (!res.ok) { setResultadoRango(`❌ ${res.error}`); return }
    setResultadoRango(`✅ ${res.resumen}`)
  }

  // ── Permiso para programar sobre la grilla ──
  // Crear turnos, asignar, cambiar horario, anular: admin o supervisor dentro
  // de su zona. Es la misma regla que ya definía puedePublicarProgramacion —
  // se sigue reutilizando aunque la publicación ya no exista como paso, para
  // no duplicar el criterio de permisos. Las RPC y /api/turnos/editar lo
  // vuelven a validar en servidor; este flag solo decide qué botones se ven.
  const puedeProgramar = puedePublicarProgramacion(rolUsuario) || esAdmin === true
  // ── Operación en lote sobre lo seleccionado ────────────────────────────────
  // El plan se calcula antes de tocar nada para poder mostrarlo: cuántos se
  // aplican, cuáles quedan afuera y por qué. Las reglas son las mismas de una
  // celda suelta (accionesCelda), no hay una segunda definición.
  const planLote: PlanLoteGrilla | null = accionLote
    ? planificarLoteGrilla({
        turnos: turnosGrilla,
        seleccion,
        accion: accionLote,
        fechaActual: hoy,
        horaActual: horaActualStr,
        puedeEscribir: puedeProgramar,
        motivo: motivoLote,
      })
    : null

  const aplicarLote = async () => {
    if (!accionLote || !planLote || planLote.bloqueo) return
    setAplicandoLote(true)
    setErrorLote('')
    const { data, error } = await supabase.rpc('anular_turnos_lote', {
      p_operacion_id: crypto.randomUUID(),
      p_turno_ids: planLote.aplicables,
      p_accion: accionLote,
      p_motivo: accionLote === 'anular' ? motivoLote.trim() : null,
    })
    setAplicandoLote(false)
    if (error) { setErrorLote(error.message); return }

    const r = data as any
    // La RPC valida turno por turno sin abortar el lote: puede volver sin error
    // y con parte omitida. Se informa el detalle, no solo el total pedido.
    const primerOmitido = (r?.filas ?? []).find((x: any) => x?.resultado === 'omitido' && x?.motivo)
    const detalle = primerOmitido ? ' · ' + primerOmitido.motivo : ''
    setResultadoLote('✅ ' + r.aplicados + ' aplicado(s) · ' + r.omitidos + ' omitido(s)' + detalle)
    await cargarMensual()
    salirDeSeleccion()
  }


  // ── Programación desde la grilla: crear los turnos de una posición ──
  // Evita el rodeo de salir a la pantalla de Programación para el caso
  // cotidiano ("esta posición, de lunes a viernes, de 22 a 06"). No reemplaza
  // ni modifica "Generar mes": ese camino sigue igual.
  //
  // Mismo modelo de permisos que la asignación y la publicación (admin o
  // supervisor); la RPC crear_turnos_posicion_objetivo revalida todo en
  // servidor y es la única vía de escritura.
  const [modalGenerar, setModalGenerar] = useState(false)
  // Qué se está creando. No es un select dentro del modal: se entra por un
  // botón u otro y el modal ya sabe qué va a crear. Elegir "capacitación" en
  // un desplegable, con el resto del formulario idéntico, es demasiado fácil
  // de pasar por alto —y una capacitación mal cargada no se le cobra a nadie.
  const [genCaracteristica, setGenCaracteristica] = useState<CaracteristicaTurno>('normal')
  const [genPuesto, setGenPuesto] = useState('')
  const [genHoraInicio, setGenHoraInicio] = useState('')
  const [genHoraFin, setGenHoraFin] = useState('')
  const [genDias, setGenDias] = useState<Set<string>>(new Set())
  // Vigilador opcional: si se elige, los turnos quedan asignados en el mismo
  // paso. Vacío = se crean sin cubrir y se asignan después desde la grilla.
  const [genGuardia, setGenGuardia] = useState('')
  // Puesto doblado: agregar turnos aunque la posición ya tenga uno ese día en
  // ese horario. Hay que pedirlo a propósito; sin esto la protección contra
  // duplicados accidentales sigue activa.
  const [genDuplicar, setGenDuplicar] = useState(false)
  const [generandoTurnos, setGenerandoTurnos] = useState(false)
  const [resultadoGenerar, setResultadoGenerar] = useState<string | null>(null)
  const [errorGenerar, setErrorGenerar] = useState('')

  /**
   * Con qué característica arranca "+ Agregar" desde una fila.
   *
   * Una capacitación en un horario propio arma su propia fila. Si el botón de
   * esa fila creara turnos normales, quien la usa cargaría cobertura facturable
   * creyendo que suma capacitación. Solo se asume capacitación cuando TODA la
   * fila lo es: mezclada, gana el caso habitual.
   */
  const caracteristicaDeFila = (fila: FilaGrillaPosicion): CaracteristicaTurno => {
    const vigentes = Array.from(fila.celdas.values()).flat().filter(turnoVigente)
    if (vigentes.length === 0) return 'normal'
    return vigentes.every(t => esCapacitacion(t.tipo_evento)) ? 'capacitacion' : 'normal'
  }

  const abrirGenerar = (fila?: FilaGrillaPosicion, caracteristica?: CaracteristicaTurno) => {
    const puesto = fila?.puesto_id ?? ''
    setGenCaracteristica(caracteristica ?? (fila ? caracteristicaDeFila(fila) : 'normal'))
    setGenPuesto(puesto)
    setGenHoraInicio(fila?.hora_inicio ?? '')
    setGenHoraFin(fila?.hora_fin ?? '')
    setGenDias(new Set())
    setGenDuplicar(false)
    // Arranca con el guardia habitual de la posición, si hay uno configurado.
    setGenGuardia(puesto ? (sugeridoPorPuesto.get(puesto) ?? '') : '')
    setResultadoGenerar(null)
    setErrorGenerar('')
    setModalGenerar(true)
  }

  const turnosParaGeneracion = turnosMensual.map(t => ({
    puesto_id: t.puesto_id, fecha: t.fecha,
    hora_inicio: t.hora_inicio, hora_fin: t.hora_fin,
    estado: t.estado, tipo_evento: t.tipo_evento,
  }))

  // Estado de cada día del calendario: se ve por qué un día no se puede elegir
  // (pasado, o ya tiene turno en esa posición y horario) en vez de descubrirlo
  // al confirmar. Se apoya en el mismo planificador que arma el plan final,
  // así el calendario y el resumen nunca dicen cosas distintas.
  const estadoDiaGeneracion = (fecha: string) => {
    if (!genPuesto || !genHoraInicio || !genHoraFin) return { habilitado: false }
    const [fila] = planificarGeneracionGrilla({
      puestoId: genPuesto, horaInicio: genHoraInicio, horaFin: genHoraFin,
      desde: fecha, hasta: fecha, patron: 'todos',
      turnosExistentes: turnosParaGeneracion,
      fechaActual: hoy, horaActual: horaActualStr,
      permitirDuplicado: genDuplicar,
      caracteristica: genCaracteristica,
    }).filas
    if (!fila) return { habilitado: false }
    if (fila.estado === 'ya_existe') return {
      habilitado: false, yaResuelto: true,
      nota: genCaracteristica === 'normal'
        ? 'Ya hay un turno en esta posición y horario'
        : `Ya hay una ${ETIQUETA_CARACTERISTICA[genCaracteristica].toLowerCase()} en esta posición y horario`,
    }
    if (fila.estado === 'fecha_pasada') return { habilitado: false, nota: 'Fecha pasada' }
    return { habilitado: true, nota: fila.detalle ?? undefined }
  }

  const rangoGen = rangoDeSeleccion(genDias)
  const bloqueoGenerar = motivoBloqueoGeneracion({
    puestoId: genPuesto, horaInicio: genHoraInicio, horaFin: genHoraFin,
    desde: rangoGen?.desde, hasta: rangoGen?.hasta,
  }) ?? (genDias.size === 0 ? 'Elegí al menos un día en el calendario.' : null)

  // El plan se calcula contra los turnos del mes ya cargados; el calendario
  // solo ofrece días de ese mes para que coincida con lo que verá la RPC.
  const planGenerar: PlanGeneracionGrilla | null = (bloqueoGenerar || !rangoGen) ? null
    : planificarGeneracionGrilla({
        puestoId: genPuesto,
        horaInicio: genHoraInicio,
        horaFin: genHoraFin,
        desde: rangoGen.desde,
        hasta: rangoGen.hasta,
        patron: 'seleccion',
        diasSeleccionados: [...genDias],
        turnosExistentes: turnosParaGeneracion,
        fechaActual: hoy,
        horaActual: horaActualStr,
        permitirDuplicado: genDuplicar,
        caracteristica: genCaracteristica,
      })

  const confirmarGenerar = async () => {
    if (!planGenerar || planGenerar.fechas_a_crear.length === 0 || generandoTurnos) return
    setGenerandoTurnos(true)
    setErrorGenerar('')
    setResultadoGenerar(null)
    const { data, error } = await supabase.rpc('crear_turnos_posicion_objetivo', {
      p_operacion_id: crypto.randomUUID(),
      p_objetivo_id: objetivoId,
      p_puesto_id: genPuesto,
      p_hora_inicio: genHoraInicio,
      p_hora_fin: genHoraFin,
      p_fechas: planGenerar.fechas_a_crear,
      p_permitir_duplicado: genDuplicar,
      p_tipo_evento: genCaracteristica,
    })
    if (error) { setGenerandoTurnos(false); setErrorGenerar(error.message); return }

    const r = data as ResultadoGeneracionGrilla
    let resumen = resumenResultadoGeneracion(r)

    // Si se eligió vigilador, se asignan los recién creados en el mismo paso.
    // Va por la RPC de asignación de siempre —que valida superposiciones y
    // audita— en vez de meter el vigilador en la creación: así crear y asignar
    // siguen siendo dos operaciones trazables por separado, pero un solo clic.
    if (genGuardia && r.turnos_creados.length > 0) {
      const res = await ejecutarAsignacion(r.turnos_creados, genGuardia, true)
      resumen += res.ok
        ? ` · ${res.resumen}`
        : ` · turnos creados, pero no se pudo asignar: ${res.error}`
    } else {
      await cargarMensual()
    }

    setGenerandoTurnos(false)
    setResultadoGenerar(`✅ ${resumen}`)
  }

  // ── Posiciones operativas: alta, edición, duplicación, desactivación ──
  // Gate por CAPACIDAD moderna `gestionar_objetivos_operativos` (supervisor/jefe/
  // dir_op/administración/gerencia; NO vigilador), reemplaza el legacy rol='admin'.
  // El servidor (RPC SECURITY DEFINER: es_operador_actual + alcanza_objetivo_actual)
  // y la RLS de puestos vuelven a validar TODO, incluido el recorte por zona del
  // supervisor — este flag solo gobierna qué botones se muestran.
  const puedeEscribirPos = puedeGestionarPuestos === true
  const [posicionesOp, setPosicionesOp] = useState<PosicionOperativa[]>([])
  const [coberturaPorPosicion, setCoberturaPorPosicion] = useState<Set<string>>(new Set())
  const [cargandoPosiciones, setCargandoPosiciones] = useState(true)

  const cargarPosiciones = useCallback(async () => {
    setCargandoPosiciones(true)
    const res = await cargarPosicionesOperativas(objetivoId)
    setPosicionesOp(res.posiciones)
    setCoberturaPorPosicion(res.conCobertura)
    setCargandoPosiciones(false)
  }, [objetivoId])

  useEffect(() => { void cargarPosiciones() }, [cargarPosiciones])

  const horaActualLocal = () => {
    const d = new Date()
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  }

  // Modal único para crear/editar/duplicar (mismo formulario, distinto envío).
  const [modalPosicion, setModalPosicion] = useState<null | { modo: 'crear' | 'editar' | 'duplicar'; base?: PosicionOperativa }>(null)
  const [formPosicion, setFormPosicion] = useState({ nombre: '', orden: '', observacion: '', activo: true })
  const [errorPosicion, setErrorPosicion] = useState('')
  const [guardandoPosicion, setGuardandoPosicion] = useState(false)

  const abrirCrearPosicion = () => {
    setFormPosicion({ nombre: '', orden: '', observacion: '', activo: true })
    setErrorPosicion('')
    setModalPosicion({ modo: 'crear' })
  }
  const abrirEditarPosicion = (p: PosicionOperativa) => {
    setFormPosicion({ nombre: p.nombre, orden: p.orden != null ? String(p.orden) : '', observacion: p.observacion ?? '', activo: p.activo })
    setErrorPosicion('')
    setModalPosicion({ modo: 'editar', base: p })
  }
  const abrirDuplicarPosicion = (p: PosicionOperativa) => {
    setFormPosicion({ nombre: sugerirNombreDuplicado(p.nombre, posicionesOp), orden: '', observacion: '', activo: true })
    setErrorPosicion('')
    setModalPosicion({ modo: 'duplicar', base: p })
  }

  const guardarPosicion = async () => {
    if (!modalPosicion) return
    if (!formPosicion.nombre.trim()) { setErrorPosicion('El nombre es obligatorio.'); return }
    setGuardandoPosicion(true)
    setErrorPosicion('')
    const ordenNum = formPosicion.orden.trim() ? Number(formPosicion.orden) : null
    let error: string | null = null
    if (modalPosicion.modo === 'crear') {
      ;({ error } = await crearPosicionOperativa(objetivoId, formPosicion.nombre, ordenNum, formPosicion.observacion))
    } else if (modalPosicion.modo === 'duplicar' && modalPosicion.base) {
      ;({ error } = await duplicarPosicionOperativa(modalPosicion.base.id, formPosicion.nombre))
    } else if (modalPosicion.modo === 'editar' && modalPosicion.base) {
      const cambios = construirCambiosEdicion(modalPosicion.base, {
        nombre: formPosicion.nombre, orden: ordenNum, observacion: formPosicion.observacion, activo: modalPosicion.base.activo,
      })
      if (Object.keys(cambios).length > 1) ({ error } = await editarPosicionOperativa(cambios))
    }
    setGuardandoPosicion(false)
    if (error) { setErrorPosicion(error); return }
    await cargarPosiciones()
    setModalPosicion(null)
  }

  // Desactivar: primero muestra qué la bloquea (lectura), después confirma.
  const [desactivando, setDesactivando] = useState<PosicionOperativa | null>(null)
  const [depDesactivar, setDepDesactivar] = useState<DependenciasPosicion | null>(null)
  const [cargandoDepDesactivar, setCargandoDepDesactivar] = useState(false)
  const [errorDesactivar, setErrorDesactivar] = useState('')
  const [confirmandoDesactivar, setConfirmandoDesactivar] = useState(false)

  const abrirDesactivar = async (p: PosicionOperativa) => {
    setDesactivando(p)
    setErrorDesactivar('')
    setDepDesactivar(null)
    setCargandoDepDesactivar(true)
    const { data } = await cargarDependenciasPosicion(p.id, hoy, horaActualLocal())
    setDepDesactivar(data)
    setCargandoDepDesactivar(false)
  }
  const confirmarDesactivar = async () => {
    if (!desactivando) return
    setConfirmandoDesactivar(true)
    setErrorDesactivar('')
    const { error } = await editarPosicionOperativa({ id: desactivando.id, activo: false })
    setConfirmandoDesactivar(false)
    if (error) { setErrorDesactivar(error); return }
    await cargarPosiciones()
    setDesactivando(null)
  }
  const activarPosicion = async (p: PosicionOperativa) => {
    setErrorPosicion('')
    const { error } = await editarPosicionOperativa({ id: p.id, activo: true })
    if (error) { setErrorPosicion(error); return }
    await cargarPosiciones()
  }

  // Eliminación excepcional: solo cuando no queda ninguna referencia.
  const [eliminando, setEliminando] = useState<{ p: PosicionOperativa; dep: DependenciasEliminacion } | null>(null)
  const [motivoEliminar, setMotivoEliminar] = useState('')
  const [errorEliminar, setErrorEliminar] = useState('')
  const [confirmandoEliminar, setConfirmandoEliminar] = useState(false)

  const abrirEliminar = async (p: PosicionOperativa) => {
    setErrorPosicion('')
    const { data, error } = await cargarDependenciasEliminacion(p.id)
    if (error || !data) { setErrorPosicion(error ?? 'No se pudieron revisar las dependencias.'); return }
    setMotivoEliminar('')
    setErrorEliminar('')
    setEliminando({ p, dep: data })
  }
  const confirmarEliminar = async () => {
    if (!eliminando) return
    setConfirmandoEliminar(true)
    setErrorEliminar('')
    const { ok, error } = await eliminarPosicionOperativa(eliminando.p.id, motivoEliminar)
    setConfirmandoEliminar(false)
    if (!ok) { setErrorEliminar(error ?? 'No se pudo eliminar.'); return }
    await cargarPosiciones()
    setEliminando(null)
  }

  const irAConfigurarCobertura = (p: PosicionOperativa) => {
    onNavigate?.('servicios_objetivo', filtroConfigurarCobertura(objetivoId, p.id))
  }

  // ── Historial de rondas JWM ──
  const [historial, setHistorial] = useState<RondaLegajo[]>([])
  const [histDesde, setHistDesde] = useState(hoy)
  const [histHasta, setHistHasta] = useState(hoy)
  const [histLoading, setHistLoading] = useState(false)

  const cargarHistorial = async (desde: string, hasta: string) => {
    setHistLoading(true)
    const { rondas } = await cargarRondasObjetivo(objetivoId, desde, hasta)
    setHistorial(rondas)
    setHistLoading(false)
  }


  // ── Modal importación de rondas JWM ──
  const [showModal, setShowModal] = useState(false)
  const [modalStep, setModalStep] = useState<'form'|'loading'|'done'|'error'>('form')
  const [fechaDesde, setFechaDesde] = useState(() => {
    const d = new Date(); d.setDate(d.getDate() - 7); return d.toLocaleDateString('sv-SE')
  })
  const [fechaHasta, setFechaHasta] = useState(hoy)
  const [jwmToken, setJwmToken] = useState('')
  const [modalMsg, setModalMsg] = useState('')
  const [modalCount, setModalCount] = useState(0)

  const importarRondas = async () => {
    setModalStep('loading')
    setModalMsg('')
    try {
      const { data: { session } } = await supabase.auth.getSession()
      const resp = await fetch('/api/jwm/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session?.access_token ?? ''}` },
        body: JSON.stringify({ token: jwmToken, fecha_desde: fechaDesde, fecha_hasta: fechaHasta, objetivo_id: objetivoId }),
      })
      const json = await resp.json()
      if (!resp.ok) {
        setModalStep('error')
        setModalMsg(json?.message ?? json?.error ?? 'Error desconocido')
        return
      }
      setModalCount(json.filas_nuevas ?? 0)
      setModalStep('done')
    } catch (e: any) {
      setModalStep('error')
      setModalMsg(e?.message ?? 'Error de red')
    }
  }

  const cerrarModal = () => {
    setShowModal(false)
    setModalStep('form')
    setJwmToken(''); setModalMsg('')
  }

  // ── Responsable operativo de ahora (bloque «Hoy en el objetivo») ──
  // LA resolución compartida (lib/responsables-operativos), la misma de
  // AppClient, SupervisorMobile y push: acá sólo se traen sus filas, acotadas
  // a la zona del objetivo y a hoy/ayer (las guardias nocturnas de ayer
  // pueden cubrir la madrugada de hoy).
  const zonaObjetivo = datos?.objetivo?.zona_id ?? null
  const [responsableAhora, setResponsableAhora] = useState<{
    nombres: string[]
    origen: OrigenResolucion
    candidatos: string[]
    error: string | null
  } | null>(null)

  useEffect(() => {
    if (!datos?.objetivo) return
    let vivo = true
    setResponsableAhora(null)
    if (!zonaObjetivo) {
      setResponsableAhora({ nombres: [], origen: 'sin_zona', candidatos: [], error: null })
      return
    }
    void (async () => {
      const { fecha, hora } = instanteLocal()
      const ayer = new Date(`${fecha}T12:00:00Z`)
      ayer.setUTCDate(ayer.getUTCDate() - 1)
      const [g, sz, z] = await Promise.all([
        supabase.from('supervisores_guardia')
          .select('supervisor_id, fecha, hora_inicio, hora_fin, zona, rol_operativo, estado, tipo_evento')
          .gte('fecha', ayer.toISOString().slice(0, 10)).lte('fecha', fecha),
        supabase.from('supervisor_zonas').select('supervisor_id, zona_id').eq('zona_id', zonaObjetivo),
        supabase.from('zonas_operativas').select('id, nombre').eq('id', zonaObjetivo),
      ])
      if (!vivo) return
      const errorCarga = g.error ?? sz.error ?? z.error
      if (errorCarga) {
        setResponsableAhora({ nombres: [], origen: 'sin_responsable', candidatos: [], error: errorCarga.message })
        return
      }
      const ids = Array.from(new Set([
        ...(g.data ?? []).map((x: any) => x.supervisor_id),
        ...(sz.data ?? []).map((x: any) => x.supervisor_id),
      ].filter(Boolean)))
      const u = ids.length > 0
        ? await supabase.from('usuarios').select('id, nombre, apellido, estado').in('id', ids)
        : { data: [], error: null }
      if (!vivo) return
      if (u.error) {
        setResponsableAhora({ nombres: [], origen: 'sin_responsable', candidatos: [], error: u.error.message })
        return
      }
      const usuarios = (u.data ?? []) as Array<{ id: string; nombre: string; apellido: string; estado: string | null }>
      const resolucion = resolverResponsablesOperativos({
        zonaId: zonaObjetivo, fecha, hora,
        guardias: (g.data ?? []) as any[],
        supervisorZonas: (sz.data ?? []) as any[],
        zonas: (z.data ?? []) as any[],
        usuarios,
      })
      const nombre = (id: string) => {
        const x = usuarios.find(v => v.id === id)
        return x ? `${x.apellido}, ${x.nombre}` : '—'
      }
      setResponsableAhora({
        nombres: resolucion.responsables.map(nombre),
        origen: resolucion.origen,
        candidatos: resolucion.candidatosZona.map(nombre),
        error: null,
      })
    })()
    return () => { vivo = false }
  }, [datos?.objetivo, zonaObjetivo])

  // ── Checklist de supervisión asignado (pestaña de «Controles») ──
  // Se asigna en el formulario de Objetivos y se edita en el menú Checklists;
  // acá sólo se muestra cuál es y qué pide, para no tener que ir a buscarlo.
  const plantillaChecklistId = datos?.objetivo?.checklist_plantilla_id ?? null
  const [checklistAsignado, setChecklistAsignado] = useState<{
    plantilla: { id: string; nombre: string; descripcion: string | null; activo: boolean } | null
    items: Array<{ id: string; texto: string; orden: number | null; obligatorio: boolean | null; criticidad: string | null; foto_obligatoria: boolean | null }>
    error: string | null
  } | null>(null)

  useEffect(() => {
    let vivo = true
    setChecklistAsignado(null)
    if (!plantillaChecklistId) return
    void Promise.all([
      supabase.from('checklist_plantillas').select('id, nombre, descripcion, activo').eq('id', plantillaChecklistId).maybeSingle(),
      supabase.from('checklist_items')
        .select('id, texto, orden, obligatorio, criticidad, foto_obligatoria')
        .eq('plantilla_id', plantillaChecklistId).eq('activo', true)
        .order('orden', { ascending: true }),
    ]).then(([p, i]) => {
      if (!vivo) return
      setChecklistAsignado({
        plantilla: (p.data ?? null) as any,
        items: (i.data ?? []) as any[],
        error: p.error?.message ?? i.error?.message ?? null,
      })
    })
    return () => { vivo = false }
  }, [plantillaChecklistId])

  // ── Pestañas de «Controles» y bloques plegados ──
  // Las dos pestañas quedan montadas (la inactiva sólo se oculta): cambiar a
  // Checklist no debe perder cambios de rondas sin guardar.
  const [tabControles, setTabControles] = useState<'rondas' | 'checklist' | 'tareas'>('rondas')
  const [pedidoRondas, setPedidoRondas] = useState<{ seccion: SeccionRondasPanel; vez: number } | null>(null)
  const [planificacionAbierta, setPlanificacionAbierta] = useState(false)
  const [legadoAbierto, setLegadoAbierto] = useState(false)

  // Cada pedido lleva la vista al panel de rondas. Después del render: con la
  // pestaña recién mostrada, desplazar en el mismo clic calculaba mal el destino.
  useEffect(() => {
    if (pedidoRondas) document.getElementById('sec-rondas-nativas')?.scrollIntoView({ behavior:'smooth', block:'start' })
  }, [pedidoRondas])

  // El historial JWM se pide recién al abrir el bloque de legado, y sólo en
  // los objetivos que tienen JWM: antes se pedía siempre para un mosaico.
  const nombreObjetivo = datos?.objetivo?.nombre ?? null
  useEffect(() => {
    if (!legadoAbierto || !nombreObjetivo || !JWM_RONDAS_URL[nombreObjetivo]) return
    void cargarHistorial(histDesde, histHasta)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [legadoAbierto, nombreObjetivo, objetivoId])

  // Todas las derivaciones salen del servicio: no se recalcula nada acá.
  const objetivo          = datos?.objetivo ?? null
  const turnosHoy         = datos?.turnosHoy ?? []
  const registros         = datos?.registros ?? []
  const novedadesObj      = datos?.novedadesActivas ?? []
  const personas          = datos?.personas ?? []

  const { turnosActivos, turnosProximos, turnosSinFichar, turnosDescubiertos, alertas, semaforo } =
    derivarEstadoObjetivo(turnosHoy, registros, novedadesObj)

  // «Requiere intervención»: un turno descubierto no se cuenta además como
  // sin fichar. null mientras no llegan las alertas de rondas.
  const sinFicharNoDescubiertos = turnosSinFichar.filter(t => !turnosDescubiertos.some(x => x.id === t.id))
  const totalIntervencion = rondasPendientes === null ? null
    : turnosDescubiertos.length + sinFicharNoDescubiertos.length + alertas.length
      + rondasPendientes

  const { color: semaforoColor, label: semaforoLabel } = presentacionSemaforo(semaforo)

  const registrosPorTurno = indexarRegistrosPorTurno(registros)
  const tieneEntrada = (t: TurnoLegajo) => turnoTieneEntrada(t.id, registrosPorTurno)
  const estaSinFichar = (t: TurnoLegajo) => turnosSinFichar.some(x => x.id === t.id)

  const nombreGuardia = (id?: string | null) => nombrePersona(id, personas)
  const ejecutarConConfirmacionRondas = (accion: () => void) => {
    if (
      !rondasDirty ||
      window.confirm('Hay cambios de rondas sin guardar. Si continuás podrían perderse. ¿Querés continuar?')
    ) {
      accion()
    }
  }

  if (cargando && !datos) {
    return (
      <div className={styles.root} style={{ padding: 16, color: '#64748b' }}>
        <button
          type="button"
          style={{ ...S.btn, ...S.btnSecondary, minHeight:44, padding:'6px 12px', fontSize:12, marginBottom:16 }}
          onClick={onVolver}
        >
          ← Volver
        </button>
        <div>Cargando objetivo…</div>
      </div>
    )
  }

  if (!objetivo) {
    return (
      <div className={styles.root} style={{ padding: 16 }}>
        <button type="button" style={{ ...S.btn, ...S.btnSecondary, minHeight:44, padding:'6px 12px', fontSize:12 }} onClick={() => ejecutarConConfirmacionRondas(onVolver)}>← Volver</button>
        <div style={{ color: '#ef4444', marginTop: 16 }}>
          {datos?.error || 'No se pudo cargar el objetivo.'}
        </div>
      </div>
    )
  }
  const hora = (h: string) => h?.slice(0, 5) || '—'
  // 24 h vía lib/formato.ts: `toLocaleDateString` con opciones de hora devuelve
  // AM/PM en los runtimes con ICU reciente.
  const fechaCorta = (iso: string) => (iso ? formatFechaHora(iso) : '—')

  const card: React.CSSProperties = { background:'#111827', border:'1px solid #1e2d42', borderRadius:12, padding:16, marginBottom:16 }
  const secTitle: React.CSSProperties = { fontFamily:'Syne,sans-serif', fontWeight:700, fontSize:14, color:'#e2e8f0', marginBottom:10, textTransform:'uppercase', letterSpacing:1 }
  const tituloBloque: React.CSSProperties = { fontSize:11, color:'#64748b', textTransform:'uppercase', letterSpacing:1.5, fontWeight:700, margin:'8px 0 10px' }
  const subTituloIntervencion: React.CSSProperties = { fontSize:11, color:'#94a3b8', textTransform:'uppercase', letterSpacing:1, marginBottom:6 }
  const filaIntervencion = (color: string): React.CSSProperties => ({ display:'flex', alignItems:'center', gap:10, flexWrap:'wrap', padding:'7px 10px', background:'#0f172a', borderRadius:8, borderLeft:`3px solid ${color}`, fontSize:13 })
  const pill = (color: string, text: string) => (
    <span style={{ background: color + '22', color, border:`1px solid ${color}44`, borderRadius:6, padding:'2px 8px', fontSize:11, fontWeight:600 }}>{text}</span>
  )

  return (
    <div className={styles.root}>
      {/* Orden de la ficha (docs/contexto/CENTRO-OPERATIVO-OBJETIVO-2026-10-14.md, sección 3):
          A encabezado y semáforo · B protocolo · C hoy en el objetivo ·
          D controles · E requiere intervención · F planificación (plegado) ·
          G legado JWM y novedades (plegado). Sólo se reordena: los datos y
          las acciones son los mismos de siempre. */}

      {/* ── A. Encabezado + semáforo ── */}
      <div className={styles.header} style={{ display:'flex', alignItems:'center', gap:12, marginBottom:20 }}>
        <button type="button" style={{ ...S.btn, ...S.btnSecondary, minHeight:44, padding:'6px 12px', fontSize:12 }} onClick={onVolver}>← Volver</button>
        <div style={{ flex:1, minWidth:0 }}>
          <div style={{ fontFamily:'Syne,sans-serif', fontSize:22, fontWeight:800, color:'#f8fafc', overflowWrap:'anywhere' }}>{objetivo.nombre}</div>
          <div style={{ color:'#94a3b8', fontSize:13 }}>{objetivo.cliente || '—'} {objetivo.direccion ? `· ${objetivo.direccion}` : ''}</div>
        </div>
        <div className={styles.status} style={{ textAlign:'right' }}>
          <div style={{ width:14, height:14, borderRadius:'50%', background:semaforoColor, display:'inline-block', marginRight:6, boxShadow:`0 0 8px ${semaforoColor}` }} />
          <span style={{ fontFamily:'Syne,sans-serif', fontWeight:700, color:semaforoColor, fontSize:15 }}>{semaforoLabel}</span>
        </div>
      </div>

      {/* ── B. Protocolo del servicio ── */}
      {/* Protocolo del servicio: lo PRIMERO que se ve, el texto que rige. Se
          edita desde acá y lo guardado pasa a regir (la versión anterior queda
          en el historial). La base decide quién lo ve y quién lo cambia. */}
      <ProtocoloObjetivoPanel objetivoId={objetivoId} />

      {/* ── C. Hoy en el objetivo: quién está y quién responde ── */}
      <div style={tituloBloque}>Hoy en el objetivo</div>
      <div className={styles.summaryGrid} style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit, minmax(130px,1fr))', gap:10, marginBottom:16 }}>
        {[
          { label:'Turnos hoy',   value:turnosHoy.length,   color:'#3b82f6', anchor:'sec-turnos' },
          { label:'Activos ahora',value:turnosActivos.length,color:'#10b981', anchor:'sec-turnos' },
          { label:'Sin fichar',   value:turnosSinFichar.length, color:'#f59e0b', anchor:'sec-turnos' },
          // «Alertas» lleva a lo que cuenta: el bloque «Requiere intervención».
          // Antes apuntaba a una sección que sólo listaba novedades.
          { label:'Alertas',      value:totalIntervencion ?? '…', color: (totalIntervencion ?? 0) > 0 ? '#ef4444' : '#64748b', anchor:'sec-intervencion' },
          { label:'Rondas pendientes', value: rondasPendientes ?? '…', color: (rondasPendientes ?? 0) > 0 ? '#ef4444' : '#64748b', anchor:'sec-intervencion' },
        ].map(({ label, value, color, anchor }) => (
          <div
            key={label}
            onClick={() => ejecutarConConfirmacionRondas(() => document.getElementById(anchor)?.scrollIntoView({ behavior:'smooth', block:'start' }))}
            style={{ background:'#1a2235', border:'1px solid #1e2d42', borderRadius:8, padding:'10px 14px', cursor:'pointer', transition:'border-color 0.15s' }}
            onMouseEnter={e => (e.currentTarget.style.borderColor = '#334155')}
            onMouseLeave={e => (e.currentTarget.style.borderColor = '#1e2d42')}
          >
            <div style={{ fontSize:10, color:'#64748b', textTransform:'uppercase' as const, letterSpacing:1, marginBottom:4 }}>{label}</div>
            <div style={{ fontFamily:'Syne,sans-serif', fontSize:22, fontWeight:800, color }}>{value}</div>
            <div style={{ fontSize:10, color:'#334155', marginTop:4 }}>Ver detalle ↓</div>
          </div>
        ))}
      </div>

      {/* Quién responde ahora, con la resolución única de responsables. */}
      <div style={{ ...card, padding:'12px 16px' }}>
        <div style={{ fontSize:11, color:'#64748b', textTransform:'uppercase', letterSpacing:1, marginBottom:4 }}>Responsable ahora</div>
        {!responsableAhora ? (
          <div style={{ color:'#64748b', fontSize:13 }}>Buscando…</div>
        ) : responsableAhora.error ? (
          <div style={{ color:'#ef4444', fontSize:13 }}>No se pudo resolver el responsable: {responsableAhora.error}</div>
        ) : (
          <div style={{ display:'flex', alignItems:'baseline', gap:10, flexWrap:'wrap' }}>
            {responsableAhora.nombres.length > 0 && (
              <span style={{ color:'#e2e8f0', fontSize:14, fontWeight:600 }}>{responsableAhora.nombres.join(' + ')}</span>
            )}
            <span style={{ color: responsableAhora.nombres.length > 0 ? '#94a3b8' : '#f59e0b', fontSize:12 }}>{TEXTO_ORIGEN[responsableAhora.origen]}</span>
            {responsableAhora.candidatos.length > 0 && responsableAhora.nombres.length === 0 && (
              <span style={{ color:'#94a3b8', fontSize:12 }}>Posibles: {responsableAhora.candidatos.join(', ')}</span>
            )}
          </div>
        )}
      </div>

      {/* Turnos del día */}
      <div id="sec-turnos" style={card}>
        <div style={secTitle}>Turnos hoy</div>
        {turnosHoy.length === 0 ? (
          <div style={{ color:'#64748b', fontSize:13 }}>Sin turnos programados para hoy.</div>
        ) : (
          <div style={{ display:'flex', flexDirection:'column', gap:8 }}>
            {turnosHoy.map((t: TurnoLegajo) => {
              const regs = registrosPorTurno.get(t.id) || []
              const reg = regs.find((r: any) => r.hora_entrada_real) || regs[0]
              const activo = turnosActivos.some((x: TurnoLegajo) => x.id === t.id)
              const sinFichar = estaSinFichar(t)
              const estadoColor = t.estado === 'descubierto' || !t.guardia_id ? '#ef4444' : activo && !reg?.hora_salida_real ? '#10b981' : sinFichar ? '#f59e0b' : '#64748b'
              return (
                <div className={styles.turnRow} key={t.id} style={{ display:'flex', alignItems:'center', gap:12, padding:'8px 12px', background:'#0f172a', borderRadius:8, borderLeft:`3px solid ${estadoColor}` }}>
                  <div className={styles.turnTime} style={{ minWidth:90, fontFamily:'Syne,sans-serif', fontWeight:700, fontSize:13, color:'#e2e8f0' }}>{hora(t.hora_inicio)} – {hora(t.hora_fin)}</div>
                  <div style={{ flex:1, fontSize:13, color:'#94a3b8' }}>{nombreGuardia(t.guardia_id)}</div>
                  <div className={styles.turnStatus} style={{ fontSize:11 }}>
                    {!t.guardia_id ? pill('#ef4444','Sin guardia')
                      : t.estado === 'descubierto' ? pill('#ef4444','Descubierto')
                      : reg?.hora_entrada_real && !reg?.hora_salida_real ? pill('#10b981','En turno')
                      : reg?.hora_entrada_real && reg?.hora_salida_real ? pill('#64748b','Completado')
                      : sinFichar ? pill('#f59e0b','Sin fichar')
                      : pill('#3b82f6','Programado')}
                  </div>
                </div>
              )
            })}
          </div>
        )}
        {turnosProximos.length > 0 && (
          <div style={{ marginTop:12, paddingTop:12, borderTop:'1px solid #1e2d42' }}>
            <div style={{ fontSize:11, color:'#64748b', textTransform:'uppercase', letterSpacing:1, marginBottom:8 }}>Próximos</div>
            {turnosProximos.map((t: TurnoLegajo) => (
              <div className={styles.upcomingRow} key={t.id} style={{ display:'flex', gap:12, padding:'6px 0', borderBottom:'1px solid #0f172a', fontSize:13, color:'#94a3b8' }}>
                <span style={{ fontFamily:'Syne,sans-serif', fontWeight:700, color:'#e2e8f0', minWidth:90 }}>{hora(t.hora_inicio)} – {hora(t.hora_fin)}</span>
                <span>{nombreGuardia(t.guardia_id)}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Asistencias recientes: carga al desplegarse. */}
      <SeccionAsistencias
        objetivoId={objetivoId}
        onVerTodas={onNavigate ? () => ejecutarConConfirmacionRondas(() => onNavigate('asistencia', { tipo:'objetivo', objetivoId })) : undefined}
      />

      {/* ── D. Controles: cómo se verifica el servicio ── */}
      <div style={tituloBloque}>Controles</div>
      <div id="sec-controles" style={{ display:'flex', gap:8, flexWrap:'wrap', marginBottom:12 }} role="tablist" aria-label="Controles del objetivo">
        {([['rondas', 'Rondas'], ['checklist', 'Checklist de supervisión'], ['tareas', 'Tareas del turno']] as const).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tabControles === id}
            style={{
              borderWidth:1, borderStyle:'solid', borderColor: tabControles === id ? '#f59e0b' : '#1e2d42',
              background: tabControles === id ? '#f59e0b' : '#0f172a', color: tabControles === id ? '#111827' : '#94a3b8',
              borderRadius:999, padding:'6px 14px', fontSize:13, fontWeight:700, cursor:'pointer',
            }}
            onClick={() => setTabControles(id)}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Rondas: lo programado (SeccionRondas) y la administración nativa. */}
      <div role="tabpanel" style={{ display: tabControles === 'rondas' ? 'block' : 'none' }}>
        <SeccionRondas
          objetivoId={objetivoId}
          onVerHistorial={puedeAdministrarRondas ? () => ejecutarConConfirmacionRondas(() => {
            setPedidoRondas(p => ({ seccion: 'historial', vez: (p?.vez ?? 0) + 1 }))
          }) : undefined}
        />
        {/* Configuración nativa por CAPACIDADES (puedeAdministrarRondas), ya no
            por el rol viejo. La base vuelve a validar el alcance del objetivo. */}
        {puedeAdministrarRondas && (
          <div id="sec-rondas-nativas" style={card}>
            {objetivo.zona_id === null && (
              <div style={{ color:'#fbbf24', background:'rgba(245,158,11,.1)', border:'1px solid rgba(245,158,11,.35)', borderRadius:8, padding:10, marginBottom:12, fontSize:13 }}>
                Objetivo sin zona operativa asignada.
              </div>
            )}
            <RondasSupervisionPanel
              objetivoId={objetivoId}
              centroObjetivo={
                objetivo.lat !== null && objetivo.lng !== null
                  ? [objetivo.lat, objetivo.lng]
                  : null
              }
              onRondasDirtyChange={setRondasDirty}
              seccionSolicitada={pedidoRondas}
            />
          </div>
        )}
      </div>

      {/* Checklist de supervisión: la plantilla asignada y lo que se respondió. */}
      {/* Tareas del vigilador por turno, generadas desde el protocolo. Se monta
          al abrir la pestaña (no se consulta si nadie la mira). */}
      <div role="tabpanel" style={{ display: tabControles === 'tareas' ? 'block' : 'none' }}>
        {tabControles === 'tareas' && <TareasTurnoPanel objetivoId={objetivoId} />}
      </div>
      <div role="tabpanel" style={{ display: tabControles === 'checklist' ? 'block' : 'none' }}>
        <div style={card}>
          <div style={secTitle}>Checklist asignado</div>
          {!plantillaChecklistId ? (
            <div style={{ color:'#64748b', fontSize:13 }}>
              Este objetivo no tiene checklist de supervisión asignado. Se asigna desde el formulario del objetivo (menú Objetivos).
            </div>
          ) : !checklistAsignado ? (
            <div style={{ color:'#64748b', fontSize:13 }}>Cargando…</div>
          ) : checklistAsignado.error ? (
            <div style={{ color:'#ef4444', fontSize:13 }}>{checklistAsignado.error}</div>
          ) : !checklistAsignado.plantilla ? (
            <div style={{ color:'#f59e0b', fontSize:13 }}>La plantilla asignada no existe o no está a tu alcance.</div>
          ) : (
            <>
              <div style={{ display:'flex', alignItems:'center', gap:10, flexWrap:'wrap', marginBottom:6 }}>
                <span style={{ color:'#e2e8f0', fontWeight:600, fontSize:14 }}>{checklistAsignado.plantilla.nombre}</span>
                {!checklistAsignado.plantilla.activo && <Badge type="advertencia">Plantilla inactiva</Badge>}
                <span style={{ color:'#64748b', fontSize:12 }}>{checklistAsignado.items.length} ítem(s)</span>
              </div>
              {checklistAsignado.plantilla.descripcion && (
                <div style={{ fontSize:12, color:'#94a3b8', marginBottom:8 }}>{checklistAsignado.plantilla.descripcion}</div>
              )}
              {checklistAsignado.items.length === 0 ? (
                <div style={{ color:'#64748b', fontSize:13 }}>La plantilla no tiene ítems activos.</div>
              ) : (
                <ol style={{ margin:0, paddingLeft:20, display:'flex', flexDirection:'column', gap:4 }}>
                  {checklistAsignado.items.map(it => (
                    <li key={it.id} style={{ fontSize:13, color:'#cbd5e1' }}>
                      {it.texto}
                      {it.obligatorio && <span style={{ color:'#f59e0b', fontSize:11 }}> · obligatorio</span>}
                      {it.foto_obligatoria && <span style={{ color:'#60a5fa', fontSize:11 }}> · con foto</span>}
                      {it.criticidad && it.criticidad !== 'normal' && <span style={{ color:'#ef4444', fontSize:11 }}> · {it.criticidad}</span>}
                    </li>
                  ))}
                </ol>
              )}
            </>
          )}
        </div>
        {/* Las propuestas desde el protocolo viven junto al texto del protocolo
            (ProtocoloObjetivoPanel); acá sólo el acceso. */}
        <div style={{ ...card, display:'flex', alignItems:'center', justifyContent:'space-between', gap:10, flexWrap:'wrap' }}>
          <span style={{ fontSize:13, color:'#94a3b8' }}>Los puntos que salen del protocolo se proponen y se agregan junto al texto del protocolo.</span>
          <button
            type="button"
            style={{ ...S.btn, ...S.btnSecondary, fontSize:13 }}
            onClick={() => document.getElementById('controles-protocolo')?.scrollIntoView({ behavior:'smooth', block:'start' })}
          >
            Ir a los puntos del protocolo ↑
          </button>
        </div>
        <SeccionSupervisiones
          objetivoId={objetivoId}
          onVerDetalle={onNavigate ? () => ejecutarConConfirmacionRondas(() => onNavigate('supervisiones', { tipo:'objetivo', objetivoId })) : undefined}
        />
      </div>

      {/* ── E. Requiere intervención: lo que no se hizo o espera a alguien ── */}
      <div style={tituloBloque}>Requiere intervención</div>
      <div id="sec-intervencion" style={card}>
        {totalIntervencion === 0 ? (
          <div style={{ color:'#10b981', fontSize:13 }}>Nada pendiente en este momento.</div>
        ) : (
          <div style={{ display:'flex', flexDirection:'column', gap:14 }}>
            {(turnosDescubiertos.length > 0 || sinFicharNoDescubiertos.length > 0) && (
              <div>
                <div style={subTituloIntervencion}>Asistencia de hoy</div>
                <div style={{ display:'flex', flexDirection:'column', gap:6 }}>
                  {turnosDescubiertos.map(t => (
                    <div key={t.id} style={filaIntervencion('#ef4444')}>
                      <span style={{ fontFamily:'Syne,sans-serif', fontWeight:700, color:'#e2e8f0', minWidth:90 }}>{hora(t.hora_inicio)} – {hora(t.hora_fin)}</span>
                      <span style={{ flex:1, color:'#94a3b8' }}>{nombreGuardia(t.guardia_id)}</span>
                      {pill('#ef4444', t.guardia_id ? 'Descubierto' : 'Sin guardia')}
                    </div>
                  ))}
                  {sinFicharNoDescubiertos.map(t => (
                    <div key={t.id} style={filaIntervencion('#f59e0b')}>
                      <span style={{ fontFamily:'Syne,sans-serif', fontWeight:700, color:'#e2e8f0', minWidth:90 }}>{hora(t.hora_inicio)} – {hora(t.hora_fin)}</span>
                      <span style={{ flex:1, color:'#94a3b8' }}>{nombreGuardia(t.guardia_id)}</span>
                      {pill('#f59e0b', 'Sin fichar')}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {(alertasRonda?.length ?? 0) > 0 && (
              <div>
                <div style={subTituloIntervencion}>Rondas</div>
                <div style={{ display:'flex', flexDirection:'column', gap:6 }}>
                  {alertasRonda!.slice(0, 5).map(a => (
                    <div key={a.id} style={filaIntervencion('#ef4444')}>
                      <span style={{ flex:'1 1 200px', minWidth:0, color:'#e2e8f0' }}>
                        {a.ronda_nombre}
                        <span style={{ color:'#64748b' }}> · {a.puesto_nombre} · {a.guardia_nombre || 'sin vigilador'}</span>
                      </span>
                      <span style={{ color:'#64748b', fontSize:11 }}>vence {fechaCorta(a.vencimiento_at)}</span>
                      {pill(a.tipo === 'suspendida' ? '#f59e0b' : '#ef4444', etiquetaTipoRondaAlerta(a.tipo))}
                    </div>
                  ))}
                  {alertasRonda!.length > 5 && (
                    <div style={{ fontSize:12, color:'#64748b' }}>y {alertasRonda!.length - 5} más.</div>
                  )}
                </div>
                {puedeAdministrarRondas && (
                  <button
                    type="button"
                    style={{ ...S.btn, ...S.btnSecondary, padding:'6px 12px', fontSize:12, marginTop:8 }}
                    onClick={() => ejecutarConConfirmacionRondas(() => {
                      setTabControles('rondas')
                      setPedidoRondas(p => ({ seccion: 'alertas', vez: (p?.vez ?? 0) + 1 }))
                    })}
                  >
                    Intervenir en Controles → Rondas
                  </button>
                )}
              </div>
            )}

            {alertas.length > 0 && (
              <div>
                <div style={subTituloIntervencion}>Novedades urgentes</div>
                <div style={{ display:'flex', flexDirection:'column', gap:6 }}>
                  {alertas.slice(0, 5).map((n: any) => (
                    <div key={n.id} style={filaIntervencion('#ef4444')}>
                      <span style={{ flex:'1 1 200px', minWidth:0, color:'#e2e8f0' }}>{n.descripcion}</span>
                      <span style={{ color:'#64748b', fontSize:11 }}>{n.tipo} · {fechaCorta(n.created_at)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

          </div>
        )}
      </div>

      {/* ── F. Documentación y planificación (plegado) ── */}
      <Plegable
        titulo="Planificación y configuración"
        resumen="Programación del mes, posiciones, ubicación y accesos"
        abierto={planificacionAbierta}
        onToggle={() => setPlanificacionAbierta(v => !v)}
      >
        {/* Programación mensual: el mes completo del objetivo, con la grilla
            de asignación. Antes vivía dentro de «Turnos hoy». */}
        <div style={card}>
          <div style={secTitle}>Programación mensual</div>
          <button
            type="button"
            style={{ ...S.btn, ...S.btnSecondary, padding:'6px 14px', fontSize:12 }}
            onClick={() => setMostrarMensual(v => !v)}
          >
            {mostrarMensual ? 'Ocultar programación mensual' : 'Ver programación mensual'}
          </button>

          {mostrarMensual && (() => {
            const posiciones = Array.from(
              new Map(
                turnosMensual
                  .filter(t => t.puesto_id)
                  .map(t => [t.puesto_id as string, t.puesto_nombre ?? '—']),
              ).entries(),
            )
            const guardiasEnMes = Array.from(
              new Map(
                turnosGrilla.filter(t => t.guardia_id)
                  .map(t => [t.guardia_id as string, t.guardia_nombre ?? '—']),
              ).entries(),
            )
            const filtrosGrilla: FiltrosGrillaMensual = {
              puestoId: filtroPuestoMensual || null,
              estado: filtroEstadoMensual,
              guardiaId: filtroGuardiaMensual || null,
              conConflicto: filtroConflictoMensual === 'todos' ? null : filtroConflictoMensual === 'con',
            }
            const idsVisibles = new Set(filtrarGrillaMensual(turnosGrilla, filtrosGrilla).map(t => t.id))
            const nombreVigilador = (t: TurnoMensualLegajo) =>
              t.guardia_id ? nombrePersona(t.guardia_id, personasMensual) : ETIQUETA_SIN_ASIGNAR
            const filtradosLista = filtrarProgramacionMensual(turnosMensual, {
              puestoId: filtroPuestoMensual || null,
              asignacion: filtroAsignacionMensual,
            })
            // Completar mes: todo se calcula con lo que la grilla ya tiene
            // cargado (estructura declarada + turnos del mes + posiciones).
            const objetivoPrevision = {
              id: objetivoId,
              nombre: datos?.objetivo.nombre ?? '',
              estado: datos?.objetivo.estado ?? null,
              es_prueba: datos?.objetivo.es_prueba ?? false,
            }
            const completar = resumenCompletarMes({
              objetivo: objetivoPrevision,
              mes: mesMensual,
              servicios: serviciosDeclarados,
              puestos: clasificarPuestos(posicionesOp.filter(p => p.activo)),
              turnosExistentes: turnosMensual.map(t => ({ ...t, objetivo_id: objetivoId })),
              fechaActual: hoy,
              horaActual: horaActualStr,
            })
            const etiquetaMes = new Date(anioMensual, mesNumMensual - 1, 1)
              .toLocaleDateString('es-AR', { month: 'long', year: 'numeric' }).toUpperCase()
            // Cortesía de UI: la RPC vuelve a validar rol y zona en servidor.
            const puedeCompletar = puedeUsarCompletarMes({
              esAdmin, rolUsuario,
              zonaObjetivo: datos?.objetivo.zona_id ?? null,
              zonasSupervisor,
            })
            return (
              <div style={{ marginTop:12 }}>
                {/* ── PROGRAMACIÓN — bloque Completar mes ─────────────────── */}
                <div style={{ background:'#0b1220', border:'1px solid #1e2d42', borderRadius:10, padding:14, marginBottom:12 }}>
                  <div style={{ fontFamily:'Syne,sans-serif', fontSize:14, fontWeight:700, marginBottom:8 }}>
                    PROGRAMACIÓN — {etiquetaMes}
                  </div>
                  {completar.logica.length > 0 && (
                    <div style={{ marginBottom:10 }}>
                      <div style={{ fontSize:11, color:'#64748b', marginBottom:4 }}>Lógica habitual declarada</div>
                      {completar.logica.map(l => (
                        <div key={l.servicio_id} style={{ fontSize:13, color:'#e2e8f0' }}>
                          <strong>{l.puesto}</strong> · {l.hora_inicio}–{l.hora_fin}{l.nocturno ? ' 🌙' : ''} · {l.etiqueta_dias}
                        </div>
                      ))}
                    </div>
                  )}
                  {completar.bloqueo ? (
                    <div style={{ display:'flex', gap:10, alignItems:'center', flexWrap:'wrap' }}>
                      <span style={{ fontSize:13, color:'#f59e0b' }}>{MENSAJE_BLOQUEO_COMPLETAR[completar.bloqueo]}</span>
                      {completar.bloqueo === 'sin_estructura' && esAdmin && onNavigate && (
                        <button type="button" style={{ ...S.btn, ...S.btnSecondary, padding:'5px 12px', fontSize:12 }}
                          onClick={() => onNavigate('servicios_objetivo')}>
                          Configurar estructura (Lógica detectada)
                        </button>
                      )}
                    </div>
                  ) : (
                    <>
                      <div style={{ display:'flex', gap:10, flexWrap:'wrap', alignItems:'center' }}>
                        {[
                          { label:'Turnos existentes', valor: completar.resumen!.existentes, color:'#60a5fa' },
                          { label:'Turnos faltantes', valor: completar.resumen!.faltantes, color:'#10b981' },
                          { label:'Conflictos', valor: completar.resumen!.conflictos, color: completar.resumen!.conflictos ? '#ef4444' : '#64748b' },
                        ].map(chip => (
                          <div key={chip.label} style={{ background:'#0f172a', border:'1px solid #1e2d42', borderRadius:8, padding:'6px 12px', textAlign:'center' }}>
                            <div style={{ fontFamily:'Syne,sans-serif', fontSize:16, fontWeight:700, color:chip.color }}>{chip.valor}</div>
                            <div style={{ fontSize:10, color:'#64748b' }}>{chip.label}</div>
                          </div>
                        ))}
                        {puedeCompletar && (
                          <button type="button"
                            disabled={completar.resumen!.faltantes === 0}
                            style={{ ...S.btn, ...S.btnPrimary, padding:'8px 16px', fontSize:13,
                              opacity: completar.resumen!.faltantes === 0 ? .5 : 1 }}
                            onClick={() => { setCompletarPrevision(completar.resumen!.prevision); setSeleccionCompletar(seleccionInicialCompletar(completar.logica)); setFaseCompletar('previa'); setResultadoCompletar(null); setErrorCompletar('') }}>
                            COMPLETAR MES
                          </button>
                        )}
                        {!puedeCompletar && rolUsuario === 'supervisor' && completar.resumen!.faltantes > 0 && (
                          <span style={{ fontSize:12, color:'#94a3b8' }}>{MENSAJE_FUERA_DE_ZONA}</span>
                        )}
                        {completar.resumen!.faltantes === 0 && (
                          <span style={{ fontSize:12, color:'#10b981' }}>El mes ya está completo según la estructura declarada.</span>
                        )}
                      </div>
                      <div style={{ fontSize:11, color:'#64748b', marginTop:6 }}>
                        Los turnos se crean sin vigilador: se asignan después desde esta misma grilla.
                      </div>
                    </>
                  )}
                  {avisoMesAnterior && (
                    <div style={{ marginTop:8, padding:'8px 12px', borderRadius:8, background:'rgba(245,158,11,.08)', border:'1px solid rgba(245,158,11,.35)', fontSize:12, color:'#f59e0b', display:'flex', gap:10, alignItems:'center', flexWrap:'wrap' }}>
                      <span>⚠ {avisoMesAnterior}</span>
                      {esAdmin && onNavigate && (
                        <button type="button" style={{ ...S.btn, ...S.btnSecondary, padding:'3px 10px', fontSize:11 }}
                          title="Solo si la estructura habitual realmente cambió"
                          onClick={() => onNavigate('servicios_objetivo')}>
                          ¿Cambió la estructura habitual? Lógica detectada
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {/* Modal: vista previa de Completar mes (solo este objetivo). */}
                {completarPrevision && (
                  <div style={{ position:'fixed', inset:0, background:'rgba(0,0,0,.6)', display:'flex', alignItems:'center', justifyContent:'center', zIndex:1000 }} onClick={cerrarCompletar}>
                    <div style={{ background:'#111827', border:'1px solid #1e2d42', borderRadius:12, padding:20, width:'min(720px, 94vw)', maxHeight:'86vh', overflowY:'auto' }} onClick={e => e.stopPropagation()}>
                      <div style={{ fontFamily:'Syne,sans-serif', fontSize:15, fontWeight:700, marginBottom:6 }}>
                        Completar {etiquetaMes.toLowerCase()} — {datos?.objetivo.nombre}
                      </div>
                      <div style={{ fontSize:12, color:'#64748b', marginBottom:12 }}>
                        La vista previa no modifica nada. Elegí qué líneas de la estructura habitual completar ESTE mes: desmarcar una línea no cambia la lógica habitual (el mes que viene vuelve completa) — solo la excluye de esta creación. Los turnos se crean sin vigilador.
                      </div>
                      {(() => {
                        const lineas = previsionPorServicio(completarPrevision.filas)
                        const diasPorServicio = new Map(completar.logica.map(l => [l.servicio_id, l.etiqueta_dias]))
                        const totales = totalesDeSeleccion(completarPrevision.filas, seleccionCompletar)
                        const bloqueoConfirmar = motivoBloqueoConfirmar(completarPrevision.filas, seleccionCompletar)
                        const alternar = (id: string) => setSeleccionCompletar(prev => {
                          const proxima = new Set(prev)
                          if (proxima.has(id)) proxima.delete(id)
                          else proxima.add(id)
                          return proxima
                        })
                        return (
                          <>
                            <div style={{ marginBottom:12 }}>
                              {lineas.map(l => {
                                const marcada = seleccionCompletar.has(l.servicio_id)
                                return (
                                  <label key={l.servicio_id} style={{ display:'flex', alignItems:'center', gap:10, padding:'8px 10px', borderRadius:8, cursor: faseCompletar === 'previa' ? 'pointer' : 'default', background: marcada ? 'rgba(16,185,129,.05)' : 'transparent', border:`1px solid ${marcada ? 'rgba(16,185,129,.25)' : '#1e2d42'}`, marginBottom:6, opacity: marcada ? 1 : .55 }}>
                                    <input type="checkbox" checked={marcada} disabled={faseCompletar !== 'previa'} onChange={() => alternar(l.servicio_id)} />
                                    <div style={{ flex:1 }}>
                                      <div style={{ fontSize:13, color:'#e2e8f0' }}>
                                        <strong>{l.puesto}</strong> · {l.hora_inicio}–{l.hora_fin}{l.nocturno ? ' 🌙' : ''} · {diasPorServicio.get(l.servicio_id) ?? ''}
                                      </div>
                                      <div style={{ fontSize:11, color:'#94a3b8' }}>
                                        {l.a_crear} a crear · {l.existentes} existente{l.existentes !== 1 ? 's' : ''}
                                        {l.fechas_pasadas > 0 ? ` · ${l.fechas_pasadas} pasada${l.fechas_pasadas !== 1 ? 's' : ''}` : ''}
                                        {l.conflictos > 0 ? ` · ${l.conflictos} conflicto${l.conflictos !== 1 ? 's' : ''}` : ''}
                                        {' · '}{Math.round(l.horas)} h
                                      </div>
                                    </div>
                                  </label>
                                )
                              })}
                            </div>
                            <div style={{ display:'flex', gap:10, flexWrap:'wrap', marginBottom:12 }}>
                              {[
                                { label:'A crear', valor: totales.a_crear, color:'#10b981' },
                                { label:'Ya existentes', valor: totales.existentes, color:'#60a5fa' },
                                { label:'Conflictos', valor: totales.conflictos, color: totales.conflictos ? '#ef4444' : '#64748b' },
                                { label:'Fechas pasadas', valor: totales.fechas_pasadas, color:'#94a3b8' },
                                { label:'Nocturnos a crear', valor: totales.nocturnos_a_crear, color:'#a78bfa' },
                                { label:'Horas a crear', valor: `${Math.round(totales.horas_a_crear)} h`, color:'#e2e8f0' },
                              ].map(chip => (
                                <div key={chip.label} style={{ background:'#0b1220', border:'1px solid #1e2d42', borderRadius:8, padding:'6px 12px', textAlign:'center' }}>
                                  <div style={{ fontFamily:'Syne,sans-serif', fontSize:16, fontWeight:700, color:chip.color }}>{chip.valor}</div>
                                  <div style={{ fontSize:10, color:'#64748b' }}>{chip.label}</div>
                                </div>
                              ))}
                            </div>
                            {bloqueoConfirmar && faseCompletar === 'previa' && (
                              <div style={{ fontSize:12, color:'#f59e0b', marginBottom:10 }}>{bloqueoConfirmar}</div>
                            )}
                          </>
                        )
                      })()}
                      {faseCompletar === 'resultado' && resultadoCompletar ? (
                        <div style={{ background:'rgba(16,185,129,.07)', border:'1px solid rgba(16,185,129,.3)', borderRadius:8, padding:'10px 14px', marginBottom:12, fontSize:13, color:'#10b981' }}>
                          ✅ {resultadoCompletar.creadas} turno{resultadoCompletar.creadas !== 1 ? 's' : ''} creado{resultadoCompletar.creadas !== 1 ? 's' : ''} · {resultadoCompletar.ya_existentes} ya existía{resultadoCompletar.ya_existentes !== 1 ? 'n' : ''} · {resultadoCompletar.omitidas} omitido{resultadoCompletar.omitidas !== 1 ? 's' : ''}. La grilla ya está actualizada.
                        </div>
                      ) : (
                        <div style={{ fontSize:12, color:'#94a3b8', marginBottom:12 }}>
                          Los turnos ya existentes, los conflictos y las fechas pasadas no se tocan. La creación es idempotente: repetirla no duplica.
                        </div>
                      )}
                      {errorCompletar && <div style={{ fontSize:12, color:'#ef4444', marginBottom:10 }}>{errorCompletar}</div>}
                      <div style={{ display:'flex', gap:10, justifyContent:'flex-end' }}>
                        <button type="button" style={{ ...S.btn, ...S.btnSecondary, padding:'8px 14px' }} onClick={cerrarCompletar}>
                          {faseCompletar === 'resultado' ? 'Cerrar' : 'Cancelar'}
                        </button>
                        {faseCompletar !== 'resultado' && (() => {
                          const bloqueado = faseCompletar === 'creando' ||
                            motivoBloqueoConfirmar(completarPrevision.filas, seleccionCompletar) !== null
                          return (
                            <button type="button" style={{ ...S.btn, ...S.btnPrimary, padding:'8px 14px', opacity: bloqueado ? .5 : 1 }}
                              disabled={bloqueado}
                              onClick={() => void confirmarCompletarMes()}>
                              {faseCompletar === 'creando' ? '⏳ Creando…' : 'Confirmar y completar mes'}
                            </button>
                          )
                        })()}
                      </div>
                    </div>
                  </div>
                )}
                {/* Selección múltiple. Fuera del modo, la grilla se comporta
                    igual que siempre: un clic abre el menú de la celda. */}
                {puedeProgramar && (
                  <div style={{ display:'flex', gap:8, alignItems:'center', flexWrap:'wrap', marginBottom:10 }}>
                    {!modoSeleccion ? (
                      <button
                        type="button"
                        style={{ ...S.btn, ...S.btnSecondary, padding:'5px 12px', fontSize:12 }}
                        onClick={() => { setModoSeleccion(true); setResultadoLote(null) }}
                      >
                        Seleccionar varios
                      </button>
                    ) : (
                      <>
                        <span style={{ color:'#f59e0b', fontWeight:700, fontSize:13 }}>
                          {seleccion.size} marcado{seleccion.size === 1 ? '' : 's'}
                        </span>
                        <span style={{ color:'#64748b', fontSize:11 }}>
                          Tocá o arrastrá sobre los turnos
                        </span>
                        <button
                          type="button"
                          disabled={seleccion.size === 0}
                          style={{ ...S.btn, padding:'5px 12px', fontSize:12,
                            background: seleccion.size ? '#7f1d1d' : '#1e293b',
                            color: seleccion.size ? '#fecaca' : '#64748b',
                            cursor: seleccion.size ? 'pointer' : 'not-allowed' }}
                          onClick={() => { setAccionLote('anular'); setMotivoLote(''); setErrorLote('') }}
                        >
                          Anular
                        </button>
                        <button
                          type="button"
                          disabled={seleccion.size === 0}
                          style={{ ...S.btn, ...S.btnSecondary, padding:'5px 12px', fontSize:12,
                            opacity: seleccion.size ? 1 : .5 }}
                          onClick={() => { setAccionLote('reactivar'); setMotivoLote(''); setErrorLote('') }}
                        >
                          Reactivar
                        </button>
                        <button
                          type="button"
                          style={{ ...S.btn, ...S.btnSecondary, padding:'5px 12px', fontSize:12 }}
                          onClick={salirDeSeleccion}
                        >
                          Cancelar
                        </button>
                      </>
                    )}
                    {resultadoLote && (
                      <span style={{ color:'#94a3b8', fontSize:12 }}>{resultadoLote}</span>
                    )}
                  </div>
                )}
                {/* Resumen del mes — se recalcula sin F5 tras cada asignación. */}
                <div style={{ display:'flex', gap:10, flexWrap:'wrap', marginBottom:12 }}>
                  {[
                    { label:'Turnos futuros', valor: resumenMensual.futuros, color:'#e2e8f0' },
                    { label: ETIQUETA_ESTADO_ASIGNACION.programado, valor: resumenMensual.programados, color:'#f59e0b' },
                    { label: ETIQUETA_ESTADO_ASIGNACION.asignado, valor: resumenMensual.asignados, color:'#10b981' },
                  ].map(chip => (
                    <div key={chip.label} style={{ background:'#0b1220', border:'1px solid #1e2d42', borderRadius:8, padding:'6px 12px', textAlign:'center' }}>
                      <div style={{ fontFamily:'Syne,sans-serif', fontSize:16, fontWeight:700, color:chip.color }}>{chip.valor}</div>
                      <div style={{ fontSize:10, color:'#64748b' }}>{chip.label}</div>
                    </div>
                  ))}
                  {capacitacionesMes > 0 && (
                    <div style={{ background:'#0b1220', border:`1px solid ${COLOR_CARACTERISTICA.capacitacion}44`, borderRadius:8, padding:'6px 12px', textAlign:'center' }}
                      title="Se le pagan al vigilador y no se le cobran al objetivo">
                      <div style={{ fontFamily:'Syne,sans-serif', fontSize:16, fontWeight:700, color:COLOR_CARACTERISTICA.capacitacion ?? '#a78bfa' }}>{capacitacionesMes}</div>
                      <div style={{ fontSize:10, color:'#64748b' }}>Capacitación · no se cobra</div>
                    </div>
                  )}
                </div>

                <div style={{ display:'flex', gap:10, alignItems:'center', flexWrap:'wrap', marginBottom:10 }}>
                  <div style={{ display:'flex', gap:4 }}>
                    <button type="button" style={{ ...S.btn, ...(vistaMensual === 'grilla' ? S.btnPrimary : S.btnSecondary), padding:'6px 12px', fontSize:12 }} onClick={() => setVistaMensual('grilla')}>Vista Grilla</button>
                    <button type="button" style={{ ...S.btn, ...(vistaMensual === 'lista' ? S.btnPrimary : S.btnSecondary), padding:'6px 12px', fontSize:12 }} onClick={() => setVistaMensual('lista')}>Vista Lista</button>
                  </div>
                  <input
                    type="month"
                    value={mesMensual}
                    onChange={e => setMesMensual(e.target.value)}
                    style={{ background:'#0f172a', border:'1px solid #1e2d42', borderRadius:8, color:'#e2e8f0', padding:'6px 10px', fontSize:13 }}
                  />
                  <select
                    value={filtroPuestoMensual}
                    onChange={e => setFiltroPuestoMensual(e.target.value)}
                    style={{ background:'#0f172a', border:'1px solid #1e2d42', borderRadius:8, color:'#e2e8f0', padding:'6px 10px', fontSize:13 }}
                  >
                    <option value="">Todas las posiciones</option>
                    {posiciones.map(([id, nombre]) => <option key={id} value={id}>{nombre}</option>)}
                  </select>
                  {vistaMensual === 'grilla' ? (
                    <>
                      <select value={filtroEstadoMensual} onChange={e => setFiltroEstadoMensual(e.target.value as any)} style={{ background:'#0f172a', border:'1px solid #1e2d42', borderRadius:8, color:'#e2e8f0', padding:'6px 10px', fontSize:13 }}>
                        <option value="todos">Todos los estados</option>
                        <option value="programado">{ETIQUETA_ESTADO_ASIGNACION.programado}</option>
                        <option value="asignado">{ETIQUETA_ESTADO_ASIGNACION.asignado}</option>
                      </select>
                      <select value={filtroGuardiaMensual} onChange={e => setFiltroGuardiaMensual(e.target.value)} style={{ background:'#0f172a', border:'1px solid #1e2d42', borderRadius:8, color:'#e2e8f0', padding:'6px 10px', fontSize:13 }}>
                        <option value="">Todos los vigiladores</option>
                        {guardiasEnMes.map(([id, nombre]) => <option key={id} value={id}>{nombre}</option>)}
                      </select>
                      <select value={filtroConflictoMensual} onChange={e => setFiltroConflictoMensual(e.target.value as any)} style={{ background:'#0f172a', border:'1px solid #1e2d42', borderRadius:8, color:'#e2e8f0', padding:'6px 10px', fontSize:13 }}>
                        <option value="todos">Con y sin conflicto</option>
                        <option value="con">Solo con conflicto</option>
                        <option value="sin">Solo sin conflicto</option>
                      </select>
                    </>
                  ) : (
                    <select
                      value={filtroAsignacionMensual}
                      onChange={e => setFiltroAsignacionMensual(e.target.value as FiltroAsignacion)}
                      style={{ background:'#0f172a', border:'1px solid #1e2d42', borderRadius:8, color:'#e2e8f0', padding:'6px 10px', fontSize:13 }}
                    >
                      <option value="todos">Todos</option>
                      <option value="con">Con vigilador</option>
                      <option value="sin">Sin vigilador</option>
                    </select>
                  )}
                  <span style={{ fontSize:12, color:'#64748b' }}>
                    {mensualCargando ? 'Cargando…' : vistaMensual === 'grilla'
                      ? `${idsVisibles.size} de ${turnosGrilla.length} turnos del mes`
                      : `${filtradosLista.length} de ${turnosMensual.length} turnos del mes`}
                  </span>
                </div>

                {puedeProgramar && vistaMensual === 'grilla' && (
                  <div style={{ display:'flex', gap:8, alignItems:'center', flexWrap:'wrap', marginBottom:10 }}>
                    <button
                      type="button"
                      title="Crear los turnos de una posición operativa para este mes"
                      style={{ ...S.btn, ...S.btnPrimary, padding:'6px 14px', fontSize:12 }}
                      onClick={() => abrirGenerar()}
                    >
                      + Agregar turnos
                    </button>
                    {/* Botón propio, no una opción dentro del anterior: una
                        capacitación se paga y no se cobra, así que crearla
                        tiene que ser una decisión y no un descuido. */}
                    <button
                      type="button"
                      title="Crear turnos de capacitación: se le pagan al vigilador y no se le cobran al objetivo"
                      style={{ ...S.btn, padding:'6px 14px', fontSize:12, background:'#2e1065', color:'#c4b5fd', border:'1px solid #4c1d95' }}
                      onClick={() => abrirGenerar(undefined, 'capacitacion')}
                    >
                      + Capacitación
                    </button>
                  </div>
                )}
                {mensualError && <div style={{ color:'#ef4444', fontSize:12, marginBottom:8 }}>{mensualError}</div>}
                {!mensualCargando && turnosMensual.length === 0 && !mensualError && (
                  <div style={{ color:'#64748b', fontSize:13 }}>
                    Sin turnos programados para este mes.
                    {puedeProgramar && vistaMensual === 'grilla' && ' Usá “+ Agregar turnos” para crearlos desde acá.'}
                  </div>
                )}

                {vistaMensual === 'grilla' && grillaMensual.filas.length > 0 && (
                  <div style={{ overflowX:'auto', maxHeight:480, overflowY:'auto' }}>
                    <table style={{ width:'100%', borderCollapse:'collapse', fontSize:11 }}>
                      <thead>
                        <tr>
                          <th style={{ position:'sticky', left:0, top:0, zIndex:2, background:'#111827', textAlign:'left', padding:'6px 8px', color:'#64748b', fontSize:10, textTransform:'uppercase', borderBottom:'1px solid #1e2d42', minWidth:170 }}>Posición · Horario</th>
                          {/* Día de la semana sobre el número: sin él hay que
                              contar a mano para saber qué celda es sábado. Los
                              fines de semana van resaltados. */}
                          {grillaMensual.fechas.map(f => {
                            const dia = diaSemanaCorto(f)
                            const finDeSemana = dia === 'Sáb' || dia === 'Dom'
                            return (
                              <th key={f} style={{ position:'sticky', top:0, background:'#111827', textAlign:'center', padding:'4px 6px', color: finDeSemana ? '#94a3b8' : '#64748b', fontSize:10, borderBottom:'1px solid #1e2d42', minWidth:52, fontWeight: finDeSemana ? 700 : 400 }}>
                                <div style={{ fontSize:9, letterSpacing:.3, textTransform:'uppercase' }}>{dia}</div>
                                <div style={{ fontSize:11 }}>{f.slice(8, 10)}</div>
                              </th>
                            )
                          })}
                        </tr>
                      </thead>
                      <tbody>
                        {grillaMensual.filas
                          .filter(fila => !filtroPuestoMensual || fila.puesto_id === filtroPuestoMensual)
                          .map(fila => (
                          <tr key={`${fila.puesto_id}|${fila.hora_inicio}`}>
                            <td style={{ position:'sticky', left:0, background:'#0b1220', padding:'6px 8px', borderBottom:'1px solid #0f172a' }}>
                              <div style={{ color:'#e2e8f0', fontWeight:600 }}>{fila.puesto_nombre}</div>
                              <div style={{ color:'#64748b', fontFamily:'Syne,sans-serif' }}>{fila.hora_inicio}–{fila.hora_fin}</div>
                              <div style={{ display:'flex', gap:4, marginTop:4, flexWrap:'wrap' }}>
                                {puedeProgramar && (
                                  <button type="button" title="Crear los turnos que falten en esta posición y horario" style={{ ...S.btn, ...S.btnPrimary, padding:'2px 6px', fontSize:10 }} onClick={() => abrirGenerar(fila)}>+ Agregar</button>
                                )}
                                <button type="button" title="Asignar desde/hasta con patrón de días" style={{ ...S.btn, ...S.btnSecondary, padding:'2px 6px', fontSize:10 }} onClick={() => abrirRango(fila, false)}>Rango</button>
                                <button type="button" title="Asignar todos los turnos visibles de esta posición" style={{ ...S.btn, ...S.btnSecondary, padding:'2px 6px', fontSize:10 }} onClick={() => abrirRango(fila, true)}>Fila completa</button>
                              </div>
                            </td>
                            {grillaMensual.fechas.map(f => {
                              // Puede haber más de un turno ese día en la misma
                              // posición y horario (puesto doblado): se apilan.
                              const delDia = (fila.celdas.get(f) ?? []).filter(t => idsVisibles.has(t.id))
                              if (delDia.length === 0) return <td key={f} style={{ borderBottom:'1px solid #0f172a', padding:4 }} />
                              return (
                                <td key={f} style={{ borderBottom:'1px solid #0f172a', padding:2, textAlign:'center' }}>
                                  <div style={{ display:'flex', flexDirection:'column', gap:2 }}>
                                    {delDia.map(t => {
                                      const futuro = esTurnoFuturo(t, hoy, horaActualStr)
                                      const conConflicto = conflictosGrilla.has(t.id)
                                      const est = estadoAsignacion(t)
                                      // Un turno anulado no debe leerse como uno vigente: pierde
                                      // el color de estado y se muestra tachado.
                                      const anulado = !turnoVigente(t)
                                      // Una característica que no es la habitual pisa el color de
                                      // estado: en una grilla llena de turnos normales, lo que hay
                                      // que ver primero es que ESE no lo es. El conflicto y la
                                      // anulación siguen mandando por encima: son problemas.
                                      const caract = caracteristicaTurno(t.tipo_evento)
                                      const colorCaract = COLOR_CARACTERISTICA[caract]
                                      const colorFondo = anulado ? 'rgba(100,116,139,.07)'
                                        : conConflicto ? 'rgba(239,68,68,.15)'
                                        : caract === 'capacitacion' ? 'rgba(167,139,250,.14)'
                                        : caract === 'cobertura' ? 'rgba(56,189,248,.14)'
                                        : est === 'asignado' ? 'rgba(16,185,129,.1)' : 'rgba(148,163,184,.08)'
                                      const colorTexto = anulado ? '#64748b'
                                        : conConflicto ? '#ef4444'
                                        : colorCaract ?? (est === 'asignado' ? '#10b981' : '#94a3b8')
                                      const marcado = seleccion.has(t.id)
                                      return (
                                        <button
                                          key={t.id}
                                          type="button"
                                          disabled={!modoSeleccion && !futuro}
                                          onClick={() => {
                                            if (modoSeleccion) { marcarCelda(t.id); return }
                                            if (futuro) abrirCelda(t)
                                          }}
                                          onPointerDown={() => {
                                            if (!modoSeleccion) return
                                            setArrastrando(true)
                                          }}
                                          onPointerEnter={() => {
                                            // Arrastrar sobre las celdas las va marcando, como el
                                            // selector de fotos del teléfono. Suma, nunca quita:
                                            // volver sobre lo pintado no lo borra.
                                            if (modoSeleccion && arrastrando) pintarCelda(t.id)
                                          }}
                                          title={modoSeleccion ? (marcado ? 'Marcado — clic para desmarcar' : 'Clic o arrastrá para marcar')
                                            : anulado ? `Turno ${t.estado} — clic para reactivarlo`
                                            : conConflicto ? 'Conflicto: superpuesto con otro turno del mismo vigilador'
                                            : caract === 'capacitacion' ? `Capacitación · ${ETIQUETA_ESTADO_ASIGNACION[est]} — se le paga al vigilador, no se le cobra al objetivo`
                                            : caract === 'cobertura' ? `Cobertura (reemplazo) · ${ETIQUETA_ESTADO_ASIGNACION[est]}`
                                            : ETIQUETA_ESTADO_ASIGNACION[est]}
                                          style={{
                                            width:'100%', minWidth:48, padding:'5px 3px', borderRadius:6, fontSize:10.5,
                                            background: marcado ? 'rgba(245,158,11,.28)' : colorFondo,
                                            color: marcado ? '#fde68a' : colorTexto,
                                            border: marcado ? '2px solid #f59e0b'
                                              : conConflicto && !anulado ? '1px solid rgba(239,68,68,.4)'
                                              : anulado ? '1px dashed #334155'
                                              : colorCaract && !anulado ? `1px solid ${colorCaract}66`
                                              : '1px solid transparent',
                                            textDecoration: anulado ? 'line-through' : 'none',
                                            cursor: modoSeleccion ? 'pointer' : futuro ? 'pointer' : 'default',
                                            opacity: modoSeleccion ? 1 : futuro ? 1 : 0.55,
                                            // Sin esto el arrastre selecciona texto en vez de celdas.
                                            userSelect: 'none', touchAction: 'none',
                                          }}
                                        >
                                          {t.guardia_nombre ? t.guardia_nombre.split(',')[0] : '—'}
                                          {/* El color solo no alcanza: una celda sin vigilador dice
                                              "—" y quedaría igual a cualquier otra para quien no
                                              distingue violeta de gris. */}
                                          {caract !== 'normal' && (
                                            <div style={{ fontSize:8.5, letterSpacing:.2, opacity:.85, marginTop:1 }}>
                                              {caract === 'capacitacion' ? 'CAPAC.' : 'COBERT.'}
                                            </div>
                                          )}
                                        </button>
                                      )
                                    })}
                                  </div>
                                </td>
                              )
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {vistaMensual === 'lista' && filtradosLista.length > 0 && (
                  <div style={{ overflowX:'auto', maxHeight:420, overflowY:'auto' }}>
                    <table style={{ width:'100%', borderCollapse:'collapse', fontSize:12 }}>
                      <thead>
                        <tr>
                          {['Fecha','Día','Posición operativa','Horario','Vigilador','Estado','Caract.','Origen'].map(h => (
                            <th key={h} style={{ textAlign:'left', padding:'6px 8px', color:'#64748b', fontSize:11, textTransform:'uppercase', letterSpacing:0.5, borderBottom:'1px solid #1e2d42', position:'sticky', top:0, background:'#111827' }}>{h}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {filtradosLista.map(t => (
                          <tr key={t.id} style={{ borderBottom:'1px solid #0f172a' }}>
                            <td style={{ padding:'6px 8px', color:'#e2e8f0' }}>{t.fecha}</td>
                            <td style={{ padding:'6px 8px', color:'#94a3b8' }}>{diaSemanaCorto(t.fecha)}</td>
                            <td style={{ padding:'6px 8px', color:'#e2e8f0' }}>{t.puesto_nombre ?? '—'}</td>
                            <td style={{ padding:'6px 8px', color:'#94a3b8', fontFamily:'Syne,sans-serif', fontWeight:700 }}>{hora(t.hora_inicio)} – {hora(t.hora_fin)}</td>
                            <td style={{ padding:'6px 8px', color: t.guardia_id ? '#e2e8f0' : '#f59e0b' }}>{nombreVigilador(t)}</td>
                            <td style={{ padding:'6px 8px', color:'#94a3b8' }}>{t.estado}</td>
                            <td style={{ padding:'6px 8px', color:'#94a3b8' }}>{etiquetaCaracteristica(t.tipo_evento)}</td>
                            <td style={{ padding:'6px 8px', color: t.servicio_base_id ? '#60a5fa' : '#94a3b8' }}>{origenTurno(t)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )
          })()}
        </div>

        {/* Posiciones operativas: alta/edición/duplicación/desactivación desde el
            legajo. El horario y los días de cada posición no viven acá — son de
            servicios_objetivo; "Configurar cobertura" abre ese formulario. */}
        <div style={card}>
          <div style={{ display:'flex', alignItems:'center', gap:10, marginBottom:10 }}>
            <div style={{ ...secTitle, flex:1, marginBottom:0 }}>Posiciones operativas</div>
            {puedeEscribirPos && (
              <button type="button" style={{ ...S.btn, ...S.btnPrimary, padding:'6px 12px', fontSize:12 }} onClick={abrirCrearPosicion}>
                + Agregar posición operativa
              </button>
            )}
          </div>
          {errorPosicion && !modalPosicion && <div style={{ fontSize:12, color:'#ef4444', marginBottom:8 }}>{errorPosicion}</div>}
          {cargandoPosiciones ? (
            <div style={{ color:'#64748b', fontSize:13 }}>Cargando…</div>
          ) : posicionesOp.length === 0 ? (
            <div style={{ color:'#64748b', fontSize:13 }}>Sin posiciones operativas todavía.</div>
          ) : (
            <div style={{ display:'flex', flexDirection:'column', gap:8 }}>
              {posicionesOp.map(p => {
                const sinCobertura = p.activo && !coberturaPorPosicion.has(p.id)
                return (
                  <div key={p.id} style={{ background:'#1a2235', border:'1px solid #1e2d42', borderRadius:8, padding:'10px 14px', opacity: p.activo ? 1 : 0.65 }}>
                    <div style={{ display:'flex', alignItems:'center', gap:10, flexWrap:'wrap' }}>
                      <span style={{ color:'#e2e8f0', fontWeight:600, fontSize:13 }}>{p.nombre}</span>
                      {p.orden != null && <span style={{ color:'#475569', fontSize:11 }}>#{p.orden}</span>}
                      <Badge type={p.activo ? 'activo' : 'inactivo'}>{p.activo ? 'Activa' : 'Inactiva'}</Badge>
                      {sinCobertura && <Badge type="advertencia">Sin cobertura configurada</Badge>}
                    </div>
                    {p.observacion && <div style={{ fontSize:12, color:'#64748b', marginTop:4 }}>{p.observacion}</div>}
                    <div style={{ display:'flex', gap:6, flexWrap:'wrap', marginTop:8 }}>
                      <button type="button" style={{ ...S.btn, ...S.btnSecondary, padding:'5px 10px', fontSize:11 }} onClick={() => irAConfigurarCobertura(p)}>Configurar cobertura</button>
                      {puedeEscribirPos && <>
                        <button type="button" style={{ ...S.btn, ...S.btnSecondary, padding:'5px 10px', fontSize:11 }} onClick={() => abrirEditarPosicion(p)}>Editar</button>
                        <button type="button" style={{ ...S.btn, ...S.btnSecondary, padding:'5px 10px', fontSize:11 }} onClick={() => abrirDuplicarPosicion(p)}>Duplicar</button>
                        {p.activo ? (
                          <button type="button" style={{ ...S.btn, padding:'5px 10px', fontSize:11, background:'rgba(239,68,68,.1)', color:'#ef4444', border:'1px solid rgba(239,68,68,.3)' }} onClick={() => abrirDesactivar(p)}>Desactivar</button>
                        ) : (
                          <>
                            <button type="button" style={{ ...S.btn, padding:'5px 10px', fontSize:11, background:'rgba(16,185,129,.1)', color:'#10b981', border:'1px solid rgba(16,185,129,.3)' }} onClick={() => activarPosicion(p)}>Activar</button>
                            <button type="button" style={{ ...S.btn, ...S.btnSecondary, padding:'5px 10px', fontSize:11 }} onClick={() => abrirEliminar(p)}>Eliminar…</button>
                          </>
                        )}
                      </>}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>

        {/* 2. Ubicación */}
        <SeccionUbicacion
          objetivo={objetivo}
          puedeEditar={puedeEditarUbicacion}
          onActualizado={aplicarObjetivo}
        />

        {/* Admin: accesos rápidos */}
        {esAdmin && (
          <div style={card}>
            <div style={secTitle}>Accesos rápidos</div>
            <div style={{ display:'flex', gap:10, flexWrap:'wrap' }}>
              <button
                style={{ ...S.btn, ...S.btnSecondary, fontSize:13 }}
                onClick={() => ejecutarConConfirmacionRondas(() => onNavigate?.('reportes', { tipo:'objetivo', objetivoId }))}
              >
                📊 Reportes
              </button>
              <button
                style={{ ...S.btn, ...S.btnSecondary, fontSize:13 }}
                onClick={() => document.getElementById('protocolo-objetivo')?.scrollIntoView({ behavior:'smooth', block:'start' })}
              >
                📋 Protocolo
              </button>
              <button style={{ ...S.btn, ...S.btnSecondary, fontSize:13, opacity:0.45, cursor:'not-allowed' }} disabled>
                📁 Documentación <span style={{ fontSize:10, color:'#475569' }}>(próximamente)</span>
              </button>
            </div>
          </div>
        )}
      </Plegable>

      {/* Modales de la planificación: se abren desde el bloque F. */}
      {/* Modal: crear / editar / duplicar posición operativa */}
      {modalPosicion && (
        <div style={{ position:'fixed', inset:0, background:'rgba(0,0,0,.6)', display:'flex', alignItems:'center', justifyContent:'center', zIndex:1000 }} onClick={() => setModalPosicion(null)}>
          <div style={{ background:'#111827', border:'1px solid #1e2d42', borderRadius:12, padding:20, width:380, maxWidth:'90vw' }} onClick={e => e.stopPropagation()}>
            <div style={{ fontFamily:'Syne,sans-serif', fontSize:15, fontWeight:700, marginBottom:12 }}>
              {modalPosicion.modo === 'crear' ? 'Agregar posición operativa' : modalPosicion.modo === 'duplicar' ? `Duplicar "${modalPosicion.base?.nombre}"` : `Editar "${modalPosicion.base?.nombre}"`}
            </div>
            <label style={{ fontSize:11, color:'#64748b', textTransform:'uppercase' }}>Nombre *</label>
            <input style={{ width:'100%', background:'#0f172a', border:'1px solid #1e2d42', borderRadius:8, color:'#e2e8f0', padding:'8px 10px', fontSize:13, marginTop:4, marginBottom:10 }} value={formPosicion.nombre} onChange={e => setFormPosicion({ ...formPosicion, nombre: e.target.value })} placeholder="Vigilador 1, Recepción, Garita norte…" />
            <label style={{ fontSize:11, color:'#64748b', textTransform:'uppercase' }}>Orden (vacío = automático)</label>
            <input type="number" style={{ width:'100%', background:'#0f172a', border:'1px solid #1e2d42', borderRadius:8, color:'#e2e8f0', padding:'8px 10px', fontSize:13, marginTop:4, marginBottom:10 }} value={formPosicion.orden} onChange={e => setFormPosicion({ ...formPosicion, orden: e.target.value })} />
            <label style={{ fontSize:11, color:'#64748b', textTransform:'uppercase' }}>Observación (opcional)</label>
            <textarea style={{ width:'100%', background:'#0f172a', border:'1px solid #1e2d42', borderRadius:8, color:'#e2e8f0', padding:'8px 10px', fontSize:13, marginTop:4, marginBottom:10, minHeight:60 }} value={formPosicion.observacion} onChange={e => setFormPosicion({ ...formPosicion, observacion: e.target.value })} />
            {errorPosicion && <div style={{ fontSize:12, color:'#ef4444', marginBottom:8 }}>{errorPosicion}</div>}
            <div style={{ display:'flex', gap:8, justifyContent:'flex-end', marginTop:8 }}>
              <button type="button" style={{ ...S.btn, ...S.btnSecondary, padding:'6px 14px', fontSize:12 }} onClick={() => setModalPosicion(null)}>Cancelar</button>
              <button type="button" style={{ ...S.btn, ...S.btnPrimary, padding:'6px 14px', fontSize:12, opacity: !formPosicion.nombre.trim() || guardandoPosicion ? 0.5 : 1 }} disabled={!formPosicion.nombre.trim() || guardandoPosicion} onClick={guardarPosicion}>
                {guardandoPosicion ? 'Guardando…' : modalPosicion.modo === 'crear' ? 'Crear' : modalPosicion.modo === 'duplicar' ? 'Duplicar' : 'Guardar cambios'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: desactivar (muestra qué la bloquea antes de confirmar) */}
      {desactivando && (
        <div style={{ position:'fixed', inset:0, background:'rgba(0,0,0,.6)', display:'flex', alignItems:'center', justifyContent:'center', zIndex:1000 }} onClick={() => setDesactivando(null)}>
          <div style={{ background:'#111827', border:'1px solid #1e2d42', borderRadius:12, padding:20, width:400, maxWidth:'90vw' }} onClick={e => e.stopPropagation()}>
            <div style={{ fontFamily:'Syne,sans-serif', fontSize:15, fontWeight:700, marginBottom:8 }}>Desactivar "{desactivando.nombre}"</div>
            {cargandoDepDesactivar || !depDesactivar ? (
              <div style={{ color:'#64748b', fontSize:13 }}>Revisando dependencias…</div>
            ) : motivoBloqueoDesactivar(depDesactivar) ? (
              <div style={{ fontSize:13, color:'#f59e0b', background:'rgba(245,158,11,.08)', border:'1px solid rgba(245,158,11,.3)', borderRadius:8, padding:10 }}>
                {motivoBloqueoDesactivar(depDesactivar)}
              </div>
            ) : (
              <>
                <div style={{ fontSize:13, color:'#e2e8f0', marginBottom:8 }}>Sin turnos futuros vigentes ni servicios activos vinculados. No aparecerá en nuevas altas; los históricos siguen visibles.</div>
                {errorDesactivar && <div style={{ fontSize:12, color:'#ef4444', marginBottom:8 }}>{errorDesactivar}</div>}
              </>
            )}
            <div style={{ display:'flex', gap:8, justifyContent:'flex-end', marginTop:14 }}>
              <button type="button" style={{ ...S.btn, ...S.btnSecondary, padding:'6px 14px', fontSize:12 }} onClick={() => setDesactivando(null)}>Cancelar</button>
              {depDesactivar && !motivoBloqueoDesactivar(depDesactivar) && (
                <button type="button" style={{ ...S.btn, padding:'6px 14px', fontSize:12, background:'rgba(239,68,68,.15)', color:'#fecaca', border:'1px solid rgba(239,68,68,.45)', opacity: confirmandoDesactivar ? 0.5 : 1 }} disabled={confirmandoDesactivar} onClick={confirmarDesactivar}>
                  {confirmandoDesactivar ? 'Desactivando…' : 'Confirmar desactivación'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal: eliminación excepcional (solo sin referencias) */}
      {eliminando && (
        <div style={{ position:'fixed', inset:0, background:'rgba(0,0,0,.6)', display:'flex', alignItems:'center', justifyContent:'center', zIndex:1000 }} onClick={() => setEliminando(null)}>
          <div style={{ background:'#111827', border:'1px solid #1e2d42', borderRadius:12, padding:20, width:400, maxWidth:'90vw' }} onClick={e => e.stopPropagation()}>
            <div style={{ fontFamily:'Syne,sans-serif', fontSize:15, fontWeight:700, marginBottom:8 }}>Eliminar "{eliminando.p.nombre}"</div>
            {motivoBloqueoEliminar(eliminando.dep) ? (
              <div style={{ fontSize:13, color:'#f59e0b', background:'rgba(245,158,11,.08)', border:'1px solid rgba(245,158,11,.3)', borderRadius:8, padding:10 }}>
                {motivoBloqueoEliminar(eliminando.dep)}
              </div>
            ) : (
              <>
                <div style={{ fontSize:13, color:'#e2e8f0', marginBottom:8 }}>Nunca tuvo turnos, servicios ni historial más allá de su creación. La eliminación es física (no se puede deshacer) y queda auditada.</div>
                <label style={{ fontSize:11, color:'#64748b', textTransform:'uppercase' }}>Motivo</label>
                <input style={{ width:'100%', background:'#0f172a', border:'1px solid #1e2d42', borderRadius:8, color:'#e2e8f0', padding:'8px 10px', fontSize:13, marginTop:4, marginBottom:8 }} value={motivoEliminar} onChange={e => setMotivoEliminar(e.target.value)} placeholder="Creada por error…" />
                {errorEliminar && <div style={{ fontSize:12, color:'#ef4444', marginBottom:8 }}>{errorEliminar}</div>}
              </>
            )}
            <div style={{ display:'flex', gap:8, justifyContent:'flex-end', marginTop:8 }}>
              <button type="button" style={{ ...S.btn, ...S.btnSecondary, padding:'6px 14px', fontSize:12 }} onClick={() => setEliminando(null)}>Cancelar</button>
              {!motivoBloqueoEliminar(eliminando.dep) && (
                <button type="button" style={{ ...S.btn, padding:'6px 14px', fontSize:12, background:'rgba(239,68,68,.15)', color:'#fecaca', border:'1px solid rgba(239,68,68,.45)', opacity: confirmandoEliminar ? 0.5 : 1 }} disabled={confirmandoEliminar} onClick={confirmarEliminar}>
                  {confirmandoEliminar ? 'Eliminando…' : 'Eliminar definitivamente'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal: acciones sobre un turno (clic en celda de la grilla) */}
      {/* Confirmación del lote. Muestra qué va a pasar ANTES de aplicarlo:
          cuántos se procesan y cuántos quedan afuera con el motivo. */}
      {accionLote && planLote && (
        <div style={{ position:'fixed', inset:0, background:'rgba(2,6,23,.75)', display:'flex', alignItems:'center', justifyContent:'center', zIndex:60, padding:16 }}>
          <div style={{ background:'#0b1220', border:'1px solid #1e2d42', borderRadius:12, padding:18, width:'100%', maxWidth:460 }}>
            <div style={{ fontWeight:800, color:'#e2e8f0', fontSize:16, marginBottom:4 }}>
              {accionLote === 'anular' ? 'Anular turnos seleccionados' : 'Reactivar turnos seleccionados'}
            </div>
            <div style={{ color:'#94a3b8', fontSize:12, marginBottom:12 }}>
              {planLote.aplicables.length} de {seleccion.size} marcado{seleccion.size === 1 ? '' : 's'} se {planLote.aplicables.length === 1 ? 'va' : 'van'} a procesar.
            </div>

            {resumenOmitidos(planLote.omitidos) && (
              <div style={{ background:'rgba(245,158,11,.1)', border:'1px solid rgba(245,158,11,.3)', borderRadius:8, padding:'8px 10px', color:'#fbbf24', fontSize:12, marginBottom:12 }}>
                {resumenOmitidos(planLote.omitidos)}
              </div>
            )}

            {accionLote === 'anular' && (
              <>
                <div style={{ color:'#94a3b8', fontSize:11, marginBottom:4 }}>Motivo (queda en la auditoría)</div>
                <textarea
                  value={motivoLote}
                  onChange={e => setMotivoLote(e.target.value)}
                  placeholder="Ej.: el cliente cancela el servicio hasta fin de mes"
                  rows={2}
                  style={{ width:'100%', background:'#111827', border:'1px solid #1e2d42', borderRadius:8, color:'#e2e8f0', padding:'8px 10px', fontSize:13, marginBottom:10, resize:'vertical' }}
                />
              </>
            )}

            {planLote.bloqueo && (
              <div style={{ color:'#fbbf24', fontSize:12, marginBottom:10 }}>{planLote.bloqueo}</div>
            )}
            {errorLote && (
              <div style={{ color:'#ef4444', fontSize:12, marginBottom:10 }}>{errorLote}</div>
            )}

            <div style={{ display:'flex', gap:8 }}>
              <button
                type="button"
                style={{ ...S.btn, ...S.btnSecondary, flex:1, padding:'9px 12px' }}
                onClick={() => { setAccionLote(null); setErrorLote('') }}
                disabled={aplicandoLote}
              >
                Volver
              </button>
              <button
                type="button"
                style={{ ...S.btn, flex:2, padding:'9px 12px', fontWeight:700,
                  background: planLote.bloqueo || aplicandoLote ? '#1e293b' : accionLote === 'anular' ? '#7f1d1d' : '#065f46',
                  color: planLote.bloqueo || aplicandoLote ? '#64748b' : '#e2e8f0',
                  cursor: planLote.bloqueo || aplicandoLote ? 'not-allowed' : 'pointer' }}
                onClick={() => void aplicarLote()}
                disabled={!!planLote.bloqueo || aplicandoLote}
              >
                {aplicandoLote ? 'Aplicando…' : planLote.resumen}
              </button>
            </div>
          </div>
        </div>
      )}

      {celdaEditando && (() => {
        const acc = accionesCelda(celdaEditando, hoy, horaActualStr, puedeProgramar)
        const cabecera = `${celdaEditando.puesto_nombre} · ${celdaEditando.fecha} · ${celdaEditando.hora_inicio}–${celdaEditando.hora_fin}`
        const opcion = (texto: string, sub: string, destructivo: boolean, onClick: () => void) => (
          <button
            type="button"
            onClick={onClick}
            style={{
              width:'100%', textAlign:'left', background:'#0f172a',
              border:`1px solid ${destructivo ? '#7f1d1d' : '#1e2d42'}`, borderRadius:8,
              padding:'9px 12px', cursor:'pointer', marginBottom:6,
            }}
          >
            <div style={{ fontSize:13, color: destructivo ? '#f87171' : '#e2e8f0', fontWeight:600 }}>{texto}</div>
            <div style={{ fontSize:11, color:'#64748b' }}>{sub}</div>
          </button>
        )
        return (
        <div style={{ position:'fixed', inset:0, background:'rgba(0,0,0,.6)', display:'flex', alignItems:'center', justifyContent:'center', zIndex:1000 }} onClick={() => cerrarCelda()}>
          <div style={{ background:'#111827', border:'1px solid #1e2d42', borderRadius:12, padding:20, width:380, maxWidth:'90vw', maxHeight:'85vh', overflowY:'auto' }} onClick={e => e.stopPropagation()}>
            <div style={{ fontFamily:'Syne,sans-serif', fontSize:15, fontWeight:700, marginBottom:4 }}>
              {modoCelda === 'menu' ? 'Turno' :
               modoCelda === 'vigilador' ? (celdaEditando.guardia_id ? 'Cambiar vigilador' : 'Asignar vigilador') :
               modoCelda === 'horario' ? 'Cambiar horario de este día' :
               modoCelda === 'corregir' ? 'Corregir turno iniciado' : 'Anular turno'}
            </div>
            <div style={{ fontSize:12, color:'#64748b', marginBottom:4 }}>{cabecera}</div>
            <div style={{ fontSize:12, marginBottom:12 }}>
              <span style={{ color: celdaEditando.guardia_nombre ? '#e2e8f0' : '#f59e0b' }}>
                {celdaEditando.guardia_nombre ?? ETIQUETA_SIN_ASIGNAR}
              </span>
            </div>

            {conflictosGrilla.has(celdaEditando.id) && (
              <div style={{ fontSize:11, color:'#ef4444', marginBottom:8 }}>Este turno tiene un conflicto de horario con otro turno del vigilador asignado.</div>
            )}

            {modoCelda === 'menu' && (
              <>
                {acc.asignar && opcion('Asignar vigilador', 'Elegir quién cubre este turno', false, () => { setModoCelda('vigilador'); setErrorCelda('') })}
                {acc.cambiarVigilador && opcion('Cambiar vigilador', 'Reemplazar a quien está asignado', false, () => { setModoCelda('vigilador'); setErrorCelda('') })}
                {acc.quitarVigilador && opcion('Quitar vigilador', 'El turno queda sin cubrir', false, () => { setModoCelda('quitar'); setErrorCelda('') })}
                {acc.cambiarHorario && opcion('Cambiar horario', 'Solo para este día', false, () => {
                  setHoraInicioCelda(celdaEditando.hora_inicio); setHoraFinCelda(celdaEditando.hora_fin)
                  setModoCelda('horario'); setErrorCelda('')
                })}
                {acc.anular && opcion('Anular turno', 'Deja de contar, pero queda el registro. Se puede deshacer', true, () => { setModoCelda('anular'); setErrorCelda('') })}
                {acc.reactivar && opcion('Reactivar turno', 'Vuelve a contar como programado', false, confirmarReactivarCelda)}
                {acc.reactivarTrabajado && opcion('Reactivar: se trabajó', 'Anulado por error y trabajado igual: vuelve a contar para sueldos y facturación (pide motivo y fichaje)', false, () => { void reactivarTrabajadoCelda() })}
                {acc.corregir && opcion('Corregir turno', 'Ya comenzó: anular un error de programación o pedir corrección, según la evidencia', true, () => { void abrirCorreccion() })}
                {!celdaTieneAcciones(acc) && (
                  <div style={{ fontSize:12, color:'#64748b' }}>
                    Este turno ya no se modifica desde la grilla.
                  </div>
                )}
              </>
            )}

            {modoCelda === 'vigilador' && (
              <>
                <label style={{ fontSize:11, color:'#64748b', textTransform:'uppercase' }}>Vigilador</label>
                <select style={{ width:'100%', background:'#0f172a', border:'1px solid #1e2d42', borderRadius:8, color:'#e2e8f0', padding:'8px 10px', fontSize:13, marginTop:4, marginBottom:8 }} value={guardiaCelda} onChange={e => setGuardiaCelda(e.target.value)}>
                  <option value="">Seleccionar…</option>
                  {vigiladoresActivos.map(v => (
                    <option key={v.id} value={v.id}>{v.nombre}{v.id === celdaEditando.guardia_habitual_id ? ' (sugerido)' : ''}</option>
                  ))}
                </select>
                {celdaEditando.guardia_habitual_id && guardiaCelda !== celdaEditando.guardia_habitual_id && (
                  <div style={{ fontSize:11, color:'#60a5fa', marginBottom:8 }}>Sugerencia habitual: {nombreVigiladorGrilla(celdaEditando.guardia_habitual_id)}</div>
                )}
              </>
            )}

            {(modoCelda === 'horario' || (modoCelda === 'corregir' && subCorreccion === 'horario')) && (
              <div style={{ display:'flex', gap:8, marginBottom:8 }}>
                <div style={{ flex:1 }}>
                  <label style={{ fontSize:11, color:'#64748b' }}>Hora inicio</label>
                  <input type="time" style={{ width:'100%', background:'#0f172a', border:'1px solid #1e2d42', borderRadius:8, color:'#e2e8f0', padding:'6px 8px', fontSize:12 }} value={horaInicioCelda} onChange={e => setHoraInicioCelda(e.target.value)} />
                </div>
                <div style={{ flex:1 }}>
                  <label style={{ fontSize:11, color:'#64748b' }}>Hora fin</label>
                  <input type="time" style={{ width:'100%', background:'#0f172a', border:'1px solid #1e2d42', borderRadius:8, color:'#e2e8f0', padding:'6px 8px', fontSize:12 }} value={horaFinCelda} onChange={e => setHoraFinCelda(e.target.value)} />
                </div>
              </div>
            )}


            {modoCelda === 'corregir' && (() => {
              const op = opcionesCorreccion(evidenciaCelda)
              return (
                <>
                  {cargandoEvidencia && <div style={{ fontSize:12, color:'#64748b', marginBottom:8 }}>Revisando fichajes, horas y evidencias del turno…</div>}
                  {evidenciaCelda && (
                    <div style={{ background:'#0f172a', border:'1px solid #1e2d42', borderRadius:8, padding:'8px 10px', marginBottom:8 }}>
                      {resumenEvidencia(evidenciaCelda).map((l, i) => (
                        <div key={i} style={{ fontSize:11, color: i === 0 ? '#e2e8f0' : '#94a3b8', fontWeight: i === 0 ? 700 : 400, marginBottom:2 }}>{l}</div>
                      ))}
                    </div>
                  )}
                  {!cargandoEvidencia && op.explicacion && <div style={{ fontSize:11, color:'#fbbf24', marginBottom:8 }}>{op.explicacion}</div>}
                  {!cargandoEvidencia && subCorreccion === null && (
                    <>
                      {op.anular && opcion('Anular por error de programación', 'No cuenta como ausencia ni abandono; deja de alertar; queda el historial', true, () => { setSubCorreccion('anular'); setErrorCelda('') })}
                      {op.cambiarHorario && opcion('Corregir horario', 'Solo si no hay fichaje ni evidencia', false, () => {
                        setHoraInicioCelda(celdaEditando.hora_inicio); setHoraFinCelda(celdaEditando.hora_fin)
                        setSubCorreccion('horario'); setErrorCelda('')
                      })}
                      {op.solicitar && opcion('Solicitar corrección', 'Se conservan los fichajes y horas originales', false, () => { setSubCorreccion('solicitar'); setErrorCelda('') })}
                    </>
                  )}
                  {subCorreccion !== null && (
                    <>
                      <label style={{ fontSize:11, color:'#64748b' }}>Motivo * (queda registrado)</label>
                      <input
                        style={{ width:'100%', background:'#0f172a', border:'1px solid #1e2d42', borderRadius:8, color:'#e2e8f0', padding:'6px 8px', fontSize:12, marginTop:4, marginBottom:8 }}
                        value={motivoCelda}
                        onChange={e => setMotivoCelda(e.target.value)}
                        placeholder={subCorreccion === 'anular' ? 'Ej.: turno duplicado, el puesto lo cubría otro vigilador' : 'Ej.: el horario real fue 15 a 21'}
                      />
                    </>
                  )}
                </>
              )
            })()}

            {(modoCelda === 'anular' || modoCelda === 'quitar') && (
              <>
                <div style={{ fontSize:12, color:'#e2e8f0', marginBottom:8 }}>
                  {modoCelda === 'anular'
                    ? 'El turno deja de contar para cobertura, planillas y liquidación. No se borra: queda registrado como anulado.'
                    : 'El turno queda programado pero sin vigilador asignado.'}
                </div>
                <label style={{ fontSize:11, color:'#64748b' }}>Motivo *</label>
                <input
                  style={{ width:'100%', background:'#0f172a', border:'1px solid #1e2d42', borderRadius:8, color:'#e2e8f0', padding:'6px 8px', fontSize:12, marginTop:4, marginBottom:8 }}
                  value={motivoCelda}
                  onChange={e => setMotivoCelda(e.target.value)}
                  placeholder={modoCelda === 'anular' ? 'Ej.: el cliente cancela el servicio ese día' : 'Ej.: pidió el día'}
                />
              </>
            )}


            {(modoCelda === 'vigilador' || modoCelda === 'horario' || (modoCelda === 'corregir' && subCorreccion === 'horario')) && (
              <>
                {cargandoConflictos && <div style={{ fontSize:11, color:'#64748b', marginBottom:8 }}>Revisando otros turnos del vigilador en todos los objetivos…</div>}
                {!cargandoConflictos && conflictosActuales.length > 0 && consultaConflictos && (
                  <div style={{ background:'rgba(245,158,11,.08)', border:`1px solid ${conflictosActuales.some(c => c.tipo === 'superposicion') ? '#b91c1c' : '#b45309'}`, borderRadius:8, padding:'8px 10px', marginBottom:8 }}>
                    <div style={{ fontSize:12, fontWeight:700, color:'#fbbf24', marginBottom:4 }}>
                      {consultaConflictos.vigilador} ya tiene otro turno · {consultaConflictos.fecha.split('-').reverse().join('/')}
                    </div>
                    {conflictosActuales.map(c => (
                      <div key={c.turno_id + c.tipo} style={{ fontSize:11, color:'#e2e8f0', marginBottom:4, lineHeight:1.35 }}>
                        <span style={{ color: c.tipo === 'superposicion' ? '#f87171' : '#fbbf24', fontWeight:700 }}>{ETIQUETA_TIPO_CONFLICTO[c.tipo]}</span>
                        {' — '}{describirConflicto(c, {
                          vigilador: consultaConflictos.vigilador,
                          objetivo: consultaConflictos.objetivo,
                          hora_inicio: consultaConflictos.hora_inicio,
                          hora_fin: consultaConflictos.hora_fin,
                        })}
                      </div>
                    ))}
                    {conflictosActuales.some(c => c.tipo === 'superposicion') ? (
                      <div style={{ fontSize:11, color:'#f87171' }}>{decisionConflicto.bloqueo}</div>
                    ) : (
                      <>
                        <label style={{ display:'flex', gap:6, alignItems:'center', fontSize:11, color:'#e2e8f0', marginTop:4 }}>
                          <input type="checkbox" checked={confirmaConflicto} onChange={e => setConfirmaConflicto(e.target.checked)} />
                          Revisé la situación y confirmo igual
                        </label>
                        {confirmaConflicto && (
                          <input
                            style={{ width:'100%', background:'#0f172a', border:'1px solid #1e2d42', borderRadius:8, color:'#e2e8f0', padding:'6px 8px', fontSize:12, marginTop:6 }}
                            value={motivoConflicto}
                            onChange={e => setMotivoConflicto(e.target.value)}
                            placeholder="Motivo (queda registrado). Ej.: doble turno acordado con el cliente"
                          />
                        )}
                      </>
                    )}
                  </div>
                )}
              </>
            )}

            {simulacionVisible() && modoCelda === 'vigilador' && celdaEditando && guardiaCelda && guardiaCelda !== celdaEditando.guardia_id && (
              <AdvertenciaAsignacion turnoId={celdaEditando.id} guardiaId={guardiaCelda} onEstado={setEstadoEval} onElegirAlternativa={setGuardiaCelda} />
            )}

            {errorCelda && <div style={{ fontSize:12, color:'#ef4444', marginBottom:8 }}>{errorCelda}</div>}

            <div style={{ display:'flex', gap:8, justifyContent:'flex-end', marginTop:8 }}>
              <button type="button" style={{ ...S.btn, ...S.btnSecondary, padding:'6px 14px', fontSize:12 }}
                onClick={() => modoCelda === 'menu' ? cerrarCelda()
                  : modoCelda === 'corregir' && subCorreccion !== null ? (setSubCorreccion(null), setErrorCelda(''))
                  : (setModoCelda('menu'), setErrorCelda(''))}>
                {modoCelda === 'menu' ? 'Cerrar' : 'Volver'}
              </button>
              {modoCelda === 'vigilador' && (
                <button type="button" style={{ ...S.btn, ...S.btnPrimary, padding:'6px 14px', fontSize:12, opacity: !guardiaCelda || asignandoCelda || cargandoConflictos || !decisionConflicto.puedeGuardar ? 0.5 : 1 }} disabled={!guardiaCelda || asignandoCelda || cargandoConflictos || !decisionConflicto.puedeGuardar} onClick={confirmarCelda}>
                  {asignandoCelda ? 'Guardando…' : 'Confirmar'}
                </button>
              )}
              {modoCelda === 'horario' && (
                <button type="button" style={{ ...S.btn, ...S.btnPrimary, padding:'6px 14px', fontSize:12, opacity: asignandoCelda || cargandoConflictos || !decisionConflicto.puedeGuardar ? 0.5 : 1 }} disabled={asignandoCelda || cargandoConflictos || !decisionConflicto.puedeGuardar} onClick={confirmarHorarioCelda}>
                  {asignandoCelda ? 'Guardando…' : 'Guardar horario'}
                </button>
              )}
              {modoCelda === 'quitar' && (
                <button type="button" style={{ ...S.btn, ...S.btnPrimary, padding:'6px 14px', fontSize:12, opacity: motivoCelda.trim().length < 3 || asignandoCelda ? 0.5 : 1 }} disabled={motivoCelda.trim().length < 3 || asignandoCelda} onClick={confirmarQuitarVigilador}>
                  {asignandoCelda ? 'Guardando…' : 'Quitar vigilador'}
                </button>
              )}
              {modoCelda === 'anular' && (
                <button type="button" style={{ ...S.btn, padding:'6px 14px', fontSize:12, background:'#7f1d1d', color:'#fecaca', border:'1px solid #991b1b', opacity: motivoCelda.trim().length < 3 || asignandoCelda ? 0.5 : 1 }} disabled={motivoCelda.trim().length < 3 || asignandoCelda} onClick={confirmarAnularCelda}>
                  {asignandoCelda ? 'Anulando…' : 'Anular turno'}
                </button>
              )}
              {modoCelda === 'corregir' && subCorreccion !== null && (() => {
                const bloqueado = motivoCelda.trim().length < 5 || asignandoCelda
                  || (subCorreccion === 'horario' && (cargandoConflictos || !decisionConflicto.puedeGuardar))
                const accion = subCorreccion === 'anular' ? 'anular' : subCorreccion === 'horario' ? 'modificar_horario' : 'solicitar_correccion'
                const texto = subCorreccion === 'anular' ? 'Anular por error' : subCorreccion === 'horario' ? 'Guardar horario' : 'Enviar solicitud'
                return (
                  <button type="button" style={{ ...S.btn, padding:'6px 14px', fontSize:12, background: subCorreccion === 'anular' ? '#7f1d1d' : '#1d4ed8', color:'#fff', border:'1px solid #334155', opacity: bloqueado ? 0.5 : 1 }}
                    disabled={bloqueado} onClick={() => { void ejecutarCorreccion(accion) }}>
                    {asignandoCelda ? 'Guardando…' : texto}
                  </button>
                )
              })()}
            </div>
          </div>
        </div>
        )
      })()}

      {/* Modal: crear los turnos de una posición (programación desde la grilla) */}
      {modalGenerar && (
        <div style={{ position:'fixed', inset:0, background:'rgba(0,0,0,.6)', display:'flex', alignItems:'center', justifyContent:'center', zIndex:1000 }} onClick={() => setModalGenerar(false)}>
          <div style={{ background:'#111827', border:'1px solid #1e2d42', borderRadius:12, padding:20, width:480, maxWidth:'90vw', maxHeight:'85vh', overflowY:'auto' }} onClick={e => e.stopPropagation()}>
            <div style={{ fontFamily:'Syne,sans-serif', fontSize:15, fontWeight:700, marginBottom:4 }}>
              {genCaracteristica === 'capacitacion' ? 'Agregar capacitación' : 'Agregar turnos'}
            </div>
            <div style={{ fontSize:12, color:'#64748b', marginBottom: genCaracteristica === 'capacitacion' ? 8 : 12 }}>
              Crea los turnos de una posición para este mes. Se crean sin vigilador: la asignación es el paso siguiente.
            </div>
            {/* El modal es el mismo para los dos casos: si no dijera qué está
                creando, no habría forma de darse cuenta de que se entró por el
                botón equivocado hasta ver la grilla. */}
            {genCaracteristica === 'capacitacion' && (
              <div style={{ fontSize:12, color:'#c4b5fd', background:'rgba(167,139,250,.1)', border:'1px solid rgba(167,139,250,.3)', borderRadius:8, padding:'8px 10px', marginBottom:12, lineHeight:1.4 }}>
                Estos turnos se cargan como <strong>{ETIQUETA_CARACTERISTICA.capacitacion}</strong>: {MOTIVO_CAPACITACION}. No cuentan como cobertura del objetivo.
              </div>
            )}

            <label style={{ fontSize:11, color:'#64748b' }}>Posición operativa</label>
            <select
              style={{ width:'100%', background:'#0f172a', border:'1px solid #1e2d42', borderRadius:8, color:'#e2e8f0', padding:'8px 10px', fontSize:13, marginTop:4, marginBottom:8 }}
              value={genPuesto}
              onChange={e => setGenPuesto(e.target.value)}
            >
              <option value="">Seleccionar…</option>
              {posicionesOp.filter(p => p.activo).map(p => (
                <option key={p.id} value={p.id}>{p.nombre}</option>
              ))}
            </select>

            <div style={{ display:'flex', gap:8, marginBottom:8 }}>
              <div style={{ flex:1 }}>
                <label style={{ fontSize:11, color:'#64748b' }}>Hora inicio</label>
                <input type="time" style={{ width:'100%', background:'#0f172a', border:'1px solid #1e2d42', borderRadius:8, color:'#e2e8f0', padding:'6px 8px', fontSize:12 }} value={genHoraInicio} onChange={e => setGenHoraInicio(e.target.value)} />
              </div>
              <div style={{ flex:1 }}>
                <label style={{ fontSize:11, color:'#64748b' }}>Hora fin</label>
                <input type="time" style={{ width:'100%', background:'#0f172a', border:'1px solid #1e2d42', borderRadius:8, color:'#e2e8f0', padding:'6px 8px', fontSize:12 }} value={genHoraFin} onChange={e => setGenHoraFin(e.target.value)} />
              </div>
            </div>
            {genHoraInicio && genHoraFin && genHoraFin < genHoraInicio && (
              <div style={{ fontSize:11, color:'#60a5fa', marginBottom:8 }}>Turno nocturno: termina al día siguiente.</div>
            )}

            <label style={{ fontSize:11, color:'#64748b' }}>Vigilador (opcional)</label>
            <select
              style={{ width:'100%', background:'#0f172a', border:'1px solid #1e2d42', borderRadius:8, color:'#e2e8f0', padding:'8px 10px', fontSize:13, marginTop:4 }}
              value={genGuardia}
              onChange={e => setGenGuardia(e.target.value)}
            >
              <option value="">Dejar sin asignar</option>
              {vigiladoresActivos.map(v => (
                <option key={v.id} value={v.id}>{v.nombre}{v.id === sugeridoPorPuesto.get(genPuesto) ? ' (habitual)' : ''}</option>
              ))}
            </select>
            <div style={{ fontSize:11, color:'#64748b', margin:'4px 0 10px' }}>
              {genGuardia
                ? 'Los turnos se crean y quedan asignados a esta persona.'
                : 'Los turnos se crean sin cubrir: los asignás después desde la grilla.'}
            </div>

            <label style={{ display:'flex', gap:8, alignItems:'flex-start', cursor:'pointer', background:'#0b1220', border:'1px solid #1e2d42', borderRadius:8, padding:'9px 11px', marginBottom:10 }}>
              <input
                type="checkbox"
                checked={genDuplicar}
                onChange={e => setGenDuplicar(e.target.checked)}
                style={{ marginTop:2, flex:'none' }}
              />
              <span>
                <span style={{ fontSize:12.5, color:'#e2e8f0', display:'block' }}>Puesto doblado: agregar aunque ya haya turnos</span>
                <span style={{ fontSize:11, color:'#64748b' }}>
                  Para cuando la posición lleva más de un vigilador a la vez. Cada día suma un turno más a los que ya tenga.
                </span>
              </span>
            </label>

            <label style={{ fontSize:11, color:'#64748b', display:'block', marginBottom:6 }}>Días del mes</label>
            {genPuesto && genHoraInicio && genHoraFin ? (
              <SelectorDiasMes mes={mesMensual} seleccionadas={genDias} onCambio={setGenDias} estadoDia={estadoDiaGeneracion} />
            ) : (
              <div style={{ fontSize:12, color:'#64748b', background:'#0b1220', border:'1px solid #1e2d42', borderRadius:8, padding:'12px 14px', marginBottom:8 }}>
                Elegí la posición y el horario para ver el calendario.
              </div>
            )}

            {bloqueoGenerar && <div style={{ fontSize:12, color:'#f59e0b', margin:'10px 0' }}>{bloqueoGenerar}</div>}

            {planGenerar && (
              <div style={{ background:'#0b1220', border:'1px solid #1e2d42', borderRadius:8, padding:10, marginBottom:10, fontSize:12 }}>
                <div style={{ color:'#e2e8f0', marginBottom:4 }}>
                  Se van a crear <strong style={{ color:'#10b981' }}>{planGenerar.resumen.validos}</strong> turno(s) de {planGenerar.resumen.total} día(s) del rango.
                </div>
                <div style={{ color:'#64748b' }}>
                  Ya existen: {planGenerar.resumen.ya_existen} · Fechas pasadas: {planGenerar.resumen.fechas_pasadas} · Fuera del patrón o excluidos: {planGenerar.resumen.omitidos}
                </div>
                {planGenerar.filas.filter(f => f.estado !== 'valido' && f.estado !== 'fuera_de_patron').length > 0 && (
                  <div style={{ marginTop:6, color:'#94a3b8', maxHeight:100, overflowY:'auto' }}>
                    {planGenerar.filas.filter(f => f.estado !== 'valido' && f.estado !== 'fuera_de_patron').slice(0, 8).map(f => (
                      <div key={f.fecha}>· {f.fecha} ({f.dia_semana}): {ETIQUETA_GENERACION_CELDA[f.estado]}</div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {errorGenerar && <div style={{ fontSize:12, color:'#ef4444', marginBottom:8 }}>{errorGenerar}</div>}
            {resultadoGenerar && <div style={{ fontSize:12, color:'#10b981', marginBottom:8 }}>{resultadoGenerar}</div>}

            <div style={{ display:'flex', gap:8, justifyContent:'flex-end' }}>
              <button type="button" style={{ ...S.btn, ...S.btnSecondary, padding:'6px 14px', fontSize:12 }} onClick={() => setModalGenerar(false)}>Cerrar</button>
              <button
                type="button"
                style={{ ...S.btn, ...S.btnPrimary, padding:'6px 14px', fontSize:12, opacity: !planGenerar || planGenerar.resumen.validos === 0 || generandoTurnos ? 0.5 : 1 }}
                disabled={!planGenerar || planGenerar.resumen.validos === 0 || generandoTurnos}
                onClick={confirmarGenerar}
              >
                {generandoTurnos ? 'Creando…' : `Crear (${planGenerar?.resumen.validos ?? 0})`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: asignación por rango / por fila completa */}
      {filaAsignando && (
        <div style={{ position:'fixed', inset:0, background:'rgba(0,0,0,.6)', display:'flex', alignItems:'center', justifyContent:'center', zIndex:1000 }} onClick={() => setFilaAsignando(null)}>
          <div style={{ background:'#111827', border:'1px solid #1e2d42', borderRadius:12, padding:20, width:460, maxWidth:'90vw', maxHeight:'85vh', overflowY:'auto' }} onClick={e => e.stopPropagation()}>
            <div style={{ fontFamily:'Syne,sans-serif', fontSize:15, fontWeight:700, marginBottom:4 }}>
              {modoFilaCompleta ? 'Asignar todos los turnos visibles de esta posición' : 'Asignar por rango'}
            </div>
            <div style={{ fontSize:12, color:'#64748b', marginBottom:12 }}>{filaAsignando.puesto_nombre} · {filaAsignando.hora_inicio}–{filaAsignando.hora_fin}</div>

            <label style={{ fontSize:11, color:'#64748b' }}>Vigilador</label>
            <select
              style={{ width:'100%', background:'#0f172a', border:'1px solid #1e2d42', borderRadius:8, color:'#e2e8f0', padding:'8px 10px', fontSize:13, marginTop:4, marginBottom:10 }}
              value={rangoGuardia}
              onChange={e => {
                const nuevo = e.target.value
                setRangoGuardia(nuevo)
                // Al cambiar de vigilador cambia qué días se pueden asignar:
                // en "Fila completa" se rehace la selección, y en cualquier
                // caso se descartan los que ya no correspondan.
                const puede = (f: string) => estadoDiaAsignacion(filaAsignando, nuevo)(f).habilitado
                setRangoDias(modoFilaCompleta
                  ? new Set(fechasDeAtajo(mesMensual, 'todos', puede))
                  : new Set([...rangoDias].filter(puede)))
              }}
            >
              <option value="">Seleccionar…</option>
              {vigiladoresActivos.map(v => (
                <option key={v.id} value={v.id}>{v.nombre}{v.id === sugeridoPorPuesto.get(filaAsignando.puesto_id) ? ' (sugerido)' : ''}</option>
              ))}
            </select>

            {rangoGuardia ? (
              <>
                <label style={{ fontSize:11, color:'#64748b', display:'block', marginBottom:6 }}>Días a asignar</label>
                <SelectorDiasMes
                  mes={mesMensual}
                  seleccionadas={rangoDias}
                  onCambio={setRangoDias}
                  estadoDia={estadoDiaAsignacion(filaAsignando, rangoGuardia)}
                />
              </>
            ) : (
              <div style={{ fontSize:12, color:'#64748b', background:'#0b1220', border:'1px solid #1e2d42', borderRadius:8, padding:'12px 14px', marginBottom:8 }}>
                Elegí el vigilador para ver qué días se le pueden asignar.
              </div>
            )}

            {planRango && (
              <div style={{ background:'#0b1220', border:'1px solid #1e2d42', borderRadius:8, padding:10, marginBottom:10, fontSize:12 }}>
                <div style={{ color:'#e2e8f0', marginBottom:4 }}>
                  <strong>{planRango.resumen.validos}</strong> válido(s) de <strong>{planRango.resumen.total}</strong> turno(s) del rango.
                </div>
                <div style={{ color:'#64748b' }}>Ya asignados a este vigilador: {planRango.resumen.ya_asignados} · Conflictos detectados: {planRango.resumen.conflictos} · Omitidos: {planRango.resumen.omitidos}</div>
                {planRango.filas.filter(f => f.estado === 'omitido').length > 0 && (
                  <div style={{ marginTop:6, color:'#94a3b8', maxHeight:100, overflowY:'auto' }}>
                    {planRango.filas.filter(f => f.estado === 'omitido').slice(0, 8).map(f => (
                      <div key={f.turno_id}>· {f.fecha}: {f.motivo ? ETIQUETA_MOTIVO_OMISION[f.motivo as keyof typeof ETIQUETA_MOTIVO_OMISION] ?? f.motivo : ''}</div>
                    ))}
                  </div>
                )}
              </div>
            )}
            {resultadoRango && <div style={{ fontSize:12, marginBottom:8, color: resultadoRango.startsWith('✅') ? '#10b981' : '#ef4444' }}>{resultadoRango}</div>}
            <div style={{ display:'flex', gap:8, justifyContent:'flex-end' }}>
              <button type="button" style={{ ...S.btn, ...S.btnSecondary, padding:'6px 14px', fontSize:12 }} onClick={() => setFilaAsignando(null)}>Cerrar</button>
              <button
                type="button"
                style={{ ...S.btn, ...S.btnPrimary, padding:'6px 14px', fontSize:12, opacity: !planRango || planRango.resumen.validos === 0 || asignandoRango ? 0.5 : 1 }}
                disabled={!planRango || planRango.resumen.validos === 0 || asignandoRango}
                onClick={confirmarRango}
              >
                {asignandoRango ? 'Asignando…' : `Confirmar (${planRango?.resumen.validos ?? 0})`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── G. Legado: JWM y novedades (plegado, al final) ──
          Sin importaciones JWM desde el 01/07 ni novedades desde el 13/05.
          Se conserva para consulta; no compite con lo operativo. */}
      <Plegable
        titulo="Legado: JWM y novedades"
        resumen="Historial importado y novedades antiguas"
        abierto={legadoAbierto}
        onToggle={() => setLegadoAbierto(v => !v)}
      >
        {/* Integraciones — Rondas y Cámaras */}
        {JWM_RONDAS_URL[objetivo.nombre] && (
          <div style={card}>
            <div style={secTitle}>Integraciones</div>
            <div style={{ display:'flex', gap:10, flexWrap:'wrap' }}>
              <a
                href={JWM_RONDAS_URL[objetivo.nombre]}
                target="_blank"
                rel="noopener noreferrer"
                style={{ ...S.btn, ...S.btnSecondary, fontSize:13, textDecoration:'none', display:'inline-flex', alignItems:'center', gap:6 }}
              >
                🔄 Rondas JWM
              </a>
              {esAdmin && (
                <button
                  style={{ ...S.btn, ...S.btnSecondary, fontSize:13 }}
                  onClick={() => { setShowModal(true); setModalStep('form') }}
                >
                  📥 Recopilar datos de rondas
                </button>
              )}
              <button style={{ ...S.btn, ...S.btnSecondary, fontSize:13, opacity:0.45, cursor:'not-allowed' }} disabled>
                📷 Cámaras <span style={{ fontSize:10, color:'#475569' }}>(próximamente)</span>
              </button>
            </div>
          </div>
        )}

        {/* Historial legado de checkpoints JWM */}
        {JWM_RONDAS_URL[objetivo.nombre] && (
          <div id="sec-historial" style={card}>
            <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', flexWrap:'wrap', gap:10, marginBottom:12 }}>
              <div style={secTitle}>Historial JWM</div>
              <div className={styles.historyControls} style={{ display:'flex', gap:8, alignItems:'center', flexWrap:'wrap' }}>
                <input className={styles.dateInput} type="date" value={histDesde} onChange={e => setHistDesde(e.target.value)}
                  style={{ background:'#0f172a', border:'1px solid #334155', borderRadius:6, padding:'5px 8px', color:'#e2e8f0', fontSize:12 }} />
                <span style={{ color:'#475569', fontSize:12 }}>→</span>
                <input className={styles.dateInput} type="date" value={histHasta} onChange={e => setHistHasta(e.target.value)}
                  style={{ background:'#0f172a', border:'1px solid #334155', borderRadius:6, padding:'5px 8px', color:'#e2e8f0', fontSize:12 }} />
                <button
                  style={{ ...S.btn, ...S.btnSecondary, fontSize:12, padding:'5px 10px' }}
                  onClick={() => cargarHistorial(histDesde, histHasta)}
                >
                  Buscar
                </button>
              </div>
            </div>

            {histLoading ? (
              <div style={{ color:'#475569', fontSize:13 }}>Cargando…</div>
            ) : historial.length === 0 ? (
              <div style={{ color:'#475569', fontSize:13 }}>Sin controles importados para el período seleccionado.</div>
            ) : (
              <div>
                <div style={{ fontSize:11, color:'#64748b', marginBottom:8 }}>{historial.length} controles</div>
                <div style={{ overflowX:'auto' }}>
                  <table style={{ width:'100%', borderCollapse:'collapse', fontSize:12 }}>
                    <thead>
                      <tr style={{ borderBottom:'1px solid #1e2d42' }}>
                        {['Fecha y hora','Checkpoint','Dispositivo','Estado','Observación'].map(h => (
                          <th key={h} style={{ padding:'6px 10px', textAlign:'left', color:'#64748b', fontWeight:600, fontSize:11, textTransform:'uppercase', letterSpacing:0.5, whiteSpace:'nowrap' }}>{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {historial.map((r: any) => (
                        <tr key={r.id} style={{ borderBottom:'1px solid #0f172a' }}>
                          <td style={{ padding:'7px 10px', color:'#93c5fd', whiteSpace:'nowrap', fontFamily:'Syne,sans-serif', fontWeight:600 }}>
                            {formatFechaHora(r.fecha_hora)}
                          </td>
                          <td style={{ padding:'7px 10px', color:'#e2e8f0' }}>{r.checkpoint || '—'}</td>
                          <td style={{ padding:'7px 10px', color:'#94a3b8', whiteSpace:'nowrap' }}>{r.dispositivo_id || '—'}</td>
                          <td style={{ padding:'7px 10px' }}>
                            <span style={{ background:'#052e1688', color:'#4ade80', border:'1px solid #166534', borderRadius:4, padding:'2px 7px', fontSize:11 }}>
                              {r.estado || 'ok'}
                            </span>
                          </td>
                          <td style={{ padding:'7px 10px', color:'#64748b', fontSize:11 }}>
                            {r.raw_data?.observacion || '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}

        <SeccionNovedades
          objetivoId={objetivoId}
          onVerTodas={onNavigate ? () => ejecutarConConfirmacionRondas(() => onNavigate('novedades', { tipo:'objetivo', objetivoId })) : undefined}
        />
      </Plegable>

      {/* Modal importación de rondas JWM */}
      {showModal && (
        <div style={{ position:'fixed', inset:0, background:'rgba(0,0,0,0.7)', zIndex:1000, display:'flex', alignItems:'center', justifyContent:'center', padding:16 }}>
          <div style={{ background:'#111827', border:'1px solid #1e2d42', borderRadius:14, padding:24, width:'100%', maxWidth:420 }}>
            <div style={{ fontFamily:'Syne,sans-serif', fontWeight:800, fontSize:16, color:'#f8fafc', marginBottom:16 }}>
              Importar historial de rondas JWM
            </div>

            {modalStep === 'form' && (
              <>
                <div className={styles.modalDates} style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:10, marginBottom:14 }}>
                  <div>
                    <div style={{ fontSize:11, color:'#64748b', marginBottom:4 }}>Desde</div>
                    <input type="date" value={fechaDesde} onChange={e => setFechaDesde(e.target.value)}
                      style={{ width:'100%', background:'#0f172a', border:'1px solid #334155', borderRadius:6, padding:'7px 10px', color:'#e2e8f0', fontSize:13 }} />
                  </div>
                  <div>
                    <div style={{ fontSize:11, color:'#64748b', marginBottom:4 }}>Hasta</div>
                    <input type="date" value={fechaHasta} onChange={e => setFechaHasta(e.target.value)}
                      style={{ width:'100%', background:'#0f172a', border:'1px solid #334155', borderRadius:6, padding:'7px 10px', color:'#e2e8f0', fontSize:13 }} />
                  </div>
                </div>
                <div style={{ marginBottom:6 }}>
                  <div style={{ fontSize:11, color:'#64748b', marginBottom:4 }}>Token JWM</div>
                  <input type="password" value={jwmToken} onChange={e => setJwmToken(e.target.value)}
                    placeholder="eyJ0eXAiOiJKV1Qi..."
                    style={{ width:'100%', background:'#0f172a', border:'1px solid #334155', borderRadius:6, padding:'7px 10px', color:'#e2e8f0', fontSize:13 }} />
                </div>
                <div style={{ fontSize:11, color:'#475569', marginBottom:16, lineHeight:1.6 }}>
                  Obtené el token en JWM: F12 → Application → Local Storage → <strong style={{color:'#64748b'}}>token</strong>.
                </div>
                <div style={{ display:'flex', gap:8, justifyContent:'flex-end' }}>
                  <button style={{ ...S.btn, ...S.btnSecondary, fontSize:13 }} onClick={cerrarModal}>Cancelar</button>
                  <button style={{ ...S.btn, ...S.btnPrimary, fontSize:13 }} onClick={importarRondas} disabled={!jwmToken}>
                    Importar
                  </button>
                </div>
              </>
            )}

            {modalStep === 'loading' && (
              <div style={{ textAlign:'center', padding:'24px 0', color:'#94a3b8', fontSize:14 }}>
                ⏳ Importando rondas desde JWM…
              </div>
            )}

            {modalStep === 'done' && (
              <>
                <div style={{ background:'#052e16', border:'1px solid #166534', borderRadius:8, padding:14, marginBottom:16, textAlign:'center' }}>
                  <div style={{ fontSize:22, marginBottom:4 }}>✅</div>
                  <div style={{ fontFamily:'Syne,sans-serif', fontWeight:700, fontSize:15, color:'#4ade80' }}>
                    {modalCount} {modalCount === 1 ? 'control nuevo importado' : 'controles nuevos importados'}
                  </div>
                  <div style={{ fontSize:12, color:'#64748b', marginTop:4 }}>Del {fechaDesde} al {fechaHasta}</div>
                </div>
                <div style={{ display:'flex', justifyContent:'flex-end' }}>
                  <button style={{ ...S.btn, ...S.btnPrimary, fontSize:13 }} onClick={cerrarModal}>Cerrar</button>
                </div>
              </>
            )}

            {modalStep === 'error' && (
              <>
                <div style={{ background:'#1c1917', border:'1px solid #44403c', borderRadius:8, padding:12, marginBottom:16, fontSize:13, color:'#f87171' }}>
                  {modalMsg || 'Error al importar datos.'}
                </div>
                <div style={{ display:'flex', gap:8, justifyContent:'flex-end' }}>
                  <button style={{ ...S.btn, ...S.btnSecondary, fontSize:13 }} onClick={() => setModalStep('form')}>Reintentar</button>
                  <button style={{ ...S.btn, ...S.btnSecondary, fontSize:13 }} onClick={cerrarModal}>Cerrar</button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

export default CentroOperativoObjetivo

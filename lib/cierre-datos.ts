// Cierre Operativo Diario — de las fuentes reales a los items del agregador.
//
// NO detecta nada por su cuenta ni define pendientes nuevos. Traduce lo que ya
// producen las fuentes existentes al tipo ItemCierre, y el que decide qué
// cuenta y cómo se separa hoy del arrastre es lib/cierre-operativo.
//
// Fuentes, todas preexistentes:
//   Planillas   cargarFilasBandeja + requiereRevision   (Revisión de planillas)
//   Rondas      ronda_alertas estado = 'pendiente'
//   Salidas     salidas_anticipadas estado = 'detectada' (Salidas anticipadas)
//   Fotos IA    evidencia_analisis observadas sin decisión humana
//   Operación   detectarAlertasOperativas               (Revisión Operativa)

import { supabase } from '@/lib/supabase'
import { inicioDiaArgentinaISO, mesAnterior, sumarDias } from '@/lib/periodo-argentina'
import { cargarFilasBandeja, limitesDelMesDesempeno } from '@/lib/bandeja-datos'
import { requiereRevision } from '@/lib/bandeja-planillas'
import type { FilaBandejaMensual } from '@/lib/bandeja-planillas'
import {
  ESTADOS_SIN_OBLIGACION, alertaEstaIntervenida, claveOcurrenciaAlerta, detectarAlertasOperativas,
} from '@/lib/revision-operativa'
import type {
  AlertaOperativaDetectada, IntervencionOperativaBase, RegistroDetectorOperativo,
  TipoAlertaOperativa, TurnoDetectorOperativo,
} from '@/lib/revision-operativa'
import type { ItemCierre } from '@/lib/cierre-operativo'

/** Los tres tipos de evidencia que se revisan. Ni más ni menos. */
export const TIPOS_EVIDENCIA_IA = ['punto_control', 'uniforme', 'libro_guardia'] as const
export type TipoEvidenciaIA = typeof TIPOS_EVIDENCIA_IA[number]

export const ETIQUETA_EVIDENCIA_IA: Record<TipoEvidenciaIA, string> = {
  punto_control: 'foto de ronda',
  uniforme:      'foto de uniforme',
  libro_guardia: 'foto del libro de guardia',
}

// ── Planillas ────────────────────────────────────────────────────────────────

/**
 * Una planilla es pendiente del supervisor cuando `requiereRevision` lo dice.
 * Esa función ya sabe que una confirmación de supervisor aceptada por el
 * vigilador NO pide otra revisión, y que una derivación correcta a
 * Administración sigue el circuito administrativo.
 */
export function itemsDePlanillas(filas: FilaBandejaMensual[]): ItemCierre[] {
  return filas.filter(requiereRevision).map(f => ({
    id: `planilla:${f.turnoId}:${f.empleadoId}`,
    categoria: 'planillas' as const,
    fecha: f.fecha.slice(0, 10),
    hora: f.horaInicioProg || '00:00',
    objetivoId: f.objetivoId,
    zonaId: null,
    etiqueta: `${f.vigilador} · ${f.objetivo} · ${f.horario}`,
    // Derivada a Administración: sigue abierta para ellos, no para el supervisor.
    resueltoPorSupervisor: f.derivado,
  }))
}

// ── Rondas ───────────────────────────────────────────────────────────────────

export interface AlertaRondaCierre {
  id: string
  objetivo_id: string
  objetivo_nombre?: string | null
  ronda_nombre?: string | null
  guardia_nombre?: string | null
  tipo: string
  estado: string
  ventana_inicio: string
  comentario?: string | null
}

/** Una alerta saneada administrativamente no vuelve a pedir intervención. */
export function esSaneada(comentario?: string | null): boolean {
  return String(comentario || '').startsWith('Saneamiento administrativo')
}

export function itemsDeRondas(alertas: AlertaRondaCierre[], tz = 'America/Argentina/Buenos_Aires'): ItemCierre[] {
  return alertas
    .filter(a => !esSaneada(a.comentario))
    .map(a => {
      const { fecha, hora } = partirInstante(a.ventana_inicio, tz)
      return {
        id: `ronda:${a.id}`,
        categoria: 'rondas' as const,
        fecha,
        hora,
        objetivoId: a.objetivo_id,
        zonaId: null,
        etiqueta: [a.objetivo_nombre, a.ronda_nombre, a.guardia_nombre]
          .filter(Boolean).join(' · ') || 'Ronda',
        resueltoPorSupervisor: a.estado === 'resuelta',
      }
    })
}

// ── Fotos IA ─────────────────────────────────────────────────────────────────

export interface EvidenciaIACierre {
  id: string
  analisis_tipo: string
  objetivo_id: string
  objetivo_nombre?: string | null
  guardia_nombre?: string | null
  revision_estado: string
  clasificacion_efectiva?: string | null
  evidencia_created_at: string
  motivos?: string[] | null
  resumen?: string | null
}

/**
 * Sólo lo que la IA marcó Y todavía no tiene decisión humana.
 *
 * La observación cruda NO es una falta de nadie: es una propuesta que espera
 * que una persona la confirme o la descarte. Por eso entra al cierre como
 * trabajo del supervisor, no como incidencia del vigilador.
 */
export function itemsDeFotosIA(evidencias: EvidenciaIACierre[], tz = 'America/Argentina/Buenos_Aires'): ItemCierre[] {
  return evidencias
    .filter(e => (TIPOS_EVIDENCIA_IA as readonly string[]).indexOf(e.analisis_tipo) >= 0)
    .filter(e => e.clasificacion_efectiva === 'REVISAR')
    .map(e => {
      const { fecha, hora } = partirInstante(e.evidencia_created_at, tz)
      const tipo = ETIQUETA_EVIDENCIA_IA[e.analisis_tipo as TipoEvidenciaIA] ?? 'evidencia'
      return {
        id: `ia:${e.id}`,
        categoria: 'fotos_ia' as const,
        fecha,
        hora,
        objetivoId: e.objetivo_id,
        zonaId: null,
        etiqueta: [tipo, e.objetivo_nombre, e.guardia_nombre].filter(Boolean).join(' · '),
        // Confirmar o descartar: cualquiera de las dos la saca del pendiente.
        resueltoPorSupervisor: e.revision_estado !== 'PENDIENTE',
      }
    })
}

// ── Salidas anticipadas ──────────────────────────────────────────────────────

export interface SalidaAnticipadaCierre {
  id: string
  turno_id: string
  objetivo_id: string | null
  objetivo_nombre?: string | null
  guardia_nombre?: string | null
  /** Fecha del turno (YYYY-MM-DD). */
  fecha: string
  /** Instante local de la salida, sin zona ('YYYY-MM-DDTHH:MM:SS' o con espacio). */
  salida_registrada: string
  segundos_antes: number
  estado: string
  /** Estado del turno: uno sin obligación no deja nada para resolver. */
  turno_estado?: string | null
}

/** Mismo corte que "Pendientes de 1 min o más" del panel de Salidas anticipadas. */
export const SEGUNDOS_MINIMOS_SALIDA_CIERRE = 60

/**
 * Desde qué día se arrastran las salidas sin resolver: el 1° del mes ANTERIOR.
 * Las demás fuentes arrastran sólo el mes en curso, pero una salida de fin de
 * mes se resuelve casi siempre en los primeros días del siguiente: con el corte
 * mensual, el 1° de cada mes desaparecían todas las pendientes. Quien muestre
 * responsables tiene que cargar las guardias de supervisores desde esta fecha.
 */
export function inicioArrastreCierre(mes: string): string {
  return `${mesAnterior(mes)}-01`
}

function textoMinutosAntes(segundos: number): string {
  const min = Math.floor(segundos / 60)
  if (min < 60) return `${min} min antes`
  const h = Math.floor(min / 60), m = min % 60
  return m ? `${h} h ${m} min antes` : `${h} h antes`
}

/**
 * Salidas registradas antes del fin programado, todavía sin decisión.
 *
 * La detección es de la base (trigger) y no tiene efecto en la nota mientras
 * esté 'detectada'. Entra al cierre como trabajo del supervisor de la zona:
 * autorizar, confirmar injustificada o descartar se hace desde el mismo
 * cierre (con el formulario de Salidas anticipadas), y cualquiera de esas
 * decisiones la saca del pendiente.
 */
export function itemsDeSalidasAnticipadas(salidas: SalidaAnticipadaCierre[]): ItemCierre[] {
  return salidas
    .filter(s => s.segundos_antes >= SEGUNDOS_MINIMOS_SALIDA_CIERRE)
    .filter(s => !ESTADOS_SIN_OBLIGACION.has(String(s.turno_estado ?? '')))
    .filter(s => s.estado !== 'sin_efecto')
    .map(s => {
      const hora = String(s.salida_registrada || '').replace(' ', 'T').slice(11, 16) || '00:00'
      return {
        id: `salida:${s.id}`,
        categoria: 'salidas' as const,
        fecha: String(s.fecha).slice(0, 10),
        hora,
        objetivoId: s.objetivo_id,
        zonaId: null,
        etiqueta: [s.guardia_nombre, s.objetivo_nombre, `salió ${hora} · ${textoMinutosAntes(s.segundos_antes)}`]
          .filter(Boolean).join(' · '),
        resueltoPorSupervisor: s.estado !== 'detectada',
      }
    })
}

/** El id de la salida anticipada detrás de un item del cierre; null si no es una salida. */
export function salidaIdDeItem(itemId: string): string | null {
  return itemId.startsWith('salida:') ? itemId.slice('salida:'.length) || null : null
}

// ── Operación / turnos ───────────────────────────────────────────────────────
//
// Las alertas operativas —descubierto, sin fichar, tardanza, fuera de radio,
// salida pendiente— las detecta lib/revision-operativa. Acá NO se redetecta
// nada: se le pasan los turnos y registros del día que se está cerrando y se
// traduce lo que devuelve.
//
// Por qué sólo el día operativo y no el mes entero: el detector responde "esto
// está pasando ahora". Corrido sobre un mes, un puesto que quedó descubierto el
// 3 seguiría gritando el 25, y el arrastre se llenaría de ruido que ya no se
// puede atender. Lo del pasado que sí queda por decidir llega por Planillas,
// que es el circuito que corresponde para revisar un turno cerrado.

export interface AlertaOperativaCierre {
  clave: string
  tipo: string
  turno_id: string
  objetivo_id: string
  etiqueta: string
  fecha: string
  hora: string
  resuelta: boolean
}

export const ETIQUETA_ALERTA_OPERATIVA: Record<string, string> = {
  descubierto:      'Puesto sin cobertura',
  sin_fichar:       'Sin fichar',
  tardanza:         'Tardanza',
  fuera_radio:      'Fichaje fuera de radio',
  salida_pendiente: 'Salida pendiente',
}

export function itemsDeOperacion(alertas: AlertaOperativaCierre[]): ItemCierre[] {
  return alertas.map(a => ({
    id: `operacion:${a.clave}`,
    categoria: 'operacion' as const,
    fecha: a.fecha.slice(0, 10),
    hora: a.hora,
    objetivoId: a.objetivo_id,
    zonaId: null,
    etiqueta: a.etiqueta,
    resueltoPorSupervisor: a.resuelta,
  }))
}

export interface ContextoOperativo {
  turnos: TurnoDetectorOperativo[]
  registros: RegistroDetectorOperativo[]
  intervenciones: IntervencionOperativaBase[]
  objetivos: Array<{ id: string; nombre?: string | null; estado?: string | null }>
  nombrePorGuardia?: Record<string, string>
  ahora?: Date
}

/**
 * Traduce lo que detectó `detectarAlertasOperativas` a items del cierre.
 *
 * `resueltoPorSupervisor` sale de `alertaEstaIntervenida`, la misma función que
 * usa Revisión Operativa para decidir si una alerta sigue abierta. Si las dos
 * pantallas no coincidieran, el supervisor cerraría una alerta en una y la
 * vería viva en la otra.
 */
export function alertasOperativasParaCierre(ctx: ContextoOperativo): AlertaOperativaCierre[] {
  const detectadas: AlertaOperativaDetectada[] = detectarAlertasOperativas({
    turnos:    ctx.turnos,
    registros: ctx.registros,
    objetivos: ctx.objetivos,
    ...(ctx.ahora ? { ahora: ctx.ahora } : {}),
  })

  const turnoPorId = new Map(ctx.turnos.map(t => [t.id, t]))
  const nombreObjetivo = new Map(ctx.objetivos.map(o => [o.id, o.nombre || '']))

  return detectadas.map(a => {
    const turno = turnoPorId.get(a.turno_id)
    const guardia = a.guardia_id ? ctx.nombrePorGuardia?.[a.guardia_id] : null
    return {
      clave: claveOcurrenciaAlerta(a.turno_id, a.tipo_alerta, a.registro_asistencia_id),
      tipo: a.tipo_alerta,
      turno_id: a.turno_id,
      objetivo_id: a.objetivo_id,
      etiqueta: [
        ETIQUETA_ALERTA_OPERATIVA[a.tipo_alerta] || a.tipo_alerta,
        nombreObjetivo.get(a.objetivo_id) || null,
        guardia,
      ].filter(Boolean).join(' · '),
      // La fecha del TURNO, no la del reloj: un nocturno que arrancó ayer sigue
      // siendo del día de ayer, igual que en Planillas.
      fecha: String(turno?.fecha || '').slice(0, 10),
      hora: String(turno?.hora_inicio || '00:00').slice(0, 5),
      resuelta: alertaEstaIntervenida(
        ctx.intervenciones, a.turno_id,
        a.tipo_alerta as TipoAlertaOperativa, a.registro_asistencia_id,
      ),
    }
  })
}

// ── Utilidades ───────────────────────────────────────────────────────────────

/**
 * Parte un instante ISO en fecha y hora LOCALES.
 *
 * Importa: una alerta de las 23:40 de Buenos Aires es del día que termina, no
 * del siguiente. Usar UTC movería medio turno nocturno al día equivocado y el
 * arrastre diría cosas falsas.
 */
export function partirInstante(iso: string, tz = 'America/Argentina/Buenos_Aires'): { fecha: string; hora: string } {
  try {
    const d = new Date(iso)
    if (Number.isNaN(d.getTime())) return { fecha: String(iso).slice(0, 10), hora: '00:00' }
    const partes = new Intl.DateTimeFormat('sv-SE', {
      timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hour12: false,
    }).format(d)
    // 'sv-SE' formatea como "2026-08-25 23:40"
    const [fecha, hora] = partes.split(' ')
    return { fecha, hora: (hora || '00:00').slice(0, 5) }
  } catch {
    return { fecha: String(iso).slice(0, 10), hora: '00:00' }
  }
}

/** Fecha operativa local en YYYY-MM-DD. */
export function fechaOperativaHoy(ahora = new Date(), tz = 'America/Argentina/Buenos_Aires'): string {
  return partirInstante(ahora.toISOString(), tz).fecha
}

/** Corre la fecha n días. Trabaja al mediodía UTC para no rozar ningún cambio de hora. */
function correrDias(fecha: string, dias: number): string {
  const d = new Date(fecha + 'T12:00:00Z')
  d.setUTCDate(d.getUTCDate() + dias)
  return d.toISOString().slice(0, 10)
}

/** El día anterior, para arrastrar los nocturnos que cruzan medianoche. */
export function diaAnterior(fecha: string): string {
  return correrDias(fecha, -1)
}

/**
 * El rango que hay que pasarle a cerrarAlertasPendientes para cerrar UN día.
 *
 * El `p_hasta` de la RPC es EXCLUSIVO: su comentario dice "vencidas ANTES de
 * esta fecha" y compara contra la medianoche que ABRE el día. Para cerrar el 25
 * hay que pedir hasta el 26.
 *
 * Existe como función y no como una cuenta suelta en la pantalla porque pasar
 * el mismo día en los dos extremos deja un rango vacío y la RPC responde cero
 * sin ningún error: la vista previa decía "no hay nada que cerrar" con nueve
 * rondas listadas arriba.
 */
export function rangoCierreDelDia(fecha: string): { desde: string; hasta: string } {
  return { desde: fecha, hasta: correrDias(fecha, 1) }
}

/**
 * Le pone zona a cada item a partir de su objetivo.
 *
 * Sin zona no hay responsable: `resolverResponsablesOperativos` devuelve
 * `sin_zona` y el item no se le atribuye a nadie. Es la única vía; el rol del
 * usuario no entra en esta decisión.
 */
export function estamparZonas(
  items: ItemCierre[],
  objetivos: Array<{ id: string; zona_id?: string | null; nombre?: string | null }>,
): ItemCierre[] {
  const zonaPorObjetivo = new Map(objetivos.map(o => [o.id, o.zona_id ?? null]))
  return items.map(i => ({
    ...i,
    zonaId: i.zonaId ?? (i.objetivoId ? zonaPorObjetivo.get(i.objetivoId) ?? null : null),
  }))
}

// ── Carga ────────────────────────────────────────────────────────────────────

export interface CargaCierreParams {
  /** Mes a cargar, 'YYYY-MM'. El arrastre sale del mismo período. */
  mes: string
  /** Día que se está cerrando, 'YYYY-MM-DD'. */
  fechaOperativa: string
  esAdmin: boolean
  usuarioId: string | null
  /** Cliente de Supabase. Ver CargaFilasParams.client. */
  client?: any
}

export interface CargaCierreResultado {
  items: ItemCierre[]
  /** Objetivos vigentes, para zona y nombre. */
  objetivos: Array<{ id: string; nombre: string | null; zona_id: string | null }>
  error: string | null
}

/** El primer error de las consultas, con la tabla adelante para poder ubicarlo. */
function primerError(pares: Array<[string, any]>): string | null {
  for (const [tabla, r] of pares) {
    if (r && r.error) return `${tabla}: ${r.error.message}`
  }
  return null
}

export async function cargarItemsCierre(p: CargaCierreParams): Promise<CargaCierreResultado> {
  const { desde, hasta } = limitesDelMesDesempeno(p.mes)
  const diaDesde = diaAnterior(p.fechaOperativa)
  // Ventana de instantes en hora argentina: del 00:00 ART de `desde` al 00:00
  // ART del día siguiente a `hasta`. Sin zona, PostgREST la leía como UTC.
  const ventana = { desde: inicioDiaArgentinaISO(desde), hasta: inicioDiaArgentinaISO(sumarDias(hasta, 1)) }
  const db = p.client ?? supabase

  // Sin embeds de PostgREST en ronda_alertas ni evidencia_analisis.
  //
  // Las dos tienen DOS claves foráneas a `usuarios` —el vigilador y quien
  // resolvió/revisó—, así que pedir `usuarios(...)` sin decir cuál es ambiguo:
  // PostgREST responde 300 Multiple Choices y `data` vuelve null. La pantalla
  // mostraba cero rondas y cero fotos sin ningún error a la vista.
  //
  // Se podría desambiguar con el nombre del constraint, pero eso ata la
  // consulta a un nombre de índice. Los nombres salen de los catálogos que esta
  // función ya trae igual: una consulta menos y nada que se rompa si mañana
  // aparece otra FK. Lo mismo con el nombre de la ronda, que se resuelve contra
  // rondas_base por id.
  const [
    bandeja, objetivosR, rondasBaseR, rondasR, iaR,
    turnosR, registrosR, intervencionesR, usuariosR, salidasR,
  ] = await Promise.all([
    cargarFilasBandeja({ mes: p.mes, esAdmin: p.esAdmin, usuarioId: p.usuarioId, client: db }),
    db.from('objetivos').select('id, nombre, zona_id, estado, es_prueba'),
    db.from('rondas_base').select('id, nombre'),
    db
      .from('ronda_alertas')
      .select('id, objetivo_id, ronda_base_id, guardia_id, tipo, estado, ventana_inicio, comentario')
      .gte('ventana_inicio', ventana.desde)
      .lt('ventana_inicio', ventana.hasta)
      .eq('estado', 'pendiente'),
    db
      .from('evidencia_analisis')
      .select('id, analisis_tipo, objetivo_id, guardia_id, revision_estado, clasificacion_efectiva, evidencia_created_at, motivos, resumen')
      .gte('evidencia_created_at', ventana.desde)
      .lt('evidencia_created_at', ventana.hasta)
      .eq('revision_estado', 'PENDIENTE')
      .eq('clasificacion_efectiva', 'REVISAR'),
    db
      .from('turnos')
      .select('id, objetivo_id, puesto_id, guardia_id, fecha, hora_inicio, hora_fin, estado')
      .gte('fecha', diaDesde).lte('fecha', p.fechaOperativa),
    db
      .from('registros_asistencia')
      .select('id, turno_id, guardia_id, tipo_registro, hora_entrada_real, hora_entrada_final, hora_salida_real, hora_salida_final, alerta_entrada, gps_ingreso_estado, turno:turnos!inner(fecha)')
      .gte('turno.fecha', diaDesde).lte('turno.fecha', p.fechaOperativa),
    db
      .from('supervisor_intervenciones')
      .select('id, turno_id, tipo_alerta, accion, registro_asistencia_id, created_at, secuencia_evento, turno:turnos!inner(fecha)')
      .gte('turno.fecha', diaDesde).lte('turno.fecha', p.fechaOperativa),
    db.from('usuarios').select('id, nombre, apellido'),
    // El alcance por zona lo aplica la RLS de salidas_anticipadas. Un solo FK a
    // turnos, así que el embed no es ambiguo.
    db
      .from('salidas_anticipadas')
      .select('id, turno_id, empleado_id, objetivo_id, fecha, salida_registrada, segundos_antes, estado, turno:turnos!inner(estado)')
      .gte('fecha', inicioArrastreCierre(p.mes)).lte('fecha', hasta)
      .eq('estado', 'detectada')
      .gte('segundos_antes', SEGUNDOS_MINIMOS_SALIDA_CIERRE),
  ])

  // Cualquier fuente que falle corta acá. Antes sólo se miraba la bandeja, y
  // una consulta caída se veía igual que un día sin pendientes: cero. En una
  // pantalla cuyo objetivo es llegar a cero, ese cero es el peor error posible.
  const fallo = bandeja.error
    || primerError([
      ['objetivos', objetivosR], ['rondas_base', rondasBaseR], ['ronda_alertas', rondasR],
      ['evidencia_analisis', iaR], ['turnos', turnosR], ['registros_asistencia', registrosR],
      ['supervisor_intervenciones', intervencionesR], ['usuarios', usuariosR],
      ['salidas_anticipadas', salidasR],
    ])
  if (fallo) return { items: [], objetivos: [], error: fallo }

  // Los objetivos de prueba nunca entran al cierre: Casa Juan no es trabajo de
  // nadie. Planillas ya los excluye por su cuenta; acá se excluyen las otras
  // tres fuentes.
  const objetivosReales = ((objetivosR.data ?? []) as any[]).filter(o => !o.es_prueba)
  const idsReales = new Set(objetivosReales.map(o => o.id))
  const nombreObjetivo = new Map<string, string>(objetivosReales.map(o => [o.id, o.nombre]))

  const nombrePorGuardia: Record<string, string> = {}
  for (const u of ((usuariosR.data ?? []) as any[])) {
    nombrePorGuardia[u.id] = `${u.apellido}, ${u.nombre}`
  }
  const nombreRonda = new Map<string, string>(
    ((rondasBaseR.data ?? []) as any[]).map(r => [r.id, r.nombre]),
  )

  const alertas: AlertaRondaCierre[] = ((rondasR.data ?? []) as any[])
    .filter(a => idsReales.has(a.objetivo_id))
    .map(a => ({
      id: a.id,
      objetivo_id: a.objetivo_id,
      objetivo_nombre: nombreObjetivo.get(a.objetivo_id) ?? null,
      ronda_nombre: a.ronda_base_id ? nombreRonda.get(a.ronda_base_id) ?? null : null,
      guardia_nombre: a.guardia_id ? nombrePorGuardia[a.guardia_id] ?? null : null,
      tipo: a.tipo,
      estado: a.estado,
      ventana_inicio: a.ventana_inicio,
      comentario: a.comentario,
    }))

  const evidencias: EvidenciaIACierre[] = ((iaR.data ?? []) as any[])
    .filter(e => idsReales.has(e.objetivo_id))
    .map(e => ({
      id: e.id,
      analisis_tipo: e.analisis_tipo,
      objetivo_id: e.objetivo_id,
      objetivo_nombre: nombreObjetivo.get(e.objetivo_id) ?? null,
      guardia_nombre: e.guardia_id ? nombrePorGuardia[e.guardia_id] ?? null : null,
      revision_estado: e.revision_estado,
      clasificacion_efectiva: e.clasificacion_efectiva,
      evidencia_created_at: e.evidencia_created_at,
      motivos: e.motivos,
      resumen: e.resumen,
    }))

  const operativas = alertasOperativasParaCierre({
    turnos:         ((turnosR.data ?? []) as any[]).filter(t => idsReales.has(t.objetivo_id)),
    registros:      ((registrosR.data ?? []) as any[]),
    intervenciones: ((intervencionesR.data ?? []) as any[]),
    objetivos:      objetivosReales,
    nombrePorGuardia,
  })

  const salidas: SalidaAnticipadaCierre[] = ((salidasR.data ?? []) as any[])
    .filter(s => s.objetivo_id && idsReales.has(s.objetivo_id))
    .map(s => ({
      id: s.id,
      turno_id: s.turno_id,
      objetivo_id: s.objetivo_id,
      objetivo_nombre: nombreObjetivo.get(s.objetivo_id) ?? null,
      guardia_nombre: s.empleado_id ? nombrePorGuardia[s.empleado_id] ?? null : null,
      fecha: s.fecha,
      salida_registrada: s.salida_registrada,
      segundos_antes: Number(s.segundos_antes) || 0,
      estado: s.estado,
      turno_estado: (Array.isArray(s.turno) ? s.turno[0]?.estado : s.turno?.estado) ?? null,
    }))

  const items = estamparZonas([
    ...itemsDePlanillas(bandeja.filas),
    ...itemsDeRondas(alertas),
    ...itemsDeFotosIA(evidencias),
    ...itemsDeOperacion(operativas),
    ...itemsDeSalidasAnticipadas(salidas),
  ], objetivosReales)

  return {
    items,
    objetivos: objetivosReales.map(o => ({ id: o.id, nombre: o.nombre ?? null, zona_id: o.zona_id ?? null })),
    error: null,
  }
}

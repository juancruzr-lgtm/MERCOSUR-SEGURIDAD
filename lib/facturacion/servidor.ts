/**
 * lib/facturacion/servidor.ts
 *
 * Orquestación del lado servidor. Lee con el cliente DEL USUARIO (RLS y
 * auth.uid() son los suyos) y escribe sólo por RPC. Nada de acá emite
 * comprobantes ni manda comunicaciones.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchPaginado } from '@/lib/fetch-paginado'
import { fechaArgentina, mesAnterior, sumarDias } from '@/lib/periodo-argentina'
import { periodoFacturacion, servicioActivoEnPeriodo, type ReglaPeriodo } from './periodos'
import { plazoPagoDias } from './vto-arca'
import { horasDelObjetivo, minutosAprobables, type RegistroFacturable, type TurnoFacturable } from './horas'
import {
  agruparObjetivos, calcularPrefactura, clavePrestacion, facturadoPorAdelantado, fechaTarifa, textoAlPeriodo, estadoSugerido, minutosAFacturar, objetivosEnOtraPrefactura, renglonesPorObjetivo, tarifasParaObjetivo, textoPrecargado,
  type EntradaPrefactura, type HorasAprobadas, type Modalidad, type OrdenCompraEstado, type TarifaVigente, type TipoRequisito,
} from './prefacturacion'
import { proponerAsociaciones, type ClienteIdentidad, type ComprobanteAbierto, type RetencionDisponible } from './conciliacion'
import { numeroVisible } from './comprobantes'
import { esFeriadoNacional } from '@/lib/feriados'
import { periodoEfectivo, superpone } from './externas-arca'
import { armarCambios, compararDetalle, type EntradaAuditoria, type RegistroInfo, type TurnoInfo } from './cambios-horas'

// Mismas columnas que lee Reportes: las horas salen de lib/planilla-objetivo con los mismos datos.
const CAMPOS_REGISTRO = '*'

function reglaDe(k: any): ReglaPeriodo {
  return k.regla_periodo === 'corte' ? { tipo: 'corte', diaInicio: Number(k.dia_corte) } : { tipo: 'mes_calendario' }
}
const hhmm = (t: string | null) => (t ? String(t).slice(0, 5) : null)

const CAMPOS_TURNO = '*'

/** Propuesta de horas FACTURABLES de un objetivo para un contrato y mes. No escribe. */
export async function proponerHoras(db: SupabaseClient, p: { contratoId: string; objetivoId: string; mes: string }) {
  const { data: k, error } = await db.from('fact_contratos').select('*').eq('id', p.contratoId).single()
  if (error || !k) throw new Error('Contrato inexistente o sin acceso')
  const periodo = periodoFacturacion(reglaDe(k), p.mes)
  // Como Reportes: los turnos van al período por su fecha de inicio.
  const desde = periodo.desde
  const turnos = await fetchPaginado<TurnoFacturable>((a, b) => db.from('turnos')
    .select(CAMPOS_TURNO).eq('objetivo_id', p.objetivoId)
    .gte('fecha', desde).lt('fecha', periodo.hastaExclusivo).order('id').range(a, b))
  // Registros corregidos HACIA este objetivo desde turnos de otro.
  const movidos = await fetchPaginado<RegistroFacturable>((a, b) => db.from('registros_asistencia')
    .select(CAMPOS_REGISTRO).eq('objetivo_final_id', p.objetivoId).order('id').range(a, b))
  const idsMovidos = Array.from(new Set(movidos.map(r => r.turno_id))).filter(id => !turnos.some(t => t.id === id))
  for (let i = 0; i < idsMovidos.length; i += 200) {
    const { data, error: e2 } = await db.from('turnos').select(CAMPOS_TURNO)
      .in('id', idsMovidos.slice(i, i + 200)).gte('fecha', desde).lt('fecha', periodo.hastaExclusivo)
    if (e2) throw e2
    turnos.push(...(data ?? []))
  }
  const registros: RegistroFacturable[] = []
  const ids = turnos.map(t => t.id)
  for (let i = 0; i < ids.length; i += 200) {
    const parte = await fetchPaginado<RegistroFacturable>((a, b) => db.from('registros_asistencia').select(CAMPOS_REGISTRO)
      .in('turno_id', ids.slice(i, i + 200)).order('id').range(a, b))
    registros.push(...parte)
  }
  const franja = k.franja_nocturna_desde && k.franja_nocturna_hasta ? { desde: hhmm(k.franja_nocturna_desde)!, hasta: hhmm(k.franja_nocturna_hasta)! } : null
  const horas = horasDelObjetivo({ objetivoId: p.objetivoId, periodo, turnos, registros, franjaNocturna: franja,
    separarDiurnaNocturna: !!k.separar_diurna_nocturna, superposicion: k.superposicion === 'sumar' ? 'sumar' : 'unir' })
  // Desvío contra la foto aprobada: un cambio posterior de turnos NO altera la
  // aprobación ni la prefactura; sólo se informa para que Administración decida.
  const { data: ap } = await db.from('fact_horas_aprobaciones').select('id, minutos_cubiertos, minutos_descubiertos, minutos_aprobados, aprobado_at')
    .eq('objetivo_id', p.objetivoId).eq('periodo_desde', periodo.desde).eq('periodo_hasta_excl', periodo.hastaExclusivo).eq('estado', 'aprobada').maybeSingle()
  const desvio = ap ? {
    aprobacionId: ap.id, aprobadoAt: ap.aprobado_at,
    cubiertosAprobados: ap.minutos_cubiertos, cubiertosActuales: horas.minutosCubiertos,
    descubiertosAprobados: ap.minutos_descubiertos, descubiertosActuales: horas.minutosDescubiertos,
    hayDiferencia: ap.minutos_cubiertos !== horas.minutosCubiertos || ap.minutos_descubiertos !== horas.minutosDescubiertos,
  } : null
  return { periodo, horas, franjaDefinida: !!franja, superposicion: k.superposicion === 'sumar' ? 'sumar' : 'unir', desvio }
}

/**
 * Qué cambió en las horas de un objetivo desde que se aceptaron: turno por turno, con
 * quién cambió qué y por qué. SÓLO LECTURA.
 *
 * Los turnos salen de la propuesta, leída con la RLS de quien pide (la ruta ya exige
 * facturación y alcance total). Las tablas de auditoría no tienen lectura por RLS para
 * Administración: turnos_auditoria no tiene política de SELECT y la de asistencia es del
 * rol legacy 'admin'. Por eso se leen con service_role, pero sólo para esos turnos y
 * desde la aceptación. Lo mismo con los nombres de quién cambió.
 */
export async function cambiosDeHoras(db: SupabaseClient, admin: SupabaseClient, p: { contratoId: string; objetivoId: string; mes: string }) {
  const prop = await proponerHoras(db, p)
  const actual = { minutosCubiertos: prop.horas.minutosCubiertos, minutosDescubiertos: prop.horas.minutosDescubiertos }
  const { data: ap, error } = await db.from('fact_horas_aprobaciones')
    .select('id, detalle, aprobado_at, aprobado_por, minutos_aprobados, minutos_cubiertos, minutos_descubiertos, tratamiento_descubiertos')
    .eq('objetivo_id', p.objetivoId).eq('periodo_desde', prop.periodo.desde).eq('periodo_hasta_excl', prop.periodo.hastaExclusivo)
    .eq('estado', 'aprobada').maybeSingle()
  if (error) throw error
  if (!ap) return { aceptada: null, actual, turnos: [] }

  // Una aceptación sin detalle por turno (con minutos) no se puede comparar turno a turno:
  // marcaría todo como "nuevo". En ese caso sólo se informa el total.
  const foto = Array.isArray(ap.detalle) ? ap.detalle : []
  const sinFoto = foto.length === 0 && Number(ap.minutos_cubiertos) > 0
  const cambios = sinFoto ? [] : compararDetalle(foto, prop.horas.detalle)
  const ids = cambios.map(c => c.turnoId).slice(0, 300)
  const crudos: Array<{ origen: 'turno' | 'registro'; turno_id: string; modificado_por: string | null; campo: string; valor_anterior: string | null; valor_nuevo: string | null; motivo: string | null; created_at: string }> = []
  const turnos: TurnoInfo[] = []
  const registros: RegistroInfo[] = []
  let auditoriaRecortada = false
  for (let i = 0; i < ids.length; i += 100) {
    const parte = ids.slice(i, i + 100)
    const COLS = 'turno_id, modificado_por, campo, valor_anterior, valor_nuevo, motivo, created_at'
    const [ta, ra, t, r] = await Promise.all([
      admin.from('turnos_auditoria').select(COLS).in('turno_id', parte).gte('created_at', ap.aprobado_at).order('created_at').limit(500),
      admin.from('registros_asistencia_auditoria').select(COLS).in('turno_id', parte).gte('created_at', ap.aprobado_at).order('created_at').limit(500),
      db.from('turnos').select('id, created_at, origen, motivo_reemplazo, hora_inicio, hora_fin').in('id', parte),
      db.from('registros_asistencia').select('turno_id, created_at, origen, origen_cobertura, registro_anulado_motivo, cobertura_anulada_motivo').in('turno_id', parte).limit(1000),
    ])
    for (const x of [ta, ra, t, r]) if (x.error) throw x.error
    if ((ta.data ?? []).length >= 500 || (ra.data ?? []).length >= 500) auditoriaRecortada = true
    crudos.push(...(ta.data ?? []).map((x: any) => ({ ...x, origen: 'turno' as const })), ...(ra.data ?? []).map((x: any) => ({ ...x, origen: 'registro' as const })))
    turnos.push(...((t.data ?? []) as TurnoInfo[]))
    registros.push(...((r.data ?? []) as RegistroInfo[]))
  }

  const quienes = Array.from(new Set(crudos.map(x => x.modificado_por).concat(ap.aprobado_por ? [ap.aprobado_por] : []).filter((x): x is string => Boolean(x))))
  const nombres = new Map<string, string>()
  if (quienes.length) {
    const { data: us, error: e3 } = await admin.from('usuarios').select('id, nombre, apellido').in('id', quienes)
    if (e3) throw e3
    for (const u of us ?? []) nombres.set(u.id, [u.nombre, u.apellido].filter(Boolean).join(' ') || 'sin nombre')
  }
  const auditoria: EntradaAuditoria[] = crudos.map(x => ({
    turnoId: x.turno_id, cuando: x.created_at, quien: x.modificado_por ? nombres.get(x.modificado_por) ?? null : null,
    campo: x.campo, antes: x.valor_anterior, despues: x.valor_nuevo, motivo: x.motivo, origen: x.origen,
  }))
  return {
    aceptada: {
      aprobadoAt: ap.aprobado_at as string,
      aprobadoPor: ap.aprobado_por ? nombres.get(ap.aprobado_por) ?? null : null,
      minutosAprobados: ap.minutos_aprobados as number,
      minutosCubiertos: ap.minutos_cubiertos as number,
      minutosDescubiertos: ap.minutos_descubiertos as number,
      // Con 'facturar' lo facturado incluye las descubiertas: cubrir una descubierta no cambia el total.
      facturaDescubiertas: ap.tratamiento_descubiertos === 'facturar',
    },
    actual,
    turnos: armarCambios({ cambios, auditoria, turnos, registros, aceptadoAt: ap.aprobado_at }),
    recortado: cambios.length > ids.length || auditoriaRecortada,
    sinFoto,
  }
}

/**
 * Recalcula la propuesta en el servidor y la aprueba: el cliente no manda
 * minutos, sólo la decisión comercial sobre lo descubierto (con motivo).
 */
export async function aprobarHoras(db: SupabaseClient, p: {
  contratoId: string; objetivoId: string; mes: string; notas?: string; reemplazar?: boolean; tratamientoDescubiertos?: 'no_facturar' | 'facturar'
}) {
  const { periodo, horas, superposicion } = await proponerHoras(db, p)
  const tratamiento = p.tratamientoDescubiertos === 'facturar' ? 'facturar' : 'no_facturar'
  if (tratamiento === 'facturar' && (p.notas ?? '').trim().length < 4) throw new Error('Para facturar horas descubiertas indicá el motivo comercial')
  const m = minutosAprobables(horas, tratamiento)
  const { data, error } = await db.rpc('fact_horas_aprobar', {
    p_objetivo_id: p.objetivoId, p_contrato_id: p.contratoId, p_desde: periodo.desde, p_hasta_excl: periodo.hastaExclusivo,
    p_minutos: { programados: horas.minutosProgramados, cubiertos: horas.minutosCubiertos, superpuestos: horas.minutosSuperpuestos,
      descubiertos: horas.minutosDescubiertos, aprobados: m.aprobados, diurnos: m.diurnos, nocturnos: m.nocturnos, superposicion, tratamiento,
      // Queda en el historial de la aprobación: liquidadas y no facturadas.
      capacitacion_excluida: horas.minutosCapacitacionLiquidables, capacitacion_turnos: horas.turnosCapacitacion,
      liquidables_reportes: horas.minutosLiquidables, simultaneos: horas.minutosSimultaneos, revisar: horas.revisar.length },
    p_detalle: horas.detalle, p_notas: p.notas ?? null, p_reemplazar: !!p.reemplazar,
  })
  if (error) throw new Error(error.message)
  return { id: data as string, horas, aprobados: m.aprobados }
}

/**
 * Genera o recalcula las prefacturas del mes para los contratos vigentes.
 * No pisa texto editado, no toca emitidas ni descartadas.
 */
/**
 * Tipo de comprobante: el del contrato, el del cliente o el que surge sin duda de
 * la condición frente al IVA. Monotributo o sin condición cargada → null (no se supone).
 */
export function tipoComprobanteDe(contrato?: number | null, cliente?: number | null, condicionIva?: string | null): number | null {
  if (contrato) return contrato
  if (cliente) return cliente
  if (condicionIva === 'responsable_inscripto') return 1
  if (condicionIva === 'exento' || condicionIva === 'consumidor_final' || condicionIva === 'sujeto_no_categorizado') return 6
  return null
}

/** Suma de las fotos de horas aprobadas (una por objetivo). */
function fotoHoras(aps: any[]): HorasAprobadas {
  const sum = (c: string) => aps.reduce((a: number, x: any) => a + (Number(x[c]) || 0), 0)
  // Con horas a facturar cargadas a mano no hay desglose diurno/nocturno (la base sólo lo admite en
  // contratos que no separan): no se informa una clasificación que no suma lo facturado.
  const conClasif = aps.every((a: any) => a.minutos_diurnos != null && a.minutos_nocturnos != null && a.minutos_facturar == null)
  return {
    minutosTotales: aps.reduce((s: number, a: any) => s + minutosAFacturar(a), 0), minutosProgramados: sum('minutos_programados'), minutosCubiertos: sum('minutos_cubiertos'),
    minutosDescubiertosNoFacturados: aps.filter((a: any) => a.tratamiento_descubiertos !== 'facturar').reduce((s: number, a: any) => s + Number(a.minutos_descubiertos || 0), 0),
    minutosDiurnos: conClasif ? sum('minutos_diurnos') : undefined, minutosNocturnos: conClasif ? sum('minutos_nocturnos') : undefined,
    // Horas en feriado: de la foto por turno (el turno entero pertenece al día en que empieza). Con horas según
    // planilla o sin foto por turno no se puede saber: queda undefined y la prefactura avisa.
    minutosFeriado: aps.every((a: any) => a.minutos_facturar == null && (Array.isArray(a.detalle) && a.detalle.length || !Number(a.minutos_aprobados)))
      ? aps.reduce((s: number, a: any) => s + (a.detalle ?? []).filter((d: any) => esFeriadoNacional(d.fecha)).reduce((x: number, d: any) => x + (Number(d.cubiertos) || 0), 0), 0)
      : undefined,
    fuentes: aps.map((a: any) => a.id),
  }
}

/** Estados de una prefactura que todavía se puede reorganizar (no aprobada ni emitida). */
const EN_PREPARACION = ['en_preparacion', 'esperando_requisitos', 'lista_revision']

export async function generarPrefacturas(db: SupabaseClient, mes: string, hoy = fechaArgentina(), contratoId?: string) {
  const resumen = { creadas: 0, actualizadas: 0, sin_cambios: 0, reagrupadas: 0, excluidas: 0, errores: [] as string[] }
  const [{ data: contratos, error: e1 }, { data: cfg }] = await Promise.all([
    // Con contratoId recalcula sólo ese contrato (Aceptar de una fila); sin él, el mes entero.
    contratoId ? db.from('fact_contratos').select('*, cliente:fact_clientes(id, cuit, razon_social, condicion_iva, tipo_comprobante)').eq('estado', 'vigente').eq('id', contratoId)
      : db.from('fact_contratos').select('*, cliente:fact_clientes(id, cuit, razon_social, condicion_iva, tipo_comprobante)').eq('estado', 'vigente'),
    db.from('fact_config').select('valor').eq('clave', 'emision').maybeSingle(),
  ])
  if (e1) throw new Error(e1.message)
  // Desde 20261206120000 cada ambiente tiene su clave (punto_venta_prod / punto_venta_homo); la vieja
  // `punto_venta` ya no existe. Leer sólo la vieja ponía en TODAS las prefacturas el aviso "Falta
  // configurar el punto de venta Web Service" y las mostraba como "Requiere revisión".
  const puntoVenta = cfg?.valor?.punto_venta_prod ?? cfg?.valor?.punto_venta ?? null

  for (const k of contratos ?? []) {
    // Servicio eventual: se factura sólo con «Factura a cuenta» y «Factura de cierre» (api/facturacion/a-cuenta),
    // cuando Facturación lo decide; la generación mensual no lo toca (si no, se facturaría dos veces).
    if (k.factura_a_cuenta) continue
    try {
      const periodo = periodoFacturacion(reglaDe(k), mes)
      if (!servicioActivoEnPeriodo({ fechaInicio: k.vigencia_desde, fechaFin: k.vigencia_hasta }, periodo)) continue
      // '*': grupo_factura existe recién con 20261202120000; antes de aplicarla todo sigue igual.
      const { data: vincs } = await db.from('fact_contrato_objetivos').select('*, objetivo:objetivos(id, nombre)').eq('contrato_id', k.id).is('anulado_at', null)
      // Fechas de inicio/fin del servicio: un objetivo terminado no se reactiva.
      const objetivos = (vincs ?? []).filter((v: any) => servicioActivoEnPeriodo({ fechaInicio: v.desde, fechaFin: v.hasta }, periodo))
      const grupos = agruparObjetivos<any>(k, objetivos)
      if (k.modalidad !== 'abono' && !objetivos.length) { resumen.errores.push(`${k.cliente?.razon_social}: contrato sin objetivos vinculados en el período`); continue }

      // Tarifa del mes de facturación (en corte 26–25, la del mes en que termina el período).
      const fTar = fechaTarifa(periodo, mes)
      const { data: tarifasAll } = await db.from('fact_tarifas').select('*').eq('contrato_id', k.id)
        .lte('vigencia_desde', fTar).or(`vigencia_hasta.is.null,vigencia_hasta.gte.${fTar}`)
      const { data: cambios } = await db.from('fact_tarifas').select('id').eq('contrato_id', k.id).gt('vigencia_desde', fTar).lt('vigencia_desde', periodo.hastaExclusivo)
      const { data: delPeriodoTodas } = await db.from('fact_prefacturas').select('*').eq('contrato_id', k.id)
        .eq('periodo_desde', periodo.desde).eq('periodo_hasta_excl', periodo.hastaExclusivo).neq('estado', 'descartada')
      // Reagrupado: una prefactura EN PREPARACIÓN cuya agrupación ya no existe (sus objetivos pasaron a
      // otro grupo o quedaron solos) se reemplaza por las de la agrupación vigente. El descarte y las
      // altas van JUNTOS en una sola transacción (fact_prefacturas_reagrupar): si algo falla no se
      // descarta nada. Las aprobadas o emitidas NO se tocan: sus objetivos quedan ocupados y el
      // conflicto se informa para revisión expresa.
      const claves = new Set(grupos.map(g => g.clave))
      const todos = objetivos.map((v: any) => v.objetivo_id)
      const delPeriodo: any[] = []
      const aDescartar: Array<{ id: string; version: number; motivo: string; p: any }> = []
      for (const p of delPeriodoTodas ?? []) {
        if (claves.has(p.agrupacion_clave) || !EN_PREPARACION.includes(p.estado)) { delPeriodo.push(p); continue }
        const destino = Array.from(new Set(grupos.filter(g => objetivosEnOtraPrefactura([p], g.clave, g.objs.map((v: any) => v.objetivo_id), todos).length)
          .map(g => g.grupo ?? (g.objs.length === 1 ? g.objs[0].objetivo?.nombre : k.nombre) ?? g.clave)))
        aDescartar.push({ id: p.id, version: p.version, p,
          motivo: `Reagrupada: sus objetivos se facturan ahora en ${destino.length ? destino.map(d => `«${d}»`).join(', ') : 'la agrupación vigente'}` })
      }
      // Con reagrupado, las prefacturas del contrato se juntan y se guardan todas a la vez al final.
      const lote: Array<{ id: string | null; version: number | null; datos: Record<string, unknown> }> = []

      for (const g of grupos) {
        const objIds = g.objs.map((v: any) => v.objetivo_id)
        const tarifas = tarifasParaObjetivo(tarifasAll ?? [], g.objetivoId)
        const nombreDe = (v: any) => v.objetivo?.nombre ?? v.objetivo_id
        // Reagrupado: un objetivo que ya está en otra prefactura viva del período no se factura dos veces.
        const ocupados = objetivosEnOtraPrefactura(delPeriodo ?? [], g.clave, objIds, objetivos.map((v: any) => v.objetivo_id))
        if (ocupados.length) {
          resumen.errores.push(`${k.cliente?.razon_social}: ${ocupados.map(o => nombreDe(g.objs.find((v: any) => v.objetivo_id === o.objetivoId))).join(', ')} ya ${ocupados.length > 1 ? 'están' : 'está'} en otra prefactura del período (${ocupados[0].estado}). Está aprobada o emitida: no se reagrupa sola; revisala y, si corresponde, volvela a revisión o anulala antes de reagrupar.`)
          continue
        }

        // Horas aprobadas (foto) de cada objetivo del grupo.
        let horas = null as null | HorasAprobadas
        let porObjetivo: EntradaPrefactura['porObjetivo']
        const faltanAprobar: string[] = []
        const avisosHoras: string[] = []
        const avisos0: string[] = []
        // Texto del renglón cuando el comprobante es de un solo objetivo (en los de varios va por objetivo).
        const textoUnico = g.objs.length === 1 ? (g.objs[0].texto_renglon ?? null) : null
        if (objIds.length) {
          const { data: aps } = await db.from('fact_horas_aprobaciones').select('*').in('objetivo_id', objIds)
            .eq('periodo_desde', periodo.desde).eq('periodo_hasta_excl', periodo.hastaExclusivo).eq('estado', 'aprobada')
          for (const v of g.objs) if (!(aps ?? []).some((a: any) => a.objetivo_id === v.objetivo_id)) faltanAprobar.push(v.objetivo?.nombre ?? v.objetivo_id)
          if (aps?.length) horas = fotoHoras(aps)
          porObjetivo = renglonesPorObjetivo(g.objs.map((v: any) => ({ objetivo_id: v.objetivo_id, nombre: nombreDe(v), texto: v.texto_renglon ?? null })), tarifasAll ?? [], k.modalidad, id => {
            const propias = (aps ?? []).filter((a: any) => a.objetivo_id === id)
            return propias.length ? fotoHoras(propias) : null
          })
          // Horas facturadas según planilla y no según Reportes: se informa en la prefactura (no en la factura).
          for (const a of aps ?? []) {
            if (a.minutos_facturar == null || Number(a.minutos_facturar) === Number(a.minutos_aprobados)) continue
            const v = g.objs.find((x: any) => x.objetivo_id === a.objetivo_id)
            avisosHoras.push(`${v ? nombreDe(v) : 'Objetivo'}: se facturan ${Number(a.minutos_facturar) / 60} h según planilla (Reportes: ${Number(a.minutos_aprobados) / 60} h). ${a.facturar_motivo ?? ''}`.trim())
          }
        }

        // OC / presupuesto que cubre el período (compartida: una sola fila).
        const { data: ocs } = await db.from('fact_ordenes_compra').select('*, objetivos:fact_oc_objetivos(objetivo_id), consumos:fact_oc_consumos(neto_c, total_c, horas, anulado_at, prefactura_id)')
          .eq('cliente_id', k.cliente_id).eq('estado', 'vigente')
        const ocCubre = (ocs ?? []).find((o: any) =>
          (!o.vigencia_desde || o.vigencia_desde < periodo.hastaExclusivo) && (!o.vigencia_hasta || o.vigencia_hasta >= periodo.desde) &&
          (!o.objetivos?.length || objIds.some((id: string) => o.objetivos.some((x: any) => x.objetivo_id === id))) &&
          (k.modalidad !== 'presupuesto_anticipado' || o.tipo === 'presupuesto'))
        const clave = clavePrestacion({ clienteId: k.cliente_id, agrupacion: g.clave, desde: periodo.desde, hastaExclusivo: periodo.hastaExclusivo })
        const { data: existente } = await db.from('fact_prefacturas').select('id, version, estado, texto_factura, fecha_vencimiento')
          .eq('cliente_id', k.cliente_id).eq('agrupacion_clave', g.clave).eq('periodo_desde', periodo.desde)
          .eq('periodo_hasta_excl', periodo.hastaExclusivo).neq('estado', 'descartada').maybeSingle()
        // Aprobada o emitida: el recálculo no la toca (ni horas, ni precio, ni grupo). Para cambiarla hay
        // que volverla a revisión a propósito; así una aprobación no cambia de contenido sin que nadie lo vea.
        if (existente && ['emitida', 'aprobada_emitir'].includes(existente.estado)) { resumen.sin_cambios++; continue }
        if (!existente) {
          // Descartada a propósito (p. ej. PNC de octubre: servicio no prestado): ese período no se vuelve a
          // generar solo. Para facturarlo, "Volver a facturar" la pasa a borrador. El contrato sigue vigente.
          const { data: desc } = await db.from('fact_prefacturas').select('id').eq('cliente_id', k.cliente_id).eq('agrupacion_clave', g.clave)
            .eq('periodo_desde', periodo.desde).eq('periodo_hasta_excl', periodo.hastaExclusivo).eq('estado', 'descartada').limit(1)
          if (desc?.length) { resumen.excluidas++; continue }
          // Período superpuesto con otra prefactura viva del mismo servicio (p. ej. al pasar de mes calendario
          // a corte 26–25): no se genera una segunda factura para los mismos días.
          // '*': con 20261212100000 trae `conciliacion` (período realmente facturado); sin ella, igual funciona.
          const { data: otras } = await db.from('fact_prefacturas').select('*')
            .eq('cliente_id', k.cliente_id).eq('agrupacion_clave', g.clave).neq('estado', 'descartada').limit(100)
          const sup = (otras ?? []).find((x: any) => superpone(periodoEfectivo(x), { desde: periodo.desde, hastaExcl: periodo.hastaExclusivo }))
          if (sup) {
            const e = periodoEfectivo(sup)
            resumen.errores.push(`${k.cliente?.razon_social}: ya hay una prefactura (${sup.estado}) con días de este período (${e.desde} a ${e.hastaExcl}); no se genera otra para no facturar dos veces.`)
            continue
          }
        }

        const oc: OrdenCompraEstado | null = ocCubre ? {
          id: ocCubre.id, numero: ocCubre.numero, vigenciaDesde: ocCubre.vigencia_desde, vigenciaHasta: ocCubre.vigencia_hasta,
          montoNeto: ocCubre.monto_neto_c != null ? Number(ocCubre.monto_neto_c) : null, horas: ocCubre.horas != null ? Number(ocCubre.horas) : null,
          consumidoNeto: (ocCubre.consumos ?? []).filter((c: any) => !c.anulado_at && c.prefactura_id !== existente?.id).reduce((a: number, c: any) => a + Number(c.neto_c), 0),
          montoTotal: ocCubre.monto_total_c != null ? Number(ocCubre.monto_total_c) : null,
          consumidoTotal: (ocCubre.consumos ?? []).filter((c: any) => !c.anulado_at && c.prefactura_id !== existente?.id).reduce((a: number, c: any) => a + Number(c.total_c), 0),
          consumidoHoras: (ocCubre.consumos ?? []).filter((c: any) => !c.anulado_at && c.prefactura_id !== existente?.id).reduce((a: number, c: any) => a + Number(c.horas), 0),
        } : null
        const cumplidos: TipoRequisito[] = []
        if (ocCubre && (ocCubre.tipo !== 'presupuesto')) cumplidos.push('oc_mensual', 'oc_vigente')
        if (ocCubre?.tipo === 'presupuesto' && ocCubre.aceptado_at) cumplidos.push('presupuesto_aceptado')
        if (existente) {
          const { data: conf } = await db.from('fact_conformidades').select('id').eq('prefactura_id', existente.id).eq('tipo', 'conformidad').is('anulado_at', null).limit(1)
          if (conf?.length) cumplidos.push('conformidad')
        }

        let modalidad: Modalidad = k.modalidad
        // Factura anticipada (C&E): el mes se factura durante el mes con sus horas programadas, más el
        // ajuste (reales − facturadas) de los meses anteriores ya anticipados cuyas horas reales están aprobadas.
        let anticipada: EntradaPrefactura['anticipada']
        const antDesde: string | null = k.factura_anticipada_desde ?? null
        if (antDesde && k.modalidad === 'por_hora' && antDesde <= mes) {
          if (k.separar_diurna_nocturna || g.objs.length !== 1) {
            avisos0.push('Factura anticipada: sólo funciona con un objetivo por factura y sin separar diurnas/nocturnas. Se factura como siempre.')
          } else {
            const objetivoId = g.objs[0].objetivo_id
            const prop = await proponerHoras(db, { contratoId: k.id, objetivoId, mes })
            const minutosFeriado = (prop.horas.detalle ?? []).filter((d: any) => esFeriadoNacional(d.fecha)).reduce((a: number, d: any) => a + (Number(d.programados) || 0), 0)
            const { data: previas } = await db.from('fact_prefacturas').select('id, periodo_mes, lineas').eq('contrato_id', k.id).neq('estado', 'descartada')
            const otras = (previas ?? []).filter((x: any) => x.id !== existente?.id)
            const yaAjustado = (m: string) => otras.some((x: any) => (Array.isArray(x.lineas) ? x.lineas : []).some((l: any) => l?.ajusteMes === m))
            const ajustes: NonNullable<EntradaPrefactura['anticipada']>['ajustes'] = []
            // Hasta 3 meses atrás: si las horas reales se aprueban tarde, el ajuste entra en la factura siguiente.
            for (let i = 0, x = mesAnterior(mes); i < 3 && x >= antDesde; i++, x = mesAnterior(x)) {
              const fac = facturadoPorAdelantado(otras, x)
              if (!fac || yaAjustado(x)) continue
              const perX = periodoFacturacion(reglaDe(k), x)
              const { data: apsX } = await db.from('fact_horas_aprobaciones').select('*').eq('objetivo_id', objetivoId)
                .eq('periodo_desde', perX.desde).eq('periodo_hasta_excl', perX.hastaExclusivo).eq('estado', 'aprobada')
              if (!apsX?.length) { avisos0.push(`Factura anticipada: faltan aprobar las horas reales de ${x}; su ajuste va en la próxima factura.`); continue }
              const fh = fotoHoras(apsX)
              const { data: tarX } = await db.from('fact_tarifas').select('*').eq('contrato_id', k.id)
                .lte('vigencia_desde', fechaTarifa(perX, x)).or(`vigencia_hasta.is.null,vigencia_hasta.gte.${fechaTarifa(perX, x)}`)
              ajustes.push({ mes: x, reales: { minutos: fh.minutosTotales, minutosFeriado: fh.minutosFeriado }, facturado: fac, tarifas: tarifasParaObjetivo(tarX ?? [], g.objetivoId) })
            }
            anticipada = { programadas: { minutos: Number(prop.horas.minutosProgramados) || 0, minutosFeriado }, ajustes }
          }
        }
        let tarifasCalc = tarifas
        if (k.modalidad === 'presupuesto_anticipado') {
          // Factura anticipada por el presupuesto aceptado; el saldo de la OC impide volver a facturarlo.
          modalidad = 'abono'
          const base = tarifas.find(t => t.concepto === 'abono')
          tarifasCalc = ocCubre?.monto_neto_c ? [{ id: base?.id ?? `oc:${ocCubre.id}`, concepto: 'abono', precio: String(Number(ocCubre.monto_neto_c) / 100),
            tratamientoIva: base?.tratamientoIva ?? 'sin_definir', alicuotaIva: base?.alicuotaIva ?? '21' }] : []
        }
        const r = calcularPrefactura({
          modalidad, cuitReceptor: k.cliente?.cuit ?? null, periodo, horas, tarifas: tarifasCalc,
          ajustes: [], separarDiurnaNocturna: !!k.separar_diurna_nocturna, requiere: k.requisitos ?? [], cumplidos, oc, anticipoNeto: 0,
          pendientesComerciales: k.pendientes_comerciales ?? [], porObjetivo, textoRenglon: textoUnico, mes, anticipada,
        })
        r.avisos.push(...avisosHoras, ...avisos0)
        if (faltanAprobar.length && modalidad !== 'abono' && !anticipada) r.requisitos.push({ tipo: 'horas_aprobadas', detalle: `Faltan aprobar horas de: ${faltanAprobar.join(', ')}` })
        if (cambios?.length) r.avisos.push('Hay un cambio de tarifa dentro del período: revisar el precio aplicado.')
        if (!puntoVenta) r.avisos.push('Falta configurar el punto de venta Web Service: se puede aprobar, pero no emitir por ARCA.')
        // Ajustes comerciales aprobados de la prefactura existente.
        if (existente) {
          const { data: ajs } = await db.from('fact_ajustes').select('*').eq('prefactura_id', existente.id).is('anulado_at', null)
          if (ajs?.length) {
            const r2 = calcularPrefactura({
              modalidad, cuitReceptor: k.cliente?.cuit ?? null, periodo, horas, tarifas: tarifasCalc, separarDiurnaNocturna: !!k.separar_diurna_nocturna,
              requiere: k.requisitos ?? [], cumplidos, oc, anticipoNeto: 0, pendientesComerciales: k.pendientes_comerciales ?? [], porObjetivo,
              textoRenglon: textoUnico, mes, anticipada,
              ajustes: ajs.map((a: any) => ({ id: a.id, descripcion: a.descripcion, importeNeto: Number(a.importe_neto_c), motivo: a.motivo, responsableId: a.creado_por, aprobado: !!a.aprobado_at })),
            })
            Object.assign(r, { lineas: r2.lineas, importes: r2.importes, avisos: [...r.avisos, ...r2.avisos.filter(x => !r.avisos.includes(x))] })
          }
        }
        const tipoComp = tipoComprobanteDe(k.tipo_comprobante, k.cliente?.tipo_comprobante, k.cliente?.condicion_iva)
        if (tipoComp == null) r.requisitos.push({ tipo: 'definicion_comercial', detalle: 'Definir la condición frente al IVA del cliente o el tipo de comprobante (A, B o FCE).' })
        const datos: Record<string, unknown> = {
          cliente_id: k.cliente_id, contrato_id: k.id, agrupacion_clave: g.clave, objetivo_id: g.objetivoId, periodo_mes: mes, objetivos_incluidos: objIds,
          periodo_desde: periodo.desde, periodo_hasta_excl: periodo.hastaExclusivo, estado: estadoSugerido(r),
          horas_aprobacion_ids: horas?.fuentes ?? [], minutos_programados: horas?.minutosProgramados ?? null,
          minutos_cubiertos: horas?.minutosCubiertos ?? null, minutos_aprobados: horas?.minutosTotales ?? null,
          minutos_descubiertos: horas?.minutosDescubiertosNoFacturados ?? null,
          lineas: r.lineas, neto_c: r.importes?.neto ?? null, iva_c: r.importes?.iva ?? null, total_c: r.importes?.total ?? null,
          requisitos: r.requisitos, avisos: r.avisos, cuit_receptor: k.cliente?.cuit ?? null, tipo_comprobante: tipoComp,
          // El vencimiento no se recalcula al regenerar: si no, cada regeneración cambiaría la huella y haría caer la aprobación.
          // Plazo: el del contrato o, si no tiene otro, 30 días.
          punto_venta: puntoVenta, fecha_vencimiento: existente?.fecha_vencimiento ?? sumarDias(hoy, plazoPagoDias(k.dias_vencimiento)), oc_id: ocCubre?.id ?? null,
          proxima_accion: r.requisitos[0]?.detalle ?? (r.importes ? 'Revisar y aprobar' : null),
        }
        if (!existente) {
          // Texto libre: se propone el de la última factura emitida del mismo grupo y con los mismos
          // objetivos. Si no hay (o cambiaron los objetivos), se arma con los de ESTA factura: nunca se
          // copia el texto de otro grupo del cliente, que nombra otros objetivos.
          const previo = await textoComparable(db, k.cliente_id, g.clave)
          if (previo && mismoConjunto(previo.objetivos, objIds)) {
            // Con las fechas y el mes de ESTE período, no los de la factura copiada.
            datos.texto_factura = textoAlPeriodo(previo.texto, previo.periodo, { mes, ...periodo })
            r.avisos.push(`Texto tomado de la factura del período ${previo.periodo.mes}, con las fechas de este período: revisalo.`)
            datos.avisos = r.avisos
          } else {
            datos.texto_factura = textoPrecargado({ objetivos: g.objs.map((v: any) => v.objetivo?.nombre).filter(Boolean), periodo, lineas: r.lineas, oc: ocCubre?.numero })
          }
        }
        else if (existente.texto_factura && EN_PREPARACION.includes(existente.estado)) {
          // Texto que quedó con el período de la factura anterior (copiado antes de este arreglo): se actualiza.
          const ant = periodoFacturacion(reglaDe(k), mesAnterior(mes))
          const t2 = textoAlPeriodo(existente.texto_factura, { mes: mesAnterior(mes), ...ant }, { mes, ...periodo })
          if (t2 !== existente.texto_factura) { datos.texto_factura = t2; r.avisos.push('Texto de la factura: se cambiaron las fechas del mes anterior por las de este período; revisalo.'); datos.avisos = r.avisos }
        }
        if (aDescartar.length) { lote.push({ id: existente?.id ?? null, version: existente?.version ?? null, datos }); continue }
        const { error } = await db.rpc('fact_prefactura_guardar', { p_id: existente?.id ?? null, p_datos: datos, p_version: existente?.version ?? null })
        if (error) resumen.errores.push(`${k.cliente?.razon_social} (${clave}): ${error.message}`)
        else if (existente) resumen.actualizadas++
        else resumen.creadas++
      }

      if (aDescartar.length) {
        const nombre = k.cliente?.razon_social ?? k.id
        // Control previo (la base lo vuelve a verificar): cada objetivo de una prefactura que se
        // descarta tiene que quedar cubierto por las nuevas; si no, no se reagrupa nada.
        const cubiertos = new Set(lote.flatMap(x => (x.datos.objetivos_incluidos as string[] | undefined) ?? []))
        const sinReemplazo = aDescartar.filter(d => {
          const cubre = d.p.objetivos_incluidos?.length ? d.p.objetivos_incluidos : d.p.objetivo_id ? [d.p.objetivo_id] : String(d.p.agrupacion_clave).startsWith('contrato:') ? todos : []
          return cubre.some((id: string) => !cubiertos.has(id))
        })
        if (sinReemplazo.length || !lote.length) {
          resumen.errores.push(`${nombre}: no se reagrupó (quedó todo como estaba): ${sinReemplazo.length || aDescartar.length} prefactura(s) anterior(es) tienen objetivos sin reemplazo en la agrupación vigente. Revisar grupos, objetivos vinculados o prefacturas aprobadas.`)
        } else {
          const { error } = await db.rpc('fact_prefacturas_reagrupar', {
            p_descartar: aDescartar.map(d => ({ id: d.id, version: d.version, motivo: d.motivo })),
            p_guardar: lote,
          })
          if (error) {
            const falta = /fact_prefacturas_reagrupar/.test(error.message) && /(could not find|does not exist|no existe)/i.test(error.message)
            resumen.errores.push(falta
              ? `${nombre}: no se reagrupó (quedó todo como estaba): falta aplicar la migración 20261203130000_facturacion_reagrupar_atomico.`
              : `${nombre}: no se reagrupó (quedó todo como estaba): ${error.message}`)
          } else {
            resumen.reagrupadas += aDescartar.length
            for (const x of lote) { if (x.id) resumen.actualizadas++; else resumen.creadas++ }
          }
        }
      }
    } catch (e: any) {
      resumen.errores.push(`${k.cliente?.razon_social ?? k.id}: ${e?.message ?? e}`)
    }
  }
  return resumen
}

/** Texto de la última factura EMITIDA del mismo cliente y la MISMA agrupación (nunca de otro grupo), con sus objetivos. */
export async function textoComparable(db: SupabaseClient, clienteId: string, agrupacion: string): Promise<{ texto: string; objetivos: string[]; periodo: { mes: string; desde: string; hastaExclusivo: string } } | null> {
  const { data } = await db.from('fact_prefacturas').select('texto_factura, objetivos_incluidos, periodo_mes, periodo_desde, periodo_hasta_excl')
    .eq('cliente_id', clienteId).eq('agrupacion_clave', agrupacion).eq('estado', 'emitida').not('texto_factura', 'is', null)
    .order('periodo_desde', { ascending: false }).limit(1)
  const t = data?.[0]
  if (!t?.texto_factura?.trim()) return null
  return { texto: t.texto_factura, objetivos: t.objetivos_incluidos ?? [], periodo: { mes: t.periodo_mes, desde: t.periodo_desde, hastaExclusivo: t.periodo_hasta_excl } }
}

/** Mismos elementos, sin importar el orden. */
export function mismoConjunto(a: readonly string[], b: readonly string[]): boolean {
  const sa = new Set(a), sb = new Set(b)
  return sa.size === sb.size && Array.from(sa).every(x => sb.has(x))
}

/** Recalcula las propuestas de conciliación de los ingresos sin cobro registrado. */
export async function proponerConciliacion(db: SupabaseClient, cuitPropio: string, movimientoId?: string) {
  let q = db.from('fact_movimientos_bancarios').select('*').eq('clasificacion', 'cobranza_posible').gt('importe_c', 0)
  if (movimientoId) q = q.eq('id', movimientoId)
  const movs = await fetchPaginado<any>((a, b) => q.order('fecha').range(a, b))
  const { data: cobros } = await db.from('fact_cobros').select('movimiento_id').not('movimiento_id', 'is', null).is('anulado_at', null)
  const conCobro = new Set((cobros ?? []).map((c: any) => c.movimiento_id))
  const pendientes = movs.filter(m => !conCobro.has(m.id))
  if (!pendientes.length) return { procesados: 0, propuestas: 0 }

  const [{ data: clientes }, { data: alias }, saldos, { data: rets }, { data: apRet }] = await Promise.all([
    db.from('fact_clientes').select('id, cuit, razon_social').eq('activo', true),
    db.from('fact_cliente_alias').select('cliente_id, alias, confirmado').is('anulado_at', null),
    fetchPaginado<any>((a, b) => db.from('fact_v_saldos').select('*').gt('saldo_c', 0).order('comprobante_id').range(a, b)),
    db.from('fact_retenciones').select('*').eq('estado', 'certificado_recibido'),
    db.from('fact_aplicaciones').select('retencion_id, importe_c').not('retencion_id', 'is', null).is('revertida_at', null),
  ])
  const ident: ClienteIdentidad[] = (clientes ?? []).map((c: any) => ({ id: c.id, cuit: c.cuit, razonSocial: c.razon_social,
    // Sólo alias confirmados identifican: una equivalencia pendiente no vale como identidad.
    alias: (alias ?? []).filter((a: any) => a.cliente_id === c.id && a.confirmado).map((a: any) => a.alias) }))
  const comps: ComprobanteAbierto[] = saldos.filter(s => s.cliente_id).map(s => ({ id: s.comprobante_id, clienteId: s.cliente_id,
    numeroVisible: numeroVisible({ tipo: s.tipo, puntoVenta: s.punto_venta, numero: Number(s.numero) }), numero: Number(s.numero),
    fecha: s.fecha_emision, total: Number(s.total_c), saldo: Number(s.saldo_c) }))
  const aplicado = new Map<string, number>()
  for (const a of apRet ?? []) aplicado.set(a.retencion_id, (aplicado.get(a.retencion_id) ?? 0) + Number(a.importe_c))
  const retenciones: RetencionDisponible[] = (rets ?? []).map((r: any) => ({ id: r.id, clienteId: r.cliente_id, impuesto: r.impuesto,
    certificado: r.certificado, importe: Number(r.importe_c) - (aplicado.get(r.id) ?? 0), fecha: r.fecha, ordenPago: r.orden_pago,
    comprobanteCitadoId: r.comprobante_citado_id })).filter(r => r.importe > 0)

  let total = 0
  for (const m of pendientes) {
    const { propuestas } = proponerAsociaciones({
      movimiento: { id: m.id, fecha: m.fecha, importe: Number(m.importe_c), concepto: m.concepto, referencia: m.referencia,
        cuitContraparte: m.cuit_contraparte, nombreContraparte: m.nombre_contraparte },
      cuitPropio, clientes: ident, comprobantes: comps, retenciones,
    })
    const { error } = await db.rpc('fact_propuestas_guardar', { p_movimiento_id: m.id, p_propuestas: propuestas })
    if (error) throw new Error(error.message)
    total += propuestas.length
  }
  return { procesados: pendientes.length, propuestas: total }
}

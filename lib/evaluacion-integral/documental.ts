/**
 * lib/evaluacion-integral/documental.ts
 *
 * Cumplimiento documental: octava competencia de la evaluación integral.
 *
 * NO crea registros nuevos ni pide cargas: lee lo que ya existe en
 * Documentación (documentacion_tipos / _documentos / _situaciones) y en
 * Habilitaciones (habilitacion_tramites / _pasos / _credenciales), y reutiliza
 * `situacionDeTipo` de lib/documentacion.ts para que el legajo, la bandeja de
 * Administración y la evaluación digan exactamente lo mismo.
 *
 * ── Estado efectivo ≠ responsabilidad ───────────────────────────────────────
 * Cada documento obligatorio tiene un ESTADO (lo que dice el legajo) y un
 * RESPONSABLE de que no esté en regla. Sólo resta en la evaluación lo que es
 * responsabilidad del vigilador y venció su plazo:
 *
 *   validado / por vencer                    → cumple
 *   no corresponde (marcado por Adm.)        → no cuenta
 *   presentado, espera revisión              → Administración (neutral)
 *   observado por la persona                 → Administración (neutral)
 *   para aceptar (lo cargó Adm.)             → vigilador; en contra sólo pasada la gracia
 *   rechazado (tiene que volver a subirlo)   → vigilador; en contra sólo pasada la gracia
 *   falta y lo carga Administración          → Administración (neutral)
 *   falta y nadie se lo pidió                → Administración (neutral: primero hay que pedirlo)
 *   falta, solicitado                        → vigilador; en contra sólo pasada la gracia
 *   vencido, renovación presentada           → Administración (neutral)
 *   vencido, trámite presentado ante el organismo → organismo externo (neutral)
 *   vencido, a cargo del vigilador           → vigilador (tuvo el aviso de 30 días)
 *   credencial vencida/faltante sin trámite  → Administración (abre la renovación)
 *   trámite en curso con pasos del empleado demorados → vigilador
 *
 * Nota (1-10) = 10 × cumple / (cumple + incumplimientos propios), con piso 1.
 * Si no cuenta nada (todo neutral o sin tipos): null = «Sin evaluar», NUNCA 0.
 *
 * ── Habilitación legal ───────────────────────────────────────────────────────
 * La credencial vigente es un REQUISITO, no un puntaje: se resuelve en
 * compatibilidad (advertencia grave si el objetivo la exige; nunca bloquea).
 * La regla existente se respeta tal cual: sólo una credencial REGISTRADA
 * cuenta como habilitación; los «6 meses» de antecedentes son una referencia
 * de seguimiento, no un vencimiento (ver 20261015120000_habilitaciones.sql).
 */

import {
  situacionDeTipo, sumarDias, DIAS_AVISO_VENCIMIENTO,
  type DocumentoLegajo, type SituacionBase, type SituacionMarcada, type TipoDocumento,
} from '@/lib/documentacion'

export type ResponsableDoc = 'vigilador' | 'administracion' | 'organismo'
export type EfectoDoc = 'cumple' | 'incumple' | 'neutral' | 'no_cuenta'

export interface ItemDocumental {
  tipo: string
  nombre: string
  base: SituacionBase
  efecto: EfectoDoc
  /** Quién tiene que moverse para que quede en regla (null si está en regla). */
  responsable: ResponsableDoc | null
  motivo: string
  /** Desde cuándo está esperando (fecha ISO), si corresponde. */
  desde: string | null
  /** Días que lleva esperando. */
  dias: number | null
  /** Falta y Administración todavía no lo pidió. */
  noSolicitado?: boolean
  /** Vence en ≤ 30 días o ya venció. */
  alerta: 'vencido' | 'por_vencer' | 'falta' | null
  /** Incumplimiento por gracia vencida que todavía no tiene efectos definitivos (§9). */
  aVerificar?: boolean
}

export interface TramiteHabilitacion {
  estado: 'en_curso' | 'presentado' | 'emitido' | 'cancelado'
  abierto_at: string
  presentado_at: string | null
  /** Pasos pendientes con su responsable y desde cuándo. */
  pasosPendientes?: Array<{ paso: string; responsable_rol: string; desde: string | null }>
}

export interface CredencialRegistrada {
  vence_el: string
  anulada_at?: string | null
}

export interface EntradaDocumental {
  tipos: TipoDocumento[]
  documentos: DocumentoLegajo[]
  situaciones: SituacionMarcada[]
  hoy: string
  graciaDias: number
  /** §9: false (por defecto) → lo vencido por gracia queda «a verificar» y no resta. */
  efectosDefinitivos?: boolean
  /**
   * La persona puede dejar su constancia en la app. false → lo que espera su
   * aceptación no se le imputa (falla o configuración del sistema, no del vigilador).
   */
  aceptacionHabilitada?: boolean
  /**
   * Fecha del aviso «para confirmar» por documento (documentacion_alertas).
   * Si se informa, el plazo de la constancia corre desde el aviso y no desde
   * la carga; sin aviso todavía, no corre. undefined = criterio anterior.
   */
  avisosConformidad?: Record<string, string>
  tramite?: TramiteHabilitacion | null
  credenciales?: CredencialRegistrada[]
}

export interface ResultadoDocumental {
  nota: number | null
  items: ItemDocumental[]
  cumple: number
  incumple: number
  neutrales: number
  /** Demoras a cargo de Administración (pasada la gracia). */
  demorasAdministracion: number
  /** Esperando a un organismo externo (trámite presentado). */
  demorasExternas: number
  /** Incumplimientos por gracia vencida pendientes de verificación (no restan). */
  aVerificar: number
  /** Credencial registrada vigente HOY (requisito legal, aparte de la nota). */
  credencialVigente: boolean
  /** Vence de la credencial vigente, si hay. */
  credencialVence: string | null
  /** Alertas listas para mostrar (programación, compatibilidad, Revisión Operativa). */
  alertas: string[]
}

export function diasEntre(desdeIso: string, hastaIso: string): number {
  const a = Date.UTC(+desdeIso.slice(0, 4), +desdeIso.slice(5, 7) - 1, +desdeIso.slice(8, 10))
  const b = Date.UTC(+hastaIso.slice(0, 4), +hastaIso.slice(5, 7) - 1, +hastaIso.slice(8, 10))
  return Math.round((b - a) / 86400000)
}

const fechaDe = (x: string | null | undefined) => (x ? x.slice(0, 10) : null)

/** Credencial registrada, no anulada, vigente en `hoy`. */
export function credencialVigente(creds: CredencialRegistrada[] | undefined, hoy: string): CredencialRegistrada | null {
  const v = (creds || []).filter(c => !c.anulada_at && c.vence_el >= hoy).sort((a, b) => b.vence_el.localeCompare(a.vence_el))
  return v[0] ?? null
}

function itemDe(t: TipoDocumento, e: EntradaDocumental): ItemDocumental {
  const s = situacionDeTipo(t, e.documentos, e.hoy, e.situaciones)
  const base = s.base
  const it = (efecto: EfectoDoc, responsable: ResponsableDoc | null, motivo: string, desde: string | null = null, alerta: ItemDocumental['alerta'] = null): ItemDocumental => ({
    tipo: t.codigo, nombre: t.nombre, base, efecto, responsable, motivo, desde,
    dias: desde ? Math.max(0, diasEntre(desde, e.hoy)) : null, alerta,
  })
  const vencido = (desde: string | null) => desde !== null && diasEntre(desde, e.hoy) > e.graciaDias

  if (base === 'no_corresponde') return it('no_cuenta', null, 'Administración marcó que no corresponde.')
  if (base === 'validado') return it('cumple', null, 'En regla.')
  if (base === 'por_vencer') return it('cumple', 'vigilador', `Vence el ${s.vigentes[0]?.vence_el}: renovarlo antes.`, null, 'por_vencer')

  const p = s.pendiente
  // Lo que ya está en manos de Administración nunca cuenta en contra.
  if (base === 'presentado' || p?.estado === 'pendiente_revision') {
    return it('neutral', 'administracion', 'Presentado: espera la revisión de Administración.', fechaDe(p?.confirmado_at ?? p?.creado_at), base === 'vencido' ? 'vencido' : null)
  }
  if (p?.estado === 'observado') {
    return it('neutral', 'administracion', 'La persona hizo una observación: la resuelve Administración.', fechaDe(p.respondido_at ?? p.creado_at), base === 'vencido' ? 'vencido' : 'falta')
  }

  // Credencial vencida o faltante con trámite de habilitación: depende del trámite.
  if (t.codigo === 'credencial' && e.tramite && (e.tramite.estado === 'presentado' || e.tramite.estado === 'en_curso')) {
    if (e.tramite.estado === 'presentado') {
      return it('neutral', 'organismo', 'Trámite presentado ante el organismo: se espera la emisión.', fechaDe(e.tramite.presentado_at ?? e.tramite.abierto_at), base === 'vencido' ? 'vencido' : 'falta')
    }
    const propios = (e.tramite.pasosPendientes || []).filter(x => x.responsable_rol === 'empleado')
    const desdePropio = propios.map(x => fechaDe(x.desde) ?? fechaDe(e.tramite!.abierto_at)!).sort()[0] ?? null
    if (propios.length && vencido(desdePropio)) {
      return it('incumple', 'vigilador', `Trámite de habilitación demorado por pasos a su cargo: ${propios.map(x => x.paso).join(', ')}.`, desdePropio, base === 'vencido' ? 'vencido' : 'falta')
    }
    return it('neutral', propios.length ? 'vigilador' : 'administracion', propios.length ? 'Trámite en curso, en plazo.' : 'Trámite en curso: pasos a cargo de la empresa.', fechaDe(e.tramite.abierto_at), base === 'vencido' ? 'vencido' : 'falta')
  }

  // Credencial vencida o faltante SIN trámite: la renovación la tramita la
  // empresa (habilitacion_pasos_catalogo: turnos, presentación); primero hay
  // que abrir el trámite. No cuenta contra el vigilador; sí queda la alerta legal.
  if (t.codigo === 'credencial' && (base === 'vencido' || base === 'falta') && !(p?.estado === 'pendiente_aceptacion' || p?.estado === 'rechazado')) {
    return it('neutral', 'administracion', base === 'vencido' ? 'Credencial vencida: falta abrir el trámite de renovación.' : 'Sin credencial: falta abrir el trámite de habilitación.', s.vigentes[0]?.vence_el ?? null, base === 'vencido' ? 'vencido' : 'falta')
  }

  // Esperando a la persona.
  if (p?.estado === 'pendiente_aceptacion' || p?.estado === 'rechazado') {
    const desde = fechaDe(p.estado === 'rechazado' ? (p.revisado_at ?? p.creado_at) : (p.creado_at ?? p.confirmado_at))
    const que = p.estado === 'rechazado' ? 'Rechazado: tiene que volver a presentarlo.' : 'Cargado por Administración: falta su constancia.'
    if (p.estado === 'pendiente_aceptacion' && e.aceptacionHabilitada === false && (base === 'vencido' || base === 'falta' || base === 'no_cargado')) {
      return it('neutral', 'administracion', `${que} La sección Documentación no está habilitada para el personal: no puede dar su constancia en la app.`, desde, base === 'vencido' ? 'vencido' : 'falta')
    }
    let desdePlazo = desde
    if (p.estado === 'pendiente_aceptacion' && e.avisosConformidad) {
      const aviso = e.avisosConformidad[p.id]
      if (!aviso && (base === 'vencido' || base === 'falta' || base === 'no_cargado')) {
        return it('neutral', 'administracion', `${que} Todavía no recibió el aviso: el plazo no empezó.`, null, base === 'vencido' ? 'vencido' : 'falta')
      }
      desdePlazo = fechaDe(aviso)
    }
    if (base === 'vencido' || base === 'falta' || base === 'no_cargado') {
      return it(vencido(desdePlazo) ? 'incumple' : 'neutral', 'vigilador', vencido(desdePlazo) ? `${que} Pasó el plazo de ${e.graciaDias} días.` : `${que} En plazo.`, desdePlazo, base === 'vencido' ? 'vencido' : 'falta')
    }
  }

  if (base === 'vencido') {
    const venceEl = s.vigentes[0]?.vence_el ?? null
    if (!t.sube_vigilador) return it('neutral', 'administracion', `Vencido el ${venceEl}: lo renueva Administración.`, venceEl, 'vencido')
    return it('incumple', 'vigilador', `Vencido el ${venceEl} sin renovación presentada (tuvo el aviso de ${DIAS_AVISO_VENCIMIENTO} días).`, venceEl, 'vencido')
  }

  if (base === 'falta') {
    if (!t.sube_vigilador) return it('neutral', 'administracion', 'Falta: lo carga Administración.', null, 'falta')
    if (s.marca?.situacion === 'solicitado') {
      const desde = fechaDe(s.marca.at)
      return vencido(desde)
        ? it('incumple', 'vigilador', `Solicitado y sin presentar después de ${e.graciaDias} días.`, desde, 'falta')
        : it('neutral', 'vigilador', 'Solicitado: en plazo.', desde, 'falta')
    }
    return { ...it('neutral', 'administracion', 'Falta y todavía no se le solicitó: no cuenta en su contra.', null, 'falta'), noSolicitado: true }
  }

  return it('no_cuenta', null, 'No obligatorio.')
}

/** Evaluación documental de UN vigilador. Pura. */
export function evaluarDocumental(e: EntradaDocumental): ResultadoDocumental {
  const items = e.tipos.filter(t => t.requisito === 'obligatorio' && t.activo !== false).map(t => itemDe(t, e))
    .map(i => (i.efecto === 'incumple' && !e.efectosDefinitivos
      ? { ...i, efecto: 'neutral' as const, aVerificar: true, motivo: `${i.motivo} A verificar: la regla de gracia todavía no tiene efectos definitivos.` }
      : i))
  const cumple = items.filter(i => i.efecto === 'cumple').length
  const incumple = items.filter(i => i.efecto === 'incumple').length
  const neutrales = items.filter(i => i.efecto === 'neutral').length
  const nota = cumple + incumple === 0 ? null : Math.max(1, Math.round((10 * cumple / (cumple + incumple)) * 100) / 100)
  const cred = credencialVigente(e.credenciales, e.hoy)

  const alertas: string[] = []
  if (!cred) alertas.push('Sin credencial de vigilador vigente registrada.')
  else if (cred.vence_el <= sumarDias(e.hoy, DIAS_AVISO_VENCIMIENTO)) alertas.push(`La credencial vence el ${cred.vence_el}.`)
  for (const i of items) {
    if (i.tipo === 'credencial') continue // ya cubierta por la credencial registrada
    if (i.alerta === 'vencido') alertas.push(`${i.nombre}: vencido.`)
    else if (i.alerta === 'falta' && i.efecto === 'incumple') alertas.push(`${i.nombre}: solicitado y sin presentar.`)
  }

  return {
    nota, items, cumple, incumple, neutrales,
    demorasAdministracion: items.filter(i => i.efecto === 'neutral' && i.responsable === 'administracion' && (i.dias ?? 0) > e.graciaDias).length,
    demorasExternas: items.filter(i => i.responsable === 'organismo').length,
    aVerificar: items.filter(i => i.aVerificar).length,
    credencialVigente: !!cred,
    credencialVence: cred?.vence_el ?? null,
    alertas,
  }
}

// ── Indicadores ──────────────────────────────────────────────────────────────

export interface IndicadoresDocumentales {
  personas: number
  /** Personal: todo lo obligatorio en regla (sin pendientes de ningún tipo). */
  completos: number
  conVencidos: number
  conPorVencer: number
  conFaltantes: number
  sinCredencialVigente: number
  /** Incumplimientos atribuibles al vigilador (cuentan en su nota). */
  incumplimientosPersonales: number
  /** Gestión administrativa. */
  esperandoRevision: number
  demorasAdministracion: number
  solicitadosSinRespuesta: number
  /** Obligatorios que faltan y Administración todavía no pidió (no cuentan contra nadie en la nota). */
  faltantesNoSolicitados: number
  esperandoOrganismo: number
  /** Promedio de días de lo que espera a Administración. */
  diasPromedioAdministracion: number | null
}

export function indicadoresDocumentales(res: ResultadoDocumental[], graciaDias: number): IndicadoresDocumentales {
  const r: IndicadoresDocumentales = {
    personas: res.length, completos: 0, conVencidos: 0, conPorVencer: 0, conFaltantes: 0, sinCredencialVigente: 0,
    incumplimientosPersonales: 0, esperandoRevision: 0, demorasAdministracion: 0, solicitadosSinRespuesta: 0, faltantesNoSolicitados: 0,
    esperandoOrganismo: 0, diasPromedioAdministracion: null,
  }
  const diasAdm: number[] = []
  for (const x of res) {
    const enRegla = x.items.every(i => i.efecto === 'cumple' || i.efecto === 'no_cuenta')
    if (enRegla && x.items.length) r.completos++
    if (x.items.some(i => i.alerta === 'vencido')) r.conVencidos++
    if (x.items.some(i => i.alerta === 'por_vencer')) r.conPorVencer++
    if (x.items.some(i => i.alerta === 'falta')) r.conFaltantes++
    if (!x.credencialVigente) r.sinCredencialVigente++
    r.incumplimientosPersonales += x.incumple
    r.demorasAdministracion += x.demorasAdministracion
    r.esperandoOrganismo += x.demorasExternas
    for (const i of x.items) {
      if (i.base === 'presentado') r.esperandoRevision++
      if (i.noSolicitado) r.faltantesNoSolicitados++
      if (i.responsable === 'vigilador' && i.alerta === 'falta' && i.desde && (i.dias ?? 0) > graciaDias) r.solicitadosSinRespuesta++
      if (i.efecto === 'neutral' && i.responsable === 'administracion' && i.dias !== null) diasAdm.push(i.dias)
    }
  }
  if (diasAdm.length) r.diasPromedioAdministracion = Math.round((diasAdm.reduce((a, b) => a + b, 0) / diasAdm.length) * 10) / 10
  return r
}

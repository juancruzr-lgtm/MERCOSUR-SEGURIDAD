import { describe, expect, it } from 'vitest'
import { CONFIG_INICIAL, validarConfig } from '@/lib/evaluacion-integral/config'
import { evaluarDocumental, indicadoresDocumentales, type EntradaDocumental } from '@/lib/evaluacion-integral/documental'
import { riesgoAsignacion, requiereAdvertencia, validarExcepcion, type EntradaAsignacion } from '@/lib/evaluacion-integral/compatibilidad'
import { evaluarVigilador } from '@/lib/evaluacion-integral/puntaje'
import { indexar, notasDeVigilador, type DatosMotor } from '@/lib/evaluacion-integral/motor'
import type { DocumentoLegajo, TipoDocumento } from '@/lib/documentacion'

const HOY = '2026-12-02'

function tipo(codigo: string, extra: Partial<TipoDocumento> = {}): TipoDocumento {
  return {
    codigo, nombre: codigo.toUpperCase(), ayuda: null, orden: 1, requisito: 'obligatorio', etapa: 'ingreso', caras: null,
    multiple: false, campo_fecha: 'no', etiqueta_fecha: '', campo_vencimiento: 'no', vigencia_meses: null,
    etiqueta_detalle: null, sube_vigilador: true, sensibilidad: 'comun', constancia: 'ninguna', texto_constancia: null,
    referencia: null, ...extra,
  }
}
let n = 0
function doc(t: string, estado: DocumentoLegajo['estado'], extra: Partial<DocumentoLegajo> = {}): DocumentoLegajo {
  n++
  return { id: `d${n}`, tipo: t, detalle: null, fecha_emision: null, vence_el: null, origen: 'vigilador', estado, creado_at: '2026-11-01T12:00:00Z', confirmado_at: '2026-11-01T12:00:00Z', ...extra }
}
const base = (x: Partial<EntradaDocumental>): EntradaDocumental => ({ tipos: [], documentos: [], situaciones: [], hoy: HOY, graciaDias: 15, efectosDefinitivos: true, ...x })

describe('pesos con la octava dimensión', () => {
  it('suman 100 % y documental pesa 10 %', () => {
    expect(validarConfig(CONFIG_INICIAL)).toEqual([])
    expect(CONFIG_INICIAL.pesosCompetencias).toEqual({
      responsabilidad: 0.20, aptitud_seguridad: 0.25, predisposicion: 0.15, comunicacion: 0.10,
      presencia: 0.10, iniciativa: 0.05, preparacion_tecnica: 0.05, cumplimiento_documental: 0.10,
    })
  })
})

describe('cumplimiento documental: estado efectivo ≠ responsabilidad', () => {
  it('todo validado → 10', () => {
    const r = evaluarDocumental(base({ tipos: [tipo('dni'), tipo('cuil')], documentos: [doc('dni', 'aprobado'), doc('cuil', 'aprobado')] }))
    expect(r.nota).toBe(10)
    expect(r.incumple).toBe(0)
  })

  it('presentado y esperando revisión de Administración NO resta, aunque lleve meses', () => {
    const r = evaluarDocumental(base({ tipos: [tipo('dni'), tipo('cuil')], documentos: [doc('dni', 'aprobado'), doc('cuil', 'pendiente_revision', { confirmado_at: '2026-08-01T12:00:00Z' })] }))
    expect(r.nota).toBe(10)
    const it2 = r.items.find(i => i.tipo === 'cuil')!
    expect(it2.efecto).toBe('neutral')
    expect(it2.responsable).toBe('administracion')
    expect(r.demorasAdministracion).toBe(1)
  })

  it('falta sin que nadie se lo haya pedido → neutral (Administración)', () => {
    const r = evaluarDocumental(base({ tipos: [tipo('dni'), tipo('domicilio')], documentos: [doc('dni', 'aprobado')] }))
    expect(r.items.find(i => i.tipo === 'domicilio')).toMatchObject({ efecto: 'neutral', responsable: 'administracion', noSolicitado: true })
    expect(indicadoresDocumentales([r], 15).faltantesNoSolicitados).toBe(1)
    expect(r.nota).toBe(10)
  })

  it('falta solicitada: en plazo neutral, pasada la gracia cuenta en contra', () => {
    const t = [tipo('dni'), tipo('domicilio')]
    const d = [doc('dni', 'aprobado')]
    const enPlazo = evaluarDocumental(base({ tipos: t, documentos: d, situaciones: [{ tipo: 'domicilio', situacion: 'solicitado', motivo: null, at: '2026-11-25T12:00:00Z' }] }))
    expect(enPlazo.items.find(i => i.tipo === 'domicilio')!.efecto).toBe('neutral')
    const vencida = evaluarDocumental(base({ tipos: t, documentos: d, situaciones: [{ tipo: 'domicilio', situacion: 'solicitado', motivo: null, at: '2026-10-01T12:00:00Z' }] }))
    expect(vencida.items.find(i => i.tipo === 'domicilio')).toMatchObject({ efecto: 'incumple', responsable: 'vigilador' })
    expect(vencida.nota).toBe(5)
  })

  it('lo que carga Administración nunca cuenta contra el vigilador', () => {
    const r = evaluarDocumental(base({ tipos: [tipo('dni'), tipo('alta_arca', { sube_vigilador: false })], documentos: [doc('dni', 'aprobado')] }))
    expect(r.items.find(i => i.tipo === 'alta_arca')).toMatchObject({ efecto: 'neutral', responsable: 'administracion' })
  })

  it('vencido a cargo del vigilador sin renovación presentada → incumple; con renovación presentada → neutral', () => {
    const t = [tipo('estudios_medicos', { campo_vencimiento: 'declarado' })]
    const v = doc('estudios_medicos', 'aprobado', { vence_el: '2026-11-10' })
    expect(evaluarDocumental(base({ tipos: t, documentos: [v] })).items[0]).toMatchObject({ efecto: 'incumple', alerta: 'vencido' })
    const conRenov = evaluarDocumental(base({ tipos: t, documentos: [v, doc('estudios_medicos', 'pendiente_revision', { confirmado_at: '2026-11-20T12:00:00Z' })] }))
    expect(conRenov.items[0]).toMatchObject({ efecto: 'neutral', responsable: 'administracion', alerta: 'vencido' })
  })

  it('credencial vencida con trámite presentado ante el organismo → demora externa, neutral', () => {
    const t = [tipo('credencial', { campo_vencimiento: 'declarado' })]
    const r = evaluarDocumental(base({
      tipos: t, documentos: [doc('credencial', 'aprobado', { vence_el: '2026-10-01' })],
      tramite: { estado: 'presentado', abierto_at: '2026-08-01T00:00:00Z', presentado_at: '2026-09-15' },
    }))
    expect(r.items[0]).toMatchObject({ efecto: 'neutral', responsable: 'organismo' })
    expect(r.demorasExternas).toBe(1)
    expect(r.nota).toBeNull() // nada cuenta: «Sin evaluar», nunca 0
  })

  it('trámite en curso demorado por pasos del empleado → incumple', () => {
    const r = evaluarDocumental(base({
      tipos: [tipo('credencial')],
      tramite: { estado: 'en_curso', abierto_at: '2026-09-01T00:00:00Z', presentado_at: null, pasosPendientes: [{ paso: 'antecedentes_rnr', responsable_rol: 'empleado', desde: '2026-09-01T00:00:00Z' }] },
    }))
    expect(r.items[0]).toMatchObject({ efecto: 'incumple', responsable: 'vigilador' })
    const deAdm = evaluarDocumental(base({
      tipos: [tipo('credencial')],
      tramite: { estado: 'en_curso', abierto_at: '2026-09-01T00:00:00Z', presentado_at: null, pasosPendientes: [{ paso: 'turno_estudios', responsable_rol: 'administracion', desde: '2026-09-01T00:00:00Z' }] },
    }))
    expect(deAdm.items[0]).toMatchObject({ efecto: 'neutral', responsable: 'administracion' })
  })

  it('credencial vencida SIN trámite: la renovación la abre la empresa → neutral, con alerta', () => {
    const r = evaluarDocumental(base({ tipos: [tipo('dni'), tipo('credencial', { campo_vencimiento: 'declarado' })], documentos: [doc('dni', 'aprobado'), doc('credencial', 'aprobado', { vence_el: '2026-09-01' })] }))
    expect(r.items.find(i => i.tipo === 'credencial')).toMatchObject({ efecto: 'neutral', responsable: 'administracion', alerta: 'vencido' })
    expect(r.nota).toBe(10)
    expect(r.alertas).toContain('Sin credencial de vigilador vigente registrada.')
  })

  it('para aceptar: en plazo neutral, después incumple', () => {
    const t = [tipo('acta', { sube_vigilador: false })]
    const reciente = evaluarDocumental(base({ tipos: t, documentos: [doc('acta', 'pendiente_aceptacion', { origen: 'administracion', creado_at: '2026-11-28T12:00:00Z' })] }))
    expect(reciente.items[0].efecto).toBe('neutral')
    const viejo = evaluarDocumental(base({ tipos: t, documentos: [doc('acta', 'pendiente_aceptacion', { origen: 'administracion', creado_at: '2026-09-01T12:00:00Z' })] }))
    expect(viejo.items[0]).toMatchObject({ efecto: 'incumple', responsable: 'vigilador' })
  })

  it('§9: sin efectos definitivos (por defecto), la gracia vencida queda «a verificar» y no resta', () => {
    const t = [tipo('dni', { sube_vigilador: false })]
    // Caso de los 17 DNI cargados por Administración el 18/11, gracia de 15 días → 04/12.
    const dni = [doc('dni', 'pendiente_aceptacion', { origen: 'administracion', creado_at: '2026-11-18T12:00:00Z' })]
    const r = evaluarDocumental({ ...base({ tipos: t, documentos: dni, hoy: '2026-12-05' }), efectosDefinitivos: undefined })
    expect(r.items[0]).toMatchObject({ efecto: 'neutral', aVerificar: true, responsable: 'vigilador' })
    expect(r.nota).toBeNull()
    expect(r.aVerificar).toBe(1)
    expect(CONFIG_INICIAL.documentalEfectosDefinitivos).toBe(false)
    const definitivo = evaluarDocumental(base({ tipos: t, documentos: dni, hoy: '2026-12-05' }))
    expect(definitivo.items[0].efecto).toBe('incumple')
  })

  it('§5 cierre: si el personal no puede responder en la app, lo pendiente de su constancia no se le imputa ni con efectos definitivos', () => {
    const t = [tipo('dni', { sube_vigilador: false })]
    const dni = [doc('dni', 'pendiente_aceptacion', { origen: 'administracion', creado_at: '2026-11-18T12:00:00Z' })]
    const r = evaluarDocumental(base({ tipos: t, documentos: dni, hoy: '2026-12-20', aceptacionHabilitada: false }))
    expect(r.items[0]).toMatchObject({ efecto: 'neutral', responsable: 'administracion' })
    expect(r.items[0].motivo).toMatch(/no está habilitada/)
    expect(evaluarDocumental(base({ tipos: t, documentos: dni, hoy: '2026-12-20' })).items[0].efecto).toBe('incumple')
  })

  it('el plazo de la constancia corre desde el aviso, no desde la carga; sin aviso no corre', () => {
    const t = [tipo('dni', { sube_vigilador: false })]
    const dni = [doc('dni', 'pendiente_aceptacion', { origen: 'administracion', creado_at: '2026-11-18T12:00:00Z' })]
    const id = dni[0].id
    const sinAviso = evaluarDocumental(base({ tipos: t, documentos: dni, hoy: '2026-12-20', avisosConformidad: {} }))
    expect(sinAviso.items[0]).toMatchObject({ efecto: 'neutral', responsable: 'administracion' })
    const avisado = evaluarDocumental(base({ tipos: t, documentos: dni, hoy: '2026-12-10', avisosConformidad: { [id]: '2026-12-03T11:07:00Z' } }))
    expect(avisado.items[0]).toMatchObject({ efecto: 'neutral', responsable: 'vigilador' })
    const vencido = evaluarDocumental(base({ tipos: t, documentos: dni, hoy: '2026-12-20', avisosConformidad: { [id]: '2026-12-03T11:07:00Z' } }))
    expect(vencido.items[0].efecto).toBe('incumple')
  })

  it('no corresponde no cuenta; sin tipos → nota null', () => {
    const r = evaluarDocumental(base({ tipos: [tipo('codem')], situaciones: [{ tipo: 'codem', situacion: 'no_corresponde', motivo: 'x' }] }))
    expect(r.items[0].efecto).toBe('no_cuenta')
    expect(r.nota).toBeNull()
  })

  it('credencial: sólo la REGISTRADA cuenta como habilitación', () => {
    const sin = evaluarDocumental(base({ tipos: [tipo('dni')], documentos: [doc('dni', 'aprobado')] }))
    expect(sin.credencialVigente).toBe(false)
    expect(sin.alertas).toContain('Sin credencial de vigilador vigente registrada.')
    const con = evaluarDocumental(base({ tipos: [tipo('dni')], documentos: [doc('dni', 'aprobado')], credenciales: [{ vence_el: '2027-06-01' }] }))
    expect(con.credencialVigente).toBe(true)
    const anulada = evaluarDocumental(base({ tipos: [tipo('dni')], credenciales: [{ vence_el: '2027-06-01', anulada_at: '2026-11-01' }] }))
    expect(anulada.credencialVigente).toBe(false)
  })

  it('indicadores del personal y de la gestión administrativa', () => {
    const t = [tipo('dni'), tipo('cuil')]
    const a = evaluarDocumental(base({ tipos: t, documentos: [doc('dni', 'aprobado'), doc('cuil', 'aprobado')], credenciales: [{ vence_el: '2027-06-01' }] }))
    const b = evaluarDocumental(base({ tipos: t, documentos: [doc('dni', 'aprobado'), doc('cuil', 'pendiente_revision', { confirmado_at: '2026-10-01T12:00:00Z' })] }))
    const i = indicadoresDocumentales([a, b], 15)
    expect(i).toMatchObject({ personas: 2, completos: 1, sinCredencialVigente: 1, esperandoRevision: 1, demorasAdministracion: 1, incumplimientosPersonales: 0 })
  })
})

describe('integración con el puntaje y la asignación', () => {
  it('la nota documental entra en Administración y Aplicación, con su 10 %, sin duplicar el peso', () => {
    const datos: DatosMotor = {
      config: { ...CONFIG_INICIAL, documentalEfectosDefinitivos: true }, migracionPendiente: false,
      fuentesAO: [{ id: 'f1', fuente: 'administracion', periodo: '2026-11', vigilador_id: 'v', evaluador_id: 'adm', competencias: { responsabilidad: 8 }, criterios: {}, observaciones: null, estado: 'completa', updated_at: '2026-11-30' }],
      supervisionMensual: [], rapidas: [], desempeno: [], antecedentes: [], restricciones: [], disponibilidad: {},
      credencialVigente: new Set(), evalObjetivos: [],
      docTipos: [tipo('dni'), tipo('domicilio')],
      docDocumentos: [{ ...doc('dni', 'aprobado'), empleado_id: 'v' }],
      docSituaciones: [{ empleado_id: 'v', tipo: 'domicilio', situacion: 'solicitado', motivo: null, at: '2026-09-01T00:00:00Z' }],
      tramites: [], credenciales: [],
    }
    const i = indexar(datos, HOY)
    const notas = notasDeVigilador(i, 'v')
    const adm = notas.find(x => x.fuente === 'administracion')!
    expect(adm.competencias.cumplimiento_documental).toBe(5)
    const app = notas.find(x => x.fuente === 'aplicacion')!
    expect(app.competencias).toEqual({ cumplimiento_documental: 5 })
    const r = evaluarVigilador({ notas, fechaIso: HOY })
    const fAdm = r.fuentes.find(f => f.fuente === 'administracion')!
    // (0.20·8 + 0.10·5) / 0.30 = 7
    expect(fAdm.nota).toBe(7)
  })

  const entrada = (x: Partial<EntradaAsignacion> = {}): EntradaAsignacion => ({
    fecha: '2026-12-05', objetivoId: 'o', puestoId: null, franja: 'nocturno', categoriaVigilador: 'A',
    perfilVigilador: {} as never, antecedentes: [], restricciones: [], disponibilidad: null, habilitacionesVigilador: [],
    objetivo: { objetivo_id: 'o', puestoId: null, franja: null, puntaje: 85, categoria: 'A', cobertura: 1, provisional: false, factores: {}, necesidades: {} as never, riesgoCriticoConfirmado: false, habilitaciones: ['credencial_vigente'], dotacion: null, acompanamientoPosible: null } as never,
    ...x,
  })

  it('credencial faltante: advertencia grave aunque el vigilador sea A; no bloquea y admite justificación', () => {
    const r = riesgoAsignacion(entrada())
    expect(r.advertenciasGraves.join(' ')).toMatch(/credencial/i)
    expect(r.nivel).toBe('excepcional')
    expect(requiereAdvertencia(r)).toBe(true)
    expect(validarExcepcion(r, { motivo: 'sin_alternativa', justificacion: 'No hay nadie más disponible esta noche' })).toEqual([])
  })

  it('las alertas documentales se muestran pero no suben el nivel', () => {
    const r = riesgoAsignacion(entrada({ habilitacionesVigilador: ['credencial_vigente'], alertasDocumentales: ['ESTUDIOS_MEDICOS: vencido.'] }))
    expect(r.nivel).toBe('normal')
    expect(r.advertenciasDocumentales).toEqual(['ESTUDIOS_MEDICOS: vencido.'])
    expect(requiereAdvertencia(r)).toBe(true)
  })
})

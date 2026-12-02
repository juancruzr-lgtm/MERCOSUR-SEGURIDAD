import { describe, expect, it } from 'vitest'
import { CONFIG_INICIAL, validarConfig, normalizarConfig } from '@/lib/evaluacion-integral/config'
import { evaluarVigilador, notaDeFuente, topePorAntecedentes, type Antecedente } from '@/lib/evaluacion-integral/puntaje'
import { perfilObjetivo, franjaDeTurno, necesidadesSugeridas } from '@/lib/evaluacion-integral/objetivos'
import { compararCompetencias, riesgoAsignacion, requiereAdvertencia, validarExcepcion, ordenarAlternativas, type EntradaAsignacion } from '@/lib/evaluacion-integral/compatibilidad'
import { generarObligaciones, estadoObligacion, etapaAlerta, medidasPara, claveObligacion, avisosControlesHabilitados, type TurnoRiesgoso } from '@/lib/evaluacion-integral/controles'
import { competenciasDesdeCriterios, CRITERIOS_ADMINISTRACION, competenciasSupervisionMensual, fuenteSupervision, fuenteAplicacion, validarValoracionRapida } from '@/lib/evaluacion-integral/fuentes'
import { atribuirNovedad, esInfraestructura, esSinNovedad, sugiereAntecedente } from '@/lib/evaluacion-integral/novedades'

const todas = (v: number) => ({ responsabilidad: v, aptitud_seguridad: v, predisposicion: v, comunicacion: v, presencia: v, iniciativa: v, preparacion_tecnica: v, cumplimiento_documental: v })

describe('configuración', () => {
  it('la inicial es válida y nace en simulación', () => {
    expect(validarConfig(CONFIG_INICIAL)).toEqual([])
    expect(CONFIG_INICIAL.reglasActivas).toBe(false)
    expect(CONFIG_INICIAL.notificacionesActivas).toBe(false)
  })
  it('detecta pesos que no suman 100 %', () => {
    const c = normalizarConfig({ pesosFuentes: { administracion: 0.5, supervision: 0.3, operaciones: 0.2, aplicacion: 0.1 } })
    expect(validarConfig(c)).toContain('Los pesos de las fuentes deben sumar 100 %.')
  })
})

describe('puntaje integral', () => {
  it('con las cuatro fuentes es Adm×4 + Sup×3 + Op×2 + App×1', () => {
    const r = evaluarVigilador({
      fechaIso: '2026-11-30',
      notas: [
        { fuente: 'administracion', competencias: todas(9) },
        { fuente: 'supervision', competencias: todas(7) },
        { fuente: 'operaciones', competencias: todas(8) },
        { fuente: 'aplicacion', competencias: { responsabilidad: 5 } },
      ],
    })
    expect(r.puntaje).toBe(9 * 4 + 7 * 3 + 8 * 2 + 5 * 1)
    expect(r.cobertura).toBe(1)
    expect(r.provisional).toBe(false)
    expect(r.categoria).toBe('B')
  })
  it('la falta de información no cuenta como cero', () => {
    const r = evaluarVigilador({ fechaIso: '2026-11-30', notas: [{ fuente: 'supervision', competencias: { responsabilidad: 9, presencia: 9 } }] })
    expect(r.puntaje).toBe(90)
    expect(r.cobertura).toBe(0.3)
    expect(r.provisional).toBe(true)
    expect(r.categoria).toBe('A')
  })
  it('sólo Aplicación (10 %) no alcanza: Sin evaluar', () => {
    const r = evaluarVigilador({ fechaIso: '2026-11-30', notas: [{ fuente: 'aplicacion', competencias: { responsabilidad: 10 } }] })
    expect(r.puntaje).toBeNull()
    expect(r.categoria).toBe('sin_evaluar')
  })
  it('el peso de competencia se aplica una vez dentro de la fuente', () => {
    const f = notaDeFuente({ fuente: 'administracion', competencias: { responsabilidad: 10, preparacion_tecnica: 4 } })
    // (0.20·10 + 0.05·4) / 0.25 = 8,8 (pesos con la octava dimensión documental)
    expect(f.nota).toBe(8.8)
  })
  it('dos evaluaciones de la misma fuente se promedian antes de pesar', () => {
    const r = evaluarVigilador({
      fechaIso: '2026-11-30',
      notas: [
        { fuente: 'supervision', competencias: todas(6) },
        { fuente: 'supervision', competencias: todas(8) },
      ],
    })
    expect(r.puntaje).toBe(70)
  })
  it('muestra diferencias relevantes entre fuentes', () => {
    const r = evaluarVigilador({ fechaIso: '2026-11-30', notas: [{ fuente: 'administracion', competencias: todas(9) }, { fuente: 'supervision', competencias: todas(5) }] })
    expect(r.diferencias.some(d => d.competencia === 'global' && d.fuenteAlta === 'administracion')).toBe(true)
  })
})

describe('antecedentes críticos', () => {
  const grave = (id: string, estado: Antecedente['estado'] = 'confirmado', vigente_hasta: string | null = null): Antecedente =>
    ({ id, tipo: 'dormir', gravedad: 'grave', estado, fecha_hecho: '2026-11-10', vigente_hasta })
  const notasA = [{ fuente: 'administracion' as const, competencias: todas(9) }, { fuente: 'supervision' as const, competencias: todas(9) }]

  it('un grave vigente topea en B y muestra calculada y ajustada', () => {
    const r = evaluarVigilador({ fechaIso: '2026-11-30', notas: notasA, antecedentes: [grave('1')] })
    expect(r.categoriaCalculada).toBe('A')
    expect(r.categoria).toBe('B')
    expect(r.motivosAjuste[0]).toMatch(/máxima B/)
  })
  it('reincidencia grave vigente → C', () => {
    const r = evaluarVigilador({ fechaIso: '2026-11-30', notas: notasA, antecedentes: [grave('1'), grave('2')] })
    expect(r.categoria).toBe('C')
  })
  it('una observación a verificar no topea', () => {
    expect(topePorAntecedentes([grave('1', 'a_verificar')], '2026-11-30').tope).toBeNull()
  })
  it('un antecedente vencido no topea', () => {
    expect(topePorAntecedentes([grave('1', 'confirmado', '2026-10-31')], '2026-11-30').tope).toBeNull()
  })
})

describe('objetivos', () => {
  it('ABC por factores y riesgo crítico confirmado eleva a A', () => {
    const base = { objetivo_id: 'o', fuente: 'operaciones' as const, necesidades: {}, factores: { sensibilidad_comercial: 5, riesgo_seguridad: 5, consecuencias_incumplimiento: 5, complejidad_operativa: 5, exigencia_atencion_presencia: 5, necesidad_autonomia: 5 } }
    expect(perfilObjetivo({ evaluaciones: [base] }).categoria).toBe('C')
    const p = perfilObjetivo({ evaluaciones: [{ ...base, riesgo_critico_confirmado: true }] })
    expect(p.categoriaCalculada).toBe('C')
    expect(p.categoria).toBe('A')
  })
  it('el puesto/franja más específico reemplaza al general', () => {
    const general = { objetivo_id: 'o', fuente: 'operaciones' as const, necesidades: { aptitud_seguridad: 5 }, factores: { riesgo_seguridad: 5, sensibilidad_comercial: 5, consecuencias_incumplimiento: 5 } }
    const noche = { ...general, puesto_id: 'p1', franja: 'nocturno' as const, factores: { riesgo_seguridad: 10 }, necesidades: { aptitud_seguridad: 9 } }
    const p = perfilObjetivo({ evaluaciones: [general, noche], puestoId: 'p1', franja: 'nocturno' })
    expect(p.factores.riesgo_seguridad).toBe(10)
    expect(p.factores.sensibilidad_comercial).toBe(5)
    expect(p.necesidades.aptitud_seguridad).toBe(9)
    expect(perfilObjetivo({ evaluaciones: [general, noche], puestoId: 'p1', franja: 'diurno' }).factores.riesgo_seguridad).toBe(5)
  })
  it('falta de información → sin evaluar', () => {
    expect(perfilObjetivo({ evaluaciones: [{ objetivo_id: 'o', fuente: 'administracion', necesidades: {}, factores: { necesidad_autonomia: 9 } }] }).categoria).toBe('sin_evaluar')
  })
  it('franja por hora de inicio y necesidades sugeridas', () => {
    expect(franjaDeTurno('07:00')).toBe('diurno')
    expect(franjaDeTurno('19:00:00')).toBe('nocturno')
    expect(necesidadesSugeridas({ riesgo_seguridad: 9 }).aptitud_seguridad).toBe(8)
  })
})

// ── Compatibilidad y riesgo (incluye el caso Laromet) ───────────────────────

const objA = perfilObjetivo({ evaluaciones: [{ objetivo_id: 'lar', fuente: 'operaciones', necesidades: { aptitud_seguridad: 7, responsabilidad: 7 }, factores: { sensibilidad_comercial: 9, riesgo_seguridad: 8, consecuencias_incumplimiento: 9, complejidad_operativa: 7, exigencia_atencion_presencia: 7, necesidad_autonomia: 8 } }] })
const entrada = (x: Partial<EntradaAsignacion> = {}): EntradaAsignacion => ({
  fecha: '2026-12-05', objetivoId: 'lar', puestoId: null, franja: 'nocturno', categoriaVigilador: 'B',
  perfilVigilador: todas(7), antecedentes: [], restricciones: [], disponibilidad: null, habilitacionesVigilador: [], objetivo: objA, ...x,
})

describe('compatibilidad', () => {
  it('cumple / insuficiente / sin información y no definitivo si falta', () => {
    const c = compararCompetencias({ ...todas(7), aptitud_seguridad: null } as never, { ...todas(null as never), responsabilidad: 6, aptitud_seguridad: 8, presencia: 9 } as never)
    expect(c.cumplen).toEqual(['responsabilidad'])
    expect(c.insuficientes).toEqual(['presencia'])
    expect(c.sinInformacion).toEqual(['aptitud_seguridad'])
    expect(c.definitivo).toBe(false)
  })
  it('§11: vigilador sin evaluar en objetivo A → advertencia de información insuficiente (nunca «segura»)', () => {
    const r = riesgoAsignacion(entrada({ categoriaVigilador: 'sin_evaluar' }))
    expect(r.nivel).toBe('normal')
    expect(r.advertenciasGraves).toEqual([])
    expect(r.informacionInsuficiente).toMatch(/Información insuficiente/)
    expect(requiereAdvertencia(r)).toBe(true)
    expect(riesgoAsignacion(entrada({ categoriaVigilador: 'A' })).informacionInsuficiente).toBeNull()
    const sinPerfil = riesgoAsignacion(entrada({ categoriaVigilador: 'A', perfilVigilador: { ...todas(7), aptitud_seguridad: null } as never }))
    expect(sinPerfil.informacionInsuficiente).toMatch(/provisional/)
  })
  it('matriz: B en objetivo A → reforzado; A siempre normal', () => {
    expect(objA.categoria).toBe('A')
    expect(riesgoAsignacion(entrada()).nivel).toBe('reforzado')
    expect(riesgoAsignacion(entrada({ categoriaVigilador: 'A' })).nivel).toBe('normal')
    expect(riesgoAsignacion(entrada({ categoriaVigilador: 'C' })).requiereExcepcion).toBe(true)
  })
  it('Laromet: antecedente de dormir en objetivo sensible → excepcional, medidas de atención, no bloquea', () => {
    const r = riesgoAsignacion(entrada({ categoriaVigilador: 'A', antecedentes: [{ id: 'a', tipo: 'dormir', gravedad: 'grave', estado: 'confirmado', fecha_hecho: '2026-11-22', vigente_hasta: null }] }))
    expect(r.nivel).toBe('excepcional')
    expect(r.advertenciasGraves).toEqual([])
    expect(r.requiereExcepcion).toBe(true)
    expect(r.nivelControl).toBe('intensivo')
    expect(medidasPara(r.problemas, r.nivelControl)).toEqual(['supervision_imprevista', 'verificacion_atencion'])
  })
  it('decisión de Gerencia: restricción registrada y habilitación faltante son advertencias graves, no bloqueos', () => {
    const r = riesgoAsignacion(entrada({ restricciones: [{ id: 'r', objetivo_id: 'lar', motivo: 'Pedido del cliente', expresa: true }] }))
    expect(r.advertenciasGraves[0]).toMatch(/Restricción registrada: Pedido del cliente/)
    expect(r.nivel).toBe('critico')
    expect(requiereAdvertencia(r)).toBe(true)
    // La justificación se puede registrar (no es un bloqueo encubierto).
    expect(validarExcepcion(r, { motivo: 'sin_alternativa', justificacion: 'No hay otro vigilador disponible hoy' })).toEqual([])
    const h = riesgoAsignacion(entrada({ objetivo: { ...objA, habilitaciones: ['credencial'] } }))
    expect(h.advertenciasGraves[0]).toMatch(/habilitación/)
    expect(h.nivel).toBe('excepcional')
    expect(h.nivelControl).not.toBe('normal')
  })
  it('sólo la categoría ABC nunca bloquea', () => {
    expect(riesgoAsignacion(entrada({ categoriaVigilador: 'C' })).advertenciasGraves).toEqual([])
  })
  it('acompañamiento por personal A atenúa un nivel, pero no por debajo del antecedente', () => {
    expect(riesgoAsignacion(entrada({ companeros: ['A'] })).nivel).toBe('seguimiento')
    const r = riesgoAsignacion(entrada({ companeros: ['A'], antecedentes: [{ id: 'a', tipo: 'dormir', gravedad: 'grave', estado: 'confirmado', fecha_hecho: '2026-11-22', vigente_hasta: null }] }))
    expect(r.nivel).toBe('excepcional')
  })
  it('disponibilidad declarada advierte sin bloquear', () => {
    const r = riesgoAsignacion(entrada({ categoriaVigilador: 'A', disponibilidad: { nocturna: false } }))
    expect(r.advertenciasDisponibilidad.length).toBe(1)
    expect(r.advertenciasGraves).toEqual([])
  })
  it('justificación corta rechazada; alternativas ordenadas por menor riesgo', () => {
    const r = riesgoAsignacion(entrada({ categoriaVigilador: 'C' }))
    expect(validarExcepcion(r, { motivo: 'otro', justificacion: 'corta' }).length).toBe(1)
    const orden = ordenarAlternativas([
      { vigilador_id: 'c', nombre: 'C', riesgo: r },
      { vigilador_id: 'a', nombre: 'A', riesgo: riesgoAsignacion(entrada({ categoriaVigilador: 'A' })) },
    ])
    expect(orden[0].vigilador_id).toBe('a')
  })
})

describe('controles obligatorios', () => {
  const turno = (id: string, fecha: string, nivel: TurnoRiesgoso['nivel'] = 'reforzado', excepcion_id: string | null = null): TurnoRiesgoso => ({
    turno_id: id, vigilador_id: 'v', objetivo_id: 'lar', puesto_id: null, fecha,
    inicio: `${fecha}T19:00:00-03:00`, fin: `${fecha}T23:59:00-03:00`, nivel, problemas: ['dormir'], motivos: ['x'], supervisor_responsable_id: 's', excepcion_id,
  })
  const semana = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11']

  it('reforzado: 1 turno por semana, con las dos medidas del problema', () => {
    const o = generarObligaciones({ turnos: semana.map((f, i) => turno(`t${i}`, f)), semilla: 's' })
    expect(new Set(o.map(x => x.turno_id)).size).toBe(1)
    expect(o.map(x => x.tipo_control).sort()).toEqual(['supervision_imprevista', 'verificacion_atencion'])
  })
  it('crítico: todos los turnos; con excepción: siempre', () => {
    expect(new Set(generarObligaciones({ turnos: semana.map((f, i) => turno(`t${i}`, f, 'critico')), semilla: 's' }).map(x => x.turno_id)).size).toBe(5)
    const o = generarObligaciones({ turnos: [turno('a', semana[0]), turno('b', semana[1], 'reforzado', 'exc')], semilla: 's' })
    expect(o.some(x => x.turno_id === 'b')).toBe(true)
  })
  it('el mínimo del protocolo manda si es mayor', () => {
    const o = generarObligaciones({ turnos: semana.map((f, i) => turno(`t${i}`, f)), semilla: 's', minimoProtocolo: () => 3 })
    expect(new Set(o.map(x => x.turno_id)).size).toBe(3)
  })
  it('idempotente: no duplica lo ya existente ni controles equivalentes', () => {
    const t = [turno('t1', semana[0], 'critico'), { ...turno('t1', semana[0], 'critico'), problemas: ['dormir', 'abandono'] as never }]
    const o = generarObligaciones({ turnos: t, semilla: 's' })
    expect(o.length).toBe(2)
    const otra = generarObligaciones({ turnos: [turno('t1', semana[0], 'critico')], semilla: 's', yaExistentes: new Set(o.map(x => x.clave)) })
    expect(otra.length).toBe(0)
    expect(claveObligacion('t1', 'v', 'verificacion_atencion')).toBe('cpo:t1:v:verificacion_atencion')
  })
  it('el sorteo cambia con la semilla (imprevisible sin la semilla)', () => {
    const elegido = (s: string) => generarObligaciones({ turnos: semana.map((f, i) => turno(`t${i}`, f)), semilla: s })[0].turno_id
    const vistos = new Set(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map(elegido))
    expect(vistos.size).toBeGreaterThan(1)
  })

  const hechos = { plazo_desde: '2026-12-07T19:00:00-03:00', plazo_hasta: '2026-12-07T23:59:00-03:00', requiere_visita: true, estado_turno: 'programado', vigilador_sigue_asignado: true, asistio: true, supervisionesValidas: [] as Array<{ id: string; created_at: string }>, evidenciaRemota: false, excepcionAutorizada: false }
  const despues = new Date('2026-12-08T06:00:00-03:00').getTime()

  it('estados: cumplido con supervisión en plazo, vencido sin ella', () => {
    expect(estadoObligacion({ ...hechos, supervisionesValidas: [{ id: 's1', created_at: '2026-12-07T21:00:00-03:00' }] }, despues)).toMatchObject({ estado: 'cumplido', evidencia: 's1' })
    expect(estadoObligacion(hechos, despues).estado).toBe('vencido')
    expect(estadoObligacion(hechos, new Date('2026-12-07T22:00:00-03:00').getTime()).estado).toBe('pendiente')
  })
  it('§12: un texto no cumple un control presencial; sí uno remoto; la excepción autorizada sí', () => {
    expect(estadoObligacion({ ...hechos, evidenciaRemota: true }, despues).estado).toBe('vencido')
    expect(estadoObligacion({ ...hechos, requiere_visita: false, evidenciaRemota: true }, despues).estado).toBe('cumplido')
    expect(estadoObligacion({ ...hechos, excepcionAutorizada: true }, despues)).toMatchObject({ estado: 'cumplido', evidencia: null })
  })
  it('supervisión sin ubicación verificable → a verificar; confirmada por Operaciones → cumplido', () => {
    const sv = [{ id: 's1', created_at: '2026-12-07T21:00:00-03:00', ubicacionVerificada: false }]
    expect(estadoObligacion({ ...hechos, supervisionesValidas: sv }, despues)).toMatchObject({ estado: 'a_verificar', evidencia: 's1' })
    expect(estadoObligacion({ ...hechos, supervisionesValidas: sv, ubicacionConfirmada: true }, despues).estado).toBe('cumplido')
  })
  it('cobertura efectiva: sin determinar → a verificar (nunca «no prestó» por falta de registro)', () => {
    expect(estadoObligacion({ ...hechos, asistio: null }, despues).motivo).toMatch(/no determinada/)
  })
  it('no da por incumplido sin verificar condiciones', () => {
    expect(estadoObligacion({ ...hechos, asistio: null }, despues).estado).toBe('a_verificar')
    expect(estadoObligacion({ ...hechos, asistio: false }, despues).estado).toBe('no_aplica')
    expect(estadoObligacion({ ...hechos, estado_turno: 'reemplazado' }, despues).estado).toBe('no_aplica')
    expect(estadoObligacion({ ...hechos, vigilador_sigue_asignado: false }, despues).estado).toBe('no_aplica')
  })
  it('leer la alerta no la resuelve', () => {
    expect(etapaAlerta({ reconocida_at: 'x', intervenida_at: null, cumplida_at: null, riesgo_resuelto_at: null })).toBe('reconocida')
    expect(etapaAlerta({ reconocida_at: 'x', intervenida_at: 'y', cumplida_at: 'z', riesgo_resuelto_at: null })).toBe('cumplida')
  })
  it('avisos apagados salvo variable + configuración activa', () => {
    expect(avisosControlesHabilitados(CONFIG_INICIAL, '1')).toBe(false)
    expect(avisosControlesHabilitados({ ...CONFIG_INICIAL, reglasActivas: true, notificacionesActivas: true }, undefined)).toBe(false)
    expect(avisosControlesHabilitados({ ...CONFIG_INICIAL, reglasActivas: true, notificacionesActivas: true }, '1')).toBe(true)
  })
})

describe('fuentes', () => {
  it('Administración: dos criterios en la misma competencia se promedian', () => {
    const c = competenciasDesdeCriterios(CRITERIOS_ADMINISTRACION, { responsabilidad: 8, compromisos: 6, presencia: null })
    expect(c.responsabilidad).toBe(7)
    expect(c.presencia).toBeUndefined()
  })
  it('mensual del supervisor: concepto general no suma a ninguna competencia', () => {
    const c = competenciasSupervisionMensual({ asistencia_puntualidad: 8, pulcritud: 9, disposicion: 7, relacion_objetivo: 6, relacion_supervisores: 8, relacion_companeros: 9, concepto_general: 1 })
    expect(c).toEqual({ responsabilidad: 8, presencia: 9, predisposicion: 8, comunicacion: 7 })
  })
  it('las rápidas sólo completan competencias que la mensual no cubre, con 2+ observaciones', () => {
    const f = fuenteSupervision({ mensuales: [{ pulcritud: 9 }], rapidas: [{ presencia: 'malo', atencion: 'bueno', explicacion: 'mal uniforme hoy' }, { atencion: 'regular' }] })
    expect(f?.competencias.presencia).toBe(9)
    expect(f?.competencias.aptitud_seguridad).toBe(7.25)
  })
  it('Aplicación con datos insuficientes no aporta', () => {
    expect(fuenteAplicacion({ nota_final: null, datos_insuficientes: true })).toBeNull()
    expect(fuenteAplicacion({ nota_final: 7.5, datos_insuficientes: false })?.competencias.responsabilidad).toBe(7.5)
  })
  it('valoración rápida: «Malo» exige explicación', () => {
    expect(validarValoracionRapida({ atencion: 'malo' }).length).toBe(1)
    expect(validarValoracionRapida({ atencion: 'malo', explicacion: 'Estaba con el celular' })).toEqual([])
    expect(validarValoracionRapida({ atencion: 'no_observado' }).length).toBe(1)
  })
})

describe('vinculación de novedades', () => {
  const p = [{ vigilador_id: 'v1', nombre: 'Juan', apellido: 'Pérez' }, { vigilador_id: 'v2', nombre: 'Ana', apellido: 'Gómez' }]
  it('identificado por el supervisor manda', () => {
    expect(atribuirNovedad({ texto: 'algo', presentes: p, identificados: ['v2'] })).toEqual([{ vigilador_id: 'v2', tipo: 'identificado', regla: 'R1' }])
  })
  it('infraestructura → objetivo, no falta personal', () => {
    expect(atribuirNovedad({ texto: 'No funciona la luz del portón', presentes: p })[0].tipo).toBe('objetivo')
    expect(esInfraestructura('Se encontró durmiendo en la garita')).toBe(false)
  })
  it('único presente / nombrado en el texto / general a todos / no determinable', () => {
    expect(atribuirNovedad({ texto: 'Sin uniforme', presentes: [p[0]] })[0].tipo).toBe('unico_presente')
    expect(atribuirNovedad({ texto: 'Gómez sin uniforme', presentes: p })).toEqual([{ vigilador_id: 'v2', tipo: 'identificado_texto', regla: 'R4' }])
    expect(atribuirNovedad({ texto: 'Libro de guardia incompleto', presentes: p }).length).toBe(2)
    expect(atribuirNovedad({ texto: 'Libro incompleto', presentes: [] })[0].tipo).toBe('no_determinable')
  })
  it('sin novedad y sugerencia de antecedente', () => {
    expect(esSinNovedad('Sin novedad')).toBe(true)
    expect(esSinNovedad('Vigilador sin uniforme')).toBe(false)
    expect(sugiereAntecedente('Se lo encontró durmiendo')).toBe('dormir')
  })
})


describe('categoría asignada por Administración y restricciones por tipo de objetivo', () => {
  const notasB = [{ fuente: 'administracion' as const, competencias: todas(7) }]
  it('limita: calculada B, asignada C → C; nunca sube', async () => {
    const { evaluarVigilador } = await import('@/lib/evaluacion-integral/puntaje')
    const b = evaluarVigilador({ notas: notasB as never, fechaIso: '2026-12-02', cfg: { ...CONFIG_INICIAL, coberturaMinimaVigilador: 0 } })
    expect(b.categoria).toBe('B')
    const c = evaluarVigilador({ notas: notasB as never, fechaIso: '2026-12-02', cfg: { ...CONFIG_INICIAL, coberturaMinimaVigilador: 0 }, categoriaAsignada: { categoria: 'C', motivo: 'Decisión de Administración por incumplimientos' } })
    expect(c).toMatchObject({ categoriaCalculada: 'B', categoria: 'C' })
    expect(c.motivosAjuste.join(' ')).toMatch(/asignada por Administración: C/)
    const a = evaluarVigilador({ notas: notasB as never, fechaIso: '2026-12-02', cfg: { ...CONFIG_INICIAL, coberturaMinimaVigilador: 0 }, categoriaAsignada: { categoria: 'A', motivo: 'Intento de subir la categoría' } })
    expect(a.categoria).toBe('B')
    const vencida = evaluarVigilador({ notas: notasB as never, fechaIso: '2026-12-02', cfg: { ...CONFIG_INICIAL, coberturaMinimaVigilador: 0 }, categoriaAsignada: { categoria: 'C', motivo: 'Ya vencida la medida', hasta: '2026-11-30' } })
    expect(vencida.categoria).toBe('B')
  })
  it('restricción «no debe ir a objetivos A»: alerta crítica sólo en objetivos A; no bloquea', () => {
    const r = { id: 'r', motivo: 'Administración: no a objetivos A', expresa: true, categoria_objetivo: 'A' as const }
    const enA = riesgoAsignacion(entrada({ categoriaVigilador: 'A', restricciones: [r] }))
    expect(enA.nivel).toBe('critico')
    expect(enA.advertenciasGraves[0]).toMatch(/objetivos A/)
    const objB = { ...objA, categoria: 'B' as const }
    expect(riesgoAsignacion(entrada({ categoriaVigilador: 'A', restricciones: [r], objetivo: objB })).advertenciasGraves).toEqual([])
    const sinEval = riesgoAsignacion(entrada({ categoriaVigilador: 'A', restricciones: [r], objetivo: { ...objA, categoria: 'sin_evaluar' } as never }))
    expect(sinEval.motivos.join(' ')).toMatch(/no está evaluado/)
  })
})

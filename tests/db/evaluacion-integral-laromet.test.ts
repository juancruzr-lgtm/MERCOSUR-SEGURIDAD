// §18 Prueba funcional prioritaria: caso equivalente a Laromet, de punta a punta.
// Decisión de Gerencia: la evaluación integral alerta y genera controles; no bloquea.
// Escenario controlado en PGlite (perfiles y objetivos ficticios de seed.sql):
// vigilador con antecedente confirmado de dormir asignado a un objetivo sensible.
// Sin alertas reales, sin avisos y sin tocar producción. La lógica de negocio
// (riesgo, alternativas, obligaciones) es la misma que usa la API.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { join } from 'node:path'
import { crearEntorno, type Entorno, P, OBJETIVO, TURNO, SUPERVISION } from './entorno'
import { perfilObjetivo, type EvaluacionObjetivo } from '@/lib/evaluacion-integral/objetivos'
import { riesgoAsignacion, requiereAdvertencia, ordenarAlternativas, validarExcepcion, type EntradaAsignacion } from '@/lib/evaluacion-integral/compatibilidad'
import { generarObligaciones, medidasPara } from '@/lib/evaluacion-integral/controles'
import type { Antecedente } from '@/lib/evaluacion-integral/puntaje'

const DIR = join(__dirname, '..', '..', 'supabase', 'migrations')
const STUBS = `
  create or replace function public.evaluacion_evaluador_actual() returns uuid language sql stable security definer
    set search_path = public, pg_catalog as $f$
    select u.id from public.usuarios u where u.auth_user_id = auth.uid() and u.estado = 'activo' limit 1 $f$;
  grant execute on function public.evaluacion_evaluador_actual() to authenticated;
  create table if not exists public.habilitacion_credenciales (
    id uuid primary key default gen_random_uuid(), empleado_id uuid not null, vence_el date, anulada_at timestamptz, verificada boolean);
`

let e: Entorno
beforeAll(async () => {
  e = await crearEntorno()
  await e.exec(STUBS)
  await e.aplicarArchivo(join(DIR, '20270105100000_evaluacion_integral_compatibilidad.sql'))
  await e.aplicarArchivo(join(DIR, '20270105110000_evaluacion_integral_controles_alertas.sql'))
  await e.exec(`update public.objetivos set es_prueba = false;
                update public.supervisiones set created_at = now() - interval '1 hour';`)
}, 240_000)
afterAll(async () => { await e?.cerrar() })

const rpc = <T = any>(p: any, sql: string, params: unknown[] = []) => e.comoUsuario(p, () => e.q<T>(sql, params))

const FACTORES_SENSIBLE = { sensibilidad_comercial: 9, riesgo_seguridad: 8, consecuencias_incumplimiento: 9, complejidad_operativa: 7, exigencia_atencion_presencia: 7, necesidad_autonomia: 8 }

describe('§18 caso Laromet de punta a punta', () => {
  it('detecta, advierte, ofrece alternativas, exige excepción y controles, verifica evidencia, vence, interviene y conserva el resultado', () => e.enTransaccion(async () => {
    // Gerencia activa las reglas (sólo en esta base de prueba).
    await rpc(P.gerencia, `select public.eval_integral_config_guardar('{"reglasActivas":true}'::jsonb, 'Prueba Laromet')`)

    // Operaciones evalúa el objetivo como sensible.
    await rpc(P.jefe, `select public.eval_objetivo_guardar($1, null, null, $2::jsonb, '{"aptitud_seguridad":7,"responsabilidad":7}'::jsonb, '{}'::jsonb, false, '{}', 1, false, null)`,
      [OBJETIVO.norte, JSON.stringify(FACTORES_SENSIBLE)])

    // El supervisor registra el hecho; Operaciones lo confirma con evidencia.
    const antId = (await rpc<{ id: string }>(P.supervisor,
      `select public.eval_antecedente_registrar($1, 'dormir', 'grave', '2026-11-22', $2, 'Encontrado durmiendo en la garita', '[]'::jsonb, null, null) id`,
      [P.vigilador.id, OBJETIVO.norte])).rows[0].id
    await e.exec(`update public.eval_antecedentes set evidencia = '[{"tipo":"supervision","id":"${SUPERVISION.norte}"}]' where id = '${antId}'`)
    await rpc(P.jefe, `select public.eval_antecedente_revisar($1, 'confirmado', 'Revisado con la supervisión y las fotos')`, [antId])

    // 1) Detección del antecedente: lo que la API lee de la base.
    const ants = (await rpc<Antecedente>(P.administracion,
      `select id, tipo, gravedad, estado, fecha_hecho::text, vigente_hasta::text from public.eval_antecedentes where vigilador_id = $1 and estado = 'confirmado'`, [P.vigilador.id])).rows
    expect(ants).toHaveLength(1)
    const evals = (await rpc<any>(P.administracion, `select objetivo_id, puesto_id, franja, fuente, factores, necesidades, riesgo_critico_confirmado, habilitaciones from public.eval_objetivo where objetivo_id = $1`, [OBJETIVO.norte])).rows as EvaluacionObjetivo[]
    const objetivo = perfilObjetivo({ evaluaciones: evals })
    expect(objetivo.categoria).toBe('A')

    const entrada = (x: Partial<EntradaAsignacion>): EntradaAsignacion => ({
      fecha: '2026-11-02', objetivoId: OBJETIVO.norte, puestoId: null, franja: 'diurno', categoriaVigilador: 'A',
      perfilVigilador: { responsabilidad: 8, aptitud_seguridad: 8 } as never, antecedentes: [], restricciones: [],
      disponibilidad: null, habilitacionesVigilador: [], objetivo, ...x,
    })
    const riesgo = riesgoAsignacion(entrada({ antecedentes: ants }))
    expect(riesgo.nivel).toBe('excepcional')
    expect(riesgo.motivos.join(' ')).toMatch(/Antecedente grave vigente/)
    expect(riesgo.problemas).toContain('dormir')

    // 2) Advertencia a Administración (antes de confirmar la asignación).
    expect(requiereAdvertencia(riesgo)).toBe(true)
    expect(riesgo.requiereExcepcion).toBe(true)
    expect(riesgo.advertenciasGraves).toEqual([]) // alerta, nunca bloqueo

    // La asignación se puede confirmar igual (alerta, no bloqueo), aun sin justificar.
    expect(await e.intentar(() => rpc(P.jefe, `update public.turnos set guardia_id = $1 where id = $2`, [P.vigilador.id, TURNO.vigNorteManiana]))).toBeNull()

    // 3) Alternativas compatibles: el otro vigilador, sin antecedentes, va primero.
    const alternativas = ordenarAlternativas([
      { vigilador_id: P.vigilador.id, nombre: 'con antecedente', riesgo },
      { vigilador_id: P.vigiladorSur.id, nombre: 'alternativa', riesgo: riesgoAsignacion(entrada({})) },
    ])
    expect(alternativas[0].vigilador_id).toBe(P.vigiladorSur.id)

    // 4) Excepción justificada (no hay alternativa disponible ese día): con responsable y motivo.
    expect(validarExcepcion(riesgo, { motivo: 'sin_alternativa', justificacion: 'corto' }).length).toBeGreaterThan(0)
    expect(validarExcepcion(riesgo, { motivo: 'sin_alternativa', justificacion: 'El vigilador alternativo está de franco y no acepta extra' })).toEqual([])
    const excId = (await rpc<{ id: string }>(P.administracion,
      `select public.eval_excepcion_registrar($1, $2, 'sin_alternativa', 'El vigilador alternativo está de franco y no acepta extra', $3, $4::jsonb, '[]'::jsonb) id`,
      [TURNO.vigNorte, P.vigilador.id, riesgo.nivel, JSON.stringify(riesgo.motivos)])).rows[0].id
    const exc = (await e.q<any>(`select autorizado_por, justificacion from public.eval_asignacion_excepciones where id = $1`, [excId])).rows[0]
    expect(exc.autorizado_por).toBe(P.administracion.id)

    // 5) Controles obligatorios generados (idempotentes; la excepción no elimina el control).
    const propuestas = generarObligaciones({
      semilla: 'prueba',
      turnos: [{
        turno_id: TURNO.vigNorte, vigilador_id: P.vigilador.id, objetivo_id: OBJETIVO.norte, puesto_id: null, fecha: '2026-11-02',
        inicio: '2026-11-02T11:00:00.000Z', fin: '2026-11-02T23:00:00.000Z', nivel: riesgo.nivelControl, problemas: riesgo.problemas,
        motivos: riesgo.motivos, supervisor_responsable_id: P.supervisor.id, excepcion_id: excId,
      }],
    })
    expect(propuestas.map(p => p.tipo_control).sort()).toEqual(medidasPara(['dormir'], riesgo.nivelControl).sort())
    const alta = (await rpc<{ r: any }>(P.gerencia, `select public.control_preventivo_sincronizar($1::jsonb) r`, [JSON.stringify(propuestas)])).rows[0].r
    expect(alta).toEqual({ nuevas: 2, simulacion: false })
    expect((await rpc<{ r: any }>(P.gerencia, `select public.control_preventivo_sincronizar($1::jsonb) r`, [JSON.stringify(propuestas)])).rows[0].r.nuevas).toBe(0)

    // 6) El supervisor responsable los recibe; el vigilador no los ve.
    const delSupervisor = (await rpc<any>(P.supervisor, `select id, tipo_control from public.control_preventivo_obligaciones order by tipo_control`)).rows
    expect(delSupervisor.map((x: any) => x.tipo_control)).toEqual(['supervision_imprevista', 'verificacion_atencion'])
    expect((await rpc(P.vigilador, `select id from public.control_preventivo_obligaciones`)).rows).toHaveLength(0)

    // 7) Cumplir exige evidencia válida: un texto no alcanza; una supervisión sin valoración del vigilador tampoco.
    const [imprevista, atencion] = delSupervisor.map((x: any) => x.id)
    expect((await e.intentar(() => rpc(P.supervisor, `select public.control_preventivo_accion($1, 'evidencia', 'Pasé y estaba despierto')`, [imprevista])))?.message).toMatch(/supervision real/)
    await e.exec(`update public.supervisiones set created_at = '2026-11-02T15:00:00-03:00' where id = '${SUPERVISION.norte}'`)
    expect((await e.intentar(() => rpc(P.supervisor, `select public.control_preventivo_accion($1, 'evidencia', null, $2)`, [imprevista, SUPERVISION.norte])))?.message).toMatch(/no acredita/)

    // 8) Sin control en el turno (el vigilador fichó) → vencido.
    const v = (await rpc<{ r: any }>(P.gerencia, `select public.control_preventivo_verificar() r`)).rows[0].r
    expect(v.actualizadas).toBe(2)
    const estados = (await e.q<any>(`select estado from public.control_preventivo_obligaciones`)).rows.map((x: any) => x.estado)
    expect(estados).toEqual(['vencido', 'vencido'])

    // 9) Operaciones interviene (no cierra el riesgo: son hitos distintos); el supervisor no puede.
    expect(await e.intentar(() => rpc(P.supervisor, `select public.control_preventivo_accion($1, 'intervenir', 'Llamé al cliente')`, [atencion]))).toBeTruthy()
    await rpc(P.jefe, `select public.control_preventivo_accion($1, 'intervenir', 'Se programó supervisión nocturna sorpresa y se habló con el vigilador')`, [atencion])
    const o = (await e.q<any>(`select estado, intervenida_por, riesgo_resuelto_at from public.control_preventivo_obligaciones where id = $1`, [atencion])).rows[0]
    expect(o).toEqual({ estado: 'vencido', intervenida_por: P.jefe.id, riesgo_resuelto_at: null })

    // 10) El resultado queda para futuras evaluaciones: antecedente confirmado,
    //     excepción, obligaciones vencidas y la historia completa de eventos.
    const historia = (await rpc<any>(P.gerencia, `
      select (select count(*)::int from public.eval_antecedentes where vigilador_id = $1 and estado = 'confirmado') antecedentes,
             (select count(*)::int from public.eval_asignacion_excepciones where vigilador_id = $1 and anulada_at is null) excepciones,
             (select count(*)::int from public.control_preventivo_obligaciones where vigilador_id = $1 and estado = 'vencido') vencidos,
             (select count(*)::int from public.control_preventivo_eventos ev join public.control_preventivo_obligaciones o on o.id = ev.obligacion_id where o.vigilador_id = $1) eventos`,
      [P.vigilador.id])).rows[0]
    expect(historia).toEqual({ antecedentes: 1, excepciones: 1, vencidos: 2, eventos: 5 })
    // El nuevo cálculo de riesgo sigue viendo el antecedente (no se «limpia» con la intervención).
    expect(riesgoAsignacion(entrada({ antecedentes: ants })).nivel).toBe('excepcional')
  }))
})

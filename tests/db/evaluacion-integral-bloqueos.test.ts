// Evaluación integral — auditoría §10, §12 y §13 (migración 20270105110000).
// Bloqueos en el servidor por cualquier camino que escriba turnos; evidencia
// presencial sólo con supervisión real; vía excepcional autorizada; eventos.
// Perfiles ficticios (seed.sql). Las migraciones se aplican SOLO sobre PGlite.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { join } from 'node:path'
import { crearEntorno, type Entorno, P, OBJETIVO, TURNO, SUPERVISION } from './entorno'

const DIR = join(__dirname, '..', '..', 'supabase')
const MIG_BASE = join(DIR, 'migrations', '20270105100000_evaluacion_integral_compatibilidad.sql')
const MIG = join(DIR, 'migrations', '20270105110000_evaluacion_integral_bloqueos_controles.sql')
const ROLLBACK = join(DIR, 'rollback', '20270105110000_evaluacion_integral_bloqueos_controles_rollback.sql')
const ROLLBACK_BASE = join(DIR, 'rollback', '20270105100000_evaluacion_integral_compatibilidad_rollback.sql')

const STUBS = `
  create or replace function public.evaluacion_evaluador_actual() returns uuid language sql stable security definer
    set search_path = public, pg_catalog as $f$
    select u.id from public.usuarios u where u.auth_user_id = auth.uid() and u.estado = 'activo' limit 1 $f$;
  grant execute on function public.evaluacion_evaluador_actual() to authenticated;
  create table if not exists public.habilitacion_credenciales (
    id uuid primary key default gen_random_uuid(), empleado_id uuid not null, vence_el date, anulada_at timestamptz, verificada boolean);
`
const FUTURO = '50000000-0000-4000-8000-0000000000f1'

let e: Entorno
beforeAll(async () => {
  e = await crearEntorno()
  await e.exec(STUBS)
  await e.aplicarArchivo(MIG_BASE)
  await e.aplicarArchivo(MIG)
  await e.exec(`update public.objetivos set es_prueba = false;
    insert into public.turnos (id, guardia_id, objetivo_id, puesto_id, fecha, hora_inicio, hora_fin, estado, publicado)
    values ('${FUTURO}', null, '${OBJETIVO.norte}', '40000000-0000-4000-8000-000000000001',
            ((now() at time zone 'America/Argentina/Buenos_Aires')::date + 3), '08:00', '20:00', 'programado', true);`)
}, 240_000)
afterAll(async () => { await e?.cerrar() })

const rpc = <T = any>(p: any, sql: string, params: unknown[] = []) => e.comoUsuario(p, () => e.q<T>(sql, params))
const activar = () => rpc(P.gerencia, `select public.eval_integral_config_guardar('{"reglasActivas":true}'::jsonb, 'Prueba de activación')`)
const restringir = () => rpc(P.administracion,
  `select public.eval_restriccion_guardar($1, $2, null, null, 'El cliente pidió que no vuelva', null, null, true)`, [P.vigilador.id, OBJETIVO.norte])
const exigirCredencial = () => rpc(P.jefe,
  `select public.eval_objetivo_guardar($1, null, null, '{"riesgo_seguridad":8}'::jsonb, '{}'::jsonb, '{}'::jsonb, false, array['credencial_vigente'], 1, false, null)`, [OBJETIVO.norte])
const asignar = (p: any, vig: string, turno = FUTURO) => rpc(p, `update public.turnos set guardia_id = $1 where id = $2`, [vig, turno])

describe('§10 bloqueos obligatorios en el servidor', () => {
  it('con reglas apagadas no cambia nada', () => e.enTransaccion(async () => {
    await restringir()
    expect(await e.intentar(() => asignar(P.jefe, P.vigilador.id))).toBeNull()
  }))

  it('restricción expresa: bloquea programación individual (cliente), service role y reemplazos', () => e.enTransaccion(async () => {
    await activar(); await restringir()
    const err = await e.intentar(() => asignar(P.jefe, P.vigilador.id))
    expect(err?.message).toMatch(/EVAL_BLOQUEO_ASIGNACION/)
    // Service role / API (/api/turnos/editar usa el cliente admin): el trigger no se saltea.
    expect((await e.intentar(() => e.q(`update public.turnos set guardia_id = $1 where id = $2`, [P.vigilador.id, FUTURO])))?.message).toMatch(/EVAL_BLOQUEO/)
    // Reemplazo / cobertura / programación mensual: alta de un turno nuevo.
    expect((await e.intentar(() => e.q(`insert into public.turnos (guardia_id, objetivo_id, fecha, hora_inicio, hora_fin, estado, reemplaza_turno_id, tipo_evento)
      values ($1, $2, (now() at time zone 'America/Argentina/Buenos_Aires')::date + 4, '20:00', '08:00', 'programado', $3, 'cobertura')`,
      [P.vigilador.id, OBJETIVO.norte, FUTURO])))?.message).toMatch(/EVAL_BLOQUEO/)
    // Otro objetivo: la restricción no alcanza.
    expect(await e.intentar(() => e.q(`insert into public.turnos (guardia_id, objetivo_id, fecha, hora_inicio, hora_fin, estado)
      values ($1, $2, (now() at time zone 'America/Argentina/Buenos_Aires')::date + 4, '08:00', '20:00', 'programado')`, [P.vigilador.id, OBJETIVO.sur]))).toBeNull()
  }))

  it('no toca turnos terminados, ni cambios que no reasignan, ni turnos sin obligación', () => e.enTransaccion(async () => {
    await activar(); await restringir()
    // Turno pasado (corrección histórica): se permite.
    expect(await e.intentar(() => e.q(`update public.turnos set hora_fin = '20:30' where id = $1`, [TURNO.vigNorte]))).toBeNull()
    expect(await e.intentar(() => e.q(`update public.turnos set guardia_id = $1 where id = $2`, [P.vigiladorSur.id, TURNO.vigNorte]))).toBeNull()
    // Turno con obligación ya asignado antes de la restricción: cerrar/observar sigue funcionando.
    await e.exec(`alter table public.turnos disable trigger turnos_eval_integral_bloqueo;
                  update public.turnos set guardia_id = '${P.vigilador.id}' where id = '${FUTURO}';
                  alter table public.turnos enable trigger turnos_eval_integral_bloqueo;`)
    expect(await e.intentar(() => e.q(`update public.turnos set observacion = 'nota', hora_fin = '21:00' where id = $1`, [FUTURO]))).toBeNull()
    expect(await e.intentar(() => e.q(`update public.turnos set estado = 'anulado' where id = $1`, [FUTURO]))).toBeNull()
    // Reactivarlo sí es una asignación nueva.
    expect((await e.intentar(() => e.q(`update public.turnos set estado = 'programado' where id = $1`, [FUTURO])))?.message).toMatch(/EVAL_BLOQUEO/)
  }))

  it('habilitación legal exigida: sin credencial vigente bloquea; con credencial pasa; nunca por ABC', () => e.enTransaccion(async () => {
    await activar(); await exigirCredencial()
    expect((await e.intentar(() => asignar(P.jefe, P.vigilador.id)))?.message).toMatch(/credencial/)
    await e.q(`insert into public.habilitacion_credenciales (empleado_id, vence_el) values ($1, current_date - 1)`, [P.vigilador.id])
    expect((await e.intentar(() => asignar(P.jefe, P.vigilador.id)))?.message).toMatch(/credencial/)
    await e.q(`insert into public.habilitacion_credenciales (empleado_id, vence_el) values ($1, current_date + 365)`, [P.vigilador.id])
    // Antecedente grave confirmado (categoría C): advierte, no bloquea.
    await e.q(`insert into public.eval_antecedentes (vigilador_id, tipo, gravedad, fecha_hecho, descripcion, estado, evidencia, creado_por, responsable_id)
               values ($1, 'dormir', 'grave', current_date - 5, 'Encontrado durmiendo en la garita', 'confirmado', '[{"tipo":"supervision"}]', $2, $2)`,
      [P.vigilador.id, P.jefe.id])
    expect(await e.intentar(() => asignar(P.jefe, P.vigilador.id))).toBeNull()
  }))
})

describe('§12 evidencia de controles presenciales', () => {
  const obligacion = (clave: string, tipo = 'verificacion_atencion') => JSON.stringify([{
    clave, vigilador_id: P.vigilador.id, objetivo_id: OBJETIVO.norte, puesto_id: null, turno_id: TURNO.vigNorte,
    tipo_control: tipo, nivel: 'intensivo', motivo: 'Antecedente de dormir',
    supervisor_responsable_id: P.supervisor.id, plazo_desde: '2026-11-02T08:00:00-03:00', plazo_hasta: '2026-11-02T20:00:00-03:00',
  }])
  const crear = async (clave: string, tipo?: string) => {
    await activar()
    await rpc(P.gerencia, `select public.control_preventivo_sincronizar($1::jsonb)`, [obligacion(clave, tipo)])
    return (await e.q<{ id: string }>(`select id from public.control_preventivo_obligaciones where clave = $1`, [clave])).rows[0].id
  }
  const estado = async (id: string) => (await e.q<any>(`select estado from public.control_preventivo_obligaciones where id = $1`, [id])).rows[0].estado
  const valorar = async () => {
    await e.exec(`update public.supervisiones set created_at = now() - interval '1 hour' where id = '${SUPERVISION.norte}'`)
    await rpc(P.supervisor, `select public.supervision_valoracion_guardar($1, $2, 'bueno', null, 'bueno', null, null)`, [SUPERVISION.norte, P.vigilador.id])
    await e.exec(`update public.supervisiones set created_at = '2026-11-02T15:00:00-03:00' where id = '${SUPERVISION.norte}'`)
  }

  it('un texto no cumple un control presencial', () => e.enTransaccion(async () => {
    const id = await crear('p1')
    const err = await e.intentar(() => rpc(P.supervisor, `select public.control_preventivo_accion($1, 'evidencia', 'Pasé y estaba todo bien')`, [id]))
    expect(err?.message).toMatch(/supervision real/)
    await rpc(P.gerencia, `select public.control_preventivo_verificar()`)
    expect(await estado(id)).toBe('vencido')
  }))

  it('una supervisión sin valoración del vigilador, fuera del plazo o lejos del objetivo no acredita', () => e.enTransaccion(async () => {
    const id = await crear('p2')
    await e.exec(`update public.supervisiones set created_at = '2026-11-02T15:00:00-03:00' where id = '${SUPERVISION.norte}'`)
    expect((await e.intentar(() => rpc(P.supervisor, `select public.control_preventivo_accion($1, 'evidencia', null, $2)`, [id, SUPERVISION.norte])))?.message).toMatch(/no acredita/)
    await valorar()
    await e.exec(`update public.objetivos set lat = -34.5, lng = -58.5, radio_metros = 300 where id = '${OBJETIVO.norte}'`)
    expect((await e.intentar(() => rpc(P.supervisor, `select public.control_preventivo_accion($1, 'evidencia', null, $2)`, [id, SUPERVISION.norte])))?.message).toMatch(/no acredita/)
    await e.exec(`update public.objetivos set lat = -34.0001, lng = -58.0001 where id = '${OBJETIVO.norte}'`)
    await rpc(P.supervisor, `select public.control_preventivo_accion($1, 'evidencia', null, $2)`, [id, SUPERVISION.norte])
    const o = (await e.q<any>(`select estado, supervision_id, evidencia from public.control_preventivo_obligaciones where id = $1`, [id])).rows[0]
    expect(o.estado).toBe('cumplido')
    expect(o.supervision_id).toBe(SUPERVISION.norte)
    expect(o.evidencia.supervision.ubicacion_verificada).toBe(true)
  }))

  it('la valoración cargada después de la visita cumple al instante, aunque ya figurara vencido (evento)', () => e.enTransaccion(async () => {
    const id = await crear('p3')
    // Turno que terminó hace 3 h (pasó la gracia de 2 h) y visita real hace 4 h, todavía sin valoración.
    await e.exec(`update public.control_preventivo_obligaciones set plazo_desde = now() - interval '10 hours', plazo_hasta = now() - interval '3 hours' where id = '${id}';
                  update public.supervisiones set created_at = now() - interval '4 hours' where id = '${SUPERVISION.norte}';`)
    await rpc(P.gerencia, `select public.control_preventivo_verificar()`)
    expect(await estado(id)).toBe('vencido')
    await rpc(P.supervisor, `select public.supervision_valoracion_guardar($1, $2, 'bueno', null, 'bueno', null, null)`, [SUPERVISION.norte, P.vigilador.id])
    expect(await estado(id)).toBe('cumplido')
  }))

  it('control remoto: alcanza una constancia escrita', () => e.enTransaccion(async () => {
    const id = await crear('r1', 'seguimiento_ingresos')
    expect(await e.intentar(() => rpc(P.supervisor, `select public.control_preventivo_accion($1, 'evidencia', 'ok')`, [id]))).toBeTruthy()
    await rpc(P.supervisor, `select public.control_preventivo_accion($1, 'evidencia', 'Revisé los ingresos y relevos del turno en el sistema')`, [id])
    expect(await estado(id)).toBe('cumplido')
  }))

  it('vía excepcional: la solicita el responsable y la autoriza otra persona de Operaciones/Gerencia', () => e.enTransaccion(async () => {
    const id = await crear('x1')
    expect(await e.intentar(() => rpc(P.jefe, `select public.control_preventivo_accion($1, 'autorizar_excepcion', 'Autorizo por corte de ruta')`, [id]))).toBeTruthy()
    expect(await e.intentar(() => rpc(P.supervisor, `select public.control_preventivo_accion($1, 'solicitar_excepcion', 'corto')`, [id]))).toBeTruthy()
    await rpc(P.supervisor, `select public.control_preventivo_accion($1, 'solicitar_excepcion', 'Corte total de ruta por inundación; controlé por videollamada')`, [id])
    expect(await e.intentar(() => rpc(P.supervisor, `select public.control_preventivo_accion($1, 'autorizar_excepcion', 'Me autorizo a mí mismo')`, [id]))).toBeTruthy()
    await rpc(P.jefe, `select public.control_preventivo_accion($1, 'autorizar_excepcion', 'Verificado el corte de ruta con Vialidad')`, [id])
    const o = (await e.q<any>(`select estado, evidencia from public.control_preventivo_obligaciones where id = $1`, [id])).rows[0]
    expect(o.estado).toBe('cumplido')
    expect(o.evidencia.excepcional.autorizada_por).toBe(P.jefe.id)
    const ev = (await e.q<any>(`select evento from public.control_preventivo_eventos where obligacion_id = $1 order by at, evento`, [id])).rows.map((r: any) => r.evento)
    expect(ev).toEqual(expect.arrayContaining(['creada', 'solicitar_excepcion', 'autorizar_excepcion']))
  }))

  it('quien solicita no autoriza (cuatro ojos) aunque sea de Operaciones', () => e.enTransaccion(async () => {
    const id = await crear('x2')
    await rpc(P.jefe, `select public.control_preventivo_accion($1, 'solicitar_excepcion', 'El supervisor estuvo internado y no hubo reemplazo')`, [id])
    expect((await e.intentar(() => rpc(P.jefe, `select public.control_preventivo_accion($1, 'autorizar_excepcion', 'Autorizo la excepción solicitada')`, [id])))?.message).toMatch(/no puede autorizarla/)
    await rpc(P.gerencia, `select public.control_preventivo_accion($1, 'autorizar_excepcion', 'Autorizo la excepción solicitada')`, [id])
    expect(await estado(id)).toBe('cumplido')
  }))
})

describe('§13 eventos', () => {
  it('turno reemplazado → la obligación pasa a «no aplica» sin esperar al cron', () => e.enTransaccion(async () => {
    await activar()
    await rpc(P.gerencia, `select public.control_preventivo_sincronizar($1::jsonb)`, [JSON.stringify([{
      clave: 'e1', vigilador_id: P.vigilador.id, objetivo_id: OBJETIVO.norte, puesto_id: null, turno_id: TURNO.vigNorte,
      tipo_control: 'supervision_imprevista', nivel: 'reforzado', motivo: 'x', supervisor_responsable_id: null,
      plazo_desde: '2026-11-02T08:00:00-03:00', plazo_hasta: '2026-11-02T20:00:00-03:00' }])])
    await e.exec(`update public.turnos set estado = 'reemplazado' where id = '${TURNO.vigNorte}'`)
    const o = (await e.q<any>(`select estado from public.control_preventivo_obligaciones where clave = 'e1'`)).rows[0]
    expect(o.estado).toBe('no_aplica')
  }))
})

describe('rollback', () => {
  it('deshace la corrección, restaura las funciones previas y los turnos siguen funcionando', () => e.enTransaccion(async () => {
    await e.aplicarArchivo(ROLLBACK)
    const tr = (await e.q<any>(`select count(*)::int n from pg_trigger where tgname in ('turnos_eval_integral_bloqueo','turnos_control_preventivo_evento','supervision_valoraciones_control_preventivo')`)).rows[0].n
    expect(tr).toBe(0)
    const f = (await e.q<any>(`select count(*)::int n from pg_proc where proname in ('control_preventivo_verificar','control_preventivo_accion')`)).rows[0].n
    expect(f).toBe(2)
    const aux = (await e.q<any>(`select count(*)::int n from pg_proc where proname in ('control_preventivo_aplicar','eval_bloqueo_asignacion','eval_distancia_m')`)).rows[0].n
    expect(aux).toBe(0)
    // Los rollbacks hacen commit: lo que sigue corre fuera de la transacción de la prueba (es la última).
    await e.aplicarArchivo(ROLLBACK_BASE)
    await e.q(`update public.turnos set guardia_id = $1 where id = $2`, [P.vigilador.id, FUTURO])
  }))
})

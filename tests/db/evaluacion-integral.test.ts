// Evaluación integral: permisos en la base (RLS + RPC), vinculación de novedades,
// excepciones y controles obligatorios. Perfiles ficticios (seed.sql). La migración
// se aplica SOLO sobre PGlite en memoria.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { join } from 'node:path'
import { crearEntorno, type Entorno, P, OBJETIVO, TURNO, SUPERVISION } from './entorno'

const MIG = join(__dirname, '..', '..', 'supabase', 'migrations', '20270105100000_evaluacion_integral_compatibilidad.sql')
const ROLLBACK = join(__dirname, '..', '..', 'supabase', 'rollback', '20270105100000_evaluacion_integral_compatibilidad_rollback.sql')
// Las dos migraciones van juntas (etapa 1); la segunda redefine excepciones y controles.
const MIG2 = join(__dirname, '..', '..', 'supabase', 'migrations', '20270105110000_evaluacion_integral_controles_alertas.sql')
const ROLLBACK2 = join(__dirname, '..', '..', 'supabase', 'rollback', '20270105110000_evaluacion_integral_controles_alertas_rollback.sql')

// Dependencias vivas que el snapshot recortado no trae.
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
  await e.aplicarArchivo(MIG)
  await e.aplicarArchivo(MIG2)
  // Supervisiones recientes (la valoración rápida se carga dentro de las 24 h) y objetivos reales.
  await e.exec(`update public.supervisiones set created_at = now() - interval '1 hour';
                update public.objetivos set es_prueba = false;`)
}, 240_000)
afterAll(async () => { await e?.cerrar() })

const rpc = <T = any>(p: any, sql: string, params: unknown[] = []) =>
  e.comoUsuario(p, () => e.q<T>(sql, params))

describe('rol de la sesión', () => {
  it('cada perfil resuelve su rol', async () => {
    const rol = async (p: any) => (await rpc<{ r: string | null }>(p, 'select public.eval_integral_rol_actual() r')).rows[0].r
    expect(await rol(P.gerencia)).toBe('gerencia')
    expect(await rol(P.jefe)).toBe('operaciones')
    expect(await rol(P.administracion)).toBe('administracion')
    expect(await rol(P.supervisor)).toBe('supervisor')
    expect(await rol(P.vigilador)).toBeNull()
  })
})

describe('evaluaciones de Administración y Operaciones', () => {
  it('Administración guarda; la base lleva criterios a competencias y no inventa ceros', () => e.enTransaccion(async () => {
    await rpc(P.administracion, `select public.eval_vigilador_fuente_guardar('administracion', $1, '{"responsabilidad":8,"compromisos":6,"presencia":null}'::jsonb)`, [P.vigilador.id])
    const f = (await e.q<any>(`select competencias, criterios from public.eval_vigilador_fuente`)).rows[0]
    expect(f.competencias).toEqual({ responsabilidad: 7 })
    expect(f.criterios).toEqual({ responsabilidad: 8, compromisos: 6 })
  }))
  it('Administración no evalúa como Operaciones; el supervisor no usa estos formularios', () => e.enTransaccion(async () => {
    expect(await e.intentar(() => rpc(P.administracion, `select public.eval_vigilador_fuente_guardar('operaciones', $1, '{"aptitud":8}'::jsonb)`, [P.vigilador.id]))).toBeTruthy()
    expect(await e.intentar(() => rpc(P.supervisor, `select public.eval_vigilador_fuente_guardar('administracion', $1, '{"presencia":8}'::jsonb)`, [P.vigilador.id]))).toBeTruthy()
  }))
  it('valores fuera de escala y criterios desconocidos se rechazan', () => e.enTransaccion(async () => {
    expect(await e.intentar(() => rpc(P.jefe, `select public.eval_vigilador_fuente_guardar('operaciones', $1, '{"aptitud":0}'::jsonb)`, [P.vigilador.id]))).toBeTruthy()
    expect(await e.intentar(() => rpc(P.jefe, `select public.eval_vigilador_fuente_guardar('operaciones', $1, '{"altura":9}'::jsonb)`, [P.vigilador.id]))).toBeTruthy()
  }))
  it('nadie escribe directo y el vigilador no ve nada', () => e.enTransaccion(async () => {
    await rpc(P.administracion, `select public.eval_vigilador_fuente_guardar('administracion', $1, '{"presencia":9}'::jsonb)`, [P.vigilador.id])
    expect(await e.intentar(() => rpc(P.administracion, `insert into public.eval_vigilador_fuente (fuente, periodo, vigilador_id, evaluador_id) values ('administracion','2026-12',$1,$2)`, [P.vigilador.id, P.administracion.id]))).toBeTruthy()
    expect((await rpc(P.vigilador, `select * from public.eval_vigilador_fuente`)).rows.length).toBe(0)
    expect((await rpc(P.supervisor, `select * from public.eval_vigilador_fuente`)).rows.length).toBe(0)
    expect((await rpc(P.gerencia, `select * from public.eval_vigilador_fuente`)).rows.length).toBe(1)
  }))
})

describe('antecedentes', () => {
  it('entra a verificar; confirmar exige evidencia; el supervisor no confirma', () => e.enTransaccion(async () => {
    const id = (await rpc<{ id: string }>(P.supervisor,
      `select public.eval_antecedente_registrar($1, 'dormir', 'grave', '2026-11-22', $2, 'Encontrado durmiendo en la garita', '[]'::jsonb, null, null) id`,
      [P.vigilador.id, OBJETIVO.norte])).rows[0].id
    expect((await e.q<any>(`select estado from public.eval_antecedentes where id = $1`, [id])).rows[0].estado).toBe('a_verificar')
    expect(await e.intentar(() => rpc(P.supervisor, `select public.eval_antecedente_revisar($1, 'confirmado', 'lo vi yo')`, [id]))).toBeTruthy()
    // Sin evidencia no se puede confirmar (check de la tabla).
    expect(await e.intentar(() => rpc(P.jefe, `select public.eval_antecedente_revisar($1, 'confirmado', 'Revisado con el registro')`, [id]))).toBeTruthy()
    await e.exec(`update public.eval_antecedentes set evidencia = '[{"tipo":"supervision","id":"${SUPERVISION.norte}"}]' where id = '${id}'`)
    await rpc(P.jefe, `select public.eval_antecedente_revisar($1, 'confirmado', 'Revisado con el registro')`, [id])
    const a = (await e.q<any>(`select estado, responsable_id from public.eval_antecedentes where id = $1`, [id])).rows[0]
    expect(a).toEqual({ estado: 'confirmado', responsable_id: P.jefe.id })
  }))
  it('el supervisor no registra antecedentes fuera de su zona', () => e.enTransaccion(async () => {
    expect(await e.intentar(() => rpc(P.supervisor,
      `select public.eval_antecedente_registrar($1, 'dormir', 'grave', '2026-11-22', $2, 'Encontrado durmiendo en la garita', '[]'::jsonb, null, null)`,
      [P.vigiladorSur.id, OBJETIVO.sur]))).toBeTruthy()
  }))
})

describe('objetivos', () => {
  it('Operaciones evalúa; el supervisor sólo en su alcance y sin confirmar riesgo crítico; se conserva historial', () => e.enTransaccion(async () => {
    const args = `$1, null, null, '{"riesgo_seguridad":8}'::jsonb, '{"aptitud_seguridad":7}'::jsonb, '{}'::jsonb`
    await rpc(P.jefe, `select public.eval_objetivo_guardar(${args}, true, '{}', 2, true, null)`, [OBJETIVO.norte])
    await rpc(P.jefe, `select public.eval_objetivo_guardar(${args}, true, '{}', 3, true, 'cambió la dotación')`, [OBJETIVO.norte])
    expect((await e.q<any>(`select count(*)::int n from public.eval_objetivo_historial`)).rows[0].n).toBe(1)
    await rpc(P.supervisor, `select public.eval_objetivo_guardar(${args}, false, '{}', null, null, null)`, [OBJETIVO.norte])
    expect(await e.intentar(() => rpc(P.supervisor, `select public.eval_objetivo_guardar(${args}, false, '{}', null, null, null)`, [OBJETIVO.sur]))).toBeTruthy()
    expect(await e.intentar(() => rpc(P.supervisor, `select public.eval_objetivo_guardar(${args}, true, '{}', null, null, null)`, [OBJETIVO.norte]))).toBeTruthy()
    expect(await e.intentar(() => rpc(P.administracion, `select public.eval_objetivo_guardar(${args}, true, '{}', null, null, null)`, [OBJETIVO.norte]))).toBeTruthy()
  }))
})

describe('valoración rápida y vinculación de novedades', () => {
  it('sólo quien hizo la supervisión; «Malo» exige explicación', () => e.enTransaccion(async () => {
    expect(await e.intentar(() => rpc(P.jefe, `select public.supervision_valoracion_guardar($1, $2, 'bueno', null, null, null, null)`, [SUPERVISION.norte, P.vigilador.id]))).toBeTruthy()
    expect(await e.intentar(() => rpc(P.supervisor, `select public.supervision_valoracion_guardar($1, $2, 'malo', null, null, null, null)`, [SUPERVISION.norte, P.vigilador.id]))).toBeTruthy()
    await rpc(P.supervisor, `select public.supervision_valoracion_guardar($1, $2, 'malo', 'bueno', null, null, null, 'Sin corbata ni credencial visible')`, [SUPERVISION.norte, P.vigilador.id])
    expect((await rpc(P.vigilador, `select * from public.supervision_valoraciones`)).rows.length).toBe(0)
  }))
  it('vincula por presencia (único) y deja infraestructura al objetivo; idempotente', () => e.enTransaccion(async () => {
    // Supervisión dentro del turno fichado del vigilador norte (02/11 08:02-20:01).
    await e.exec(`update public.supervisiones set created_at = '2026-11-02T12:00:00-03:00', observaciones = 'Libro de guardia incompleto' where id = '${SUPERVISION.norte}';
                  update public.supervisiones set created_at = '2026-11-02T12:00:00-03:00', observaciones = 'No funciona la luz del portón' where id = '${SUPERVISION.sur}';`)
    const r1 = (await rpc<{ r: any }>(P.gerencia, `select public.eval_atribuir_novedades('2026-11-01', '2026-11-30') r`)).rows[0].r
    expect(r1.por_tipo).toEqual({ unico_presente: 1, objetivo: 1 })
    const filas = (await e.q<any>(`select supervision_id, vigilador_id, tipo, falta_confirmada from public.supervision_novedad_atribucion order by tipo`)).rows
    expect(filas).toEqual([
      { supervision_id: SUPERVISION.sur, vigilador_id: null, tipo: 'objetivo', falta_confirmada: false },
      { supervision_id: SUPERVISION.norte, vigilador_id: P.vigilador.id, tipo: 'unico_presente', falta_confirmada: false },
    ])
    await rpc(P.gerencia, `select public.eval_atribuir_novedades('2026-11-01', '2026-11-30')`)
    expect((await e.q<any>(`select count(*)::int n from public.supervision_novedad_atribucion`)).rows[0].n).toBe(2)
    expect(await e.intentar(() => rpc(P.supervisor, `select public.eval_atribuir_novedades('2026-11-01', '2026-11-30')`))).toBeTruthy()
  }))
  it('sin cobertura determinable no inventa vigilador', () => e.enTransaccion(async () => {
    await e.exec(`update public.supervisiones set created_at = '2026-11-02T23:30:00-03:00', observaciones = 'Libro de guardia incompleto' where id = '${SUPERVISION.norte}'`)
    await rpc(P.gerencia, `select public.eval_atribuir_novedades('2026-11-01', '2026-11-30')`)
    const f = (await e.q<any>(`select vigilador_id, tipo from public.supervision_novedad_atribucion where supervision_id = $1`, [SUPERVISION.norte])).rows
    expect(f).toEqual([{ vigilador_id: null, tipo: 'no_determinable' }])
  }))
})

describe('asignaciones excepcionales', () => {
  it('registra con responsable; una restricción registrada NO la impide (alerta, no bloqueo); el supervisor no autoriza', () => e.enTransaccion(async () => {
    const args = `$1, $2, 'sin_alternativa', 'No hay otro vigilador disponible esa noche', 'excepcional', '[]'::jsonb, '[]'::jsonb`
    expect(await e.intentar(() => rpc(P.supervisor, `select public.eval_excepcion_registrar(${args})`, [TURNO.vigNorteManiana, P.vigilador.id]))).toBeTruthy()
    await rpc(P.administracion, `select public.eval_excepcion_registrar(${args})`, [TURNO.vigNorteManiana, P.vigilador.id])
    expect((await e.q<any>(`select autorizado_por from public.eval_asignacion_excepciones`)).rows[0].autorizado_por).toBe(P.administracion.id)
    await rpc(P.administracion, `select public.eval_restriccion_guardar($1, $2, null, null, 'El cliente pidió que no vuelva', null, null, true)`, [P.vigilador.id, OBJETIVO.norte])
    expect(await e.intentar(() => rpc(P.gerencia, `select public.eval_excepcion_registrar(${args})`, [TURNO.vigNorteManiana, P.vigilador.id]))).toBeNull()
    expect((await e.q<any>(`select autorizado_por from public.eval_asignacion_excepciones`)).rows[0].autorizado_por).toBe(P.gerencia.id)
  }))
})

describe('controles preventivos obligatorios', () => {
  const obligacion = (clave: string) => JSON.stringify([{
    clave, vigilador_id: P.vigilador.id, objetivo_id: OBJETIVO.norte, puesto_id: null, turno_id: TURNO.vigNorte,
    tipo_control: 'verificacion_atencion', nivel: 'intensivo', motivo: 'Antecedente de dormir',
    supervisor_responsable_id: P.supervisor.id, plazo_desde: '2026-11-02T08:00:00-03:00', plazo_hasta: '2026-11-02T20:00:00-03:00',
  }])

  it('en simulación no crea nada', () => e.enTransaccion(async () => {
    const r = (await rpc<{ r: any }>(P.gerencia, `select public.control_preventivo_sincronizar($1::jsonb) r`, [obligacion('k1')])).rows[0].r
    expect(r).toEqual({ nuevas: 0, simulacion: true })
  }))

  it('con reglas activas: idempotente, vence sin control, se cumple con supervisión valorada; leer no resuelve', () => e.enTransaccion(async () => {
    await rpc(P.gerencia, `select public.eval_integral_config_guardar('{"reglasActivas":true}'::jsonb, 'Prueba de activación')`)
    expect(await e.intentar(() => rpc(P.administracion, `select public.eval_integral_config_guardar('{}'::jsonb, 'no corresponde')`))).toBeTruthy()
    expect((await rpc<{ r: any }>(P.gerencia, `select public.control_preventivo_sincronizar($1::jsonb) r`, [obligacion('k1')])).rows[0].r.nuevas).toBe(1)
    expect((await rpc<{ r: any }>(P.gerencia, `select public.control_preventivo_sincronizar($1::jsonb) r`, [obligacion('k1')])).rows[0].r.nuevas).toBe(0)

    // El supervisor responsable la ve; el de otra zona/vigilador no.
    expect((await rpc(P.supervisor, `select id from public.control_preventivo_obligaciones`)).rows.length).toBe(1)
    expect((await rpc(P.vigilador, `select id from public.control_preventivo_obligaciones`)).rows.length).toBe(0)

    // Sin supervisión dentro del turno (y con asistencia) → vencido.
    await rpc(P.gerencia, `select public.control_preventivo_verificar()`)
    expect((await e.q<any>(`select estado from public.control_preventivo_obligaciones`)).rows[0].estado).toBe('vencido')

    // Reconocer no cumple ni resuelve.
    const id = (await e.q<any>(`select id from public.control_preventivo_obligaciones`)).rows[0].id
    await rpc(P.supervisor, `select public.control_preventivo_accion($1, 'reconocer')`, [id])
    const o = (await e.q<any>(`select estado, reconocida_at is not null rec, riesgo_resuelto_at from public.control_preventivo_obligaciones`)).rows[0]
    expect(o).toEqual({ estado: 'vencido', rec: true, riesgo_resuelto_at: null })
    // El supervisor no interviene ni resuelve; Operaciones sí, con explicación.
    expect(await e.intentar(() => rpc(P.supervisor, `select public.control_preventivo_accion($1, 'intervenir', 'Llamé al supervisor')`, [id]))).toBeTruthy()
    expect(await e.intentar(() => rpc(P.jefe, `select public.control_preventivo_accion($1, 'resolver_riesgo', 'ok')`, [id]))).toBeTruthy()
    await rpc(P.jefe, `select public.control_preventivo_accion($1, 'intervenir', 'Se reprogramó una visita')`, [id])
    expect((await e.q<any>(`select count(*)::int n from public.control_preventivo_eventos where obligacion_id = $1`, [id])).rows[0].n).toBeGreaterThanOrEqual(4)
  }))

  it('una supervisión valorada dentro del plazo y con ubicación verificada la cumple', () => e.enTransaccion(async () => {
    await rpc(P.gerencia, `select public.eval_integral_config_guardar('{"reglasActivas":true}'::jsonb, 'Prueba de activación')`)
    await e.exec(`update public.objetivos set lat = -34.0001, lng = -58.0001, radio_metros = 300 where id = '${OBJETIVO.norte}'`)
    await rpc(P.gerencia, `select public.control_preventivo_sincronizar($1::jsonb)`, [obligacion('k2')])
    await e.exec(`update public.supervisiones set created_at = now() - interval '1 hour' where id = '${SUPERVISION.norte}'`)
    await rpc(P.supervisor, `select public.supervision_valoracion_guardar($1, $2, 'bueno', null, 'bueno', null, null)`, [SUPERVISION.norte, P.vigilador.id])
    await e.exec(`update public.supervisiones set created_at = '2026-11-02T15:00:00-03:00' where id = '${SUPERVISION.norte}'`)
    // El supervisor adjunta la supervisión real (también vale si ya figuraba vencido).
    const id = (await e.q<any>(`select id from public.control_preventivo_obligaciones`)).rows[0].id
    await rpc(P.supervisor, `select public.control_preventivo_accion($1, 'evidencia', null, $2)`, [id, SUPERVISION.norte])
    const o = (await e.q<any>(`select estado, supervision_id from public.control_preventivo_obligaciones`)).rows[0]
    expect(o).toEqual({ estado: 'cumplido', supervision_id: SUPERVISION.norte })
  }))

  it('turno reemplazado → no aplica (no es incumplimiento)', () => e.enTransaccion(async () => {
    await rpc(P.gerencia, `select public.eval_integral_config_guardar('{"reglasActivas":true}'::jsonb, 'Prueba de activación')`)
    await rpc(P.gerencia, `select public.control_preventivo_sincronizar($1::jsonb)`, [obligacion('k3')])
    await e.exec(`update public.turnos set estado = 'reemplazado' where id = '${TURNO.vigNorte}'`)
    await rpc(P.gerencia, `select public.control_preventivo_verificar()`)
    expect((await e.q<any>(`select estado from public.control_preventivo_obligaciones`)).rows[0].estado).toBe('no_aplica')
  }))
})

describe('rollback', () => {
  it('deshace todo lo creado', () => e.enTransaccion(async () => {
    await e.aplicarArchivo(ROLLBACK2)
    await e.aplicarArchivo(ROLLBACK)
    const n = (await e.q<any>(`select count(*)::int n from pg_tables where schemaname='public' and (tablename like 'eval\\_%' or tablename in ('supervision_valoraciones','supervision_novedad_atribucion','control_preventivo_obligaciones','control_preventivo_eventos'))`)).rows[0].n
    expect(n).toBe(0)
    const f = (await e.q<any>(`select count(*)::int n from pg_proc p join pg_namespace s on s.oid=p.pronamespace where s.nspname='public' and (p.proname like 'eval\\_%' or p.proname like 'control\\_preventivo\\_%' or p.proname = 'supervision_valoracion_guardar')`)).rows[0].n
    expect(f).toBe(0)
  }))
})

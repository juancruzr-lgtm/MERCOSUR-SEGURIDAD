// Evaluación integral — migración 20270105110000 (controles y alertas).
// Decisión de Gerencia: la evaluación integral genera ALERTAS, no bloqueos.
// Se verifica: asignaciones riesgosas permitidas por cualquier camino, controles
// presenciales sólo con supervisión real (ubicación verificada o confirmada),
// cobertura efectiva con la regla existente, eventos, retiro de controles,
// permisos y rollback. Perfiles ficticios (seed.sql); sólo PGlite.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { join } from 'node:path'
import { crearEntorno, type Entorno, P, OBJETIVO, TURNO, SUPERVISION, REGISTRO } from './entorno'

const DIR = join(__dirname, '..', '..', 'supabase')
const MIG_BASE = join(DIR, 'migrations', '20270105100000_evaluacion_integral_compatibilidad.sql')
const MIG = join(DIR, 'migrations', '20270105110000_evaluacion_integral_controles_alertas.sql')
const ROLLBACK = join(DIR, 'rollback', '20270105110000_evaluacion_integral_controles_alertas_rollback.sql')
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
const HOY_AR = `(now() at time zone 'America/Argentina/Buenos_Aires')::date`

let e: Entorno
beforeAll(async () => {
  e = await crearEntorno()
  await e.exec(STUBS)
  await e.aplicarArchivo(MIG_BASE)
  await e.aplicarArchivo(MIG)
  await e.exec(`update public.objetivos set es_prueba = false;
    insert into public.turnos (id, guardia_id, objetivo_id, puesto_id, fecha, hora_inicio, hora_fin, estado, publicado)
    values ('${FUTURO}', null, '${OBJETIVO.norte}', '40000000-0000-4000-8000-000000000001', ${HOY_AR} + 3, '08:00', '20:00', 'programado', true);`)
}, 240_000)
afterAll(async () => { await e?.cerrar() })

const rpc = <T = any>(p: any, sql: string, params: unknown[] = []) => e.comoUsuario(p, () => e.q<T>(sql, params))
const activar = () => rpc(P.gerencia, `select public.eval_integral_config_guardar('{"reglasActivas":true}'::jsonb, 'Prueba de activación')`)
const restringir = () => rpc(P.administracion,
  `select public.eval_restriccion_guardar($1, $2, null, null, 'El cliente pidió que no vuelva', null, null, true)`, [P.vigilador.id, OBJETIVO.norte])
const exigirCredencial = () => rpc(P.jefe,
  `select public.eval_objetivo_guardar($1, null, null, '{"riesgo_seguridad":8}'::jsonb, '{}'::jsonb, '{}'::jsonb, false, array['credencial_vigente'], 1, false, null)`, [OBJETIVO.norte])

describe('decisión de Gerencia: alertas, no bloqueos', () => {
  it('con reglas activas, restricción registrada y credencial faltante NO impiden asignar por ningún camino', () => e.enTransaccion(async () => {
    await activar(); await restringir(); await exigirCredencial()
    // Programación individual desde el cliente (RLS de turnos).
    expect(await e.intentar(() => rpc(P.jefe, `update public.turnos set guardia_id = $1 where id = $2`, [P.vigilador.id, FUTURO]))).toBeNull()
    // API con service role (/api/turnos/editar).
    expect(await e.intentar(() => e.q(`update public.turnos set guardia_id = $1 where id = $2`, [P.vigiladorSur.id, FUTURO]))).toBeNull()
    // Reemplazo, cobertura y programación mensual: alta de turnos nuevos.
    expect(await e.intentar(() => e.q(`insert into public.turnos (guardia_id, objetivo_id, fecha, hora_inicio, hora_fin, estado, reemplaza_turno_id, tipo_evento)
      values ($1, $2, ${HOY_AR} + 4, '20:00', '08:00', 'programado', $3, 'cobertura')`, [P.vigilador.id, OBJETIVO.norte, FUTURO]))).toBeNull()
  }))

  it('la base no agrega triggers que rechacen escrituras en turnos', async () => {
    const tr = (await e.q<{ tgname: string }>(`select tgname from pg_trigger where tgrelid = 'public.turnos'::regclass and not tgisinternal`)).rows.map(r => r.tgname)
    expect(tr).not.toContain('turnos_eval_integral_bloqueo')
    expect(tr).toContain('turnos_control_preventivo_evento') // AFTER: sólo re-verifica controles
    const antes = (await e.q<{ n: number }>(`select count(*)::int n from pg_trigger where tgrelid = 'public.turnos'::regclass and not tgisinternal and (tgtype & 2) = 2 and tgname like '%eval%'`)).rows[0].n
    expect(antes).toBe(0)
  })

  it('la justificación no es un bloqueo encubierto: se registra aunque haya restricción o falte credencial', () => e.enTransaccion(async () => {
    await activar(); await restringir(); await exigirCredencial()
    const id = (await rpc<{ id: string }>(P.administracion,
      `select public.eval_excepcion_registrar($1, $2, 'sin_alternativa', 'No hay otro vigilador disponible esa noche', 'critico', '["Restricción registrada"]'::jsonb, '[]'::jsonb) id`,
      [TURNO.vigNorteManiana, P.vigilador.id])).rows[0].id
    expect(id).toBeTruthy()
    // Sigue exigiendo responsable (rol) y turno con obligación.
    expect(await e.intentar(() => rpc(P.supervisor, `select public.eval_excepcion_registrar($1, $2, 'otro', 'Justificación suficiente para la prueba', 'critico', '[]'::jsonb, '[]'::jsonb)`, [TURNO.vigNorteManiana, P.vigilador.id]))).toBeTruthy()
  }))
})

describe('controles presenciales: evidencia', () => {
  const obligacion = (clave: string, tipo = 'verificacion_atencion', turno: string = TURNO.vigNorte, desde = '2026-11-02T08:00:00-03:00', hasta = '2026-11-02T20:00:00-03:00') => JSON.stringify([{
    clave, vigilador_id: P.vigilador.id, objetivo_id: OBJETIVO.norte, puesto_id: null, turno_id: turno,
    tipo_control: tipo, nivel: 'intensivo', motivo: 'Antecedente de dormir',
    supervisor_responsable_id: P.supervisor.id, plazo_desde: desde, plazo_hasta: hasta,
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
  const coordenadas = (lat: number, lng: number) => e.exec(`update public.objetivos set lat = ${lat}, lng = ${lng}, radio_metros = 300 where id = '${OBJETIVO.norte}'`)

  it('un texto no cumple un control presencial', () => e.enTransaccion(async () => {
    const id = await crear('p1')
    expect((await e.intentar(() => rpc(P.supervisor, `select public.control_preventivo_accion($1, 'evidencia', 'Pasé y estaba todo bien')`, [id])))?.message).toMatch(/supervision real/)
  }))

  it('supervisión real con ubicación verificada → cumplido', () => e.enTransaccion(async () => {
    const id = await crear('p2')
    await coordenadas(-34.0001, -58.0001)
    await valorar()
    await rpc(P.supervisor, `select public.control_preventivo_accion($1, 'evidencia', null, $2)`, [id, SUPERVISION.norte])
    const o = (await e.q<any>(`select estado, supervision_id, evidencia from public.control_preventivo_obligaciones where id = $1`, [id])).rows[0]
    expect(o).toMatchObject({ estado: 'cumplido', supervision_id: SUPERVISION.norte })
    expect(o.evidencia.supervision.ubicacion_verificada).toBe(true)
  }))

  it('fuera del radio no acredita; sin valoración del vigilador tampoco', () => e.enTransaccion(async () => {
    const id = await crear('p3')
    await e.exec(`update public.supervisiones set created_at = '2026-11-02T15:00:00-03:00' where id = '${SUPERVISION.norte}'`)
    expect((await e.intentar(() => rpc(P.supervisor, `select public.control_preventivo_accion($1, 'evidencia', null, $2)`, [id, SUPERVISION.norte])))?.message).toMatch(/no acredita/)
    await valorar()
    await coordenadas(-34.5, -58.5)
    expect((await e.intentar(() => rpc(P.supervisor, `select public.control_preventivo_accion($1, 'evidencia', null, $2)`, [id, SUPERVISION.norte])))?.message).toMatch(/no acredita/)
  }))

  it('sin coordenadas del objetivo o con GPS impreciso → «a verificar», nunca cumplido solo; lo confirma otra persona de Operaciones', () => e.enTransaccion(async () => {
    const id = await crear('p4')
    await valorar() // el objetivo del seed no tiene coordenadas
    await rpc(P.supervisor, `select public.control_preventivo_accion($1, 'evidencia', null, $2)`, [id, SUPERVISION.norte])
    expect(await estado(id)).toBe('a_verificar')
    await rpc(P.gerencia, `select public.control_preventivo_verificar()`)
    expect(await estado(id)).toBe('a_verificar')
    // El supervisor no puede confirmar; Operaciones sí, con explicación.
    expect(await e.intentar(() => rpc(P.supervisor, `select public.control_preventivo_accion($1, 'confirmar_ubicacion', 'Confirmo que estuve en el objetivo')`, [id]))).toBeTruthy()
    expect(await e.intentar(() => rpc(P.jefe, `select public.control_preventivo_accion($1, 'confirmar_ubicacion', 'corto')`, [id]))).toBeTruthy()
    await rpc(P.jefe, `select public.control_preventivo_accion($1, 'confirmar_ubicacion', 'Llamé al cliente: confirmó la visita del supervisor')`, [id])
    const o = (await e.q<any>(`select estado, evidencia from public.control_preventivo_obligaciones where id = $1`, [id])).rows[0]
    expect(o.estado).toBe('cumplido')
    expect(o.evidencia.ubicacion_confirmada.por).toBe(P.jefe.id)
  }))

  it('GPS con precisión > 200 m también queda a verificar', () => e.enTransaccion(async () => {
    const id = await crear('p5')
    await coordenadas(-34.0001, -58.0001)
    await e.exec(`update public.supervisiones set precision_gps = 900 where id = '${SUPERVISION.norte}'`)
    await valorar()
    await rpc(P.supervisor, `select public.control_preventivo_accion($1, 'evidencia', null, $2)`, [id, SUPERVISION.norte])
    expect(await estado(id)).toBe('a_verificar')
  }))

  it('control remoto con constancia escrita; vía excepcional con cuatro ojos', () => e.enTransaccion(async () => {
    const r = await crear('r1', 'seguimiento_ingresos')
    await rpc(P.supervisor, `select public.control_preventivo_accion($1, 'evidencia', 'Revisé los ingresos y relevos del turno en el sistema')`, [r])
    expect(await estado(r)).toBe('cumplido')
    const x = await crear('x1')
    await rpc(P.jefe, `select public.control_preventivo_accion($1, 'solicitar_excepcion', 'El supervisor estuvo internado y no hubo reemplazo posible')`, [x])
    expect((await e.intentar(() => rpc(P.jefe, `select public.control_preventivo_accion($1, 'autorizar_excepcion', 'Autorizo la excepción solicitada')`, [x])))?.message).toMatch(/no puede autorizarla/)
    await rpc(P.gerencia, `select public.control_preventivo_accion($1, 'autorizar_excepcion', 'Autorizo la excepción solicitada')`, [x])
    expect(await estado(x)).toBe('cumplido')
  }))
})

describe('cobertura efectiva (la falta de registro no prueba ausencia)', () => {
  const crear = async (clave: string) => {
    await activar()
    await rpc(P.gerencia, `select public.control_preventivo_sincronizar($1::jsonb)`, [JSON.stringify([{
      clave, vigilador_id: P.vigilador.id, objetivo_id: OBJETIVO.norte, puesto_id: null, turno_id: TURNO.vigNorte,
      tipo_control: 'supervision_imprevista', nivel: 'reforzado', motivo: 'x', supervisor_responsable_id: P.supervisor.id,
      plazo_desde: '2026-11-02T08:00:00-03:00', plazo_hasta: '2026-11-02T20:00:00-03:00' }])])
    return (await e.q<{ id: string }>(`select id from public.control_preventivo_obligaciones where clave = $1`, [clave])).rows[0].id
  }
  const estadoYMotivo = async (id: string) => (await e.q<any>(`select estado, estado_motivo from public.control_preventivo_obligaciones where id = $1`, [id])).rows[0]

  it('fichó y no hubo control → vencido (Operaciones lo ve)', () => e.enTransaccion(async () => {
    const id = await crear('c1')
    await rpc(P.gerencia, `select public.control_preventivo_verificar()`)
    expect((await estadoYMotivo(id)).estado).toBe('vencido')
  }))

  it('sin registro ni constancia, aun semanas después → pendiente de verificación, no «no aplica»', () => e.enTransaccion(async () => {
    await e.exec(`delete from public.registros_asistencia where id = '${REGISTRO.vigNorte}';
                  update public.supervisiones set created_at = '2026-10-01T12:00:00-03:00';`)
    const id = await crear('c2')
    await rpc(P.gerencia, `select public.control_preventivo_verificar()`)
    expect(await estadoYMotivo(id)).toEqual({ estado: 'a_verificar', estado_motivo: 'Cobertura efectiva no determinada: pendiente de verificacion' })
  }))

  it('lo cubrió otro vigilador con evidencia (regla existente de reemplazos) → no aplica', () => e.enTransaccion(async () => {
    await e.exec(`delete from public.registros_asistencia where id = '${REGISTRO.vigNorte}';
                  update public.supervisiones set created_at = '2026-10-01T12:00:00-03:00';`)
    const reemplazo = (await e.q<{ id: string }>(`insert into public.turnos (guardia_id, objetivo_id, puesto_id, fecha, hora_inicio, hora_fin, estado, reemplaza_turno_id, tipo_evento)
      values ($1, $2, '40000000-0000-4000-8000-000000000001', '2026-11-02', '08:00', '20:00', 'cubierto', $3, 'cobertura') returning id`,
      [P.vigiladorSur.id, OBJETIVO.norte, TURNO.vigNorte])).rows[0].id
    await e.q(`insert into public.registros_asistencia (turno_id, guardia_id, hora_entrada_real, hora_salida_real, tipo_registro) values ($1, $2, '08:01', '20:00', 'fichaje_gps')`, [reemplazo, P.vigiladorSur.id])
    const id = await crear('c3')
    await rpc(P.gerencia, `select public.control_preventivo_verificar()`)
    expect((await estadoYMotivo(id)).estado).toBe('no_aplica')
  }))
})

describe('automatización, duplicados y permisos', () => {
  const futura = (clave: string) => JSON.stringify([{
    clave, vigilador_id: P.vigilador.id, objetivo_id: OBJETIVO.norte, puesto_id: null, turno_id: FUTURO,
    tipo_control: 'supervision_imprevista', nivel: 'reforzado', motivo: 'Antecedente', supervisor_responsable_id: P.supervisor.id,
    plazo_desde: new Date(Date.now() + 3 * 86400000).toISOString(), plazo_hasta: new Date(Date.now() + 3 * 86400000 + 12 * 3600000).toISOString() }])

  it('sin duplicados; el riesgo recalculado retira los controles futuros que ya no corresponden', () => e.enTransaccion(async () => {
    await activar()
    await e.q(`update public.turnos set guardia_id = $1 where id = $2`, [P.vigilador.id, FUTURO])
    expect((await rpc<{ r: any }>(P.gerencia, `select public.control_preventivo_sincronizar($1::jsonb) r`, [futura('f1')])).rows[0].r.nuevas).toBe(1)
    expect((await rpc<{ r: any }>(P.gerencia, `select public.control_preventivo_sincronizar($1::jsonb) r`, [futura('f1')])).rows[0].r.nuevas).toBe(0)
    const hasta = new Date(Date.now() + 14 * 86400000).toISOString()
    // Sigue siendo riesgosa → queda.
    expect((await rpc<{ n: number }>(P.gerencia, `select public.control_preventivo_retirar($1::jsonb, $2) n`, [JSON.stringify([{ turno_id: FUTURO, vigilador_id: P.vigilador.id }]), hasta])).rows[0].n).toBe(0)
    // Se descartó el antecedente → ya no es riesgosa → no aplica (con evento, sin borrar).
    expect((await rpc<{ n: number }>(P.gerencia, `select public.control_preventivo_retirar('[]'::jsonb, $1) n`, [hasta])).rows[0].n).toBe(1)
    const o = (await e.q<any>(`select estado from public.control_preventivo_obligaciones where clave = 'f1'`)).rows[0]
    expect(o.estado).toBe('no_aplica')
    expect(await e.intentar(() => rpc(P.supervisor, `select public.control_preventivo_retirar('[]'::jsonb, now())`))).toBeTruthy()
  }))

  it('turno reemplazado → «no aplica» al instante (evento, sin esperar al cron)', () => e.enTransaccion(async () => {
    await activar()
    await e.q(`update public.turnos set guardia_id = $1 where id = $2`, [P.vigilador.id, FUTURO])
    await rpc(P.gerencia, `select public.control_preventivo_sincronizar($1::jsonb)`, [futura('f2')])
    await e.exec(`update public.turnos set estado = 'reemplazado' where id = '${FUTURO}'`)
    expect((await e.q<any>(`select estado from public.control_preventivo_obligaciones where clave = 'f2'`)).rows[0].estado).toBe('no_aplica')
  }))

  it('permisos de cada sector', () => e.enTransaccion(async () => {
    await activar()
    await e.q(`update public.turnos set guardia_id = $1 where id = $2`, [P.vigilador.id, FUTURO])
    await rpc(P.gerencia, `select public.control_preventivo_sincronizar($1::jsonb)`, [futura('f3')])
    const id = (await e.q<{ id: string }>(`select id from public.control_preventivo_obligaciones where clave = 'f3'`)).rows[0].id
    // Vigilador: no ve nada. Supervisor de otra zona: tampoco. Responsable: sí.
    expect((await rpc(P.vigilador, `select id from public.control_preventivo_obligaciones`)).rows).toHaveLength(0)
    expect((await rpc(P.supervisor, `select id from public.control_preventivo_obligaciones`)).rows).toHaveLength(1)
    // Administración sólo reconoce; no interviene ni resuelve.
    await rpc(P.administracion, `select public.control_preventivo_accion($1, 'reconocer')`, [id])
    expect(await e.intentar(() => rpc(P.administracion, `select public.control_preventivo_accion($1, 'intervenir', 'Intento de intervención')`, [id]))).toBeTruthy()
    // Supervisor: no interviene ni sincroniza; Operaciones interviene.
    expect(await e.intentar(() => rpc(P.supervisor, `select public.control_preventivo_accion($1, 'intervenir', 'Llamé al cliente')`, [id]))).toBeTruthy()
    expect(await e.intentar(() => rpc(P.supervisor, `select public.control_preventivo_sincronizar('[]'::jsonb)`))).toBeTruthy()
    await rpc(P.jefe, `select public.control_preventivo_accion($1, 'intervenir', 'Se programó supervisión sorpresa')`, [id])
    expect((await e.q<any>(`select intervenida_por from public.control_preventivo_obligaciones where id = $1`, [id])).rows[0].intervenida_por).toBe(P.jefe.id)
  }))
})

describe('rollback', () => {
  it('deshace la migración, restaura las funciones previas y los turnos siguen funcionando', () => e.enTransaccion(async () => {
    await e.aplicarArchivo(ROLLBACK)
    const tr = (await e.q<any>(`select count(*)::int n from pg_trigger where tgname in ('turnos_control_preventivo_evento','supervision_valoraciones_control_preventivo')`)).rows[0].n
    expect(tr).toBe(0)
    const f = (await e.q<any>(`select count(*)::int n from pg_proc where proname in ('control_preventivo_verificar','control_preventivo_accion','eval_excepcion_registrar')`)).rows[0].n
    expect(f).toBe(3)
    const aux = (await e.q<any>(`select count(*)::int n from pg_proc where proname in ('control_preventivo_aplicar','control_preventivo_retirar','eval_distancia_m')`)).rows[0].n
    expect(aux).toBe(0)
    // Los rollbacks hacen commit: lo que sigue corre fuera de la transacción de la prueba (es la última).
    await e.aplicarArchivo(ROLLBACK_BASE)
    await e.q(`update public.turnos set guardia_id = $1 where id = $2`, [P.vigilador.id, FUTURO])
  }))
})

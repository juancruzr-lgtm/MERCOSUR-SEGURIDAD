// Migración 20270105170000: la valoración rápida sólo lista (y sólo acepta) a los
// vigiladores de turno en el objetivo en el momento de la supervisión.
// Perfiles ficticios (seed.sql); sólo PGlite.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { join } from 'node:path'
import { crearEntorno, type Entorno, P, OBJETIVO, SUPERVISION } from './entorno'

const DIR = join(__dirname, '..', '..', 'supabase')
const MIGS = ['20270105100000_evaluacion_integral_compatibilidad', '20270105110000_evaluacion_integral_controles_alertas',
  '20270105160000_evaluacion_integral_categoria_asignada', '20270105170000_valoracion_solo_de_turno']
const ROLLBACK = join(DIR, 'rollback', '20270105170000_valoracion_solo_de_turno_rollback.sql')
const STUBS = `
  create or replace function public.evaluacion_evaluador_actual() returns uuid language sql stable security definer
    set search_path = public, pg_catalog as $f$
    select u.id from public.usuarios u where u.auth_user_id = auth.uid() and u.estado = 'activo' limit 1 $f$;
  grant execute on function public.evaluacion_evaluador_actual() to authenticated;
  create table if not exists public.habilitacion_credenciales (
    id uuid primary key default gen_random_uuid(), empleado_id uuid not null, vence_el date, anulada_at timestamptz, verificada boolean);
`
// Momento de la supervisión: hace una hora, en hora de Argentina.
const M = `((now() - interval '1 hour') at time zone 'America/Argentina/Buenos_Aires')`
const turno = (guardia: string, desdeH: number, hastaH: number, extra = '') =>
  `insert into public.turnos (guardia_id, objetivo_id, fecha, hora_inicio, hora_fin, estado ${extra ? ', reemplaza_turno_id' : ''})
   values ('${guardia}', '${OBJETIVO.norte}', (${M} + interval '${desdeH} hours')::date,
           (${M} + interval '${desdeH} hours')::time, (${M} + interval '${hastaH} hours')::time, 'programado' ${extra ? `, ${extra}` : ''}) returning id`

let e: Entorno
beforeAll(async () => {
  e = await crearEntorno()
  await e.exec(STUBS)
  for (const m of MIGS) await e.aplicarArchivo(join(DIR, 'migrations', `${m}.sql`))
  await e.exec(`update public.supervisiones set created_at = now() - interval '1 hour' where id = '${SUPERVISION.norte}'`)
}, 240_000)
afterAll(async () => { await e?.cerrar() })
const rpc = <T = any>(p: any, sql: string, params: unknown[] = []) => e.comoUsuario(p, () => e.q<T>(sql, params))
const presentes = async () => (await rpc<{ vigilador_id: string }>(P.supervisor, `select vigilador_id from public.supervision_vigiladores_presentes($1)`, [SUPERVISION.norte])).rows.map(r => r.vigilador_id)
const valorar = (vig: string) => rpc(P.supervisor, `select public.supervision_valoracion_guardar($1, $2, 'bueno', null, 'bueno', null, null)`, [SUPERVISION.norte, vig])

describe('valoración rápida: sólo los de turno en el momento de la supervisión', () => {
  it('lista y acepta al que está de turno; rechaza al que no', () => e.enTransaccion(async () => {
    await e.exec(turno(P.vigilador.id, -2, 3))
    expect(await presentes()).toEqual([P.vigilador.id])
    expect(await e.intentar(() => valorar(P.vigilador.id))).toBeNull()
    expect((await e.intentar(() => valorar(P.vigiladorSur.id)))?.message).toMatch(/no estaba de turno/)
  }))

  it('un turno del mismo día que ya terminó o todavía no empezó no cuenta', () => e.enTransaccion(async () => {
    await e.exec(turno(P.vigilador.id, -6, -2))
    await e.exec(turno(P.vigiladorSur.id, 2, 6))
    expect(await presentes()).toEqual([])
  }))

  it('turno nocturno que empezó el día anterior: cuenta', () => e.enTransaccion(async () => {
    // 22 h de duración que cruzan la medianoche: empieza 20 h antes del momento.
    await e.exec(turno(P.vigilador.id, -20, 2))
    expect(await presentes()).toEqual([P.vigilador.id])
  }))

  it('turno reemplazado no cuenta; cuenta el reemplazo; cobertura registrada y ausencias', () => e.enTransaccion(async () => {
    const t1 = (await e.q<{ id: string }>(turno(P.vigilador.id, -2, 3))).rows[0].id
    await e.q(`update public.turnos set estado = 'reemplazado' where id = $1`, [t1])
    await e.exec(turno(P.vigiladorSur.id, -2, 3, `'${t1}'`))
    expect(await presentes()).toEqual([P.vigiladorSur.id])
    // Otro turno: el registro dice que cubrió otra persona → cuenta esa persona.
    const t2 = (await e.q<{ id: string }>(turno(P.vigilador.id, -1, 4))).rows[0].id
    await e.q(`insert into public.registros_asistencia (turno_id, guardia_id, guardia_final_id, tipo_registro) values ($1, $2, $3, 'reemplazo')`, [t2, P.vigilador.id, P.vigiladorSur.id])
    expect(await presentes()).toEqual([P.vigiladorSur.id])
    expect((await e.intentar(() => valorar(P.vigilador.id)))?.message).toMatch(/no estaba de turno/)
  }))

  it('ausente sin cobertura: no se lista', () => e.enTransaccion(async () => {
    const t = (await e.q<{ id: string }>(turno(P.vigilador.id, -2, 3))).rows[0].id
    await e.q(`insert into public.registros_asistencia (turno_id, guardia_id, tipo_registro) values ($1, $2, 'ausencia')`, [t, P.vigilador.id])
    expect(await presentes()).toEqual([])
  }))

  it('permisos: el vigilador no consulta; Operaciones sí', () => e.enTransaccion(async () => {
    await e.exec(turno(P.vigilador.id, -2, 3))
    expect(await e.intentar(() => rpc(P.vigilador, `select * from public.supervision_vigiladores_presentes($1)`, [SUPERVISION.norte]))).toBeTruthy()
    expect((await rpc(P.jefe, `select * from public.supervision_vigiladores_presentes($1)`, [SUPERVISION.norte])).rows).toHaveLength(1)
  }))
})

describe('rollback', () => {
  it('restaura la función anterior y quita las nuevas', () => e.enTransaccion(async () => {
    await e.aplicarArchivo(ROLLBACK)
    expect((await e.q<any>(`select count(*)::int n from pg_proc where proname in ('supervision_vigiladores_presentes','_supervision_vigiladores_presentes')`)).rows[0].n).toBe(0)
    expect((await e.q<any>(`select count(*)::int n from pg_proc where proname = 'supervision_valoracion_guardar'`)).rows[0].n).toBe(1)
  }))
})

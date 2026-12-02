// Migración 20270105160000: categoría asignada por Administración y
// restricciones por tipo de objetivo. Perfiles ficticios; sólo PGlite.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { join } from 'node:path'
import { crearEntorno, type Entorno, P } from './entorno'

const DIR = join(__dirname, '..', '..', 'supabase')
const MIGS = ['20270105100000_evaluacion_integral_compatibilidad', '20270105110000_evaluacion_integral_controles_alertas', '20270105160000_evaluacion_integral_categoria_asignada']
const ROLLBACK = join(DIR, 'rollback', '20270105160000_evaluacion_integral_categoria_asignada_rollback.sql')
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
  for (const m of MIGS) await e.aplicarArchivo(join(DIR, 'migrations', `${m}.sql`))
}, 240_000)
afterAll(async () => { await e?.cerrar() })
const rpc = <T = any>(p: any, sql: string, params: unknown[] = []) => e.comoUsuario(p, () => e.q<T>(sql, params))

describe('categoría asignada por Administración', () => {
  it('Administración y Gerencia asignan; Operaciones y supervisor no; una sola vigente con historial', () => e.enTransaccion(async () => {
    await rpc(P.administracion, `select public.eval_categoria_asignar($1, 'C', 'Incumplimientos reiterados de horario', null)`, [P.vigilador.id])
    expect(await e.intentar(() => rpc(P.jefe, `select public.eval_categoria_asignar($1, 'C', 'Operaciones intenta asignar', null)`, [P.vigilador.id]))).toBeTruthy()
    expect(await e.intentar(() => rpc(P.supervisor, `select public.eval_categoria_asignar($1, 'C', 'Supervisor intenta asignar', null)`, [P.vigilador.id]))).toBeTruthy()
    expect(await e.intentar(() => rpc(P.administracion, `select public.eval_categoria_asignar($1, 'C', 'corto', null)`, [P.vigilador.id]))).toBeTruthy()
    await rpc(P.gerencia, `select public.eval_categoria_asignar($1, 'B', 'Revisado por Gerencia con el legajo', '2027-03-31')`, [P.vigilador.id])
    const filas = (await e.q<any>(`select categoria, anulada_at is null vigente from public.eval_vigilador_categoria_asignada order by asignado_at`)).rows
    expect(filas).toEqual([{ categoria: 'C', vigente: false }, { categoria: 'B', vigente: true }])
    expect((await rpc(P.vigilador, `select * from public.eval_vigilador_categoria_asignada`)).rows).toHaveLength(0)
    expect((await rpc(P.supervisor, `select * from public.eval_vigilador_categoria_asignada`)).rows).toHaveLength(0)
    expect(await e.intentar(() => rpc(P.administracion, `insert into public.eval_vigilador_categoria_asignada (vigilador_id, categoria, motivo, asignado_por, asignado_rol) values ($1,'A','escritura directa no permitida',$2,'administracion')`, [P.vigilador.id, P.administracion.id]))).toBeTruthy()
  }))
})

describe('restricción por tipo de objetivo', () => {
  it('se registra «no debe ir a objetivos A» sin objetivo puntual; sin tipo ni objetivo ni franja se rechaza', () => e.enTransaccion(async () => {
    await rpc(P.administracion, `select public.eval_restriccion_guardar($1, null, null, null, 'No debe ir a objetivos A', null, null, true, 'A')`, [P.vigilador.id])
    expect((await e.q<any>(`select categoria_objetivo, expresa from public.eval_vigilador_restricciones`)).rows).toEqual([{ categoria_objetivo: 'A', expresa: true }])
    expect(await e.intentar(() => rpc(P.administracion, `select public.eval_restriccion_guardar($1, null, null, null, 'Sin nada concreto', null, null, true, null)`, [P.vigilador.id]))).toBeTruthy()
    expect(await e.intentar(() => rpc(P.administracion, `select public.eval_restriccion_guardar($1, null, null, null, 'Tipo inválido', null, null, true, 'D')`, [P.vigilador.id]))).toBeTruthy()
  }))
})

describe('rollback', () => {
  it('quita la categoría asignada y vuelve la firma anterior', () => e.enTransaccion(async () => {
    await e.aplicarArchivo(ROLLBACK)
    expect((await e.q<any>(`select to_regclass('public.eval_vigilador_categoria_asignada') t`)).rows[0].t).toBeNull()
    expect((await e.q<any>(`select count(*)::int n from pg_proc where proname = 'eval_restriccion_guardar' and pronargs = 8`)).rows[0].n).toBe(1)
  }))
})

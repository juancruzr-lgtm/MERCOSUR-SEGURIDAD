// Tablero del gerente (20270116100000): las tablas nuevas son del espacio privado del titular.
// PGlite con personas y datos FICTICIOS. Ver docs/finanzas/PRIVACIDAD.md.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { join } from 'node:path'
import { crearEntorno, type Entorno, P, RAIZ_REPO } from './entorno'

const MIG = join(RAIZ_REPO, 'supabase', 'migrations', '20270115120000_finanzas_privado_f1.sql')
const MIG_GERENTE = join(RAIZ_REPO, 'supabase', 'migrations', '20270116100000_finanzas_tablero_gerente.sql')
const ROLLBACK_GERENTE = join(RAIZ_REPO, 'supabase', 'rollback', '20270116100000_finanzas_tablero_gerente_rollback.sql')

const TIT = { id: '10000000-0000-4000-8000-0000000000e1', auth: 'a0000000-0000-4000-8000-0000000000e1', email: 'titular.g@ejemplo.test' }
const CLI = 'e0000000-0000-4000-8000-000000000001'
const MOV_PERSONAL = 'f0000000-0000-4000-8000-000000000001', MOV_OPERATIVO = 'f0000000-0000-4000-8000-000000000002'
const STUBS = `
create table if not exists auth.users (id uuid primary key, email text);
create schema if not exists storage;
create table if not exists storage.buckets (id text primary key, name text not null, public boolean not null default false);
create table if not exists storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id), name text not null, owner uuid);
alter table storage.objects enable row level security;
create table if not exists public.fact_clientes (id uuid primary key, razon_social text);
`
const FILAS = JSON.stringify([
  { usuario_id: '${VIG}', bloque: 'vigilador', sueldo_c: 100000, extras_c: 5000, horas_liq: 200 },
  { cuil_hmac: 'hmac-ficticio', bloque: 'administrativo', sueldo_c: 90000, extras_c: 0 },
])

let e: Entorno
beforeAll(async () => {
  e = await crearEntorno()
  await e.exec(STUBS)
  for (const u of [TIT, P.gerencia, P.vigilador]) await e.q(`insert into auth.users (id, email) values ($1, $2) on conflict do nothing`, [u.auth, u.email])
  await e.exec(`insert into public.usuarios (id, auth_user_id, nombre, apellido, legajo, rol, puesto_organizacional, es_prueba)
    values ('${TIT.id}', '${TIT.auth}', 'Titular', 'Ficticio', 'F-0E1', 'admin', 'gerencia', true)`)
  await e.aplicarArchivo(MIG)
  await e.aplicarArchivo(MIG_GERENTE)
  await e.exec(`
    select public.fin_titular_alta('${TIT.id}', 'prueba');
    insert into public.fact_clientes (id, razon_social) values ('${CLI}', 'Cliente ficticio');
    insert into public.fin_cuentas (id, banco, alias) values ('c0000000-0000-4000-8000-0000000000e1', 'galicia', 'Banco ficticio');
    insert into public.fin_movimientos (id, cuenta_id, fecha, importe_c, n, descripcion_cifrada, categoria, detalle, tratamiento, estado, origen) values
      ('${MOV_PERSONAL}', 'c0000000-0000-4000-8000-0000000000e1', '2026-10-05', -1000, 1, 'v1:FICTICIO', 'GASTOS PERSONALES DE LA FAMILIA', 'Comercio ficticio', 'personal', 'clasificado', 'regla'),
      ('${MOV_OPERATIVO}', 'c0000000-0000-4000-8000-0000000000e1', '2026-10-06', -2000, 1, 'v1:FICTICIO', 'PROVEEDORES', 'Proveedor ficticio', 'operativo', 'clasificado', 'regla');
    insert into public.fin_socios (id, nombre, orden) values ('b0000000-0000-4000-8000-000000000001', 'Socio ficticio', 1);
  `)
}, 60_000)
afterAll(async () => { await e?.cerrar() })

const lote = () => FILAS.replace('${VIG}', P.vigilador.id)
const TABLAS = ['fin_costo_persona_mes', 'fin_socios', 'fin_movimiento_socio', 'fin_ingreso_ajuste']

describe('Tablero del gerente: sólo el titular', () => {
  it('el titular carga los costos de un mes; reimportar reemplaza el mes (idempotente)', async () => {
    await e.enTransaccion(async () => {
      await e.comoUsuario(TIT.auth, async () => {
        const r1 = (await e.q<{ r: any }>(`select public.fin_costos_persona_guardar('2026-10-01', 'planilla ficticia | hoja', $1::jsonb) r`, [lote()])).rows[0].r
        expect(r1).toEqual({ reemplazadas: 0, cargadas: 2 })
        const r2 = (await e.q<{ r: any }>(`select public.fin_costos_persona_guardar('2026-10-01', 'planilla ficticia | hoja', $1::jsonb) r`, [lote()])).rows[0].r
        expect(r2).toEqual({ reemplazadas: 2, cargadas: 2 })
        expect((await e.q(`select * from public.fin_costo_persona_mes`)).rows).toHaveLength(2)
        expect(await e.intentar(() => e.q(`select public.fin_costos_persona_guardar('2026-10-15', 'x', $1::jsonb)`, [lote()]))).not.toBeNull()
        // Socio: sólo para gastos personales o retiros.
        await e.q(`select public.fin_movimiento_socio_asignar('${MOV_PERSONAL}', 'b0000000-0000-4000-8000-000000000001')`)
        expect((await e.q(`select * from public.fin_movimiento_socio`)).rows).toHaveLength(1)
        expect((await e.intentar(() => e.q(`select public.fin_movimiento_socio_asignar('${MOV_OPERATIVO}', 'b0000000-0000-4000-8000-000000000001')`)))?.message).toMatch(/personales/)
        // Ajuste de ingreso: alta y baja por RPC (sin DELETE directo).
        await e.q(`insert into public.fin_ingreso_ajuste (mes, cliente_id, importe_c, motivo) values ('2026-10-01', '${CLI}', 500, 'prueba')`)
        const id = (await e.q<{ id: string }>(`select id from public.fin_ingreso_ajuste`)).rows[0].id
        expect(await e.intentar(() => e.q(`delete from public.fin_ingreso_ajuste`))).not.toBeNull()
        await e.q(`select public.fin_ingreso_ajuste_borrar($1)`, [id])
        expect((await e.q(`select * from public.fin_ingreso_ajuste`)).rows).toHaveLength(0)
      })
    })
  })

  for (const [nombre, u] of [['otro Gerencia', P.gerencia], ['vigilador', P.vigilador]] as const) {
    it(`${nombre}: no ve ni carga nada`, async () => {
      await e.enTransaccion(async () => {
        await e.comoUsuario(TIT.auth, () => e.q(`select public.fin_costos_persona_guardar('2026-10-01', 'x', $1::jsonb)`, [lote()]))
        await e.comoUsuario(u.auth, async () => {
          for (const t of TABLAS) expect((await e.q(`select * from public.${t}`)).rows, t).toHaveLength(0)
          expect((await e.intentar(() => e.q(`select public.fin_costos_persona_guardar('2026-10-01', 'x', $1::jsonb)`, [lote()])))?.message).toMatch(/no encontrado/)
          expect((await e.intentar(() => e.q(`select public.fin_movimiento_socio_asignar('${MOV_PERSONAL}', null)`)))?.message).toMatch(/no encontrado/)
          expect((await e.intentar(() => e.q(`select public.fin_ingreso_ajuste_borrar(gen_random_uuid())`)))?.message).toMatch(/no encontrado/)
          expect(await e.intentar(() => e.q(`insert into public.fin_socios (nombre) values ('intruso')`))).not.toBeNull()
        })
      })
    })
  }

  it('anon: sin privilegios', async () => {
    await e.enTransaccion(async () => {
      await e.comoAnon(async () => {
        for (const t of TABLAS) expect(await e.intentar(() => e.q(`select * from public.${t}`)), t).not.toBeNull()
        expect(await e.intentar(() => e.q(`select public.fin_costos_persona_guardar('2026-10-01', 'x', '[]'::jsonb)`))).not.toBeNull()
      })
    })
  })

  it('catálogo: RLS forzada, restrictiva de baja, sin DELETE ni grants a anon/service_role, definer con control', async () => {
    const r = await e.q<{ problema: string; objeto: string }>(`
      select 'sin RLS forzada' problema, c.relname::text objeto from pg_class c where c.relname = any($1) and not (c.relrowsecurity and c.relforcerowsecurity)
      union all select 'sin restrictiva de baja', t from unnest($1::text[]) t where not exists (select 1 from pg_policies p where p.tablename = t and p.permissive = 'RESTRICTIVE')
      union all select 'permisiva sin fin_puede_actual', tablename || '.' || policyname from pg_policies where tablename = any($1) and permissive = 'PERMISSIVE' and coalesce(qual, '') || coalesce(with_check, '') not like '%fin_puede_actual%'
      union all select 'grant peligroso', table_name || ':' || grantee || ':' || privilege_type from information_schema.role_table_grants
        where table_name = any($1) and (grantee in ('anon', 'PUBLIC', 'service_role') or (grantee = 'authenticated' and privilege_type in ('DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER')))
      union all select 'definer sin control', p.proname::text from pg_proc p where p.proname in ('fin_costos_persona_guardar', 'fin_movimiento_socio_asignar', 'fin_ingreso_ajuste_borrar')
        and (not p.prosecdef or p.prosrc not like '%fin_exigir%' or has_function_privilege('anon', p.oid, 'execute'))
    `, [TABLAS])
    expect(r.rows).toEqual([])
  })

  it('el rollback quita sólo lo del tablero del gerente', async () => {
    const e2 = await crearEntorno()
    try {
      await e2.exec(STUBS)
      await e2.aplicarArchivo(MIG)
      await e2.aplicarArchivo(MIG_GERENTE)
      await e2.aplicarArchivo(ROLLBACK_GERENTE)
      const r = await e2.q<{ n: string }>(`select relname n from pg_class where relname = any($1) union all select proname from pg_proc where proname in ('fin_costos_persona_guardar', 'fin_movimiento_socio_asignar', 'fin_ingreso_ajuste_borrar')`, [TABLAS])
      expect(r.rows).toEqual([])
      expect((await e2.q(`select 1 from pg_class where relname = 'fin_movimientos'`)).rows).toHaveLength(1)
    } finally { await e2.cerrar() }
  }, 60_000)
})

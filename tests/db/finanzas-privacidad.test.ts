// Finanzas (F1): el espacio privado lo ve SÓLO el titular. 13 pruebas de privacidad + auditoría
// de catálogo + separación de Cobranzas, sobre PGlite con personas y datos FICTICIOS.
// Ver docs/finanzas/PRIVACIDAD.md.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { join } from 'node:path'
import { crearEntorno, type Entorno, P, RAIZ_REPO } from './entorno'

const MIG = join(RAIZ_REPO, 'supabase', 'migrations', '20270115120000_finanzas_privado_f1.sql')
const MIG_COBRANZAS = join(RAIZ_REPO, 'supabase', 'migrations', '20270115120100_cobranzas_solo_creditos_de_cobro.sql')
const ROLLBACK = join(RAIZ_REPO, 'supabase', 'rollback', '20270115120000_finanzas_privado_f1_rollback.sql')

// Perfiles ficticios propios de esta prueba (además de los del seed).
const T = {
  titular: { id: '10000000-0000-4000-8000-0000000000f1', auth: 'a0000000-0000-4000-8000-0000000000f1', email: 'titular@ejemplo.test' },
  delegada: { id: '10000000-0000-4000-8000-0000000000f2', auth: 'a0000000-0000-4000-8000-0000000000f2', email: 'delegada@ejemplo.test' },
  pleno: { id: '10000000-0000-4000-8000-0000000000f3', auth: 'a0000000-0000-4000-8000-0000000000f3', email: 'pleno@ejemplo.test' },
  adminFact: { id: '10000000-0000-4000-8000-0000000000f4', auth: 'a0000000-0000-4000-8000-0000000000f4', email: 'admin.fact@ejemplo.test' },
  titularBaja: { id: '10000000-0000-4000-8000-0000000000f5', auth: 'a0000000-0000-4000-8000-0000000000f5', email: 'titular.baja@ejemplo.test' },
} as const
const OTROS = [
  ['otro Gerencia', P.gerencia], ['Gerencia delegada', T.delegada], ['admin pleno', T.pleno],
  ['Administración con facturación', T.adminFact], ['vigilador', P.vigilador], ['titular dado de baja', T.titularBaja],
] as const

// Stubs de lo que PGlite no trae: auth.users, Storage y la tabla de Cobranzas (sólo lo que se usa).
const STUBS = `
create table if not exists auth.users (id uuid primary key, email text);
create schema if not exists storage;
create table if not exists storage.buckets (id text primary key, name text not null, public boolean not null default false);
create table if not exists storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id), name text not null, owner uuid);
alter table storage.objects enable row level security;
grant usage on schema storage to authenticated, anon;
grant select, insert, update, delete on storage.objects to authenticated;
create table if not exists public.fact_movimientos_bancarios (id uuid primary key default gen_random_uuid(), cuenta_id uuid, fecha date not null,
  importe_c bigint not null, concepto text not null default '', clasificacion text not null default 'sin_clasificar', hash_linea text);
`

let e: Entorno
const FILAS = (n: number) => JSON.stringify(Array.from({ length: n }, (_, k) => ({
  fecha: '2026-10-0' + (k + 1), importe_c: k % 2 ? -5000 : 123456, n: 1, saldo_c: null, descripcion_cifrada: 'v1:FICTICIO:' + k, estado: 'bandeja',
})))

beforeAll(async () => {
  e = await crearEntorno()
  await e.exec(STUBS)
  const us = Object.values(T).concat([P.gerencia, P.vigilador, P.administracion] as any)
  for (const u of us) await e.q(`insert into auth.users (id, email) values ($1, $2) on conflict do nothing`, [u.auth, u.email])
  await e.exec(`
    insert into public.usuarios (id, auth_user_id, nombre, apellido, legajo, rol, puesto_organizacional, acceso_admin_pleno, acceso_facturacion, es_prueba) values
      ('${T.titular.id}', '${T.titular.auth}', 'Titular', 'Ficticio', 'F-0F1', 'admin', 'gerencia', false, false, true),
      ('${T.delegada.id}', '${T.delegada.auth}', 'Delegada', 'Ficticia', 'F-0F2', 'admin', 'administracion', false, false, true),
      ('${T.pleno.id}', '${T.pleno.auth}', 'Pleno', 'Ficticio', 'F-0F3', 'supervisor', 'supervisor', true, false, true),
      ('${T.adminFact.id}', '${T.adminFact.auth}', 'Admin', 'Facturación', 'F-0F4', 'admin', 'administracion', false, true, true),
      ('${T.titularBaja.id}', '${T.titularBaja.auth}', 'Titular', 'De Baja', 'F-0F5', 'admin', 'gerencia', false, false, true);
    insert into public.gerencia_delegaciones (usuario_id, otorgado_por) values ('${T.delegada.id}', '${P.gerencia.id}');
  `)
  await e.aplicarArchivo(MIG)
  await e.aplicarArchivo(MIG_COBRANZAS)
  await e.exec(`
    select public.fin_titular_alta('${T.titular.id}', 'prueba');
    select public.fin_titular_alta('${T.titularBaja.id}', 'prueba: titular que después se bloquea');
    select set_config('mercosur.baja_rpc', '1', false);
    update public.usuarios set acceso_bloqueado = true where id = '${T.titularBaja.id}';
    select set_config('mercosur.baja_rpc', '', false);
    insert into public.fin_cuentas (id, banco, alias) values ('c0000000-0000-4000-8000-000000000001', 'galicia', 'Banco A ficticio'), ('c0000000-0000-4000-8000-000000000002', 'municipal', 'Banco B ficticio');
    insert into public.fin_importaciones (id, cuenta_id, tipo, formato, sha256) values ('d0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000001', 'extracto', 'pdf', 'ficticio');
    insert into public.fin_movimientos (cuenta_id, fecha, importe_c, n, descripcion_cifrada, categoria, tratamiento, estado, origen)
      values ('c0000000-0000-4000-8000-000000000001', '2026-10-01', 123456, 1, 'v1:FICTICIO', 'COBROS', 'operativo', 'clasificado', 'regla'),
             ('c0000000-0000-4000-8000-000000000001', '2026-10-02', -5000, 1, 'v1:FICTICIO', null, null, 'bandeja', null);
    insert into storage.objects (bucket_id, name, owner) values ('finanzas-privado', 'prueba/extracto.csv', '${T.titular.auth}');
  `)
}, 60_000)
afterAll(async () => { await e?.cerrar() })

describe('Finanzas: sólo el titular (13 pruebas)', () => {
  it('P1 el titular ve tabla, vista y RPC, y puede guardar un lote', async () => {
    await e.enTransaccion(async () => {
      const r = await e.comoUsuario(T.titular.auth, async () => ({
        puede: (await e.q<{ v: boolean }>(`select public.fin_puede_actual() v`)).rows[0].v,
        movs: (await e.q(`select * from public.fin_movimientos`)).rows.length,
        vista: (await e.q(`select * from public.fin_resumen_mes`)).rows.length,
        lote: (await e.q<{ r: any }>(`select public.fin_movimientos_guardar('d0000000-0000-4000-8000-000000000001', $1::jsonb) r`, [FILAS(3)])).rows[0].r,
      }))
      expect(r).toMatchObject({ puede: true, movs: 2, vista: 2 })
      expect(r.lote.nuevos + r.lote.ya_cargados).toBe(3)
    })
  })

  let TABLAS_FIN: string[] = []
  it('el titular ve las tablas fin_* (incluido el histórico) con datos', async () => {
    TABLAS_FIN = (await e.q<{ t: string }>(`select tablename t from pg_tables where schemaname = 'public' and tablename like 'fin\_%' and tablename <> 'fin_titulares' order by 1`)).rows.map((r) => r.t)
    expect(TABLAS_FIN).toContain('fin_historico')
    await e.enTransaccion(async () => {
      await e.comoUsuario(T.titular.auth, async () => {
        await e.exec(`insert into public.fin_historico (mes, ambito, banco, concepto, valor_c, naturaleza, fuente) values ('2026-10-01', 'flujo', 'galicia', 'COBROS', 100, 'real', 'análisis')`)
        expect((await e.q(`select * from public.fin_historico`)).rows).toHaveLength(1)
      })
    })
  })

  for (const [nombre, u] of OTROS) {
    it(`P2–P7 ${nombre}: nada (directo, vista, RPC, escritura, titulares, control)`, async () => {
      await e.enTransaccion(async () => {
        await e.comoUsuario(u.auth, async () => {
          expect((await e.q(`select * from public.fin_movimientos`)).rows).toHaveLength(0)
          expect((await e.q(`select * from public.fin_resumen_mes`)).rows).toHaveLength(0)
          expect((await e.q(`select * from public.fin_accesos`)).rows).toHaveLength(0)
          expect((await e.q(`select * from public.fin_reglas`)).rows).toHaveLength(0)
          // Todas las tablas fin_* (también las que se agreguen después), no sólo las nombradas arriba.
          for (const t of TABLAS_FIN) expect((await e.q(`select * from public.${t}`)).rows, t).toHaveLength(0)
          expect(await e.intentar(() => e.q(`insert into public.fin_historico (mes, ambito, banco, concepto, valor_c, naturaleza, fuente) values ('2026-10-01', 'flujo', 'galicia', 'X', 1, 'real', 'x')`))).not.toBeNull()
          expect((await e.q<{ v: boolean }>(`select public.fin_puede_actual() v`)).rows[0].v).toBe(false)
          expect((await e.intentar(() => e.q(`select public.fin_movimientos_guardar('d0000000-0000-4000-8000-000000000001', $1::jsonb)`, [FILAS(1)])))?.message).toMatch(/no encontrado/)
          expect((await e.intentar(() => e.q(`select public.fin_parear(gen_random_uuid(), gen_random_uuid())`)))?.message).toMatch(/no encontrado/)
          expect(await e.intentar(() => e.q(`insert into public.fin_movimientos (cuenta_id, fecha, importe_c, n, descripcion_cifrada) values ('c0000000-0000-4000-8000-000000000001', '2026-10-09', 1, 1, 'x')`))).not.toBeNull()
          expect((await e.q(`update public.fin_movimientos set categoria = 'X'`)).afectadas).toBe(0)
          expect(await e.intentar(() => e.q(`delete from public.fin_movimientos`))).not.toBeNull()
          expect(await e.intentar(() => e.q(`select * from public.fin_titulares`))).not.toBeNull()
          expect(await e.intentar(() => e.q(`select public.fin_titular_alta('${u.id}')`))).not.toBeNull()
          // Puede dejar constancia del intento (queda como denegado) pero no leerla.
          expect((await e.q<{ v: boolean }>(`select public.fin_registrar_acceso('abrir_finanzas') v`)).rows[0].v).toBe(false)
        })
        const log = await e.q<{ permitido: boolean }>(`select permitido from public.fin_accesos where auth_uid = $1`, [u.auth])
        expect(log.rows.at(-1)?.permitido).toBe(false)
      })
    })
  }

  it('P8 sin auth.uid() (service role, cron, claims vacíos): falla cerrado', async () => {
    await e.enTransaccion(async () => {
      await e.exec(`select set_config('request.jwt.claims', '{"role":"authenticated"}', false); set role authenticated;`)
      try {
        expect((await e.q<{ v: boolean }>(`select public.fin_puede_actual() v`)).rows[0].v).toBe(false)
        expect((await e.q(`select * from public.fin_movimientos`)).rows).toHaveLength(0)
        // acceso_habilitado_actual() da TRUE sin usuario: por eso el control exige auth.uid().
        expect((await e.q<{ v: boolean }>(`select public.acceso_habilitado_actual() v`)).rows[0].v).toBe(true)
      } finally { await e.exec(`reset role; select set_config('request.jwt.claims', '', false);`) }
    })
  })

  it('P9 anon: sin privilegios sobre tablas ni funciones', async () => {
    await e.enTransaccion(async () => {
      await e.comoAnon(async () => {
        expect(await e.intentar(() => e.q(`select * from public.fin_movimientos`))).not.toBeNull()
        expect(await e.intentar(() => e.q(`select public.fin_puede_actual()`))).not.toBeNull()
        expect(await e.intentar(() => e.q(`select public.fin_registrar_acceso('x')`))).not.toBeNull()
      })
    })
  })

  it('P10 escalamiento: otro usuario toma puesto Gerencia, rol admin y admin pleno → sigue sin acceso', async () => {
    await e.enTransaccion(async () => {
      await e.exec(`update public.usuarios set puesto_organizacional = 'gerencia', rol = 'admin', acceso_admin_pleno = true, acceso_facturacion = true where id = '${P.administracion.id}'`)
      const v = await e.comoUsuario(P.administracion, async () => (await e.q<{ v: boolean }>(`select public.fin_puede_actual() v`)).rows[0].v)
      expect(v).toBe(false)
      // Ni copiándose el auth_user_id del titular en otra fila de usuarios (el índice único lo impide, y el control mira fin_titulares).
      expect(await e.intentar(() => e.q(`update public.usuarios set auth_user_id = '${T.titular.auth}' where id = '${P.administracion.id}'`))).not.toBeNull()
    })
  })

  it('P11 titular con acceso bloqueado (baja) pierde el acceso al instante', async () => {
    const v = await e.comoUsuario(T.titularBaja.auth, async () => (await e.q<{ v: boolean }>(`select public.fin_puede_actual() v`)).rows[0].v)
    expect(v).toBe(false)
    await e.enTransaccion(async () => {
      await e.exec(`select set_config('mercosur.baja_rpc', '1', true); update public.usuarios set acceso_bloqueado = true where id = '${T.titular.id}'`)
      const r = await e.comoUsuario(T.titular.auth, async () => (await e.q(`select * from public.fin_movimientos`)).rows.length)
      expect(r).toBe(0)
    })
  })

  it('P12 storage finanzas-privado: sólo el titular ve sus archivos; el bucket es privado', async () => {
    const titular = await e.comoUsuario(T.titular.auth, async () => (await e.q(`select * from storage.objects where bucket_id = 'finanzas-privado'`)).rows.length)
    const otro = await e.comoUsuario(P.gerencia, async () => (await e.q(`select * from storage.objects where bucket_id = 'finanzas-privado'`)).rows.length)
    expect([titular, otro]).toEqual([1, 0])
    await e.enTransaccion(async () => {
      const err = await e.comoUsuario(P.gerencia, () => e.intentar(() => e.q(`insert into storage.objects (bucket_id, name) values ('finanzas-privado', 'intruso.csv')`)))
      expect(err).not.toBeNull()
    })
    expect((await e.q<{ public: boolean }>(`select public from storage.buckets where id = 'finanzas-privado'`)).rows[0].public).toBe(false)
  })

  it('P13 cruce con Precios y paritarias: el resto de Gerencia recibe NULL', async () => {
    const v = await e.comoUsuario(P.gerencia, async () => (await e.q<{ v: unknown }>(`select public.fin_equilibrio_cliente(gen_random_uuid(), '2026-10-01') v`)).rows[0].v)
    expect(v).toBeNull()
  })
})

describe('Finanzas: auditoría, sólo-agregado y reglas', () => {
  it('auditoría de accesos y reclasificaciones son de sólo agregado (también para el titular)', async () => {
    await e.enTransaccion(async () => {
      await e.comoUsuario(T.titular.auth, async () => {
        expect((await e.q<{ v: boolean }>(`select public.fin_registrar_acceso('abrir_finanzas') v`)).rows[0].v).toBe(true)
        expect(await e.intentar(() => e.q(`delete from public.fin_accesos`))).not.toBeNull()
        expect(await e.intentar(() => e.q(`update public.fin_accesos set permitido = false`))).not.toBeNull()
      })
      await e.exec(`insert into public.fin_accesos (auth_uid, permitido, accion) values (null, false, 'prueba')`)
      expect(await e.intentar(() => e.exec(`delete from public.fin_accesos`))).not.toBeNull() // ni el dueño, salvo quitando el trigger
    })
  })

  it('confirmar desde la bandeja: queda la reclasificación con autor y motivo, y la regla creada enlazada', async () => {
    await e.enTransaccion(async () => {
      await e.comoUsuario(T.titular.auth, async () => {
        const id = (await e.q<{ id: string }>(`select id from public.fin_movimientos where estado = 'bandeja' limit 1`)).rows[0].id
        const r = await e.q<{ r: any }>(`select public.fin_movimiento_confirmar($1, 'PROVEEDORES', 'Proveedor ficticio', 'operativo', 'confirmado en prueba', $2::jsonb) r`,
          [id, JSON.stringify({ tipo: 'nombre', condicion_cifrada: 'v1:FICTICIO', banco: 'galicia', signo: '-' })])
        expect(r.rows[0].r.regla_id).toBeTruthy()
        const rec = await e.q<{ autor: string; motivo: string; regla_creada: string }>(`select autor, motivo, regla_creada from public.fin_reclasificaciones where movimiento_id = $1`, [id])
        expect(rec.rows[0]).toMatchObject({ autor: T.titular.auth, motivo: 'confirmado en prueba', regla_creada: r.rows[0].r.regla_id })
        // Cambiar después una clasificación ya confirmada exige motivo.
        expect((await e.intentar(() => e.q(`update public.fin_movimientos set categoria = 'OTROS GASTOS', origen = 'manual', motivo_cambio = '' where id = $1`, [id])))?.message).toMatch(/motivo/)
        // La identidad del movimiento no se toca.
        expect((await e.intentar(() => e.q(`update public.fin_movimientos set importe_c = 1 where id = $1`, [id])))?.message).toMatch(/identidad/)
      })
    })
  })

  it('el mismo lote dos veces no duplica; saldo distinto para la misma identidad = conflicto informado, no se pisa', async () => {
    await e.enTransaccion(async () => {
      await e.comoUsuario(T.titular.auth, async () => {
        const fila = (saldo: number) => JSON.stringify([{ fecha: '2026-10-20', importe_c: 777, n: 1, saldo_c: saldo, descripcion_cifrada: 'v1:FICTICIO', estado: 'bandeja' }])
        const a = (await e.q<{ r: any }>(`select public.fin_movimientos_guardar('d0000000-0000-4000-8000-000000000001', $1::jsonb) r`, [fila(1000)])).rows[0].r
        const b = (await e.q<{ r: any }>(`select public.fin_movimientos_guardar('d0000000-0000-4000-8000-000000000001', $1::jsonb) r`, [fila(1000)])).rows[0].r
        const c = (await e.q<{ r: any }>(`select public.fin_movimientos_guardar('d0000000-0000-4000-8000-000000000001', $1::jsonb) r`, [fila(9999)])).rows[0].r
        expect([a.nuevos, b.nuevos, b.ya_cargados, c.conflictos.length]).toEqual([1, 0, 1, 1])
        expect((await e.q<{ s: string }>(`select saldo_c::text s from public.fin_movimientos where fecha = '2026-10-20'`)).rows[0].s).toBe('1000')
      })
    })
  })

  it('pareo de traspaso: dos cuentas distintas, mismo importe con signo opuesto; ambos lados enlazados', async () => {
    await e.enTransaccion(async () => {
      await e.comoUsuario(T.titular.auth, async () => {
        const ins = async (cuenta: string, imp: number) => (await e.q<{ id: string }>(`insert into public.fin_movimientos (cuenta_id, fecha, importe_c, n, descripcion_cifrada) values ($1, '2026-10-15', $2, 1, 'v1:F') returning id`, [cuenta, imp])).rows[0].id
        const a = await ins('c0000000-0000-4000-8000-000000000002', -4000), b = await ins('c0000000-0000-4000-8000-000000000001', 4000)
        await e.q(`select public.fin_parear($1, $2)`, [a, b])
        const r = await e.q<{ par_id: string; tratamiento: string }>(`select par_id, tratamiento from public.fin_movimientos where id in ($1, $2) order by importe_c`, [a, b])
        expect(r.rows.map((x) => x.tratamiento)).toEqual(['traspaso_propio', 'traspaso_propio'])
        expect(r.rows[0].par_id).toBe(b)
        expect((await e.intentar(() => e.q(`select public.fin_parear($1, $2)`, [a, b])))?.message).toMatch(/ya está pareado/)
      })
    })
  })
})

describe('Cobranzas: sólo créditos (separación de lo privado)', () => {
  it('un débito no entra a fact_movimientos_bancarios; los créditos (cobro posible o no) sí', async () => {
    await e.enTransaccion(async () => {
      expect((await e.intentar(() => e.exec(`insert into public.fact_movimientos_bancarios (fecha, importe_c, clasificacion) values ('2026-10-01', -100, 'debito')`)))?.message).toMatch(/débitos/)
      await e.exec(`insert into public.fact_movimientos_bancarios (fecha, importe_c, clasificacion) values ('2026-10-01', 50, 'no_cobranza')`)
      await e.exec(`insert into public.fact_movimientos_bancarios (fecha, importe_c, clasificacion) values ('2026-10-01', 100, 'cobranza_posible')`)
      // Reclasificar después (fact_movimiento_clasificar) sigue permitido.
      await e.exec(`update public.fact_movimientos_bancarios set clasificacion = 'no_cobranza'`)
      // Convertir un crédito en débito tampoco.
      expect((await e.intentar(() => e.exec(`update public.fact_movimientos_bancarios set importe_c = -1`)))?.message).toMatch(/débitos/)
    })
  })
})

describe('Auditoría de catálogo (cada fila = un problema; esperado: ninguna)', () => {
  it('RLS forzada, políticas con el control, sin grants peligrosos, vistas invoker, definer con control, bucket privado', async () => {
    const r = await e.q<{ problema: string; objeto: string }>(`
      select 'tabla fin_* sin RLS forzada' problema, c.relname::text objeto from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind = 'r' and c.relname like 'fin\\_%' and not (c.relrowsecurity and c.relforcerowsecurity)
      union all
      select 'política permisiva fin_* sin fin_puede_actual', tablename || '.' || policyname from pg_policies
        where schemaname = 'public' and tablename like 'fin\\_%' and permissive = 'PERMISSIVE' and coalesce(qual, '') || coalesce(with_check, '') not like '%fin_puede_actual%'
      union all
      select 'tabla fin_* sin restrictiva de baja', c.relname::text from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind = 'r' and c.relname like 'fin\\_%' and c.relname <> 'fin_titulares'
          and not exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname and p.permissive = 'RESTRICTIVE')
      union all
      select 'privilegio de anon/PUBLIC/service_role en fin_*', table_name || ':' || grantee || ':' || privilege_type from information_schema.role_table_grants
        where table_schema = 'public' and table_name like 'fin\\_%' and grantee in ('anon', 'PUBLIC', 'service_role')
      union all
      select 'DELETE/TRUNCATE/REFERENCES/TRIGGER a authenticated en fin_*', table_name || ':' || privilege_type from information_schema.role_table_grants
        where table_schema = 'public' and table_name like 'fin\\_%' and grantee = 'authenticated' and privilege_type in ('DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER')
      union all
      select 'vista sobre fin_* sin security_invoker', c.relname::text from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind in ('v', 'm') and pg_get_viewdef(c.oid) ~ 'fin_[a-z_]+'
          and not coalesce(array_to_string(c.reloptions, ',') like '%security_invoker=true%', false)
      union all
      select 'función SECURITY DEFINER que toca fin_* sin control', p.proname::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.prosecdef and p.prosrc ~ 'public\.fin_'
          and p.proname not in ('fin_puede_actual', 'fin_exigir', 'fin_registrar_acceso', 'fin_titular_alta', 'fin_movimientos_registrar_cambio')
          and p.prosrc not like '%fin_puede_actual%' and p.prosrc not like '%fin_exigir%'
      union all
      select 'función fin_* ejecutable por anon', p.proname::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname like 'fin\\_%' and has_function_privilege('anon', p.oid, 'execute')
      union all
      select 'fin_titular_alta ejecutable por authenticated', 'fin_titular_alta' where has_function_privilege('authenticated', 'public.fin_titular_alta(uuid, text)', 'execute')
      union all
      select 'bucket finanzas-privado público', id from storage.buckets where id = 'finanzas-privado' and public
      union all
      select 'política de storage sobre finanzas-privado sin control', policyname from pg_policies
        where schemaname = 'storage' and tablename = 'objects' and coalesce(qual, '') || coalesce(with_check, '') like '%finanzas-privado%'
          and coalesce(qual, '') || coalesce(with_check, '') not like '%fin_puede_actual%'
    `)
    expect(r.rows).toEqual([])
  })

  it('el rollback deja la base sin objetos fin_*', async () => {
    const e2 = await crearEntorno()
    try {
      await e2.exec(STUBS)
      await e2.aplicarArchivo(MIG)
      await e2.aplicarArchivo(ROLLBACK)
      const r = await e2.q(`select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and relname like 'fin\\_%'
                            union all select proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and proname like 'fin\\_%'`)
      expect(r.rows).toEqual([])
    } finally { await e2.cerrar() }
  }, 60_000)
})

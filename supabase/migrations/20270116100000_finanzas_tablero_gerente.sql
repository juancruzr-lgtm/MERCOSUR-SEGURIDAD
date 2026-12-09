-- Mis finanzas — Tablero del gerente (margen por cliente, esquema de gastos, socios).
-- Todo dentro del espacio privado del titular: RLS forzada con fin_puede_actual(), restrictiva
-- de baja (acceso_habilitado_actual) y sin GRANT a anon. Este archivo no contiene datos.
--
-- 1) fin_costo_persona_mes: costo de cada persona por mes (sueldo de recibo + extras fuera de
--    recibo), leído de la planilla de liquidación que elige el titular. Sin nombre ni CUIL en
--    claro: usuario_id de la app; si la persona no tiene usuario, sólo el HMAC del CUIL.
--    Se reemplaza el mes entero en cada importación (idempotente y atómico).
-- 2) fin_socios + fin_movimiento_socio: a qué socio corresponde cada gasto personal o retiro.
--    Los nombres son DATO del titular (el repositorio es público).

-- 1) Costo por persona y mes ---------------------------------------------------------
create table if not exists public.fin_costo_persona_mes (
  id           uuid primary key default gen_random_uuid(),
  mes          date not null check (extract(day from mes) = 1),
  usuario_id   uuid references public.usuarios(id) on delete set null,
  cuil_hmac    text,
  bloque       text not null check (bloque in ('vigilador', 'supervisor', 'administrativo', 'baja')),
  sueldo_c     bigint not null default 0,
  extras_c     bigint not null default 0,
  horas_liq    numeric(10, 2),
  origen       text not null,
  cargado_por  uuid default auth.uid(),
  cargado_at   timestamptz not null default now(),
  check (usuario_id is not null or cuil_hmac is not null)
);
create index if not exists fin_costo_persona_mes_mes_idx on public.fin_costo_persona_mes (mes);

-- 2) Socios y asignación de movimientos ----------------------------------------------
create table if not exists public.fin_socios (
  id          uuid primary key default gen_random_uuid(),
  nombre      text not null unique,
  orden       smallint not null default 0,
  activo      boolean not null default true,
  created_at  timestamptz not null default now()
);

create table if not exists public.fin_movimiento_socio (
  movimiento_id  uuid primary key references public.fin_movimientos(id) on delete cascade,
  socio_id       uuid not null references public.fin_socios(id),
  asignado_por   uuid default auth.uid(),
  asignado_at    timestamptz not null default now()
);
create index if not exists fin_movimiento_socio_socio_idx on public.fin_movimiento_socio (socio_id);

-- 2b) Ingreso devengado y no facturado (p. ej. horas hechas a precio pactado que se facturaron
--     de menos). Se suma al ingreso del cliente para el margen, rotulado aparte.
create table if not exists public.fin_ingreso_ajuste (
  id          uuid primary key default gen_random_uuid(),
  mes         date not null check (extract(day from mes) = 1),
  cliente_id  uuid not null references public.fact_clientes(id),
  importe_c   bigint not null check (importe_c <> 0),
  motivo      text not null check (btrim(motivo) <> ''),
  cargado_por uuid default auth.uid(),
  cargado_at  timestamptz not null default now(),
  unique (mes, cliente_id)
);

-- 3) Permisos ----------------------------------------------------------------------------
do $do$
declare t text;
begin
  foreach t in array array['fin_costo_persona_mes', 'fin_socios', 'fin_movimiento_socio', 'fin_ingreso_ajuste'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated, service_role', t);
    execute format('drop policy if exists %I on public.%I', t || '_titular', t);
    execute format('drop policy if exists %I on public.%I', t || '_bloqueo', t);
    execute format('create policy %I on public.%I for all to authenticated using (public.fin_puede_actual()) with check (public.fin_puede_actual())', t || '_titular', t);
    execute format('create policy %I on public.%I as restrictive for all to authenticated using (public.acceso_habilitado_actual()) with check (public.acceso_habilitado_actual())', t || '_bloqueo', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $do$;
grant insert, update on public.fin_socios to authenticated;
grant insert, update on public.fin_ingreso_ajuste to authenticated;

-- 4) RPC ---------------------------------------------------------------------------------
-- Reemplaza el costo por persona de un mes (borra lo del mes y carga el lote, en una sola
-- transacción). p_filas: [{usuario_id?, cuil_hmac?, bloque, sueldo_c, extras_c, horas_liq?}]
create or replace function public.fin_costos_persona_guardar(p_mes date, p_origen text, p_filas jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_catalog as $fn$
declare v_borrados int; v_n int;
begin
  perform public.fin_exigir();
  if p_mes is null or extract(day from p_mes) <> 1 then raise exception 'Mes inválido (primer día del mes)'; end if;
  if p_origen is null or btrim(p_origen) = '' then raise exception 'Falta el origen (archivo y hoja)'; end if;
  if jsonb_typeof(p_filas) <> 'array' or jsonb_array_length(p_filas) = 0 then raise exception 'Sin filas'; end if;
  delete from public.fin_costo_persona_mes where mes = p_mes;
  get diagnostics v_borrados = row_count;
  insert into public.fin_costo_persona_mes (mes, usuario_id, cuil_hmac, bloque, sueldo_c, extras_c, horas_liq, origen)
  select p_mes, nullif(f->>'usuario_id', '')::uuid, nullif(f->>'cuil_hmac', ''), f->>'bloque',
         coalesce((f->>'sueldo_c')::bigint, 0), coalesce((f->>'extras_c')::bigint, 0), nullif(f->>'horas_liq', '')::numeric, p_origen
    from jsonb_array_elements(p_filas) f;
  get diagnostics v_n = row_count;
  return jsonb_build_object('reemplazadas', v_borrados, 'cargadas', v_n);
end $fn$;
revoke all on function public.fin_costos_persona_guardar(date, text, jsonb) from public, anon;
grant execute on function public.fin_costos_persona_guardar(date, text, jsonb) to authenticated;

-- Asigna (o quita, con p_socio_id nulo) el socio de un movimiento personal o de socio.
create or replace function public.fin_movimiento_socio_asignar(p_movimiento_id uuid, p_socio_id uuid)
returns void language plpgsql security definer set search_path = public, pg_catalog as $fn$
begin
  perform public.fin_exigir();
  if not exists (select 1 from public.fin_movimientos where id = p_movimiento_id and tratamiento in ('personal', 'socio')) then
    raise exception 'Sólo se asignan socios a gastos personales o retiros' using errcode = 'P0002';
  end if;
  if p_socio_id is null then
    delete from public.fin_movimiento_socio where movimiento_id = p_movimiento_id;
  else
    insert into public.fin_movimiento_socio (movimiento_id, socio_id) values (p_movimiento_id, p_socio_id)
      on conflict (movimiento_id) do update set socio_id = excluded.socio_id, asignado_por = auth.uid(), asignado_at = now();
  end if;
end $fn$;
revoke all on function public.fin_movimiento_socio_asignar(uuid, uuid) from public, anon;
grant execute on function public.fin_movimiento_socio_asignar(uuid, uuid) to authenticated;

-- Borra un ajuste de ingreso (sin DELETE directo sobre fin_*: sólo por RPC con control).
create or replace function public.fin_ingreso_ajuste_borrar(p_id uuid)
returns void language plpgsql security definer set search_path = public, pg_catalog as $fn$
begin
  perform public.fin_exigir();
  delete from public.fin_ingreso_ajuste where id = p_id;
  if not found then raise exception 'no encontrado' using errcode = 'P0002'; end if;
end $fn$;
revoke all on function public.fin_ingreso_ajuste_borrar(uuid) from public, anon;
grant execute on function public.fin_ingreso_ajuste_borrar(uuid) to authenticated;

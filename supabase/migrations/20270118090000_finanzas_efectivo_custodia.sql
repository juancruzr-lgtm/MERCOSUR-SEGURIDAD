-- Mis finanzas — Efectivo bajo custodia del titular.
-- Libro de efectivo de la empresa: ingresos (desde un movimiento bancario: extracción o pago devuelto
-- en efectivo, o un ingreso manual) y aplicaciones (gasto de la empresa, retiro personal de un socio,
-- depósito en el banco). Cada movimiento bancario puede originar UN solo ingreso y conciliar UN solo
-- depósito (sin duplicar con los extractos). No toca comprobantes ni registros fiscales: es la
-- conciliación financiera. Las anulaciones conservan el registro. RLS forzada con fin_puede_actual(),
-- sin GRANT a anon y escritura sólo por RPC, con identidad de auth.uid().

create table if not exists public.fin_efectivo (
  id             uuid primary key default gen_random_uuid(),
  clave          uuid not null unique,
  fecha          date not null,
  tipo           text not null check (tipo in ('ingreso', 'aplicacion')),
  destino        text check (destino in ('gasto_empresa', 'retiro_personal', 'deposito_banco')),
  importe_c      bigint not null check (importe_c > 0),
  movimiento_id  uuid references public.fin_movimientos(id),
  categoria      text,
  detalle        text check (detalle is null or length(detalle) <= 300),
  socio_id       uuid references public.fin_socios(id),
  creado_por     uuid not null default auth.uid(),
  created_at     timestamptz not null default now(),
  anulado_at     timestamptz,
  anulado_por    uuid,
  motivo_anulacion text,
  check ((tipo = 'ingreso' and destino is null) or (tipo = 'aplicacion' and destino is not null)),
  check (destino is distinct from 'gasto_empresa' or coalesce(btrim(categoria), '') <> ''),
  check (destino is distinct from 'deposito_banco' or movimiento_id is not null)
);
-- Un movimiento bancario concilia a lo sumo una fila vigente.
create unique index if not exists fin_efectivo_movimiento_vigente on public.fin_efectivo (movimiento_id) where movimiento_id is not null and anulado_at is null;
create index if not exists fin_efectivo_fecha on public.fin_efectivo (fecha);

alter table public.fin_efectivo enable row level security;
alter table public.fin_efectivo force row level security;
revoke all on public.fin_efectivo from public, anon, authenticated, service_role;
drop policy if exists fin_efectivo_titular on public.fin_efectivo;
drop policy if exists fin_efectivo_bloqueo on public.fin_efectivo;
create policy fin_efectivo_titular on public.fin_efectivo for select to authenticated using (public.fin_puede_actual());
create policy fin_efectivo_bloqueo on public.fin_efectivo as restrictive for all to authenticated using (public.acceso_habilitado_actual()) with check (public.acceso_habilitado_actual());
grant select on public.fin_efectivo to authenticated;

-- Registrar (idempotente por clave; atómico). Valida signo del movimiento y saldo disponible.
create or replace function public.fin_efectivo_registrar(p jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_catalog as $fn$
declare v_id uuid; v_mov record; v_saldo bigint; v_imp bigint := (p->>'importe_c')::bigint; v_tipo text := p->>'tipo'; v_dest text := nullif(p->>'destino', '');
begin
  perform public.fin_exigir();
  perform pg_advisory_xact_lock(hashtext('fin_efectivo'));
  select id into v_id from public.fin_efectivo where clave = (p->>'clave')::uuid;
  if v_id is not null then return jsonb_build_object('id', v_id, 'repetido', true); end if;
  if v_imp is null or v_imp <= 0 then raise exception 'Importe inválido'; end if;
  if (p->>'fecha') is null then raise exception 'Falta la fecha'; end if;
  if nullif(p->>'movimiento_id', '') is not null then
    select id, importe_c, fecha into v_mov from public.fin_movimientos where id = (p->>'movimiento_id')::uuid;
    if v_mov.id is null then raise exception 'no encontrado' using errcode = 'P0002'; end if;
    if v_tipo = 'ingreso' and v_mov.importe_c >= 0 then raise exception 'El ingreso de efectivo sale de un egreso bancario'; end if;
    if v_dest = 'deposito_banco' and v_mov.importe_c <= 0 then raise exception 'El depósito se concilia con un ingreso bancario'; end if;
  end if;
  if v_tipo = 'aplicacion' then
    select coalesce(sum(case when tipo = 'ingreso' then importe_c else -importe_c end), 0) into v_saldo
      from public.fin_efectivo where anulado_at is null and fecha <= (p->>'fecha')::date;
    if v_imp > v_saldo then raise exception 'El importe supera el efectivo disponible a esa fecha'; end if;
  end if;
  insert into public.fin_efectivo (clave, fecha, tipo, destino, importe_c, movimiento_id, categoria, detalle, socio_id, creado_por)
  values ((p->>'clave')::uuid, (p->>'fecha')::date, v_tipo, v_dest, v_imp, nullif(p->>'movimiento_id', '')::uuid,
          nullif(btrim(p->>'categoria'), ''), nullif(btrim(p->>'detalle'), ''), nullif(p->>'socio_id', '')::uuid, auth.uid())
  returning id into v_id;
  return jsonb_build_object('id', v_id, 'repetido', false);
end $fn$;
revoke all on function public.fin_efectivo_registrar(jsonb) from public, anon;
grant execute on function public.fin_efectivo_registrar(jsonb) to authenticated;

-- Anular conserva el registro; no se puede dejar el saldo negativo.
create or replace function public.fin_efectivo_anular(p_id uuid, p_motivo text)
returns void language plpgsql security definer set search_path = public, pg_catalog as $fn$
declare v record; v_saldo bigint;
begin
  perform public.fin_exigir();
  perform pg_advisory_xact_lock(hashtext('fin_efectivo'));
  if coalesce(btrim(p_motivo), '') = '' then raise exception 'Indicá el motivo'; end if;
  select * into v from public.fin_efectivo where id = p_id for update;
  if v.id is null then raise exception 'no encontrado' using errcode = 'P0002'; end if;
  if v.anulado_at is not null then return; end if;
  if v.tipo = 'ingreso' then
    select coalesce(sum(case when tipo = 'ingreso' then importe_c else -importe_c end), 0) into v_saldo from public.fin_efectivo where anulado_at is null;
    if v_saldo - v.importe_c < 0 then raise exception 'Anular este ingreso deja el efectivo en negativo: anulá antes las aplicaciones'; end if;
  end if;
  update public.fin_efectivo set anulado_at = now(), anulado_por = auth.uid(), motivo_anulacion = btrim(p_motivo) where id = p_id;
end $fn$;
revoke all on function public.fin_efectivo_anular(uuid, text) from public, anon;
grant execute on function public.fin_efectivo_anular(uuid, text) to authenticated;

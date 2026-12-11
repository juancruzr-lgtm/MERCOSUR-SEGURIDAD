-- Esqueleto mínimo para probar 20270120090000 (control impositivo) en PGlite.
-- Reproduce de producción sólo lo que la migración usa:
--   · roles y auth.uid();
--   · usuarios y acceso_habilitado_actual(), con su cuerpo real;
--   · fin_titulares, fin_puede_actual() y fin_exigir(), con su cuerpo real;
--   · fin_cuentas, fin_importaciones (checks y política de producción) y fin_movimientos;
--   · fact_comprobantes y fact_retenciones, reducidas a las columnas que se leen.
-- Datos ficticios.
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth to authenticated, anon, service_role;
grant usage on schema public to authenticated, anon, service_role;
grant execute on function auth.uid() to authenticated, anon, service_role;

create table public.usuarios (id uuid primary key default gen_random_uuid(), auth_user_id uuid unique, estado text default 'activo', acceso_bloqueado boolean default false);
create function public.acceso_habilitado_actual() returns boolean language sql stable security definer set search_path = public, pg_catalog as $fn$
  select not exists (select 1 from public.usuarios u where u.auth_user_id = auth.uid() and u.acceso_bloqueado) $fn$;
grant execute on function public.acceso_habilitado_actual() to anon, authenticated;

create table public.fin_titulares (auth_user_id uuid primary key, usuario_id uuid not null references public.usuarios(id), activo boolean not null default true);
alter table public.fin_titulares enable row level security;
revoke all on public.fin_titulares from public, anon, authenticated, service_role;
create function public.fin_puede_actual() returns boolean language sql stable security definer set search_path = public, pg_catalog as $fn$
  select auth.uid() is not null
     and exists (select 1 from public.fin_titulares t where t.auth_user_id = auth.uid() and t.activo)
     and exists (select 1 from public.usuarios u where u.auth_user_id = auth.uid() and u.estado = 'activo' and not u.acceso_bloqueado) $fn$;
revoke all on function public.fin_puede_actual() from public, anon;
grant execute on function public.fin_puede_actual() to authenticated;
create function public.fin_exigir() returns void language plpgsql stable security definer set search_path = public, pg_catalog as $fn$
begin
  if not public.fin_puede_actual() then raise exception 'no encontrado' using errcode = 'P0002'; end if;
end $fn$;
revoke all on function public.fin_exigir() from public, anon;
grant execute on function public.fin_exigir() to authenticated;

create table public.fin_cuentas (id uuid primary key default gen_random_uuid(), alias text);
create table public.fin_importaciones (
  id uuid primary key default gen_random_uuid(), cuenta_id uuid references public.fin_cuentas(id),
  tipo text not null constraint fin_importaciones_tipo_check check (tipo in ('extracto', 'echeqs_recibidos', 'echeqs_emitidos', 'resumen_tarjeta')),
  formato text not null constraint fin_importaciones_formato_check check (formato in ('pdf', 'csv')),
  sha256 text not null, desde date, hasta date, leidos int not null default 0, nuevos int not null default 0,
  ya_cargados int not null default 0, conflictos int not null default 0, controles jsonb not null default '{}'::jsonb, archivo_path text,
  creado_por uuid default auth.uid(), created_at timestamptz not null default now(), unique (tipo, sha256));
alter table public.fin_importaciones enable row level security;
alter table public.fin_importaciones force row level security;
revoke all on public.fin_importaciones from public, anon, authenticated, service_role;
create policy fin_importaciones_titular on public.fin_importaciones for all to authenticated using (public.fin_puede_actual()) with check (public.fin_puede_actual());
grant select, insert, update on public.fin_importaciones to authenticated;
create table public.fin_movimientos (id uuid primary key default gen_random_uuid(), cuenta_id uuid references public.fin_cuentas(id), fecha date not null, importe_c bigint not null);

create table public.fact_comprobantes (id uuid primary key default gen_random_uuid(), ambiente text not null, tipo int not null, punto_venta int not null,
  numero bigint not null, neto_c bigint not null, iva_c bigint not null, total_c bigint not null);
create table public.fact_retenciones (id uuid primary key default gen_random_uuid(), impuesto text not null, fecha date, importe_c bigint not null, anulado_at timestamptz);

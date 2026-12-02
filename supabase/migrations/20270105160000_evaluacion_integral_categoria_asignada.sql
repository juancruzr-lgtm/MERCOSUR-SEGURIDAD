-- Evaluación integral: categoría asignada por Administración y restricciones
-- por tipo de objetivo (pedido de Gerencia, 02/12/2026).
--
--   · Restricción por TIPO de objetivo: «no debe ir a objetivos A» (o B, o C),
--     además de por objetivo, puesto o franja. Sigue siendo una ALERTA: no
--     bloquea ninguna asignación.
--   · Categoría asignada por Administración (o Gerencia): aunque las
--     evaluaciones den B, Administración puede fijarla en C, con motivo y
--     vigencia opcional. Prevalece la PEOR entre la calculada y la asignada:
--     sirve para limitar, nunca para subir (una buena nota no puede tapar
--     antecedentes). Queda registrado quién, cuándo y por qué; reemplazar o
--     anular conserva el historial.
--
-- ROLLBACK: supabase/rollback/20270105160000_evaluacion_integral_categoria_asignada_rollback.sql
-- Idempotente: sí.

begin;

-- ── Restricciones por tipo de objetivo ──────────────────────────────────────
alter table public.eval_vigilador_restricciones
  add column if not exists categoria_objetivo text check (categoria_objetivo in ('A', 'B', 'C'));

alter table public.eval_vigilador_restricciones drop constraint if exists eval_restriccion_algo;
alter table public.eval_vigilador_restricciones add constraint eval_restriccion_algo
  check (objetivo_id is not null or puesto_id is not null or franja is not null or categoria_objetivo is not null);

drop function if exists public.eval_restriccion_guardar(uuid, uuid, uuid, text, text, date, date, boolean);

create or replace function public.eval_restriccion_guardar(
  p_vigilador_id uuid, p_objetivo_id uuid, p_puesto_id uuid, p_franja text,
  p_motivo text, p_desde date, p_hasta date, p_expresa boolean, p_categoria_objetivo text default null
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_catalog
as $fn$
declare
  v_id uuid;
begin
  if coalesce(public.eval_integral_rol_actual(), '') not in ('gerencia', 'administracion', 'operaciones') then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  insert into public.eval_vigilador_restricciones
    (vigilador_id, objetivo_id, puesto_id, franja, categoria_objetivo, motivo, desde, hasta, expresa, creado_por)
  values (p_vigilador_id, p_objetivo_id, p_puesto_id, p_franja, nullif(p_categoria_objetivo, ''), btrim(p_motivo), p_desde, p_hasta,
          coalesce(p_expresa, false), public.evaluacion_evaluador_actual())
  returning id into v_id;
  return v_id;
end;
$fn$;

revoke all on function public.eval_restriccion_guardar(uuid, uuid, uuid, text, text, date, date, boolean, text) from public, anon;
grant execute on function public.eval_restriccion_guardar(uuid, uuid, uuid, text, text, date, date, boolean, text) to authenticated;

-- ── Categoría asignada por Administración ───────────────────────────────────
create table if not exists public.eval_vigilador_categoria_asignada (
  id               uuid primary key default gen_random_uuid(),
  vigilador_id     uuid not null references public.usuarios(id) on delete cascade,
  categoria        text not null check (categoria in ('A', 'B', 'C')),
  motivo           text not null check (length(btrim(motivo)) >= 10),
  hasta            date,
  asignado_por     uuid not null references public.usuarios(id),
  asignado_rol     text not null,
  asignado_at      timestamptz not null default now(),
  anulada_at       timestamptz,
  anulada_por      uuid references public.usuarios(id),
  motivo_anulacion text
);

create unique index if not exists eval_vigilador_categoria_asignada_vigente
  on public.eval_vigilador_categoria_asignada (vigilador_id) where anulada_at is null;

comment on table public.eval_vigilador_categoria_asignada is
  'Categoria fijada por Administracion/Gerencia. Prevalece la peor entre la calculada y la asignada: limita, nunca sube.';

create or replace function public.eval_categoria_asignar(p_vigilador_id uuid, p_categoria text, p_motivo text, p_hasta date default null)
returns uuid
language plpgsql
security definer
set search_path = public, pg_catalog
as $fn$
declare
  v_rol text := public.eval_integral_rol_actual();
  v_uid uuid := public.evaluacion_evaluador_actual();
  v_id  uuid;
begin
  if coalesce(v_rol, '') not in ('gerencia', 'administracion') then
    raise exception 'Solo Administracion o Gerencia asignan la categoria' using errcode = '42501';
  end if;
  if p_categoria not in ('A', 'B', 'C') then
    raise exception 'Categoria invalida' using errcode = '22023';
  end if;
  if length(btrim(coalesce(p_motivo, ''))) < 10 then
    raise exception 'Explica el motivo (minimo 10 caracteres)' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('eval_categoria:' || p_vigilador_id::text, 0));
  update public.eval_vigilador_categoria_asignada
     set anulada_at = now(), anulada_por = v_uid, motivo_anulacion = 'Reemplazada por una nueva asignacion'
   where vigilador_id = p_vigilador_id and anulada_at is null;
  insert into public.eval_vigilador_categoria_asignada (vigilador_id, categoria, motivo, hasta, asignado_por, asignado_rol)
  values (p_vigilador_id, p_categoria, btrim(p_motivo), p_hasta, v_uid, v_rol)
  returning id into v_id;
  return v_id;
end;
$fn$;

create or replace function public.eval_categoria_anular(p_id uuid, p_motivo text)
returns void
language plpgsql
security definer
set search_path = public, pg_catalog
as $fn$
begin
  if coalesce(public.eval_integral_rol_actual(), '') not in ('gerencia', 'administracion') then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  if length(btrim(coalesce(p_motivo, ''))) < 5 then
    raise exception 'Indica el motivo' using errcode = '22023';
  end if;
  update public.eval_vigilador_categoria_asignada
     set anulada_at = now(), anulada_por = public.evaluacion_evaluador_actual(), motivo_anulacion = btrim(p_motivo)
   where id = p_id and anulada_at is null;
end;
$fn$;

revoke all on function public.eval_categoria_asignar(uuid, text, text, date) from public, anon;
grant execute on function public.eval_categoria_asignar(uuid, text, text, date) to authenticated;
revoke all on function public.eval_categoria_anular(uuid, text) from public, anon;
grant execute on function public.eval_categoria_anular(uuid, text) to authenticated;

revoke all on public.eval_vigilador_categoria_asignada from anon, authenticated;
grant select on public.eval_vigilador_categoria_asignada to authenticated;
alter table public.eval_vigilador_categoria_asignada enable row level security;
drop policy if exists "Evaluacion integral: categoria asignada" on public.eval_vigilador_categoria_asignada;
create policy "Evaluacion integral: categoria asignada" on public.eval_vigilador_categoria_asignada
  for select to authenticated using (public.eval_integral_ve_todo_actual());

commit;

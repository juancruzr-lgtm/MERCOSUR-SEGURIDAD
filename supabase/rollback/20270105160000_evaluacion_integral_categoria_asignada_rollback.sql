-- Rollback de 20270105160000_evaluacion_integral_categoria_asignada.sql. Idempotente.
-- Quita la categoría asignada (BORRA esa tabla: exportarla antes si se quiere
-- conservar) y vuelve a la firma anterior de eval_restriccion_guardar. La
-- columna categoria_objetivo se conserva (no se pierden datos); el control
-- original vuelve como NOT VALID para no rechazar filas existentes.
begin;

drop function if exists public.eval_categoria_asignar(uuid, text, text, date);
drop function if exists public.eval_categoria_anular(uuid, text);
drop table if exists public.eval_vigilador_categoria_asignada;

drop function if exists public.eval_restriccion_guardar(uuid, uuid, uuid, text, text, date, date, boolean, text);
create or replace function public.eval_restriccion_guardar(
  p_vigilador_id uuid, p_objetivo_id uuid, p_puesto_id uuid, p_franja text,
  p_motivo text, p_desde date, p_hasta date, p_expresa boolean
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
    (vigilador_id, objetivo_id, puesto_id, franja, motivo, desde, hasta, expresa, creado_por)
  values (p_vigilador_id, p_objetivo_id, p_puesto_id, p_franja, btrim(p_motivo), p_desde, p_hasta,
          coalesce(p_expresa, false), public.evaluacion_evaluador_actual())
  returning id into v_id;
  return v_id;
end;
$fn$;

revoke all on function public.eval_restriccion_guardar(uuid, uuid, uuid, text, text, date, date, boolean) from public, anon;
grant execute on function public.eval_restriccion_guardar(uuid, uuid, uuid, text, text, date, date, boolean) to authenticated;

alter table public.eval_vigilador_restricciones drop constraint if exists eval_restriccion_algo;
alter table public.eval_vigilador_restricciones add constraint eval_restriccion_algo
  check (objetivo_id is not null or puesto_id is not null or franja is not null) not valid;

commit;

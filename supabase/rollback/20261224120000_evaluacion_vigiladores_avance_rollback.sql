-- Rollback de 20261224120000_evaluacion_vigiladores_avance.
-- Vuelve a las versiones de 20261223120000 de la política de lectura,
-- evaluacion_vigiladores_de_zona, evaluacion_vigiladores_mias y
-- evaluacion_vigilador_guardar, y quita evaluacion_vigiladores_avance,
-- evaluacion_es_gerencia, evaluacion_ve_todo_actual y evaluacion_evaluador_actual.
-- OJO: eso reinstala el error de identidad de la Etapa 1 (auth.uid() tomado como
-- usuarios.id). No borra evaluaciones.
-- Correr antes el rollback de 20261224130000 y los de migraciones posteriores
-- que usen estas funciones.

begin;

drop policy if exists "Supervisor ve sus evaluaciones; Administracion y Gerencia todas"
  on public.evaluaciones_vigilador_supervisor;

create policy "Supervisor ve sus evaluaciones; Administracion y Gerencia todas"
  on public.evaluaciones_vigilador_supervisor
  for select to authenticated
  using (
    supervisor_id = auth.uid()
    or public.puede_gestionar_personal_actual()
    or public.puede_acceder_gerencia_actual()
  );

-- ── Vigiladores de la zona de un supervisor ──────────────────────────────────
create or replace function public.evaluacion_vigiladores_de_zona(p_supervisor_id uuid)
returns table (vigilador_id uuid, objetivo_nombre text)
language sql
stable
security definer
set search_path = public, pg_catalog
as $fn$
  with hoy as (
    select (now() at time zone 'America/Argentina/Buenos_Aires')::date as d
  ),
  turnos_zona as (
    select t.guardia_id, o.nombre, t.fecha
    from public.turnos t
    join public.objetivos o on o.id = t.objetivo_id
    cross join hoy
    where t.fecha between hoy.d - 60 and hoy.d + 30
      and coalesce(t.estado, '') <> 'anulado'
      and t.guardia_id is not null
      and t.guardia_id <> p_supervisor_id
      and o.zona_id in (
        select sz.zona_id from public.supervisor_zonas sz where sz.supervisor_id = p_supervisor_id
      )
  )
  select distinct on (tz.guardia_id) tz.guardia_id, tz.nombre
  from turnos_zona tz
  join public.usuarios u on u.id = tz.guardia_id
  where u.estado = 'activo'
    and coalesce(u.es_prueba, false) = false
    and coalesce(u.puesto_organizacional, '') not in ('supervisor', 'jefe_supervisores')
  -- El objetivo que se muestra es el del turno más cercano a hoy.
  order by tz.guardia_id, abs(tz.fecha - (select d from hoy))
$fn$;

revoke all on function public.evaluacion_vigiladores_de_zona(uuid) from public, anon, authenticated;

comment on function public.evaluacion_vigiladores_de_zona(uuid) is
  'Vigiladores activos (sin prueba) con turnos hoy-60..hoy+30 en objetivos de las zonas del supervisor. '
  'Interna: la usan evaluacion_vigiladores_mias y evaluacion_vigilador_guardar.';

-- ── Lo que ve el supervisor: su lista del mes ────────────────────────────────
-- Un único jsonb (PostgREST corta en 1000 filas sin avisar).
create or replace function public.evaluacion_vigiladores_mias()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_catalog
as $fn$
declare
  v_uid     uuid := auth.uid();
  v_hoy     date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
  v_periodo text;
  v_res     jsonb;
begin
  if v_uid is null then
    raise exception 'Sin sesion' using errcode = '42501';
  end if;

  v_periodo := to_char(v_hoy, 'YYYY-MM');

  v_res := jsonb_build_object(
    'periodo', v_periodo,
    'cierra', (date_trunc('month', v_hoy) + interval '1 month - 1 day')::date,
    'vigiladores', coalesce((
      select jsonb_agg(jsonb_build_object(
          'vigilador_id', u.id,
          'nombre', u.nombre,
          'apellido', u.apellido,
          'legajo', u.legajo,
          'objetivo', z.objetivo_nombre,
          'evaluacion', case when e.id is null then null else to_jsonb(e) end
        ) order by (e.id is not null), u.apellido, u.nombre)
      from public.evaluacion_vigiladores_de_zona(v_uid) z
      join public.usuarios u on u.id = z.vigilador_id
      left join public.evaluaciones_vigilador_supervisor e
        on e.periodo = v_periodo and e.supervisor_id = v_uid and e.vigilador_id = u.id
    ), '[]'::jsonb)
  );

  return v_res;
end;
$fn$;

revoke all on function public.evaluacion_vigiladores_mias() from public, anon;
grant execute on function public.evaluacion_vigiladores_mias() to authenticated;

comment on function public.evaluacion_vigiladores_mias() is
  'Lista del mes del supervisor que llama: los vigiladores de su zona con su evaluacion (o null). '
  'Sin zonas asignadas devuelve la lista vacia.';

-- ── Guardar (o corregir) una evaluación del mes ──────────────────────────────
create or replace function public.evaluacion_vigilador_guardar(
  p_vigilador_id           uuid,
  p_asistencia_puntualidad integer,
  p_pulcritud              integer,
  p_disposicion            integer,
  p_relacion_objetivo      integer,
  p_relacion_supervisores  integer,
  p_relacion_companeros    integer,
  p_concepto_general       integer,
  p_observaciones          text default null,
  p_plan_accion            text default null,
  p_origen                 text default 'campana'
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $fn$
declare
  v_uid     uuid := auth.uid();
  v_hoy     date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
  v_periodo text;
  v_fila    public.evaluaciones_vigilador_supervisor;
begin
  if v_uid is null then
    raise exception 'Sin sesion' using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.evaluacion_vigiladores_de_zona(v_uid) z where z.vigilador_id = p_vigilador_id
  ) then
    raise exception 'Ese vigilador no esta en tu zona' using errcode = '42501';
  end if;

  v_periodo := to_char(v_hoy, 'YYYY-MM');

  insert into public.evaluaciones_vigilador_supervisor as e (
    periodo, supervisor_id, vigilador_id,
    asistencia_puntualidad, pulcritud, disposicion, relacion_objetivo,
    relacion_supervisores, relacion_companeros, concepto_general,
    observaciones, plan_accion, origen
  ) values (
    v_periodo, v_uid, p_vigilador_id,
    p_asistencia_puntualidad, p_pulcritud, p_disposicion, p_relacion_objetivo,
    p_relacion_supervisores, p_relacion_companeros, p_concepto_general,
    nullif(btrim(p_observaciones), ''), nullif(btrim(p_plan_accion), ''),
    coalesce(p_origen, 'campana')
  )
  on conflict (periodo, supervisor_id, vigilador_id) do update set
    asistencia_puntualidad = excluded.asistencia_puntualidad,
    pulcritud              = excluded.pulcritud,
    disposicion            = excluded.disposicion,
    relacion_objetivo      = excluded.relacion_objetivo,
    relacion_supervisores  = excluded.relacion_supervisores,
    relacion_companeros    = excluded.relacion_companeros,
    concepto_general       = excluded.concepto_general,
    observaciones          = excluded.observaciones,
    plan_accion            = excluded.plan_accion,
    -- El origen queda el de la primera carga: corregir no la convierte en otra.
    updated_at             = now()
  returning e.* into v_fila;

  return to_jsonb(v_fila);
end;
$fn$;

revoke all on function public.evaluacion_vigilador_guardar(uuid, integer, integer, integer, integer, integer, integer, integer, text, text, text) from public, anon;
grant execute on function public.evaluacion_vigilador_guardar(uuid, integer, integer, integer, integer, integer, integer, integer, text, text, text) to authenticated;

comment on function public.evaluacion_vigilador_guardar(uuid, integer, integer, integer, integer, integer, integer, integer, text, text, text) is
  'Guarda o corrige la evaluacion del mes (hora AR) del supervisor que llama sobre un vigilador de su zona. '
  'Criterios 1 a 10 (los valida la tabla); el puntaje lo calcula la base.';

drop function if exists public.evaluacion_vigiladores_avance(text);
drop function if exists public.evaluacion_es_gerencia(uuid);
drop function if exists public.evaluacion_ve_todo_actual();
drop function if exists public.evaluacion_evaluador_actual();

notify pgrst, 'reload schema';

commit;

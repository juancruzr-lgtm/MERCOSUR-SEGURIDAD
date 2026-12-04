-- Rollback de 20261224130000_evaluacion_vigiladores_administracion.
-- Vuelve a las versiones de 20261224120000 de evaluacion_vigiladores_de_zona,
-- evaluacion_vigiladores_mias y evaluacion_vigiladores_avance (Administración
-- deja de evaluar a cualquiera) y quita evaluacion_es_administracion.
-- No borra evaluaciones: las que cargó Administración quedan en la tabla.
-- Correr antes los rollbacks de migraciones posteriores que usen estas funciones
-- (20270105*_evaluacion_integral_*, 20270105170000_valoracion_solo_de_turno).

begin;

-- ── Vigiladores que le tocan a un evaluador ─────────────────────────────────
-- Supervisor: los de su zona (igual que antes). Gerencia: todos.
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
  gerencia as (
    select public.evaluacion_es_gerencia(p_supervisor_id) as si
  ),
  turnos_zona as (
    select t.guardia_id, o.nombre, t.fecha
    from public.turnos t
    join public.objetivos o on o.id = t.objetivo_id
    cross join hoy
    cross join gerencia
    where t.fecha between hoy.d - 60 and hoy.d + 30
      and coalesce(t.estado, '') <> 'anulado'
      and t.guardia_id is not null
      and t.guardia_id <> p_supervisor_id
      and (
        gerencia.si
        or o.zona_id in (
          select sz.zona_id from public.supervisor_zonas sz where sz.supervisor_id = p_supervisor_id
        )
      )
  )
  select distinct on (tz.guardia_id) tz.guardia_id, tz.nombre
  from turnos_zona tz
  join public.usuarios u on u.id = tz.guardia_id
  where u.estado = 'activo'
    and coalesce(u.es_prueba, false) = false
    and coalesce(u.puesto_organizacional, '') not in ('supervisor', 'jefe_supervisores', 'gerencia', 'administracion')
  -- El objetivo que se muestra es el del turno más cercano a hoy.
  order by tz.guardia_id, abs(tz.fecha - (select d from hoy))
$fn$;

revoke all on function public.evaluacion_vigiladores_de_zona(uuid) from public, anon, authenticated;

comment on function public.evaluacion_vigiladores_de_zona(uuid) is
  'Vigiladores activos (sin prueba) con turnos hoy-60..hoy+30: en objetivos de las zonas del supervisor, '
  'o en cualquier objetivo si el evaluador es Gerencia. Interna.';

-- ── Lista del mes del que llama ─────────────────────────────────────────────
create or replace function public.evaluacion_vigiladores_mias()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_catalog
as $fn$
declare
  v_uid     uuid := public.evaluacion_evaluador_actual();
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

-- ── Avance para Administración y Gerencia ───────────────────────────────────
create or replace function public.evaluacion_vigiladores_avance(p_periodo text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_catalog
as $fn$
declare
  v_hoy     date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
  v_actual  text := to_char(v_hoy, 'YYYY-MM');
  v_periodo text;
  v_res     jsonb;
begin
  if not public.evaluacion_ve_todo_actual() then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;

  v_periodo := coalesce(nullif(btrim(p_periodo), ''), v_actual);
  if v_periodo !~ '^\d{4}-(0[1-9]|1[0-2])$' then
    raise exception 'Periodo invalido: %', v_periodo using errcode = '22023';
  end if;

  v_res := (
  with evaluadores as (
    -- Supervisores con zona, Gerencia y cualquiera que ya haya evaluado ese mes.
    select sz.supervisor_id as id from public.supervisor_zonas sz
    union
    select u.id from public.usuarios u
    where u.estado = 'activo' and coalesce(u.es_prueba, false) = false
      and public.evaluacion_es_gerencia(u.id)
    union
    select e.supervisor_id from public.evaluaciones_vigilador_supervisor e where e.periodo = v_periodo
  ),
  por_evaluador as (
    select
      u.id, u.nombre, u.apellido,
      public.evaluacion_es_gerencia(u.id) as es_gerencia,
      coalesce((
        select array_agg(distinct z.nombre order by z.nombre)
        from public.supervisor_zonas sz join public.zonas_operativas z on z.id = sz.zona_id
        where sz.supervisor_id = u.id
      ), '{}'::text[]) as zonas,
      (select count(*) from public.evaluacion_vigiladores_de_zona(u.id)) as total,
      (select count(*) from public.evaluaciones_vigilador_supervisor e
        where e.periodo = v_periodo and e.supervisor_id = u.id) as hechas,
      (select round(avg(e.puntaje), 2) from public.evaluaciones_vigilador_supervisor e
        where e.periodo = v_periodo and e.supervisor_id = u.id) as promedio,
      coalesce((
        select jsonb_agg(jsonb_build_object(
            'vigilador_id', v.id, 'nombre', v.nombre, 'apellido', v.apellido, 'legajo', v.legajo,
            'puntaje', e.puntaje,
            'asistencia_puntualidad', e.asistencia_puntualidad, 'pulcritud', e.pulcritud,
            'disposicion', e.disposicion, 'relacion_objetivo', e.relacion_objetivo,
            'relacion_supervisores', e.relacion_supervisores, 'relacion_companeros', e.relacion_companeros,
            'concepto_general', e.concepto_general,
            'observaciones', e.observaciones, 'plan_accion', e.plan_accion,
            'origen', e.origen, 'updated_at', e.updated_at
          ) order by v.apellido, v.nombre)
        from public.evaluaciones_vigilador_supervisor e
        join public.usuarios v on v.id = e.vigilador_id
        where e.periodo = v_periodo and e.supervisor_id = u.id
      ), '[]'::jsonb) as evaluaciones,
      -- Pendientes con nombre sólo para el mes en curso (la ventana es la de hoy).
      case when v_periodo = v_actual then coalesce((
        select jsonb_agg(jsonb_build_object(
            'vigilador_id', v.id, 'nombre', v.nombre, 'apellido', v.apellido,
            'legajo', v.legajo, 'objetivo', z.objetivo_nombre
          ) order by v.apellido, v.nombre)
        from public.evaluacion_vigiladores_de_zona(u.id) z
        join public.usuarios v on v.id = z.vigilador_id
        where not exists (
          select 1 from public.evaluaciones_vigilador_supervisor e
          where e.periodo = v_periodo and e.supervisor_id = u.id and e.vigilador_id = v.id
        )
      ), '[]'::jsonb) else '[]'::jsonb end as pendientes
    from evaluadores ev
    join public.usuarios u on u.id = ev.id
    where u.estado = 'activo' and coalesce(u.es_prueba, false) = false
  ),
  por_vigilador as (
    select v.id, v.nombre, v.apellido, v.legajo,
      count(*) as cantidad,
      round(avg(e.puntaje), 2) as promedio,
      min(e.puntaje) as minimo,
      max(e.puntaje) as maximo
    from public.evaluaciones_vigilador_supervisor e
    join public.usuarios v on v.id = e.vigilador_id
    where e.periodo = v_periodo
    group by v.id, v.nombre, v.apellido, v.legajo
  )
  select jsonb_build_object(
    'periodo', v_periodo,
    'es_mes_actual', v_periodo = v_actual,
    'periodos', coalesce((
      select jsonb_agg(p order by p desc) from (
        select distinct e.periodo as p from public.evaluaciones_vigilador_supervisor e
        union select v_actual
      ) x
    ), '[]'::jsonb),
    'evaluadores', coalesce((
      select jsonb_agg(jsonb_build_object(
          'evaluador_id', pe.id, 'nombre', pe.nombre, 'apellido', pe.apellido,
          'es_gerencia', pe.es_gerencia, 'zonas', to_jsonb(pe.zonas),
          'total', pe.total, 'hechas', pe.hechas, 'promedio', pe.promedio,
          'evaluaciones', pe.evaluaciones, 'pendientes', pe.pendientes
        ) order by pe.es_gerencia, pe.apellido, pe.nombre)
      from por_evaluador pe
    ), '[]'::jsonb),
    'vigiladores', coalesce((
      select jsonb_agg(jsonb_build_object(
          'vigilador_id', pv.id, 'nombre', pv.nombre, 'apellido', pv.apellido, 'legajo', pv.legajo,
          'cantidad', pv.cantidad, 'promedio', pv.promedio, 'minimo', pv.minimo, 'maximo', pv.maximo
        ) order by pv.apellido, pv.nombre)
      from por_vigilador pv
    ), '[]'::jsonb)
  )
  );

  return v_res;
end;
$fn$;

revoke all on function public.evaluacion_vigiladores_avance(text) from public, anon;
grant execute on function public.evaluacion_vigiladores_avance(text) to authenticated;

comment on function public.evaluacion_vigiladores_avance(text) is
  'Avance de la evaluacion de vigiladores del periodo (YYYY-MM; null = mes en curso AR), por evaluador y por vigilador. '
  'Solo Administracion y Gerencia.';

drop function if exists public.evaluacion_es_administracion(uuid);

notify pgrst, 'reload schema';

commit;

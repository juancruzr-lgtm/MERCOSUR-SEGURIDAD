-- Valoración rápida: sólo los vigiladores que están de turno en el momento de
-- la supervisión (pedido de Gerencia, 02/12/2026).
--
-- Antes la planilla del supervisor listaba a todos los que tenían turno ese
-- día en el objetivo. Ahora:
--   · _supervision_vigiladores_presentes(supervisión): turnos del objetivo
--     cuyo horario contiene el momento de la supervisión (hora de Argentina,
--     incluidos los nocturnos que empezaron el día anterior), con obligación
--     (no reemplazados, anulados ni cancelados). Si el registro de asistencia
--     indica que cubrió otra persona (guardia_final_id), cuenta esa persona; si
--     figura ausente y nadie cubrió, no cuenta.
--   · supervision_vigiladores_presentes(): la misma lista para la app (sólo
--     quien hizo la supervisión, o Administración/Operaciones/Gerencia).
--   · supervision_valoracion_guardar rechaza a quien no estaba de turno.
-- No modifica turnos, asistencia, fichajes ni relevos: sólo los lee.
--
-- ROLLBACK: supabase/rollback/20270105170000_valoracion_solo_de_turno_rollback.sql
-- Idempotente: sí.

begin;

create or replace function public._supervision_vigiladores_presentes(p_supervision_id uuid)
returns table (vigilador_id uuid, turno_id uuid)
language sql
stable
security definer
set search_path = public, pg_catalog
as $fn$
  with s as (
    select sv.id, sv.objetivo_id, (sv.created_at at time zone 'America/Argentina/Buenos_Aires') as momento
    from public.supervisiones sv where sv.id = p_supervision_id
  ),
  t as (
    select tu.id, tu.guardia_id
    from s
    join public.turnos tu on tu.objetivo_id = s.objetivo_id
     and tu.fecha between s.momento::date - 1 and s.momento::date
     and coalesce(tu.estado, '') not in ('reemplazado', 'anulado', 'cancelado')
     and (tu.fecha + tu.hora_inicio) <= s.momento
     and s.momento < (tu.fecha + tu.hora_fin + case when tu.hora_fin <= tu.hora_inicio then interval '1 day' else interval '0 day' end)
  ),
  efectivo as (
    select t.id as turno_id,
      case
        when r.guardia_final_id is not null then r.guardia_final_id
        when r.tipo_registro = 'ausencia' then null
        else t.guardia_id
      end as vigilador_id
    from t
    left join lateral (
      select ra.guardia_final_id, ra.tipo_registro
      from public.registros_asistencia ra
      where ra.turno_id = t.id and ra.registro_anulado_at is null and ra.cobertura_anulada_at is null
      order by ra.created_at desc nulls last
      limit 1
    ) r on true
  )
  select distinct on (vigilador_id) vigilador_id, turno_id from efectivo where vigilador_id is not null
$fn$;

revoke all on function public._supervision_vigiladores_presentes(uuid) from public, anon, authenticated;

create or replace function public.supervision_vigiladores_presentes(p_supervision_id uuid)
returns table (vigilador_id uuid, nombre text, apellido text)
language plpgsql
stable
security definer
set search_path = public, pg_catalog
as $fn$
declare
  v_uid uuid := public.evaluacion_evaluador_actual();
begin
  if v_uid is null then
    raise exception 'Sin sesion' using errcode = '42501';
  end if;
  if not exists (select 1 from public.supervisiones s where s.id = p_supervision_id and s.supervisor_id = v_uid)
     and not public.eval_integral_ve_todo_actual() then
    raise exception 'Sin permiso sobre esta supervision' using errcode = '42501';
  end if;
  return query
    select p.vigilador_id, u.nombre::text, u.apellido::text
    from public._supervision_vigiladores_presentes(p_supervision_id) p
    join public.usuarios u on u.id = p.vigilador_id
    where p.vigilador_id <> v_uid
    order by u.apellido, u.nombre;
end;
$fn$;

revoke all on function public.supervision_vigiladores_presentes(uuid) from public, anon;
grant execute on function public.supervision_vigiladores_presentes(uuid) to authenticated;

create or replace function public.supervision_valoracion_guardar(
  p_supervision_id uuid, p_vigilador_id uuid, p_presencia text, p_comunicacion text,
  p_atencion text, p_consignas text, p_predisposicion text, p_explicacion text default null
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_catalog
as $fn$
declare
  v_uid uuid := public.evaluacion_evaluador_actual();
  v_sup public.supervisiones%rowtype;
  v_id  uuid;
begin
  if v_uid is null then
    raise exception 'Sin sesion' using errcode = '42501';
  end if;
  v_sup := (select s from public.supervisiones s where s.id = p_supervision_id);
  if v_sup.id is null then
    raise exception 'Supervision inexistente' using errcode = '22023';
  end if;
  -- Sólo quien hizo la supervisión, y dentro de las 24 h (igual que la carga en la visita).
  if v_sup.supervisor_id <> v_uid then
    raise exception 'Solo quien hizo la supervision la valora' using errcode = '42501';
  end if;
  if v_sup.created_at < now() - interval '24 hours' then
    raise exception 'La valoracion rapida se carga dentro de las 24 h de la supervision' using errcode = '22023';
  end if;
  if p_vigilador_id = v_uid then
    raise exception 'No podes valorarte a vos mismo' using errcode = '22023';
  end if;
  -- Sólo se valora a quien estaba de turno en ese objetivo en el momento de la supervisión.
  if not exists (select 1 from public._supervision_vigiladores_presentes(p_supervision_id) x where x.vigilador_id = p_vigilador_id) then
    raise exception 'El vigilador no estaba de turno en el objetivo en el momento de la supervision' using errcode = '22023';
  end if;
  insert into public.supervision_valoraciones as v
    (supervision_id, vigilador_id, presencia, comunicacion, atencion, consignas, predisposicion, explicacion, creado_por)
  values (p_supervision_id, p_vigilador_id, p_presencia, p_comunicacion, p_atencion, p_consignas, p_predisposicion,
          nullif(btrim(coalesce(p_explicacion, '')), ''), v_uid)
  on conflict (supervision_id, vigilador_id) do update set
    presencia = excluded.presencia, comunicacion = excluded.comunicacion, atencion = excluded.atencion,
    consignas = excluded.consignas, predisposicion = excluded.predisposicion, explicacion = excluded.explicacion
  returning v.id into v_id;
  return v_id;
end;
$fn$;

revoke all on function public.supervision_valoracion_guardar(uuid, uuid, text, text, text, text, text, text) from public, anon;
grant execute on function public.supervision_valoracion_guardar(uuid, uuid, text, text, text, text, text, text) to authenticated;

commit;

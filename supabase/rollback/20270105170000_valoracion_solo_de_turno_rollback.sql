-- Rollback de 20270105170000_valoracion_solo_de_turno.sql. Idempotente.
-- Restaura supervision_valoracion_guardar como en 20270105100000 y quita las funciones nuevas.
begin;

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

drop function if exists public.supervision_vigiladores_presentes(uuid);
drop function if exists public._supervision_vigiladores_presentes(uuid);

commit;

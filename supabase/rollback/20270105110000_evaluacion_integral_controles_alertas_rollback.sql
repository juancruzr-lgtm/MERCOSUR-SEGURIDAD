-- Rollback de 20270105110000_evaluacion_integral_controles_alertas.sql.
-- Quita los triggers de eventos y las funciones auxiliares, y restaura
-- eval_excepcion_registrar, control_preventivo_verificar y
-- control_preventivo_accion EXACTAMENTE como las dejó 20270105100000.
-- No borra datos: obligaciones, eventos y evidencias quedan.
-- Idempotente. Aplicar ANTES del rollback de 20270105100000.

begin;

drop trigger if exists turnos_control_preventivo_evento on public.turnos;
drop trigger if exists supervision_valoraciones_control_preventivo on public.supervision_valoraciones;
drop function if exists public.control_preventivo_evento_turno();
drop function if exists public.control_preventivo_evento_valoracion();
drop function if exists public.control_preventivo_retirar(jsonb, timestamptz);

drop index if exists public.control_preventivo_obligaciones_turno_idx;
drop index if exists public.control_preventivo_obligaciones_vig_idx;

-- Versiones previas (copiadas de 20270105100000).
create or replace function public.eval_excepcion_registrar(
  p_turno_id uuid, p_vigilador_id uuid, p_motivo text, p_justificacion text,
  p_nivel_riesgo text, p_motivos_riesgo jsonb, p_medidas jsonb
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_catalog
as $fn$
declare
  v_uid    uuid := public.evaluacion_evaluador_actual();
  v_turno  public.turnos%rowtype;
  v_franja text;
  v_id     uuid;
begin
  if coalesce(public.eval_integral_rol_actual(), '') not in ('gerencia', 'operaciones', 'administracion') then
    raise exception 'Solo Administracion, Operaciones o Gerencia autorizan una asignacion excepcional' using errcode = '42501';
  end if;
  v_turno := (select t from public.turnos t where t.id = p_turno_id);
  if v_turno.id is null then
    raise exception 'Turno inexistente' using errcode = '22023';
  end if;
  if coalesce(v_turno.estado, '') in ('reemplazado', 'anulado', 'cancelado') then
    raise exception 'El turno no admite cambios' using errcode = '22023';
  end if;
  v_franja := case when extract(hour from v_turno.hora_inicio) between 6 and 17 then 'diurno' else 'nocturno' end;
  -- Restricción expresa vigente → no se autoriza (la excepción es de categoría, no de reglas).
  if exists (
    select 1 from public.eval_vigilador_restricciones r
    where r.vigilador_id = p_vigilador_id and r.expresa and r.anulada_at is null
      and (r.desde is null or r.desde <= v_turno.fecha) and (r.hasta is null or r.hasta >= v_turno.fecha)
      and (r.objetivo_id is null or r.objetivo_id = v_turno.objetivo_id)
      and (r.puesto_id is null or r.puesto_id = v_turno.puesto_id)
      and (r.franja is null or r.franja = v_franja)
  ) then
    raise exception 'Hay una restriccion expresa vigente: no se puede autorizar' using errcode = '42501';
  end if;
  -- Habilitación obligatoria: credencial vigente si el objetivo/puesto la exige.
  if exists (
    select 1 from public.eval_objetivo e
    where e.objetivo_id = v_turno.objetivo_id and (e.puesto_id is null or e.puesto_id = v_turno.puesto_id)
      and 'credencial_vigente' = any (e.habilitaciones)
  ) and not exists (
    select 1 from public.habilitacion_credenciales c
    where c.empleado_id = p_vigilador_id and c.anulada_at is null and (c.vence_el is null or c.vence_el >= v_turno.fecha)
  ) then
    raise exception 'Falta la credencial vigente que exige el puesto' using errcode = '42501';
  end if;

  insert into public.eval_asignacion_excepciones
    (turno_id, vigilador_id, objetivo_id, motivo, justificacion, nivel_riesgo, motivos_riesgo, medidas, autorizado_por)
  values (p_turno_id, p_vigilador_id, v_turno.objetivo_id, p_motivo, btrim(p_justificacion), p_nivel_riesgo,
          coalesce(p_motivos_riesgo, '[]'::jsonb), coalesce(p_medidas, '[]'::jsonb), v_uid)
  on conflict (turno_id, vigilador_id) where anulada_at is null do update set
    motivo = excluded.motivo, justificacion = excluded.justificacion, nivel_riesgo = excluded.nivel_riesgo,
    motivos_riesgo = excluded.motivos_riesgo, medidas = excluded.medidas,
    autorizado_por = excluded.autorizado_por, autorizado_at = now()
  returning id into v_id;
  return v_id;
end;
$fn$;

revoke all on function public.eval_excepcion_registrar(uuid, uuid, text, text, text, jsonb, jsonb) from public, anon;
grant execute on function public.eval_excepcion_registrar(uuid, uuid, text, text, text, jsonb, jsonb) to authenticated;

-- Verificación automática (idempotente). Espejo de estadoObligacion (lib/evaluacion-integral/controles.ts).
create or replace function public.control_preventivo_verificar()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $fn$
declare
  v_gracia interval := make_interval(hours => coalesce((public.eval_integral_config_vigente() ->> 'graciaVencimientoHoras')::int, 2));
  v_cambios integer;
begin
  if coalesce(public.eval_integral_rol_actual(), '') not in ('gerencia', 'operaciones')
     and coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;

  drop table if exists tmp_cpv;
  create temporary table tmp_cpv on commit drop as
  select o.id,
    case
      when coalesce(t.estado, '') in ('reemplazado', 'anulado', 'cancelado') then 'no_aplica'
      when t.guardia_id is distinct from o.vigilador_id then 'no_aplica'
      when s.id is not null then 'cumplido'
      when o.evidencia ? 'manual' then 'cumplido'
      when now() <= o.plazo_hasta + v_gracia then 'pendiente'
      when r.asistio = false then 'no_aplica'
      when r.asistio is null then 'a_verificar'
      else 'vencido'
    end as estado,
    s.id as supervision_id,
    case
      when coalesce(t.estado, '') in ('reemplazado', 'anulado', 'cancelado') then 'El turno quedo ' || t.estado
      when t.guardia_id is distinct from o.vigilador_id then 'El vigilador ya no esta asignado'
      when s.id is not null then 'Supervision registrada dentro del turno'
      when o.evidencia ? 'manual' then 'Evidencia manual registrada'
      when now() <= o.plazo_hasta + v_gracia then 'Dentro del plazo'
      when r.asistio = false then 'El vigilador no presto ese turno'
      when r.asistio is null then 'Sin dato de asistencia'
      else 'Vencio el plazo sin control registrado'
    end as motivo
  from public.control_preventivo_obligaciones o
  join public.turnos t on t.id = o.turno_id
  left join lateral (
    select sv.id from public.supervisiones sv
    join public.supervision_valoraciones v on v.supervision_id = sv.id and v.vigilador_id = o.vigilador_id
    where sv.objetivo_id = o.objetivo_id and sv.created_at between o.plazo_desde and o.plazo_hasta
      and o.tipo_control in ('supervision_imprevista', 'verificacion_atencion', 'verificacion_uniforme',
                             'observacion_atencion_publico', 'verificacion_protocolo')
    order by sv.created_at limit 1
  ) s on true
  left join lateral (
    select case
      when exists (select 1 from public.registros_asistencia ra where ra.turno_id = o.turno_id
                     and coalesce(ra.guardia_final_id, ra.guardia_id) = o.vigilador_id and ra.registro_anulado_at is null) then true
      when (o.plazo_hasta + interval '12 hours') < now() then false
      else null end as asistio
  ) r on true
  where o.estado in ('pendiente', 'a_verificar');

  with upd as (
    update public.control_preventivo_obligaciones o
       set estado = x.estado, estado_motivo = x.motivo,
           supervision_id = coalesce(x.supervision_id, o.supervision_id),
           cumplida_at = case when x.estado = 'cumplido' then coalesce(o.cumplida_at, now()) else o.cumplida_at end,
           actualizado_at = now()
      from tmp_cpv x
     where x.id = o.id and x.estado <> o.estado
    returning o.id, o.estado, o.estado_motivo
  )
  insert into public.control_preventivo_eventos (obligacion_id, evento, comentario)
  select upd.id, 'estado:' || upd.estado, upd.estado_motivo from upd;
  get diagnostics v_cambios = row_count;

  return jsonb_build_object('actualizadas', v_cambios);
end;
$fn$;

revoke all on function public.control_preventivo_verificar() from public, anon;
grant execute on function public.control_preventivo_verificar() to authenticated, service_role;

-- Acciones humanas sobre una obligación / alerta.
create or replace function public.control_preventivo_accion(
  p_id uuid, p_accion text, p_comentario text default null, p_supervision_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = public, pg_catalog
as $fn$
declare
  v_rol text := public.eval_integral_rol_actual();
  v_uid uuid := public.evaluacion_evaluador_actual();
  v_o   public.control_preventivo_obligaciones%rowtype;
begin
  v_o := (select o from public.control_preventivo_obligaciones o where o.id = p_id);
  if v_o.id is null then
    raise exception 'Control inexistente' using errcode = '22023';
  end if;
  if v_rol is null or (v_rol = 'supervisor' and v_o.supervisor_responsable_id is distinct from v_uid) or v_rol = 'administracion' and p_accion <> 'reconocer' then
    raise exception 'Sin permiso sobre este control' using errcode = '42501';
  end if;
  if p_accion = 'reconocer' then
    update public.control_preventivo_obligaciones set reconocida_at = coalesce(reconocida_at, now()), reconocida_por = coalesce(reconocida_por, v_uid), actualizado_at = now() where id = p_id;
  elsif p_accion = 'intervenir' then
    if v_rol not in ('operaciones', 'gerencia') then
      raise exception 'Intervenir corresponde a Operaciones' using errcode = '42501';
    end if;
    if length(btrim(coalesce(p_comentario, ''))) < 5 then
      raise exception 'Describi la intervencion' using errcode = '22023';
    end if;
    update public.control_preventivo_obligaciones set intervenida_at = now(), intervenida_por = v_uid, actualizado_at = now() where id = p_id;
  elsif p_accion = 'evidencia' then
    if length(btrim(coalesce(p_comentario, ''))) < 5 and p_supervision_id is null then
      raise exception 'La evidencia necesita una supervision o una descripcion' using errcode = '22023';
    end if;
    update public.control_preventivo_obligaciones
       set evidencia = evidencia || jsonb_build_object('manual', jsonb_build_object('por', v_uid, 'at', now(), 'texto', btrim(coalesce(p_comentario, '')))),
           supervision_id = coalesce(p_supervision_id, supervision_id), actualizado_at = now()
     where id = p_id;
  elsif p_accion = 'resolver_riesgo' then
    if v_rol not in ('operaciones', 'gerencia') then
      raise exception 'Resolver el riesgo corresponde a Operaciones o Gerencia' using errcode = '42501';
    end if;
    if length(btrim(coalesce(p_comentario, ''))) < 10 then
      raise exception 'Explica por que el riesgo esta resuelto' using errcode = '22023';
    end if;
    update public.control_preventivo_obligaciones set riesgo_resuelto_at = now(), riesgo_resuelto_por = v_uid, actualizado_at = now() where id = p_id;
  else
    raise exception 'Accion invalida' using errcode = '22023';
  end if;
  insert into public.control_preventivo_eventos (obligacion_id, evento, usuario_id, comentario, detalle)
  values (p_id, p_accion, v_uid, nullif(btrim(coalesce(p_comentario, '')), ''),
          jsonb_build_object('supervision_id', p_supervision_id));
end;
$fn$;

revoke all on function public.control_preventivo_accion(uuid, text, text, uuid) from public, anon;
grant execute on function public.control_preventivo_accion(uuid, text, text, uuid) to authenticated;

drop function if exists public.control_preventivo_aplicar(uuid[]);
drop function if exists public.control_preventivo_estado_calculado(uuid);
drop function if exists public.control_preventivo_supervisiones_validas(uuid);
drop function if exists public.control_preventivo_es_presencial(text);
drop function if exists public.eval_distancia_m(numeric, numeric, numeric, numeric);

commit;

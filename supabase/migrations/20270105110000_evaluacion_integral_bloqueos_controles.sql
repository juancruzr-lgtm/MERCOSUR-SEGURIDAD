-- Evaluación integral: correcciones de auditoría (orden de Gerencia 02/12/2026, §10, §12, §13).
--
-- §10 BLOQUEOS EN EL SERVIDOR
--   La restricción expresa vigente y la habilitación legal que exige el
--   objetivo/puesto se controlaban en la interfaz, en la lógica y en la RPC de
--   excepciones, pero no en los caminos que ASIGNAN: asignar_vigilador_turnos,
--   /api/turnos/editar (service role), programación mensual, reemplazos
--   (turno nuevo con reemplaza_turno_id) y coberturas. Todos escriben
--   public.turnos, así que el control va en un trigger BEFORE de esa tabla:
--   no se puede saltear por otro mecanismo.
--     · Sólo con reglasActivas = true (fail-closed: sin config → no bloquea,
--       igual que hoy). Con las reglas apagadas no cambia nada.
--     · Nunca bloquea por categoría ABC.
--     · No toca turnos sin obligación (reemplazado/anulado/cancelado), de
--       objetivos pausados, ni turnos ya terminados (correcciones históricas,
--       liquidación y asistencia quedan como están).
--     · Un UPDATE que no cambia la asignación (vigilador, fecha, hora,
--       objetivo, puesto) no se bloquea: cerrar o marcar un turno sigue igual.
--
-- §12 EVIDENCIA DE CONTROLES PRESENCIALES
--   Antes, cualquier texto «manual» cumplía un control que exige visita. Ahora:
--     · presencial → sólo una supervisión real: mismo objetivo, dentro del
--       plazo del turno, no incompleta, de otra persona que el vigilador, con
--       valoración de ese vigilador y, si el objetivo tiene coordenadas, dentro
--       del radio (+ precisión, tope 200 m);
--     · remoto (rondas, ingresos) → supervisión válida o constancia escrita;
--     · vía excepcional: el responsable la SOLICITA con motivo y Operaciones o
--       Gerencia la AUTORIZA (otra persona). Queda en evidencia y eventos.
--
-- §13 AUTOMATIZACIÓN POR EVENTOS
--   Cambio de vigilador o estado del turno y alta de una valoración rápida
--   re-verifican al instante las obligaciones afectadas (idempotente). El cron
--   del recálculo completo va en una migración aparte (etapa 3).
--
-- ROLLBACK: supabase/rollback/20270105110000_evaluacion_integral_bloqueos_controles_rollback.sql
-- Idempotente: sí. Requiere 20270105100000_evaluacion_integral_compatibilidad.sql.

begin;

-- ── Distancia en metros (haversine) ─────────────────────────────────────────
create or replace function public.eval_distancia_m(a_lat numeric, a_lng numeric, b_lat numeric, b_lng numeric)
returns double precision
language sql
immutable
set search_path = public, pg_catalog
as $fn$
  select case when a_lat is null or a_lng is null or b_lat is null or b_lng is null then null else
    2 * 6371000 * asin(sqrt(
      power(sin(radians((b_lat - a_lat)::float8) / 2), 2)
      + cos(radians(a_lat::float8)) * cos(radians(b_lat::float8)) * power(sin(radians((b_lng - a_lng)::float8) / 2), 2)
    )) end
$fn$;

revoke all on function public.eval_distancia_m(numeric, numeric, numeric, numeric) from public, anon;
grant execute on function public.eval_distancia_m(numeric, numeric, numeric, numeric) to authenticated;

-- ── §10. Motivo de bloqueo de una asignación (null = se puede) ──────────────
create or replace function public.eval_bloqueo_asignacion(
  p_vigilador_id uuid, p_objetivo_id uuid, p_puesto_id uuid, p_fecha date, p_hora_inicio time
)
returns text
language plpgsql
stable
security definer
set search_path = public, pg_catalog
as $fn$
declare
  v_franja text := case when extract(hour from coalesce(p_hora_inicio, time '08:00')) between 6 and 17 then 'diurno' else 'nocturno' end;
begin
  if p_vigilador_id is null or p_objetivo_id is null or p_fecha is null then
    return null;
  end if;
  if exists (
    select 1 from public.eval_vigilador_restricciones r
    where r.vigilador_id = p_vigilador_id and r.expresa and r.anulada_at is null
      and (r.desde is null or r.desde <= p_fecha) and (r.hasta is null or r.hasta >= p_fecha)
      and (r.objetivo_id is null or r.objetivo_id = p_objetivo_id)
      and (r.puesto_id is null or r.puesto_id = p_puesto_id)
      and (r.franja is null or r.franja = v_franja)
  ) then
    return 'RESTRICCION_EXPRESA';
  end if;
  if exists (
    select 1 from public.eval_objetivo e
    where e.objetivo_id = p_objetivo_id and (e.puesto_id is null or e.puesto_id = p_puesto_id)
      and 'credencial_vigente' = any (e.habilitaciones)
  ) and not exists (
    select 1 from public.habilitacion_credenciales c
    where c.empleado_id = p_vigilador_id and c.anulada_at is null and (c.vence_el is null or c.vence_el >= p_fecha)
  ) then
    return 'HABILITACION_FALTANTE';
  end if;
  return null;
end;
$fn$;

revoke all on function public.eval_bloqueo_asignacion(uuid, uuid, uuid, date, time) from public, anon, authenticated;

comment on function public.eval_bloqueo_asignacion(uuid, uuid, uuid, date, time) is
  'Restriccion expresa vigente o habilitacion legal faltante. Nunca por categoria ABC. Lo usa el trigger de turnos.';

create or replace function public.turnos_eval_integral_bloqueo()
returns trigger
language plpgsql
security definer
set search_path = public, pg_catalog
as $fn$
declare
  v_sin_obligacion text[] := array['reemplazado', 'anulado', 'cancelado'];
  v_motivo text;
  v_fin    timestamptz;
begin
  if new.guardia_id is null or new.objetivo_id is null or new.fecha is null
     or coalesce(new.estado, '') = any (v_sin_obligacion) then
    return new;
  end if;
  if tg_op = 'UPDATE'
     and new.guardia_id is not distinct from old.guardia_id
     and new.fecha is not distinct from old.fecha
     and new.hora_inicio is not distinct from old.hora_inicio
     and new.objetivo_id is not distinct from old.objetivo_id
     and new.puesto_id is not distinct from old.puesto_id
     and not (coalesce(old.estado, '') = any (v_sin_obligacion)) then
    return new;
  end if;
  if not public.eval_integral_reglas_activas() then
    return new;
  end if;
  if not exists (select 1 from public.objetivos o where o.id = new.objetivo_id and o.estado = 'activo') then
    return new;
  end if;
  -- Turno ya terminado (hora de Argentina): es corrección histórica, no asignación.
  v_fin := (new.fecha + coalesce(new.hora_fin, time '23:59')
            + case when new.hora_fin is not null and new.hora_inicio is not null and new.hora_fin <= new.hora_inicio
                   then interval '1 day' else interval '0' end) at time zone 'America/Argentina/Buenos_Aires';
  if v_fin < now() then
    return new;
  end if;

  v_motivo := public.eval_bloqueo_asignacion(new.guardia_id, new.objetivo_id, new.puesto_id, new.fecha, new.hora_inicio);
  if v_motivo = 'RESTRICCION_EXPRESA' then
    raise exception using errcode = '42501',
      message = 'EVAL_BLOQUEO_ASIGNACION: el vigilador tiene una restriccion expresa vigente para este objetivo, puesto o franja. Ninguna excepcion la levanta.',
      detail = jsonb_build_object('motivo', v_motivo, 'turno_id', new.id)::text;
  elsif v_motivo = 'HABILITACION_FALTANTE' then
    raise exception using errcode = '42501',
      message = 'EVAL_BLOQUEO_ASIGNACION: el puesto exige credencial vigente registrada y el vigilador no la tiene. Ninguna excepcion la levanta.',
      detail = jsonb_build_object('motivo', v_motivo, 'turno_id', new.id)::text;
  end if;
  return new;
end;
$fn$;

revoke all on function public.turnos_eval_integral_bloqueo() from public, anon, authenticated;

drop trigger if exists turnos_eval_integral_bloqueo on public.turnos;
create trigger turnos_eval_integral_bloqueo
  before insert or update of guardia_id, fecha, hora_inicio, objetivo_id, puesto_id, estado
  on public.turnos
  for each row execute function public.turnos_eval_integral_bloqueo();

-- ── §12. Controles presenciales y supervisiones válidas ─────────────────────
create or replace function public.control_preventivo_es_presencial(p_tipo text)
returns boolean
language sql
immutable
set search_path = public, pg_catalog
as $fn$
  select p_tipo in ('supervision_imprevista', 'verificacion_atencion', 'verificacion_uniforme',
                    'observacion_atencion_publico', 'verificacion_protocolo', 'control_practico')
$fn$;

grant execute on function public.control_preventivo_es_presencial(text) to authenticated;

-- Supervisiones que acreditan una obligación (la más temprana primero).
create or replace function public.control_preventivo_supervisiones_validas(p_obligacion_id uuid)
returns table (supervision_id uuid, supervisor_id uuid, created_at timestamptz, distancia_m double precision, ubicacion_verificada boolean)
language sql
stable
security definer
set search_path = public, pg_catalog
as $fn$
  select sv.id, sv.supervisor_id, sv.created_at, d.dist, d.dist is not null
  from public.control_preventivo_obligaciones o
  join public.supervisiones sv on sv.objetivo_id = o.objetivo_id
   and sv.created_at between o.plazo_desde and o.plazo_hasta
   and coalesce(sv.estado, '') <> 'incompleta'
   and sv.supervisor_id is distinct from o.vigilador_id
  join public.supervision_valoraciones v on v.supervision_id = sv.id and v.vigilador_id = o.vigilador_id
  join public.objetivos ob on ob.id = o.objetivo_id
  cross join lateral (
    select public.eval_distancia_m(sv.lat, sv.lng, coalesce(ob.lat, ob.latitud), coalesce(ob.lng, ob.longitud)) as dist
  ) d
  where o.id = p_obligacion_id
    and (d.dist is null
         or d.dist <= coalesce(ob.radio_metros, 300) + least(coalesce(sv.precision_gps, 0), 200))
  order by sv.created_at
$fn$;

revoke all on function public.control_preventivo_supervisiones_validas(uuid) from public, anon, authenticated;

-- Estado calculado (espejo de estadoObligacion en lib/evaluacion-integral/controles.ts).
create or replace function public.control_preventivo_estado_calculado(
  p_id uuid, out estado text, out motivo text, out supervision_id uuid
)
language plpgsql
stable
security definer
set search_path = public, pg_catalog
as $fn$
declare
  v_o      public.control_preventivo_obligaciones%rowtype;
  v_t      public.turnos%rowtype;
  v_gracia interval := make_interval(hours => coalesce((public.eval_integral_config_vigente() ->> 'graciaVencimientoHoras')::int, 2));
  v_asis   boolean;
begin
  v_o := (select o from public.control_preventivo_obligaciones o where o.id = p_id);
  v_t := (select t from public.turnos t where t.id = v_o.turno_id);
  if coalesce(v_t.estado, '') in ('reemplazado', 'anulado', 'cancelado') then
    estado := 'no_aplica'; motivo := 'El turno quedo ' || v_t.estado; return;
  end if;
  if v_t.guardia_id is distinct from v_o.vigilador_id then
    estado := 'no_aplica'; motivo := 'El vigilador ya no esta asignado'; return;
  end if;
  supervision_id := (select s.supervision_id from public.control_preventivo_supervisiones_validas(p_id) s limit 1);
  if supervision_id is not null then
    estado := 'cumplido'; motivo := 'Supervision real registrada dentro del turno'; return;
  end if;
  if not public.control_preventivo_es_presencial(v_o.tipo_control) and v_o.evidencia ? 'remota' then
    estado := 'cumplido'; motivo := 'Constancia de control remoto registrada'; return;
  end if;
  if v_o.evidencia ? 'excepcional' then
    estado := 'cumplido'; motivo := 'Cumplido por excepcion autorizada (sin supervision presencial)'; return;
  end if;
  if now() <= v_o.plazo_hasta + v_gracia then
    estado := 'pendiente'; motivo := 'Dentro del plazo'; return;
  end if;
  v_asis := case
    when exists (select 1 from public.registros_asistencia ra where ra.turno_id = v_o.turno_id
                   and coalesce(ra.guardia_final_id, ra.guardia_id) = v_o.vigilador_id and ra.registro_anulado_at is null) then true
    when (v_o.plazo_hasta + interval '12 hours') < now() then false
    else null end;
  if v_asis = false then
    estado := 'no_aplica'; motivo := 'El vigilador no presto ese turno';
  elsif v_asis is null then
    estado := 'a_verificar'; motivo := 'Sin dato de asistencia';
  else
    estado := 'vencido'; motivo := 'Vencio el plazo sin control registrado';
  end if;
end;
$fn$;

revoke all on function public.control_preventivo_estado_calculado(uuid) from public, anon, authenticated;

-- Aplica el estado calculado a las obligaciones dadas (idempotente: sólo escribe cambios).
create or replace function public.control_preventivo_aplicar(p_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = public, pg_catalog
as $fn$
declare
  v_cambios integer;
begin
  with calc as (
    select o.id, c.estado, c.motivo, c.supervision_id
    from public.control_preventivo_obligaciones o
    cross join lateral public.control_preventivo_estado_calculado(o.id) c
    where o.id = any (coalesce(p_ids, '{}'))
      and o.estado in ('pendiente', 'a_verificar', 'vencido')
  ), upd as (
    update public.control_preventivo_obligaciones o
       set estado = x.estado, estado_motivo = x.motivo,
           supervision_id = coalesce(x.supervision_id, o.supervision_id),
           cumplida_at = case when x.estado = 'cumplido' then coalesce(o.cumplida_at, now()) else o.cumplida_at end,
           actualizado_at = now()
      from calc x
     where x.id = o.id and x.estado <> o.estado
       -- Un vencido sólo cambia si aparece la supervisión real del plazo (valoración cargada después) o el turno dejó de aplicar.
       and (o.estado <> 'vencido' or x.estado in ('cumplido', 'no_aplica'))
    returning o.id, o.estado, o.estado_motivo
  )
  insert into public.control_preventivo_eventos (obligacion_id, evento, comentario)
  select upd.id, 'estado:' || upd.estado, upd.estado_motivo from upd;
  get diagnostics v_cambios = row_count;
  return v_cambios;
end;
$fn$;

revoke all on function public.control_preventivo_aplicar(uuid[]) from public, anon, authenticated;

-- Verificación completa (la llama el cron o Operaciones/Gerencia). Misma firma que antes.
create or replace function public.control_preventivo_verificar()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $fn$
begin
  if coalesce(public.eval_integral_rol_actual(), '') not in ('gerencia', 'operaciones')
     and coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  return jsonb_build_object('actualizadas', public.control_preventivo_aplicar(
    array(select o.id from public.control_preventivo_obligaciones o
          where o.estado in ('pendiente', 'a_verificar')
             or (o.estado = 'vencido' and o.plazo_hasta > now() - interval '3 days'))));
end;
$fn$;

revoke all on function public.control_preventivo_verificar() from public, anon;
grant execute on function public.control_preventivo_verificar() to authenticated, service_role;

-- Acciones humanas. Misma firma; la evidencia presencial ya no se cumple con texto.
create or replace function public.control_preventivo_accion(
  p_id uuid, p_accion text, p_comentario text default null, p_supervision_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = public, pg_catalog
as $fn$
declare
  v_rol  text := public.eval_integral_rol_actual();
  v_uid  uuid := public.evaluacion_evaluador_actual();
  v_o    public.control_preventivo_obligaciones%rowtype;
  v_txt  text := btrim(coalesce(p_comentario, ''));
  v_sv   record;
  v_gest boolean;
begin
  perform pg_advisory_xact_lock(hashtextextended('control_preventivo:' || coalesce(p_id::text, ''), 0));
  v_o := (select o from public.control_preventivo_obligaciones o where o.id = p_id);
  if v_o.id is null then
    raise exception 'Control inexistente' using errcode = '22023';
  end if;
  v_gest := v_rol in ('operaciones', 'gerencia');
  if v_rol is null or v_uid is null
     or (v_rol = 'supervisor' and v_o.supervisor_responsable_id is distinct from v_uid)
     or (v_rol = 'administracion' and p_accion <> 'reconocer') then
    raise exception 'Sin permiso sobre este control' using errcode = '42501';
  end if;
  if v_o.estado = 'no_aplica' and p_accion <> 'reconocer' then
    raise exception 'El control no aplica (turno reemplazado, anulado o reasignado)' using errcode = '22023';
  end if;

  if p_accion = 'reconocer' then
    update public.control_preventivo_obligaciones set reconocida_at = coalesce(reconocida_at, now()), reconocida_por = coalesce(reconocida_por, v_uid), actualizado_at = now() where id = p_id;

  elsif p_accion = 'intervenir' then
    if not v_gest then
      raise exception 'Intervenir corresponde a Operaciones' using errcode = '42501';
    end if;
    if length(v_txt) < 5 then
      raise exception 'Describi la intervencion' using errcode = '22023';
    end if;
    update public.control_preventivo_obligaciones set intervenida_at = now(), intervenida_por = v_uid, actualizado_at = now() where id = p_id;

  elsif p_accion = 'evidencia' then
    if v_o.estado not in ('pendiente', 'a_verificar') and not (v_o.estado = 'vencido' and p_supervision_id is not null) then
      raise exception 'El control ya no admite evidencia ordinaria (usa la via excepcional)' using errcode = '22023';
    end if;
    if p_supervision_id is not null then
      select s.* into v_sv from public.control_preventivo_supervisiones_validas(p_id) s where s.supervision_id = p_supervision_id;
      if v_sv.supervision_id is null then
        raise exception 'La supervision no acredita el control: debe ser del objetivo, dentro del turno, con ubicacion valida y valoracion del vigilador' using errcode = '22023';
      end if;
      update public.control_preventivo_obligaciones
         set evidencia = evidencia || jsonb_build_object('supervision', jsonb_build_object(
               'id', v_sv.supervision_id, 'supervisor_id', v_sv.supervisor_id, 'at', v_sv.created_at,
               'distancia_m', v_sv.distancia_m, 'ubicacion_verificada', v_sv.ubicacion_verificada, 'adjuntada_por', v_uid)),
             supervision_id = v_sv.supervision_id, actualizado_at = now()
       where id = p_id;
    elsif public.control_preventivo_es_presencial(v_o.tipo_control) then
      raise exception 'Un control presencial solo se cumple con una supervision real en el objetivo. Sin visita, pedi la via excepcional.' using errcode = '22023';
    else
      if length(v_txt) < 15 then
        raise exception 'Describi el control remoto realizado (minimo 15 caracteres)' using errcode = '22023';
      end if;
      update public.control_preventivo_obligaciones
         set evidencia = evidencia || jsonb_build_object('remota', jsonb_build_object('por', v_uid, 'rol', v_rol, 'at', now(), 'texto', v_txt)),
             actualizado_at = now()
       where id = p_id;
    end if;

  elsif p_accion = 'solicitar_excepcion' then
    if v_o.estado = 'cumplido' then
      raise exception 'El control ya esta cumplido' using errcode = '22023';
    end if;
    if length(v_txt) < 30 then
      raise exception 'Justifica por que no hubo supervision presencial (minimo 30 caracteres)' using errcode = '22023';
    end if;
    update public.control_preventivo_obligaciones
       set evidencia = evidencia || jsonb_build_object('excepcion_solicitada', jsonb_build_object('por', v_uid, 'rol', v_rol, 'at', now(), 'motivo', v_txt)),
           actualizado_at = now()
     where id = p_id;

  elsif p_accion = 'autorizar_excepcion' then
    if not v_gest then
      raise exception 'Autorizar la via excepcional corresponde a Operaciones o Gerencia' using errcode = '42501';
    end if;
    if not (v_o.evidencia ? 'excepcion_solicitada') then
      raise exception 'No hay una solicitud de excepcion para este control' using errcode = '22023';
    end if;
    if (v_o.evidencia -> 'excepcion_solicitada' ->> 'por')::uuid = v_uid then
      raise exception 'Quien solicita la excepcion no puede autorizarla' using errcode = '42501';
    end if;
    if length(v_txt) < 20 then
      raise exception 'Explica la autorizacion (minimo 20 caracteres)' using errcode = '22023';
    end if;
    update public.control_preventivo_obligaciones
       set evidencia = evidencia || jsonb_build_object('excepcional', jsonb_build_object('autorizada_por', v_uid, 'rol', v_rol, 'at', now(), 'texto', v_txt)),
           estado = 'cumplido', estado_motivo = 'Cumplido por excepcion autorizada (sin supervision presencial)',
           cumplida_at = coalesce(cumplida_at, now()), actualizado_at = now()
     where id = p_id;

  elsif p_accion = 'resolver_riesgo' then
    if not v_gest then
      raise exception 'Resolver el riesgo corresponde a Operaciones o Gerencia' using errcode = '42501';
    end if;
    if length(v_txt) < 10 then
      raise exception 'Explica por que el riesgo esta resuelto' using errcode = '22023';
    end if;
    update public.control_preventivo_obligaciones set riesgo_resuelto_at = now(), riesgo_resuelto_por = v_uid, actualizado_at = now() where id = p_id;
  else
    raise exception 'Accion invalida' using errcode = '22023';
  end if;

  insert into public.control_preventivo_eventos (obligacion_id, evento, usuario_id, comentario, detalle)
  values (p_id, p_accion, v_uid, nullif(v_txt, ''), jsonb_build_object('supervision_id', p_supervision_id, 'rol', v_rol));

  if p_accion = 'evidencia' then
    perform public.control_preventivo_aplicar(array[p_id]);
  end if;
end;
$fn$;

revoke all on function public.control_preventivo_accion(uuid, text, text, uuid) from public, anon;
grant execute on function public.control_preventivo_accion(uuid, text, text, uuid) to authenticated;

-- ── §13. Eventos: re-verificación inmediata de lo afectado ──────────────────
create index if not exists control_preventivo_obligaciones_turno_idx
  on public.control_preventivo_obligaciones (turno_id) where estado in ('pendiente', 'a_verificar', 'vencido');
create index if not exists control_preventivo_obligaciones_vig_idx
  on public.control_preventivo_obligaciones (vigilador_id, objetivo_id) where estado in ('pendiente', 'a_verificar', 'vencido');

create or replace function public.control_preventivo_evento_turno()
returns trigger
language plpgsql
security definer
set search_path = public, pg_catalog
as $fn$
begin
  if new.guardia_id is distinct from old.guardia_id or new.estado is distinct from old.estado then
    perform public.control_preventivo_aplicar(array(
      select o.id from public.control_preventivo_obligaciones o
      where o.turno_id = new.id and o.estado in ('pendiente', 'a_verificar', 'vencido')));
  end if;
  return null;
end;
$fn$;

revoke all on function public.control_preventivo_evento_turno() from public, anon, authenticated;

drop trigger if exists turnos_control_preventivo_evento on public.turnos;
create trigger turnos_control_preventivo_evento
  after update of guardia_id, estado on public.turnos
  for each row execute function public.control_preventivo_evento_turno();

create or replace function public.control_preventivo_evento_valoracion()
returns trigger
language plpgsql
security definer
set search_path = public, pg_catalog
as $fn$
begin
  perform public.control_preventivo_aplicar(array(
    select o.id from public.control_preventivo_obligaciones o
    join public.supervisiones sv on sv.id = new.supervision_id
    where o.vigilador_id = new.vigilador_id and o.objetivo_id = sv.objetivo_id
      and o.estado in ('pendiente', 'a_verificar', 'vencido')));
  return null;
end;
$fn$;

revoke all on function public.control_preventivo_evento_valoracion() from public, anon, authenticated;

drop trigger if exists supervision_valoraciones_control_preventivo on public.supervision_valoraciones;
create trigger supervision_valoraciones_control_preventivo
  after insert on public.supervision_valoraciones
  for each row execute function public.control_preventivo_evento_valoracion();

commit;

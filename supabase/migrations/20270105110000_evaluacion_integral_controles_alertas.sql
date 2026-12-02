-- Evaluación integral: controles preventivos y alertas (órdenes de Gerencia 02/12/2026).
--
-- DECISIÓN DE GERENCIA: LA EVALUACIÓN INTEGRAL GENERA ALERTAS, NO BLOQUEOS.
--   Ningún resultado de esta evaluación impide asignar un vigilador a un
--   objetivo, puesto o turno: incompatibilidad ABC, competencias, antecedentes,
--   restricciones registradas, documentación, credenciales o evaluaciones
--   insuficientes se informan como advertencias de su gravedad y generan los
--   controles preventivos que correspondan. Esta migración NO crea triggers que
--   rechacen escrituras en turnos y redefine eval_excepcion_registrar para que
--   registrar la justificación nunca sea rechazado por esos motivos (una
--   justificación no puede ser un bloqueo encubierto). Los bloqueos de otros
--   módulos (superposición de turnos, estados sin obligación, etc.) no se tocan.
--
-- CONTROLES PRESENCIALES (§12)
--   Sólo los acredita una supervisión real: mismo objetivo, dentro del plazo,
--   no incompleta, de otra persona que el vigilador y con su valoración.
--   · Ubicación verificada (objetivo con coordenadas, GPS con precisión ≤ 200 m
--     y dentro del radio) → cumplido.
--   · Ubicación NO verificable (faltan coordenadas o GPS) → «a verificar» hasta
--     que otra persona de Operaciones/Gerencia la confirme (auditado).
--   · Fuera del radio → no acredita.
--   · Vía excepcional: la solicita el responsable y la autoriza otra persona de
--     Operaciones o Gerencia (auditado).
--
-- COBERTURA EFECTIVA (§4 de la orden de cierre)
--   La falta de un registro no prueba que el vigilador no trabajó. Se usa la
--   regla existente public.turno_coberturas (fichaje, foto o ronda, constatación
--   del supervisor, excepción autorizada, reemplazos). Si no se puede
--   determinar → «a verificar», nunca «no aplica» por el paso del tiempo.
--   No se modifica ninguna regla de asistencia, liquidación, fichajes o relevos.
--
-- AUTOMATIZACIÓN (§13)
--   Cambio de vigilador o estado del turno y alta de una valoración rápida
--   re-verifican al instante (idempotente). control_preventivo_retirar deja
--   «no aplica» los controles futuros que el riesgo recalculado ya no exige.
--   El cron va en otra migración (etapa 3).
--
-- ROLLBACK: supabase/rollback/20270105110000_evaluacion_integral_controles_alertas_rollback.sql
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

-- ── Excepción (justificación) sin bloqueos encubiertos ──────────────────────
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
  -- Restricciones, habilitaciones y documentación NO impiden registrar la
  -- justificación: quedan en motivos_riesgo como advertencias (decisión de Gerencia).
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

-- Por si quedó de una versión previa de esta rama (nunca aplicada en producción).
drop trigger if exists turnos_eval_integral_bloqueo on public.turnos;
drop function if exists public.turnos_eval_integral_bloqueo();
drop function if exists public.eval_bloqueo_asignacion(uuid, uuid, uuid, date, time);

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

-- Supervisiones reales que pueden acreditar una obligación. Las de ubicación
-- verificada primero; las no verificables se devuelven marcadas; las que
-- están fuera del radio no se devuelven.
create or replace function public.control_preventivo_supervisiones_validas(p_obligacion_id uuid)
returns table (supervision_id uuid, supervisor_id uuid, created_at timestamptz, distancia_m double precision, ubicacion_verificada boolean)
language sql
stable
security definer
set search_path = public, pg_catalog
as $fn$
  select x.id, x.supervisor_id, x.created_at, x.dist, x.verificada
  from (
    select sv.id, sv.supervisor_id, sv.created_at, d.dist,
           (d.dist is not null and sv.precision_gps is not null and sv.precision_gps <= 200) as verificada,
           coalesce(ob.radio_metros, 300) + coalesce(sv.precision_gps, 0) as tope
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
  ) x
  where not x.verificada or x.dist <= x.tope
  order by x.verificada desc, x.created_at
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
  v_verif     boolean;
  v_titular   boolean;
  v_reemplazo boolean;
begin
  v_o := (select o from public.control_preventivo_obligaciones o where o.id = p_id);
  v_t := (select t from public.turnos t where t.id = v_o.turno_id);
  if coalesce(v_t.estado, '') in ('reemplazado', 'anulado', 'cancelado') then
    estado := 'no_aplica'; motivo := 'El turno quedo ' || v_t.estado; return;
  end if;
  if v_t.guardia_id is distinct from v_o.vigilador_id then
    estado := 'no_aplica'; motivo := 'El vigilador ya no esta asignado'; return;
  end if;
  select s.supervision_id, s.ubicacion_verificada into supervision_id, v_verif
    from public.control_preventivo_supervisiones_validas(p_id) s limit 1;
  if supervision_id is not null and v_verif then
    estado := 'cumplido'; motivo := 'Supervision real con ubicacion verificada dentro del turno'; return;
  end if;
  if supervision_id is not null and v_o.evidencia ? 'ubicacion_confirmada' then
    estado := 'cumplido'; motivo := 'Supervision real; ubicacion confirmada por Operaciones/Gerencia'; return;
  end if;
  if not public.control_preventivo_es_presencial(v_o.tipo_control) and v_o.evidencia ? 'remota' then
    estado := 'cumplido'; motivo := 'Constancia de control remoto registrada'; return;
  end if;
  if v_o.evidencia ? 'excepcional' then
    estado := 'cumplido'; motivo := 'Cumplido por excepcion autorizada (sin supervision presencial)'; return;
  end if;
  if supervision_id is not null then
    estado := 'a_verificar'; motivo := 'Supervision registrada sin ubicacion verificable: la confirma Operaciones o Gerencia'; return;
  end if;
  if now() <= v_o.plazo_hasta + v_gracia then
    estado := 'pendiente'; motivo := 'Dentro del plazo'; return;
  end if;
  -- Cobertura efectiva con la regla existente (turno_coberturas). La falta de
  -- registro no prueba ausencia: sin determinar → a verificar.
  select
    bool_or(c.rol = 'titular' and c.guardia_id = v_o.vigilador_id and c.evidencia in ('fichaje', 'foto_o_ronda', 'constatacion_supervisor', 'excepcion_autorizada')),
    bool_or(c.rol = 'reemplazo' and c.evidencia in ('fichaje', 'foto_o_ronda', 'constatacion_supervisor', 'excepcion_autorizada'))
    into v_titular, v_reemplazo
  from public.turno_coberturas(v_o.turno_id) c;
  if coalesce(v_titular, false) then
    estado := 'vencido'; motivo := 'Vencio el plazo sin control registrado (el vigilador presto el servicio)';
  elsif coalesce(v_reemplazo, false) then
    estado := 'no_aplica'; motivo := 'Cobertura efectiva de otro vigilador: el vigilador del control no presto ese turno';
  else
    estado := 'a_verificar'; motivo := 'Cobertura efectiva no determinada: pendiente de verificacion';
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
       and (o.estado <> 'vencido' or x.estado in ('cumplido', 'no_aplica') or (x.estado = 'a_verificar' and x.supervision_id is not null))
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

  elsif p_accion = 'confirmar_ubicacion' then
    -- Supervisión real cuya ubicación no se pudo verificar (faltan coordenadas o GPS).
    if not v_gest then
      raise exception 'Confirmar la ubicacion corresponde a Operaciones o Gerencia' using errcode = '42501';
    end if;
    select s.* into v_sv from public.control_preventivo_supervisiones_validas(p_id) s
     where not s.ubicacion_verificada order by s.created_at limit 1;
    if v_sv.supervision_id is null then
      raise exception 'No hay una supervision sin ubicacion verificable para confirmar' using errcode = '22023';
    end if;
    if v_sv.supervisor_id = v_uid then
      raise exception 'Quien hizo la supervision no puede confirmar su propia ubicacion' using errcode = '42501';
    end if;
    if length(v_txt) < 20 then
      raise exception 'Explica como se verifico la presencia en el objetivo (minimo 20 caracteres)' using errcode = '22023';
    end if;
    update public.control_preventivo_obligaciones
       set evidencia = evidencia || jsonb_build_object('ubicacion_confirmada', jsonb_build_object(
             'supervision_id', v_sv.supervision_id, 'por', v_uid, 'rol', v_rol, 'at', now(), 'texto', v_txt)),
           supervision_id = v_sv.supervision_id, actualizado_at = now()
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

  if p_accion in ('evidencia', 'confirmar_ubicacion') then
    perform public.control_preventivo_aplicar(array[p_id]);
  end if;
end;
$fn$;

revoke all on function public.control_preventivo_accion(uuid, text, text, uuid) from public, anon;
grant execute on function public.control_preventivo_accion(uuid, text, text, uuid) to authenticated;

-- ── §13. Riesgo recalculado: controles futuros que ya no corresponden ──────
-- p_vigentes: [{turno_id, vigilador_id}] de las asignaciones que SIGUEN siendo
-- riesgosas en el horizonte recalculado. Los controles pendientes que todavía no
-- empezaron y cuya asignación ya no figura pasan a «no aplica» (con evento). Sólo
-- dentro del horizonte que se recalculó: lo que está más allá no se toca.
create or replace function public.control_preventivo_retirar(p_vigentes jsonb, p_hasta timestamptz)
returns integer
language plpgsql
security definer
set search_path = public, pg_catalog
as $fn$
declare
  v_n integer;
begin
  if coalesce(public.eval_integral_rol_actual(), '') not in ('gerencia', 'operaciones')
     and coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  with vig as (
    select (x->>'turno_id')::uuid turno_id, (x->>'vigilador_id')::uuid vigilador_id
    from jsonb_array_elements(coalesce(p_vigentes, '[]'::jsonb)) x
  ), upd as (
    update public.control_preventivo_obligaciones o
       set estado = 'no_aplica', estado_motivo = 'El riesgo recalculado ya no exige este control', actualizado_at = now()
     where o.estado = 'pendiente' and o.plazo_desde > now() and o.plazo_desde <= p_hasta
       and not exists (select 1 from vig where vig.turno_id = o.turno_id and vig.vigilador_id = o.vigilador_id)
    returning o.id
  )
  insert into public.control_preventivo_eventos (obligacion_id, evento, comentario)
  select upd.id, 'estado:no_aplica', 'El riesgo recalculado ya no exige este control' from upd;
  get diagnostics v_n = row_count;
  return v_n;
end;
$fn$;

revoke all on function public.control_preventivo_retirar(jsonb, timestamptz) from public, anon;
grant execute on function public.control_preventivo_retirar(jsonb, timestamptz) to authenticated, service_role;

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

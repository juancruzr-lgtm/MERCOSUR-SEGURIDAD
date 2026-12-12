-- Reactivar vigilador: reingreso o baja por error. Supervisores (por alcance) y
-- Administración/Gerencia, en un paso atómico, con motivo y auditoría.
--
-- Decisión JC (12/12/2026): el supervisor también puede reactivar a un vigilador
-- con baja laboral CONFIRMADA (acceso bloqueado). En ese caso la RPC rehabilita
-- el acceso en la misma transacción y deja 'acceso_rehabilitado' en el historial
-- de la baja. La baja laboral NO se anula ni se borra (el registro y su
-- liquidación final se conservan); anular una baja errónea sigue siendo
-- baja_anular (Administración/Gerencia).
--
-- · Identidad: auth.uid(). Capacidad: personal operativo (supervisor/jefe) o
--   gestionar_personal (Administración/Gerencia).
-- · Alcance: Administración/Gerencia => todos; supervisor => alcanza_baja_vigilador_actual
--   (zona del último turno; sin turnos => fail-closed salvo alcance 'todas').
-- · Sólo rol guardia/vigilador. Idempotente: si ya está activo y sin bloqueo no
--   cambia nada ni duplica auditoría.
-- · Auditoría: solicitudes_admin tipo 'reactivar_vigilador' (aprobada por el actor).
-- · El ban en Auth lo quita /api/bajas/acceso (service_role) si se rehabilitó.
--
-- Rollback: supabase/rollback/20270122090000_reactivar_vigilador_rollback.sql
-- Verificación: supabase/verificacion/20270122090000_reactivar_vigilador_post.sql

begin;

do $$
declare c record;
begin
  for c in
    select con.conname from pg_constraint con
     where con.conrelid = 'public.solicitudes_admin'::regclass and con.contype = 'c'
       and pg_get_constraintdef(con.oid) ilike '%tipo%baja_vigilador%'
  loop
    execute format('alter table public.solicitudes_admin drop constraint %I', c.conname);
  end loop;
end $$;

alter table public.solicitudes_admin add constraint solicitudes_admin_tipo_check
  check (tipo in ('crear_objetivo', 'baja_objetivo', 'crear_vigilador', 'baja_vigilador', 'reactivar_vigilador'));

create or replace function public.reactivar_vigilador(p_usuario_id uuid, p_motivo text)
returns jsonb
language plpgsql security definer set search_path to 'public', 'pg_catalog'
as $$
declare
  v_actor uuid; u public.usuarios; v_baja uuid; v_rehabilita boolean;
  v_full boolean := public.puede_gestionar_personal_actual();
begin
  if auth.uid() is null then raise exception 'Sesion requerida' using errcode = '42501'; end if;
  select id into v_actor from public.usuarios where auth_user_id = auth.uid() and estado = 'activo' limit 1;
  if v_actor is null then raise exception 'Usuario no activo' using errcode = '42501'; end if;
  if not (v_full or public.puede_gestionar_personal_operativo_actual()) then
    raise exception 'No autorizado para reactivar vigiladores' using errcode = '42501';
  end if;
  if p_motivo is null or char_length(btrim(p_motivo)) < 3 then raise exception 'Indicá el motivo (mín. 3 caracteres)'; end if;

  select * into u from public.usuarios where id = p_usuario_id for update;
  if not found then raise exception 'Vigilador inexistente'; end if;
  if u.rol not in ('guardia', 'vigilador') then raise exception 'Sólo se reactivan vigiladores por esta vía'; end if;
  if not (v_full or public.alcanza_baja_vigilador_actual(u.id)) then
    raise exception 'El vigilador esta fuera de tu alcance operativo' using errcode = '42501';
  end if;

  v_rehabilita := coalesce(u.acceso_bloqueado, false);
  if u.estado = 'activo' and not v_rehabilita then
    return jsonb_build_object('usuario_id', u.id, 'auth_user_id', u.auth_user_id, 'acceso_rehabilitado', false, 'sin_cambios', true);
  end if;

  if v_rehabilita then
    perform set_config('mercosur.baja_rpc', '1', true);
    update public.usuarios
       set estado = 'activo', acceso_bloqueado = false, acceso_bloqueado_motivo = null,
           acceso_bloqueado_at = null, acceso_bloqueado_por = null
     where id = u.id;
    perform set_config('mercosur.baja_rpc', '', true);
    v_baja := (select b.id from public.baja_laboral b where b.empleado_id = u.id and b.estado in ('confirmada', 'anulada')
               order by b.registrada_at desc limit 1);
    if v_baja is not null then
      insert into public.baja_laboral_historial (baja_id, accion, datos, por)
      values (v_baja, 'acceso_rehabilitado', jsonb_build_object('motivo', btrim(p_motivo), 'via', 'reactivar_vigilador'), v_actor);
    end if;
  else
    update public.usuarios set estado = 'activo' where id = u.id;
  end if;

  insert into public.solicitudes_admin (solicitante_id, tipo, entidad, entidad_id, datos_json, estado, aprobado_por, fecha_aprobacion)
  values (v_actor, 'reactivar_vigilador', 'usuarios', u.id,
          jsonb_build_object('nombre', u.nombre, 'apellido', u.apellido, 'legajo', u.legajo, 'motivo', btrim(p_motivo),
                             'estado_anterior', u.estado, 'acceso_rehabilitado', v_rehabilita, 'baja_id', v_baja),
          'aprobado', v_actor, now());

  return jsonb_build_object('usuario_id', u.id, 'auth_user_id', u.auth_user_id, 'acceso_rehabilitado', v_rehabilita, 'sin_cambios', false);
end $$;

revoke all on function public.reactivar_vigilador(uuid, text) from public, anon;
grant execute on function public.reactivar_vigilador(uuid, text) to authenticated, service_role;

commit;

notify pgrst, 'reload schema';

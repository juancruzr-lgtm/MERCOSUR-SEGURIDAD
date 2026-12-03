-- Rehabilitar el acceso de una baja: también Administración, no sólo Gerencia.
--
-- Decisión JC/Gerencia (03/12/2026): hay reingresos reales (p.ej. personal tomado
-- para un evento que se reincorpora). Reactivar a alguien con baja confirmada exige
-- rehabilitar primero el acceso (usuarios_guarda_acceso_bloqueado), y eso sólo lo
-- permitía `acceso_rehabilitar` para Gerencia. Pero TODO el resto del módulo de baja
-- (baja_gate → legajo_puede_gestionar) lo maneja Administración o Gerencia. Se alinea
-- acceso_rehabilitar al MISMO permiso para que Administración pueda cerrar el circuito
-- de reingreso (rehabilitar acceso → luego reactivar desde el listado de vigiladores).
--
-- Única diferencia con la versión previa: el gate (puede_acceder_gerencia_actual →
-- legajo_puede_gestionar) y el texto del error. El resto del cuerpo es idéntico.
--
-- Reversible: supabase/rollback/20270106110000_acceso_rehabilitar_administracion_rollback.sql

CREATE OR REPLACE FUNCTION public.acceso_rehabilitar(p_empleado_id uuid, p_motivo text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare v_actor uuid := public.liquidacion_final_actor(); v_baja uuid;
begin
  if auth.uid() is null or not public.legajo_puede_gestionar() then raise exception 'Sólo Administración o Gerencia' using errcode = '42501'; end if;
  if p_motivo is null or char_length(btrim(p_motivo)) < 3 then raise exception 'Indicá el motivo'; end if;
  if not exists (select 1 from public.usuarios u where u.id = p_empleado_id and u.acceso_bloqueado) then raise exception 'El acceso no está bloqueado'; end if;
  perform set_config('mercosur.baja_rpc', '1', true);
  update public.usuarios set acceso_bloqueado = false, acceso_bloqueado_motivo = null, acceso_bloqueado_at = null, acceso_bloqueado_por = null
   where id = p_empleado_id;
  perform set_config('mercosur.baja_rpc', '', true);
  v_baja := (select b.id from public.baja_laboral b where b.empleado_id = p_empleado_id and b.estado in ('confirmada','anulada')
             order by b.registrada_at desc limit 1);
  if v_baja is not null then
    insert into public.baja_laboral_historial (baja_id, accion, datos, por) values (v_baja, 'acceso_rehabilitado', jsonb_build_object('motivo', btrim(p_motivo)), v_actor);
  end if;
  return jsonb_build_object('auth_user_id', (select u.auth_user_id from public.usuarios u where u.id = p_empleado_id));
end;
$function$;

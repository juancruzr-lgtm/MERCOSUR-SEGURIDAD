-- Rollback de 20270106110000: vuelve acceso_rehabilitar a "Sólo Gerencia".

CREATE OR REPLACE FUNCTION public.acceso_rehabilitar(p_empleado_id uuid, p_motivo text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare v_actor uuid := public.liquidacion_final_actor(); v_baja uuid;
begin
  if auth.uid() is null or not public.puede_acceder_gerencia_actual() then raise exception 'Sólo Gerencia' using errcode = '42501'; end if;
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

-- baja_anular: que Administración (no sólo Gerencia) pueda anular una baja
-- CONFIRMADA cargada por error.
--
-- Hasta ahora, anular una baja ya CONFIRMADA exigía puede_acceder_gerencia_actual().
-- Decisión de Gerencia (JC, 11/12/2026): quien tiene acceso a DAR la baja
-- (Administración o Gerencia, vía baja_gate = legajo_puede_gestionar) debe poder
-- ANULARLA si se equivoca. Se quita el candado extra de Gerencia para confirmadas.
--
-- No cambia nada más: siguen vigentes baja_gate(), el motivo obligatorio, el
-- bloqueo cuando la liquidación final ya fue exportada/conciliada, y el historial.
-- Tampoco toca usuarios.estado ni el acceso (rehabilitar es otro paso).

CREATE OR REPLACE FUNCTION public.baja_anular(p_baja_id uuid, p_motivo text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare v_actor uuid := public.liquidacion_final_actor(); v_estado text; v_final uuid;
begin
  perform public.baja_gate();
  if p_motivo is null or char_length(btrim(p_motivo)) < 3 then raise exception 'Indicá el motivo'; end if;
  perform 1 from public.baja_laboral b where b.id = p_baja_id for update;
  v_estado := (select b.estado from public.baja_laboral b where b.id = p_baja_id);
  if v_estado is null or v_estado = 'anulada' then raise exception 'Baja inexistente o ya anulada'; end if;
  v_final := (select f.id from public.liquidacion_final f where f.baja_id = p_baja_id);
  if (select f.estado from public.liquidacion_final f where f.id = v_final) in ('exportada','conciliada') then
    raise exception 'La liquidación final ya fue exportada: no se puede anular la baja';
  end if;
  update public.baja_laboral set estado = 'anulada', anulada_por = v_actor, anulada_at = now(), motivo_anulacion = left(btrim(p_motivo), 300),
         actualizado_at = now() where id = p_baja_id;
  if v_final is not null then
    update public.liquidacion_final set estado = 'anulada', anulada_por = v_actor, anulada_at = now(), updated_at = now() where id = v_final;
    insert into public.liquidacion_final_historial (final_id, version, accion, datos, por)
    values (v_final, (select f.version from public.liquidacion_final f where f.id = v_final), 'anulada', jsonb_build_object('motivo', btrim(p_motivo)), v_actor);
  end if;
  insert into public.baja_laboral_historial (baja_id, accion, datos, por) values (p_baja_id, 'anulada', jsonb_build_object('motivo', btrim(p_motivo), 'estado_anterior', v_estado), v_actor);
end;
$function$;

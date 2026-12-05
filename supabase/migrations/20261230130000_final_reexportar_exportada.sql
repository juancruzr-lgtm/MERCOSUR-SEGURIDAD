-- Liquidación final: permitir RE-EXPORTAR una final ya "exportada" (JC 30/11).
-- "Exportar no es pagar": generar de nuevo el .xls de Visual no implica un pago,
-- así que la traba que impedía re-exportar una final exportada (cuando el
-- contenido cambiaba) molestaba más de lo que ayudaba. Ahora:
--   - "exportada": se puede re-exportar. Mismo contenido = repetida (re-descarga);
--     contenido distinto = se re-exporta y se actualiza (la UI ya avisa que estaba
--     exportada). Siguen vigentes los controles REALES de doble pago: que no haya
--     OTRA final exportada de la misma persona en el mes, y que no haya cambiado lo
--     ya liquidado / las extras pagadas desde el cálculo.
--   - "conciliada": sigue bloqueada (ya se importó el resultado de Visual). Para
--     re-exportarla hay que deshacer la conciliación.

create or replace function public.liquidacion_final_exportar(p_final_id uuid, p_version integer, p_archivo text, p_hash text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public', 'pg_catalog'
as $function$
declare
  v_estado text; v_baja uuid; v_cuil text; v_emp uuid; v_mes text; v_calc jsonb;
  v_ya jsonb; v_pag numeric; v_actor uuid := public.liquidacion_final_actor();
begin
  perform public.liquidacion_final_gate();
  if p_hash is null or char_length(p_hash) < 8 then raise exception 'Hash de archivo requerido'; end if;
  perform 1 from public.liquidacion_final f where f.id = p_final_id for update;
  if not found then raise exception 'Borrador inexistente'; end if;
  v_estado := (select f.estado from public.liquidacion_final f where f.id = p_final_id);

  -- Conciliada: el resultado de Visual ya se importó. No se re-exporta sin deshacer.
  if v_estado = 'conciliada' then
    if (select f.export_hash from public.liquidacion_final f where f.id = p_final_id) = p_hash then
      return jsonb_build_object('estado', v_estado, 'repetida', true);
    end if;
    raise exception 'La liquidación final ya fue conciliada (se importó el resultado). Deshacé la conciliación para re-exportarla.';
  end if;

  -- Exportada con el MISMO contenido: es una re-descarga, no re-registra.
  if v_estado = 'exportada'
     and (select f.export_hash from public.liquidacion_final f where f.id = p_final_id) = p_hash then
    return jsonb_build_object('estado', 'exportada', 'repetida', true);
  end if;

  -- Se puede exportar desde 'lista' o re-exportar desde 'exportada' (exportar no es pagar).
  if v_estado not in ('lista', 'exportada') then
    raise exception 'Marcá el borrador como listo antes de exportar';
  end if;
  if (select f.version from public.liquidacion_final f where f.id = p_final_id) is distinct from p_version then
    raise exception 'El borrador cambió: revisalo de nuevo';
  end if;
  v_baja := (select f.baja_id from public.liquidacion_final f where f.id = p_final_id);
  v_mes := (select f.mes from public.liquidacion_final f where f.id = p_final_id);
  v_calc := (select f.calculo from public.liquidacion_final f where f.id = p_final_id);
  v_cuil := (select b.cuil from public.baja_laboral b where b.id = v_baja);
  v_emp := (select b.empleado_id from public.baja_laboral b where b.id = v_baja);
  if v_cuil is null then raise exception 'Sin CUIL no se puede exportar a Visual'; end if;

  -- Doble pago REAL: OTRA final (distinta de ésta) exportada de la misma persona en el mes.
  if exists (select 1 from public.liquidacion_final f join public.baja_laboral b on b.id = f.baja_id
              where f.id <> p_final_id and b.empleado_id = v_emp and f.mes = v_mes and f.estado in ('exportada','conciliada')) then
    raise exception 'Doble pago: ya hay otra liquidación final exportada de esta persona en %', v_mes;
  end if;
  v_ya := public.liquidacion_final_ya_liquidado(v_cuil, v_mes);
  if v_ya is distinct from coalesce(v_calc->'ya_liquidado', '[]'::jsonb) then
    raise exception 'Doble pago: cambió lo liquidado en % para este CUIL desde el cálculo. Recalculá el borrador.', v_mes;
  end if;
  v_pag := public.liquidacion_final_extras_pagadas(v_emp, v_mes);
  if v_pag is distinct from coalesce((v_calc->'extras'->>'pagado')::numeric, 0) then
    raise exception 'Doble pago: cambiaron las extras pagadas en % desde el cálculo. Recalculá el borrador.', v_mes;
  end if;

  update public.liquidacion_final set estado = 'exportada', exportada_por = v_actor, exportada_at = now(),
         export_archivo = left(p_archivo, 200), export_hash = p_hash, updated_at = now() where id = p_final_id;
  insert into public.liquidacion_final_historial (final_id, version, accion, datos, por)
  values (p_final_id, p_version, 'exportada', jsonb_build_object('archivo', p_archivo, 'hash', p_hash,
          'lineas', (select coalesce(jsonb_agg(to_jsonb(l) - 'final_id' order by l.codigo), '[]'::jsonb)
                       from public.liquidacion_final_linea l where l.final_id = p_final_id)), v_actor);
  return jsonb_build_object('estado', 'exportada', 'repetida', false);
end;
$function$;

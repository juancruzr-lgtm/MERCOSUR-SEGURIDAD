-- Rollback de 20270106130000: la RPC vuelve a tocar SÓLO usuarios (no sincroniza
-- el legajo al padrón liquidacion_persona).

CREATE OR REPLACE FUNCTION public.actualizar_identidad_usuario(p_usuario_id uuid, p_cuil text, p_legajo_visual text, p_cuenta text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare v_uid uuid := auth.uid(); v_n int;
begin
  if v_uid is not null and not public.puede_liquidar_actual() then
    raise exception 'Sólo Gerencia/Administración puede editar la identidad del legajo';
  end if;
  update public.usuarios set
    cuil            = coalesce(nullif(btrim(p_cuil), ''), cuil),
    legajo_visual   = coalesce(nullif(btrim(p_legajo_visual), ''), legajo_visual),
    cuenta_bancaria = coalesce(nullif(btrim(p_cuenta), ''), cuenta_bancaria)
  where id = p_usuario_id;
  get diagnostics v_n = row_count;
  return jsonb_build_object('actualizado', v_n);
end;
$function$;

-- actualizar_identidad_usuario: al cambiar el LEGAJO VISUAL (COD_INTERNO) desde el
-- reimport de la planilla, sincronizar también el PADRÓN de liquidación
-- (liquidacion_persona.cod_interno), que es lo que exporta a Visual.
--
-- Antes la RPC tocaba sólo usuarios.legajo_visual (la ficha / lo que muestra el
-- listado y la planilla), pero el .xls a Visual sale de liquidacion_persona. Por eso
-- editar el legajo en el Excel quedaba a medias: cambiaba la ficha y el archivo
-- seguía con el legajo viejo (y aparecían desfasajes tipo FAIXAT: ficha sin legajo,
-- padrón con '003 Bis'). Ahora quedan en sincronía.
--
-- Sólo sincroniza cuando llega un legajo NO vacío. NO toca el CUIL del padrón
-- (liquidacion_persona.cuil tiene UNIQUE y se concilia por otro flujo). Si la
-- persona no tiene fila en el padrón, el UPDATE afecta 0 filas (sin error): el alta
-- al padrón es otro circuito. El resto del cuerpo es idéntico a la versión previa.
--
-- Reversible: supabase/rollback/20270106130000_identidad_sincroniza_legajo_al_padron_rollback.sql

CREATE OR REPLACE FUNCTION public.actualizar_identidad_usuario(p_usuario_id uuid, p_cuil text, p_legajo_visual text, p_cuenta text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare v_uid uuid := auth.uid(); v_n int; v_leg text := nullif(btrim(p_legajo_visual), '');
begin
  if v_uid is not null and not public.puede_liquidar_actual() then
    raise exception 'Sólo Gerencia/Administración puede editar la identidad del legajo';
  end if;
  update public.usuarios set
    cuil            = coalesce(nullif(btrim(p_cuil), ''), cuil),
    legajo_visual   = coalesce(v_leg, legajo_visual),
    cuenta_bancaria = coalesce(nullif(btrim(p_cuenta), ''), cuenta_bancaria)
  where id = p_usuario_id;
  get diagnostics v_n = row_count;
  -- Sincroniza el legajo al padrón (fuente del .xls a Visual). Sólo si cambió.
  if v_leg is not null then
    update public.liquidacion_persona
      set cod_interno = v_leg, updated_at = now()
    where usuario_id = p_usuario_id
      and coalesce(btrim(cod_interno), '') is distinct from v_leg;
  end if;
  return jsonb_build_object('actualizado', v_n);
end;
$function$;

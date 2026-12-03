-- Trigger usuarios_guarda_acceso_bloqueado: el mensaje que nombra a "Gerencia"
-- quedó viejo. Desde PR #479 (20270106110000) rehabilitar el acceso también lo
-- hace Administración (acceso_rehabilitar → legajo_puede_gestionar). El texto se
-- corrige para no confundir a quien reactiva (p.ej. Joel/Administración ve el
-- mensaje al intentar reactivar un reingreso y cree que no puede). Sólo cambia el
-- texto del error; la lógica del candado NO cambia.
--
-- Reversible: supabase/rollback/20270106120000_trigger_acceso_bloqueado_texto_administracion_rollback.sql

CREATE OR REPLACE FUNCTION public.usuarios_guarda_acceso_bloqueado()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog'
AS $function$
begin
  if (new.acceso_bloqueado is distinct from old.acceso_bloqueado
      or new.acceso_bloqueado_motivo is distinct from old.acceso_bloqueado_motivo)
     and coalesce(current_setting('mercosur.baja_rpc', true), '') <> '1' then
    raise exception 'El acceso bloqueado por una baja sólo se cambia desde el procedimiento de baja' using errcode = '42501';
  end if;
  if new.acceso_bloqueado and new.estado = 'activo' and old.estado is distinct from 'activo' then
    raise exception 'Tiene una baja confirmada con el acceso bloqueado: Administración o Gerencia debe rehabilitar el acceso primero' using errcode = '42501';
  end if;
  return new;
end;
$function$;

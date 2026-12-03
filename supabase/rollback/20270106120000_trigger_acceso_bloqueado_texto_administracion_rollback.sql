-- Rollback de 20270106120000: vuelve el texto del trigger a nombrar sólo a "Gerencia".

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
    raise exception 'Tiene una baja confirmada con el acceso bloqueado: Gerencia debe rehabilitar el acceso primero' using errcode = '42501';
  end if;
  return new;
end;
$function$;

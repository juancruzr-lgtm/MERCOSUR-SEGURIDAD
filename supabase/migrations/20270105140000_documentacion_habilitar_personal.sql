-- Documentación personal: habilitación para el personal, avisos y tarea diaria.
-- Autorizado por Gerencia (02/12/2026, orden «Autorización de activación»).
--
--   · legajo_habilitacion 'documentacion' → empleados = true: la persona puede
--     ver su documentación y dejar su constancia (documentacion_responder
--     exigía esto y por eso no hubo ninguna aceptación hasta ahora).
--   · documentacion_alertas_config → activo y avisar_persona. NO se prenden
--     los «faltantes» (lo que Administración nunca pidió no se le reclama a
--     nadie).
--   · Tarea pg_cron diaria 08:07 (Argentina) que llama a
--     /api/cron/documentacion-alertas (registra los avisos y manda el push de
--     «para confirmar» con el mecanismo existente). El secreto se toma del job
--     existente de /api/push/notificaciones; no se escribe acá.
--
-- ROLLBACK: supabase/rollback/20270105140000_documentacion_habilitar_personal_rollback.sql

begin;

update public.legajo_habilitacion
   set empleados = true, actualizado_at = now()
 where modulo = 'documentacion' and empleados is distinct from true;

update public.documentacion_alertas_config
   set activo = true, avisar_persona = true, actualizado_at = now()
 where id = 1 and (activo is distinct from true or avisar_persona is distinct from true);

insert into public.documentacion_alertas_config_historial (config, usuario_id)
select to_jsonb(c) || jsonb_build_object('motivo', 'Gerencia autoriza el circuito de documentación personal y sus avisos (02/12/2026)'), null
from public.documentacion_alertas_config c where c.id = 1;

do $BODY$
declare
  v_command text;
begin
  v_command := (
    select replace(replace(j.command, 'net.http_post', 'net.http_get'), '/api/push/notificaciones', '/api/cron/documentacion-alertas')
      from cron.job j
     where j.command like '%/api/push/notificaciones%'
     limit 1
  );
  if v_command is null then
    raise exception 'No existe el job de /api/push/notificaciones: de ahi sale el secreto';
  end if;
  perform cron.unschedule('documentacion-alertas')
   where exists (select 1 from cron.job where jobname = 'documentacion-alertas');
  perform cron.schedule('documentacion-alertas', '7 11 * * *', v_command);
end;
$BODY$;

commit;

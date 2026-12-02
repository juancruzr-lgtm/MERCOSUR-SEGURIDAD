-- Rollback de 20270105140000_documentacion_habilitar_personal.sql. Idempotente.
-- Vuelve a apagar la sección para el personal y los avisos, y quita la tarea.
-- No borra alertas ni respuestas ya registradas.
begin;
update public.legajo_habilitacion set empleados = false, actualizado_at = now() where modulo = 'documentacion';
update public.documentacion_alertas_config set activo = false, avisar_persona = false, actualizado_at = now() where id = 1;
do $BODY$
begin
  perform cron.unschedule('documentacion-alertas')
   where exists (select 1 from cron.job where jobname = 'documentacion-alertas');
end;
$BODY$;
commit;

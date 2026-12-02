-- Rollback de 20270105150000_evaluacion_integral_cron.sql. Idempotente.
do $BODY$
begin
  perform cron.unschedule('eval_integral_sincronizar')
   where exists (select 1 from cron.job where jobname = 'eval_integral_sincronizar');
end;
$BODY$;

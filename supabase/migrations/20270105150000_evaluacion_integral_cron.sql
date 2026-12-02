-- Evaluación integral: cron de sincronización (§13). ETAPA 3 — aplicar sólo con
-- autorización de Gerencia, junto con reglasActivas = true. Ver
-- docs/evaluacion-integral/ACTIVACION.md.
--
-- QUE DISPARA
-- POST /api/evaluacion-integral/sincronizar?aplicar=1: recalcula el riesgo de
-- las asignaciones de los próximos 14 días, da de alta los controles
-- obligatorios (idempotentes por clave turno+vigilador+tipo) y verifica los
-- existentes (cumplido / vencido / no aplica / a verificar). No envía avisos.
-- Con reglasActivas = false la base no crea obligaciones (simulación).
--
-- CUANDO
-- A los minutos 7 y 37 de cada hora: un control vencido se detecta dentro de
-- la media hora siguiente a la gracia. Los eventos (turno reemplazado/anulado,
-- reasignado, valoración cargada) ya re-verifican al instante por trigger
-- (20270105110000); el cron cubre el resto (cambios de evaluación,
-- antecedentes, categoría, necesidades del objetivo, vencimientos).
--
-- EL SECRETO NO SE ESCRIBE ACA: se toma del job de /api/push/notificaciones
-- cambiándole la URL (mismo criterio que 20261005180000).
--
-- ROLLBACK: supabase/rollback/20270105150000_evaluacion_integral_cron_rollback.sql
-- Idempotente: sí.

do $BODY$
declare
  v_command text;
begin
  v_command := (
    select replace(j.command, '/api/push/notificaciones', '/api/evaluacion-integral/sincronizar?aplicar=1')
      from cron.job j
     where j.command like '%/api/push/notificaciones%'
     limit 1
  );

  if v_command is null then
    raise exception 'No existe el job de /api/push/notificaciones: de ahi sale el secreto';
  end if;

  perform cron.unschedule('eval_integral_sincronizar')
   where exists (select 1 from cron.job where jobname = 'eval_integral_sincronizar');

  perform cron.schedule('eval_integral_sincronizar', '7,37 * * * *', v_command);
end;
$BODY$;

-- Rollback de 20270105100000_evaluacion_integral_compatibilidad.sql
--
-- Borra TODO lo que creó la migración, incluidas las evaluaciones, antecedentes,
-- excepciones y controles cargados desde entonces. Antes de correrlo en
-- producción, exportar esas tablas (son registros de auditoría).
-- No toca turnos, asistencia, supervisiones, evaluaciones mensuales ni
-- evaluaciones de supervisores.

begin;

drop function if exists public.control_preventivo_accion(uuid, text, text, uuid);
drop function if exists public.control_preventivo_verificar();
drop function if exists public.control_preventivo_sincronizar(jsonb);
drop function if exists public.eval_excepcion_registrar(uuid, uuid, text, text, text, jsonb, jsonb);
drop function if exists public.eval_novedad_confirmar_falta(uuid, boolean);
drop function if exists public.eval_atribuir_novedades(date, date);
drop function if exists public.eval_cobertura_efectiva(date, date);
drop function if exists public.supervision_valoracion_guardar(uuid, uuid, text, text, text, text, text, text);
drop function if exists public.eval_objetivo_guardar(uuid, uuid, text, jsonb, jsonb, jsonb, boolean, text[], integer, boolean, text, text);
drop function if exists public.eval_antecedente_revisar(uuid, text, text, text, date, date, boolean);
drop function if exists public.eval_antecedente_registrar(uuid, text, text, date, uuid, text, jsonb, date, date);
drop function if exists public.eval_restriccion_anular(uuid, text);
drop function if exists public.eval_restriccion_guardar(uuid, uuid, uuid, text, text, date, date, boolean);
drop function if exists public.eval_disponibilidad_guardar(uuid, boolean, boolean, boolean, boolean, boolean, text);
drop function if exists public.eval_vigilador_fuente_guardar(text, uuid, jsonb, text, jsonb, text, text, uuid);
drop function if exists public.eval_integral_mapa_criterios(text);

drop table if exists public.control_preventivo_eventos;
drop table if exists public.control_preventivo_obligaciones;
drop table if exists public.eval_asignacion_excepciones;
drop table if exists public.eval_asignacion_riesgo;
drop table if exists public.supervision_novedad_atribucion;
drop table if exists public.supervision_valoraciones;
drop table if exists public.eval_objetivo_historial;
drop table if exists public.eval_objetivo;
drop table if exists public.eval_antecedentes;
drop table if exists public.eval_vigilador_restricciones;
drop table if exists public.eval_vigilador_disponibilidad;
drop table if exists public.eval_vigilador_fuente;

drop function if exists public.eval_integral_reglas_activas();
drop function if exists public.eval_integral_config_guardar(jsonb, text);
drop function if exists public.eval_integral_config_vigente();
drop table if exists public.eval_integral_config;
drop function if exists public.eval_integral_ve_todo_actual();
drop function if exists public.eval_integral_rol_actual();

commit;

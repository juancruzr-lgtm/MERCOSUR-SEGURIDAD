-- Rollback de 20270116100000 (Tablero del gerente). BORRA los costos por persona importados
-- y la asignación de socios: antes, exportar lo que se quiera conservar. No toca fin_movimientos.
drop function if exists public.fin_ingreso_ajuste_borrar(uuid);
drop function if exists public.fin_movimiento_socio_asignar(uuid, uuid);
drop function if exists public.fin_costos_persona_guardar(date, text, jsonb);
drop table if exists public.fin_ingreso_ajuste;
drop table if exists public.fin_movimiento_socio;
drop table if exists public.fin_socios;
drop table if exists public.fin_costo_persona_mes;

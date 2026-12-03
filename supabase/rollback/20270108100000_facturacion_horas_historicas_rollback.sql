-- Rollback 20270108100000_facturacion_horas_historicas: quita la carga y la tabla (se pierden las horas históricas
-- cargadas; el historial de la carga queda en fact_historial).
drop function if exists public.fact_horas_historicas_cargar(jsonb, text);
drop table if exists public.fact_horas_historicas;

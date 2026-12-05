-- Rollback de 20270109110000: quita la consulta de costos de supervisión (no borra datos).
drop function if exists public.costos_supervision_mes(text);

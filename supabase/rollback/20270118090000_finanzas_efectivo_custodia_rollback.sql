-- Rollback de 20270118090000 (efectivo bajo custodia). BORRA el libro de efectivo: antes, exportar
-- lo que se quiera conservar. No toca fin_movimientos.
begin;
drop function if exists public.fin_efectivo_anular(uuid, text);
drop function if exists public.fin_efectivo_registrar(jsonb);
drop table if exists public.fin_efectivo;
commit;

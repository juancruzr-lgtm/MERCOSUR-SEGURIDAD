-- Rollback de 20270109100000: elimina la tabla de gastos de supervisores.
-- ATENCIÓN: borra los gastos importados. Exportarlos antes si se quieren conservar.
drop table if exists public.gastos_supervisores;

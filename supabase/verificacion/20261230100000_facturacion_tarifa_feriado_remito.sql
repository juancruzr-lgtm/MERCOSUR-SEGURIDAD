-- Verificación post-migración 20261230100000_facturacion_tarifa_feriado_remito. Sólo lectura; cada fila ok = true.
select 'check admite hora_feriado, hora_remito y extra_mensual' as control,
       pg_get_constraintdef(oid) like '%hora_feriado%' and pg_get_constraintdef(oid) like '%hora_remito%' and pg_get_constraintdef(oid) like '%extra_mensual%' as ok
from pg_constraint where conname = 'fact_tarifas_concepto_check' and conrelid = 'public.fact_tarifas'::regclass;
select 'un solo check de concepto' as control,
       count(*) = 1 as ok
from pg_constraint where conrelid = 'public.fact_tarifas'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%concepto%';

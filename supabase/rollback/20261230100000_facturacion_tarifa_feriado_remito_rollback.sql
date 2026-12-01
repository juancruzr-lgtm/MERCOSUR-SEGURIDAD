-- Rollback 20261230100000_facturacion_tarifa_feriado_remito: vuelve al check original.
-- Falla (a propósito) si ya hay tarifas hora_feriado, hora_remito o extra_mensual: cerrarlas con una tarifa posterior no alcanza,
-- hay que decidir qué hacer con ellas antes de volver atrás. Las tarifas no se borran.
alter table public.fact_tarifas drop constraint if exists fact_tarifas_concepto_check;
alter table public.fact_tarifas add constraint fact_tarifas_concepto_check
  check (concepto in ('hora', 'hora_diurna', 'hora_nocturna', 'abono'));

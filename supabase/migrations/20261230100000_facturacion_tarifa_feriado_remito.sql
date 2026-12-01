-- Tarifas: tres conceptos nuevos.
-- hora_feriado: precio de la hora trabajada en feriado nacional (p. ej. hora doble en las fiestas). La prefactura
--   separa las horas cuyo turno empieza en feriado nacional (lib/feriados) y las cobra a este precio.
-- hora_remito: precio de la hora que el cliente paga por remito, fuera de la factura. No entra en ninguna
--   prefactura: sólo sirve para calcular el remito del mes en Cobranzas (horas × precio − lo facturado).
-- extra_mensual: importe fijo por mes que se suma como renglón a la factura de horas (p. ej. monitoreo de alarmas).
-- Sólo amplía el check; no cambia datos.
alter table public.fact_tarifas drop constraint if exists fact_tarifas_concepto_check;
alter table public.fact_tarifas add constraint fact_tarifas_concepto_check
  check (concepto in ('hora', 'hora_diurna', 'hora_nocturna', 'abono', 'hora_feriado', 'hora_remito', 'extra_mensual'));

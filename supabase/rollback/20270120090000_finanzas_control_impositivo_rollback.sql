-- Rollback de 20270120090000 (control impositivo, IVA). BORRA los libros IVA, comprobantes,
-- declaraciones, conceptos y cancelaciones cargados: antes, exportar lo que se quiera conservar.
-- No toca fin_movimientos, fact_comprobantes ni fact_retenciones (sólo eran referenciados).
-- Los archivos originales cifrados del bucket quedan; se listan con
--   select archivo_path from fin_importaciones where tipo in ('libro_iva','ddjj','respaldo_fiscal');
-- y se borran a mano si corresponde.
begin;
drop view if exists public.fin_iva_comprobantes_repetidos;
drop view if exists public.fin_iva_libros_vigentes;
drop view if exists public.fin_impuesto_declaraciones_vigentes;

drop function if exists public.fin_impuesto_cancelacion_anular(uuid, text);
drop function if exists public.fin_impuesto_cancelacion_conciliar(uuid, uuid, uuid, text);
drop function if exists public.fin_impuesto_cancelacion_registrar(jsonb);
drop function if exists public.fin_impuesto_declaracion_guardar(uuid, jsonb, jsonb);
drop function if exists public.fin_iva_libro_guardar(uuid, jsonb, jsonb);

drop table if exists public.fin_impuesto_cancelaciones;
drop table if exists public.fin_impuesto_conceptos;
drop table if exists public.fin_impuesto_declaraciones;
drop table if exists public.fin_iva_comprobantes;
drop table if exists public.fin_iva_libros;
drop function if exists public.fin_impuesto_cancelacion_controlar();
drop function if exists public.fin_fiscal_inmutable();
drop function if exists public.fin_es_periodo(date);

-- Las importaciones de los tipos nuevos se quitan para poder volver los checks atrás.
delete from public.fin_importaciones where tipo in ('libro_iva', 'ddjj', 'respaldo_fiscal');
alter table public.fin_importaciones drop constraint if exists fin_importaciones_tipo_check;
alter table public.fin_importaciones add constraint fin_importaciones_tipo_check
  check (tipo in ('extracto', 'echeqs_recibidos', 'echeqs_emitidos', 'resumen_tarjeta'));
alter table public.fin_importaciones drop constraint if exists fin_importaciones_formato_check;
alter table public.fin_importaciones add constraint fin_importaciones_formato_check
  check (formato in ('pdf', 'csv'));
commit;

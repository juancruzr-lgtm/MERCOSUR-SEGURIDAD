-- Rollback de 20270120090000 (control impositivo, IVA). BORRA los libros IVA, comprobantes,
-- declaraciones, conceptos y cancelaciones cargados.
-- ANTES: correr 20270120090000_finanzas_control_impositivo_respaldo.sql. Si hay datos y no hay un
-- respaldo que coincida, este rollback se niega a correr. Para recuperarlos: volver a aplicar la
-- migración y correr 20270120090000_finanzas_control_impositivo_restaurar.sql.
-- No toca fin_movimientos, fact_comprobantes ni fact_retenciones (sólo eran referenciados).
-- Los archivos originales cifrados del bucket quedan; se listan con
--   select archivo_path from fin_importaciones where tipo in ('libro_iva','ddjj','respaldo_fiscal');
-- y se borran a mano si corresponde.
begin;
do $do$
declare r record; v_filas bigint; v_hay boolean := false;
begin
  if to_regclass('public.fin_iva_libros') is null then return; end if;
  v_hay := exists (select 1 from public.fin_iva_libros) or exists (select 1 from public.fin_impuesto_declaraciones)
        or exists (select 1 from public.fin_impuesto_cancelaciones) or exists (select 1 from public.fin_importaciones where tipo in ('libro_iva', 'ddjj', 'respaldo_fiscal'));
  if not v_hay then return; end if;
  if to_regclass('fin_respaldo.impositivo_control') is null then
    raise exception 'Hay datos tributarios cargados y no hay respaldo: corré primero 20270120090000_finanzas_control_impositivo_respaldo.sql';
  end if;
  for r in select * from fin_respaldo.impositivo_control loop
    if r.tabla = 'fin_importaciones' then
      select count(*) into v_filas from public.fin_importaciones where tipo in ('libro_iva', 'ddjj', 'respaldo_fiscal');
    else
      execute format('select count(*) from public.%I', r.tabla) into v_filas;
    end if;
    if v_filas <> r.filas then
      raise exception 'El respaldo de % está desactualizado (% filas respaldadas, % actuales): hacé un respaldo nuevo', r.tabla, r.filas, v_filas;
    end if;
  end loop;
end $do$;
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

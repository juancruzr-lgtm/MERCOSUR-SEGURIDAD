-- Respaldo de los datos tributarios de 20270120090000, OBLIGATORIO antes del rollback cuando hay datos.
-- Lo corre el dueño de la base (SQL directo), nunca la API. Copia las 5 tablas y las importaciones
-- fiscales al esquema privado fin_respaldo, sin permisos para anon, authenticated ni service_role.
-- Guarda un control (cantidad de filas y huella md5 de cada tabla) para verificar la restauración.
-- No pisa un respaldo anterior: si ya existe, falla. Para hacer otro, renombrá o borrá el anterior a mano.
-- Los archivos originales cifrados del bucket finanzas-privado no se tocan (el rollback tampoco los borra).
begin;
create schema if not exists fin_respaldo;
revoke all on schema fin_respaldo from public, anon, authenticated, service_role;
do $do$
begin
  if to_regclass('fin_respaldo.impositivo_control') is not null then
    raise exception 'Ya hay un respaldo impositivo en fin_respaldo: renombralo o borralo antes de hacer otro';
  end if;
end $do$;
create table fin_respaldo.impositivo_importaciones as select * from public.fin_importaciones where tipo in ('libro_iva', 'ddjj', 'respaldo_fiscal');
create table fin_respaldo.impositivo_libros         as select * from public.fin_iva_libros;
create table fin_respaldo.impositivo_comprobantes   as select * from public.fin_iva_comprobantes;
create table fin_respaldo.impositivo_declaraciones  as select * from public.fin_impuesto_declaraciones;
create table fin_respaldo.impositivo_conceptos      as select * from public.fin_impuesto_conceptos;
create table fin_respaldo.impositivo_cancelaciones  as select * from public.fin_impuesto_cancelaciones;
create table fin_respaldo.impositivo_control (tabla text primary key, filas bigint not null, huella text, respaldado_at timestamptz not null default now());
insert into fin_respaldo.impositivo_control (tabla, filas, huella)
  select 'fin_importaciones', count(*), md5(coalesce(string_agg(t::text, '|' order by t.id), '')) from fin_respaldo.impositivo_importaciones t
  union all select 'fin_iva_libros', count(*), md5(coalesce(string_agg(t::text, '|' order by t.id), '')) from fin_respaldo.impositivo_libros t
  union all select 'fin_iva_comprobantes', count(*), md5(coalesce(string_agg(t::text, '|' order by t.id), '')) from fin_respaldo.impositivo_comprobantes t
  union all select 'fin_impuesto_declaraciones', count(*), md5(coalesce(string_agg(t::text, '|' order by t.id), '')) from fin_respaldo.impositivo_declaraciones t
  union all select 'fin_impuesto_conceptos', count(*), md5(coalesce(string_agg(t::text, '|' order by t.id), '')) from fin_respaldo.impositivo_conceptos t
  union all select 'fin_impuesto_cancelaciones', count(*), md5(coalesce(string_agg(t::text, '|' order by t.id), '')) from fin_respaldo.impositivo_cancelaciones t;
do $do$
declare t text;
begin
  foreach t in array array['impositivo_importaciones', 'impositivo_libros', 'impositivo_comprobantes', 'impositivo_declaraciones',
                           'impositivo_conceptos', 'impositivo_cancelaciones', 'impositivo_control'] loop
    execute format('revoke all on fin_respaldo.%I from public, anon, authenticated, service_role', t);
  end loop;
end $do$;
commit;
-- Verificación: select * from fin_respaldo.impositivo_control order by tabla;

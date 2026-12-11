-- Restaura el respaldo de fin_respaldo después de volver a aplicar 20270120090000.
-- Lo corre el dueño de la base. Inserta en orden de dependencias. Las cancelaciones pasan otra vez
-- por sus controles; las que estaban anuladas se reinsertan tal cual. Al final compara cantidad de
-- filas y huella de cada tabla con el control del respaldo: si algo no coincide, deshace todo.
begin;
insert into public.fin_importaciones select * from fin_respaldo.impositivo_importaciones on conflict (id) do nothing;
insert into public.fin_iva_libros            select * from fin_respaldo.impositivo_libros;
insert into public.fin_iva_comprobantes      select * from fin_respaldo.impositivo_comprobantes;
insert into public.fin_impuesto_declaraciones select * from fin_respaldo.impositivo_declaraciones;
insert into public.fin_impuesto_conceptos    select * from fin_respaldo.impositivo_conceptos;
-- Primero las pendientes y después las conciliadas, por fecha de alta: así cada tope se controla
-- en el mismo orden en que se registró.
insert into public.fin_impuesto_cancelaciones select * from fin_respaldo.impositivo_cancelaciones order by (estado = 'conciliado'), created_at, id;
do $do$
declare r record; v_filas bigint; v_huella text;
begin
  for r in select * from fin_respaldo.impositivo_control loop
    if r.tabla = 'fin_importaciones' then
      select count(*), md5(coalesce(string_agg(t::text, '|' order by t.id), '')) into v_filas, v_huella from public.fin_importaciones t where tipo in ('libro_iva', 'ddjj', 'respaldo_fiscal');
    else
      execute format('select count(*), md5(coalesce(string_agg(t::text, ''|'' order by t.id), '''')) from public.%I t', r.tabla) into v_filas, v_huella;
    end if;
    if v_filas <> r.filas or v_huella <> r.huella then
      raise exception 'La restauración de % no coincide con el respaldo (% filas contra %)', r.tabla, v_filas, r.filas;
    end if;
  end loop;
end $do$;
commit;

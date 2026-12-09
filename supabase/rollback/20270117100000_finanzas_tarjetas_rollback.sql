-- Rollback de 20270117100000 (resúmenes de tarjeta). BORRA los resúmenes, consumos, titulares y
-- vínculos de pago importados: antes, exportar lo que se quiera conservar. No toca fin_movimientos.
-- fin_reclasificaciones es de sólo agregado: las filas de consumos se quitan con el trigger
-- deshabilitado dentro de la misma transacción.
begin;
drop function if exists public.fin_tarjeta_pago_vincular(uuid, uuid, text, text, boolean);
drop function if exists public.fin_tarjeta_titular_socio(text, uuid);
drop function if exists public.fin_tarjeta_aplicar_reglas(jsonb);
drop function if exists public.fin_tarjeta_clasificar(uuid[], text, text, text, uuid, text, jsonb);
drop function if exists public.fin_tarjeta_resumen_guardar(uuid, jsonb, jsonb);

alter table public.fin_reclasificaciones disable trigger fin_reclasificaciones_solo_agregar;
delete from public.fin_reclasificaciones where consumo_id is not null;
alter table public.fin_reclasificaciones enable trigger fin_reclasificaciones_solo_agregar;
alter table public.fin_reclasificaciones drop constraint if exists fin_reclasificaciones_un_objeto;
alter table public.fin_reclasificaciones drop column if exists consumo_id;
alter table public.fin_reclasificaciones alter column movimiento_id set not null;

drop table if exists public.fin_tarjeta_pagos;
drop table if exists public.fin_tarjeta_consumos;
drop table if exists public.fin_tarjeta_titulares;
drop table if exists public.fin_tarjeta_resumenes;
drop function if exists public.fin_tarjeta_consumo_registrar_cambio();

-- Reglas e importaciones de tarjeta: se desactivan/quedan como registro; los checks vuelven atrás
-- sólo si no queda ninguna fila que los viole.
update public.fin_reglas set activa = false where banco = 'tarjeta';
update public.fin_reglas set banco = 'todos' where banco = 'tarjeta';
alter table public.fin_reglas drop constraint if exists fin_reglas_banco_check;
alter table public.fin_reglas add constraint fin_reglas_banco_check check (banco in ('galicia', 'municipal', 'todos'));
delete from public.fin_importaciones where tipo = 'resumen_tarjeta';
alter table public.fin_importaciones drop constraint if exists fin_importaciones_tipo_check;
alter table public.fin_importaciones add constraint fin_importaciones_tipo_check check (tipo in ('extracto', 'echeqs_recibidos', 'echeqs_emitidos'));
commit;

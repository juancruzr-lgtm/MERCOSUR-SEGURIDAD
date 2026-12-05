-- Rollback de 20270115120000 (Finanzas F1). BORRA el espacio privado y sus datos:
-- antes, exportar lo que se quiera conservar. El bucket se vacía aparte desde Storage.
drop policy if exists fin_storage_titular on storage.objects;
drop function if exists public.fin_equilibrio_cliente(uuid, date);
drop view if exists public.fin_resumen_mes;
drop function if exists public.fin_parear(uuid, uuid, text);
drop function if exists public.fin_movimiento_confirmar(uuid, text, text, text, text, jsonb);
drop function if exists public.fin_movimientos_guardar(uuid, jsonb);
drop table if exists public.fin_cheques, public.fin_reclasificaciones, public.fin_parametros_mes, public.fin_historico cascade;
drop table if exists public.fin_movimientos, public.fin_reglas, public.fin_importaciones, public.fin_cuentas, public.fin_accesos cascade;
drop function if exists public.fin_movimientos_registrar_cambio();
drop function if exists public.fin_solo_agregar();
drop function if exists public.fin_registrar_acceso(text, text);
drop function if exists public.fin_titular_alta(uuid, text);
drop function if exists public.fin_exigir();
drop function if exists public.fin_puede_actual();
drop table if exists public.fin_titulares;

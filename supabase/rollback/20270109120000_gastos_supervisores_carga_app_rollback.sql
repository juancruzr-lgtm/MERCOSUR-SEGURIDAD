-- Rollback de 20270109120000: quita la carga desde la app.
-- Las columnas nuevas y el bucket quedan (borrarlos perdería gastos y fotos ya cargados); si no hay
-- gastos de origen 'app', se pueden quitar a mano con el bloque comentado de abajo.
drop policy if exists gastos_supervisores_select_administracion on public.gastos_supervisores;
drop policy if exists gastos_supervisores_select_propios on public.gastos_supervisores;
drop function if exists public.gasto_supervisor_ver_ticket(uuid);
drop function if exists public.gastos_supervisor_ticket_recibido(uuid[]);
drop function if exists public.gasto_supervisor_anular(uuid, text);
drop function if exists public.gasto_supervisor_registrar(uuid, date, numeric, text, numeric, text, text, text, numeric, numeric, integer);
drop function if exists public.gasto_supervisor_destino_ticket(uuid);
drop function if exists public.gasto_supervisor_puede_controlar();
drop function if exists public.gasto_supervisor_actor();

-- Sólo si no hay gastos cargados desde la app:
-- drop index if exists public.gastos_supervisores_client_id_uk;
-- alter table public.gastos_supervisores
--   drop column if exists client_id, drop column if exists comercio,
--   drop column if exists cargado_lat, drop column if exists cargado_lng, drop column if exists cargado_precision_m,
--   drop column if exists ticket_recibido_por, drop column if exists ticket_recibido_at;
-- delete from storage.buckets where id = 'gastos-tickets';

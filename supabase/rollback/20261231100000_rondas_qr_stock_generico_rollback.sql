-- ============================================================================
-- ROLLBACK · 20261231100000_rondas_qr_stock_generico
-- ============================================================================
--
-- Elimina la RPC de asignación y la tabla de stock. Los carteles YA asignados
-- siguen funcionando: su credencial vive en ronda_punto_qr y no se toca.
-- Se pierden los carteles libres del stock (habría que reimprimir un lote).

drop function if exists public.asignar_qr_stock_ronda_punto(uuid, text, boolean);
drop table if exists public.ronda_qr_stock;

-- ============================================================================
-- Niveles nuevos del canal WhatsApp para la configuración guiada:
--   wa_objetivo_sin_configurar   (plantilla objetivo_nuevo_sin_configurar)
--   wa_ronda_configurada_activa  (plantilla ronda_configurada_activa)
--
-- Problema (30/11/2026): los dos avisos estaban activos pero nunca salieron.
-- Cada intento de registrar el envío chocaba con el CHECK de `nivel`
-- ("escalamiento_envios_nivel_check"), la ruta lo tomaba como error y no
-- enviaba (por diseño: sin registro no hay envío). Caso real: ADUANA
-- (CULTURA), alta 20/11, sin protocolo ni ronda: 6 avisos bloqueados por
-- corrida.
--
-- Sólo se admiten los dos niveles nuevos. Nada más cambia: ni políticas, ni
-- datos, ni el resto del CHECK.
--
-- ROLLBACK: supabase/rollback/20261230100000_escalamiento_nivel_configuracion_guiada_rollback.sql
-- Idempotente: sí.
-- ============================================================================

begin;

alter table public.escalamiento_whatsapp_envios
  drop constraint if exists escalamiento_envios_nivel_check;

alter table public.escalamiento_whatsapp_envios
  add constraint escalamiento_envios_nivel_check check (nivel = any (array[
    'escalamiento_wa_15'::text,
    'escalamiento_wa_30'::text,
    'escalamiento_wa_ronda_no_iniciada'::text,
    'wa_ronda_pendiente_vigilador'::text,
    'escalamiento_wa_resuelto'::text,
    'wa_objetivo_sin_configurar'::text,
    'wa_ronda_configurada_activa'::text
  ]));

commit;

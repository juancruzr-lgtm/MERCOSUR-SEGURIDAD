-- Rollback de 20261230100000_escalamiento_nivel_configuracion_guiada.sql
-- Antes de correrlo: no puede quedar ninguna fila con los niveles nuevos
-- (borrarla perdería el registro de un envío real; mejor no revertir).
begin;

alter table public.escalamiento_whatsapp_envios
  drop constraint if exists escalamiento_envios_nivel_check;

alter table public.escalamiento_whatsapp_envios
  add constraint escalamiento_envios_nivel_check check (nivel = any (array[
    'escalamiento_wa_15'::text,
    'escalamiento_wa_30'::text,
    'escalamiento_wa_ronda_no_iniciada'::text,
    'wa_ronda_pendiente_vigilador'::text,
    'escalamiento_wa_resuelto'::text
  ]));

commit;

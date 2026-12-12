-- Rollback de 20270122090000. Falla a propósito si ya hay solicitudes
-- 'reactivar_vigilador' (no se borra auditoría): resolverlas antes a mano.
begin;
drop function if exists public.reactivar_vigilador(uuid, text);
alter table public.solicitudes_admin drop constraint if exists solicitudes_admin_tipo_check;
alter table public.solicitudes_admin add constraint solicitudes_admin_tipo_check
  check (tipo in ('crear_objetivo', 'baja_objetivo', 'crear_vigilador', 'baja_vigilador'));
commit;
notify pgrst, 'reload schema';

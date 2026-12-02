-- ============================================================================
-- ROLLBACK · 20270106100000_excepciones_asistencia_supervisores
-- ============================================================================
--
-- Vuelve a la lista de 20261121120000: sólo jefatura operativa, dirección
-- operativa, administración y gerencia. Las excepciones ya registradas no se
-- tocan.

begin;

create or replace function public.puede_autorizar_excepcion_asistencia(p_usuario_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_catalog as $$
  select exists (
    select 1 from public.usuarios u
    where u.id = p_usuario_id and u.estado = 'activo'
      and ( u.puesto_organizacional in ('jefe_supervisores', 'direccion_operativa', 'administracion', 'gerencia')
            or (u.puesto_organizacional is null and lower(u.rol) = 'admin') ))
$$;
revoke all on function public.puede_autorizar_excepcion_asistencia(uuid) from public, anon;
grant execute on function public.puede_autorizar_excepcion_asistencia(uuid) to authenticated, service_role;

commit;

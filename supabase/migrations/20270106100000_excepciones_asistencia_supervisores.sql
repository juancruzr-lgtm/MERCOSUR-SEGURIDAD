-- ============================================================================
-- 20270106100000 · Excepciones de asistencia: también las confirma el supervisor
-- ============================================================================
--
-- Decisión de Gerencia: el supervisor que confirma una asistencia sin respaldo
-- en la app (sin fichaje, fotos, rondas ni supervisión) no tiene que pedírsela
-- a otro. La app le pide una confirmación reforzada —si está seguro de que el
-- vigilador estuvo en el puesto y qué verificó— y queda registrado quién fue,
-- cuándo y el motivo. Esas confirmaciones salen en la hoja de ruta de su
-- guardia que recibe Gerencia.
--
-- Sólo se amplía la lista de quién puede autorizar. Lo demás no cambia:
-- autorizar_excepcion_asistencia sigue exigiendo que el objetivo esté en el
-- alcance de quien autoriza (alcanza_objetivo), motivo de 20 caracteres, turno
-- con obligación y vigilador asignado; la excepción sirve una vez y vence a las
-- 48 h.

begin;

create or replace function public.puede_autorizar_excepcion_asistencia(p_usuario_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_catalog as $$
  select exists (
    select 1 from public.usuarios u
    where u.id = p_usuario_id and u.estado = 'activo'
      and ( u.puesto_organizacional in ('supervisor', 'jefe_supervisores', 'direccion_operativa', 'administracion', 'gerencia')
            or (u.puesto_organizacional is null and lower(u.rol) in ('admin', 'supervisor')) ))
$$;
revoke all on function public.puede_autorizar_excepcion_asistencia(uuid) from public, anon;
grant execute on function public.puede_autorizar_excepcion_asistencia(uuid) to authenticated, service_role;

-- Verificación: un supervisor activo puede; un vigilador no.
do $$
begin
  if exists (select 1 from public.usuarios where estado = 'activo' and lower(rol) = 'supervisor'
             and not public.puede_autorizar_excepcion_asistencia(id)) then
    raise exception 'Verificación: hay supervisores activos que no pueden autorizar';
  end if;
  if exists (select 1 from public.usuarios where estado = 'activo' and lower(rol) = 'guardia'
             and coalesce(puesto_organizacional, '') not in ('supervisor', 'jefe_supervisores', 'direccion_operativa', 'administracion', 'gerencia')
             and public.puede_autorizar_excepcion_asistencia(id)) then
    raise exception 'Verificación: un vigilador quedó con permiso de autorizar';
  end if;
end $$;

commit;

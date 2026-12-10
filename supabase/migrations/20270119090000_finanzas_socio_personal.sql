-- Mis finanzas — integrantes de cada grupo familiar que cobran sueldo en la empresa.
-- Sólo vincula un usuario con su grupo (fin_socios) para mostrar, a título informativo, el sueldo
-- percibido por cada grupo en el informe familiar. No cambia el tratamiento del sueldo: sigue siendo
-- costo de la empresa. Acceso exclusivo del titular (mismas políticas que fin_socios).
create table if not exists public.fin_socio_personal (
  usuario_id   uuid primary key references public.usuarios(id) on delete cascade,
  socio_id     uuid not null references public.fin_socios(id),
  asignado_por uuid default auth.uid(),
  asignado_at  timestamptz not null default now()
);

alter table public.fin_socio_personal enable row level security;
alter table public.fin_socio_personal force row level security;
revoke all on public.fin_socio_personal from public, anon, authenticated, service_role;
drop policy if exists fin_socio_personal_titular on public.fin_socio_personal;
drop policy if exists fin_socio_personal_bloqueo on public.fin_socio_personal;
create policy fin_socio_personal_titular on public.fin_socio_personal for all to authenticated
  using (public.fin_puede_actual()) with check (public.fin_puede_actual());
create policy fin_socio_personal_bloqueo on public.fin_socio_personal as restrictive for all to authenticated
  using (public.acceso_habilitado_actual()) with check (public.acceso_habilitado_actual());
grant select, insert, update, delete on public.fin_socio_personal to authenticated;

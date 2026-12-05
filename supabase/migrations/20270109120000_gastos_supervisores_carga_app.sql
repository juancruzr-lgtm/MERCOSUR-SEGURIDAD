-- Gastos de supervisores: carga desde la app (Cierre) con foto del ticket.
--
-- El supervisor carga cada gasto cuando quiere durante el día (no hace falta que sea en el momento del gasto):
-- saca la foto del ticket, la IA propone monto/fecha/tipo, él confirma. Queda registrado cuándo se cargó
-- (created_at) y, si el celular la dio, la ubicación GPS de la carga. El ticket físico queda "pendiente"
-- hasta que Gerencia/Administración lo marca recibido.
--
-- Reglas: identidad desde auth.uid(); carga idempotente por client_id; la foto vive en un bucket privado
-- sin políticas de Storage (sólo el servidor sube y firma lo que la base autorizó); las anulaciones
-- conservan la fila con motivo, quién y cuándo. No toca turnos, liquidación, rondas, alertas ni evaluación.

alter table public.gastos_supervisores
  add column if not exists client_id uuid,
  add column if not exists comercio text,
  add column if not exists cargado_lat numeric(9,6) check (cargado_lat is null or cargado_lat between -90 and 90),
  add column if not exists cargado_lng numeric(9,6) check (cargado_lng is null or cargado_lng between -180 and 180),
  add column if not exists cargado_precision_m integer check (cargado_precision_m is null or cargado_precision_m >= 0),
  add column if not exists ticket_recibido_por uuid references public.usuarios(id),
  add column if not exists ticket_recibido_at timestamptz;

create unique index if not exists gastos_supervisores_client_id_uk
  on public.gastos_supervisores (client_id) where client_id is not null;

-- ── Bucket privado de tickets ───────────────────────────────────────────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('gastos-tickets', 'gastos-tickets', false, 6291456, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- ── Lectura: además de Gerencia, cada supervisor ve sus propios gastos ──────
drop policy if exists gastos_supervisores_select_propios on public.gastos_supervisores;
create policy gastos_supervisores_select_propios on public.gastos_supervisores
  for select to authenticated
  using (supervisor_id in (select u.id from public.usuarios u where u.auth_user_id = auth.uid() and u.estado = 'activo'));

-- Usuario que llama (activo, sin acceso bloqueado) o null.
create or replace function public.gasto_supervisor_actor()
returns uuid language sql stable security definer set search_path = public, pg_catalog as $fn$
  select u.id from public.usuarios u
   where u.auth_user_id = auth.uid() and u.estado = 'activo' and not coalesce(u.acceso_bloqueado, false)
   limit 1
$fn$;
revoke all on function public.gasto_supervisor_actor() from public, anon;
grant execute on function public.gasto_supervisor_actor() to authenticated;

-- Quién controla gastos de otros: Gerencia, admin pleno o puesto Administración.
create or replace function public.gasto_supervisor_puede_controlar()
returns boolean language sql stable security definer set search_path = public, pg_catalog as $fn$
  select public.es_gerencia_actual() or public.tiene_acceso_admin_pleno_actual()
      or exists (select 1 from public.usuarios u where u.auth_user_id = auth.uid() and u.estado = 'activo'
                  and u.puesto_organizacional = 'administracion')
$fn$;
revoke all on function public.gasto_supervisor_puede_controlar() from public, anon;
grant execute on function public.gasto_supervisor_puede_controlar() to authenticated;

-- ── Destino de la foto del ticket (lo pide el servidor antes de subir) ──────
create or replace function public.gasto_supervisor_destino_ticket(p_client_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public, pg_catalog as $fn$
declare v_actor uuid := public.gasto_supervisor_actor(); v_otro uuid;
begin
  if v_actor is null or not public.es_operador_actual() then
    raise exception 'Sólo supervisores pueden cargar gastos' using errcode = '42501';
  end if;
  if p_client_id is null then raise exception 'Falta el identificador del gasto'; end if;
  select supervisor_id into v_otro from public.gastos_supervisores where client_id = p_client_id;
  if v_otro is not null and v_otro <> v_actor then
    raise exception 'Identificador de gasto en uso' using errcode = '42501';
  end if;
  return jsonb_build_object('bucket', 'gastos-tickets', 'storage_path', v_actor::text || '/' || p_client_id::text || '.jpg');
end $fn$;
revoke all on function public.gasto_supervisor_destino_ticket(uuid) from public, anon;
grant execute on function public.gasto_supervisor_destino_ticket(uuid) to authenticated;

-- ── Registrar un gasto (idempotente por client_id) ──────────────────────────
create or replace function public.gasto_supervisor_registrar(
  p_client_id uuid, p_fecha date, p_monto numeric, p_categoria text,
  p_litros numeric default null, p_comercio text default null, p_descripcion text default null,
  p_comprobante_path text default null,
  p_lat numeric default null, p_lng numeric default null, p_precision_m integer default null)
returns jsonb language plpgsql security definer set search_path = public, pg_catalog as $fn$
declare
  v_actor uuid := public.gasto_supervisor_actor();
  v_hoy date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
  v_path text;
  v_existente public.gastos_supervisores;
  v_id uuid;
begin
  if v_actor is null or not public.es_operador_actual() then
    raise exception 'Sólo supervisores pueden cargar gastos' using errcode = '42501';
  end if;
  if p_client_id is null then raise exception 'Falta el identificador del gasto'; end if;

  -- Reintento del mismo envío: devuelve lo ya cargado.
  perform pg_advisory_xact_lock(hashtextextended('gasto_supervisor:' || p_client_id::text, 0));
  select * into v_existente from public.gastos_supervisores where client_id = p_client_id;
  if v_existente.id is not null then
    if v_existente.supervisor_id <> v_actor then raise exception 'Identificador de gasto en uso' using errcode = '42501'; end if;
    return jsonb_build_object('id', v_existente.id, 'repetido', true);
  end if;

  if p_fecha is null or p_fecha > v_hoy then raise exception 'La fecha del gasto no puede ser futura'; end if;
  if p_fecha < v_hoy - 35 then raise exception 'Sólo se pueden cargar gastos de los últimos 35 días'; end if;
  if p_monto is null or p_monto <= 0 or p_monto > 2000000 then raise exception 'Monto inválido'; end if;
  if p_categoria is null or p_categoria not in ('combustible','peaje','estacionamiento','lavado','reparacion','otro') then
    raise exception 'Tipo de gasto inválido';
  end if;
  if p_litros is not null and (p_litros <= 0 or p_litros > 500) then raise exception 'Litros inválidos'; end if;
  if (p_lat is null) <> (p_lng is null) then raise exception 'Ubicación incompleta'; end if;

  -- La foto, si viene, tiene que ser la que el servidor subió para este gasto y este supervisor.
  v_path := v_actor::text || '/' || p_client_id::text || '.jpg';
  if p_comprobante_path is not null then
    if p_comprobante_path <> v_path then raise exception 'Foto del ticket inválida' using errcode = '42501'; end if;
    if not exists (select 1 from storage.objects o where o.bucket_id = 'gastos-tickets' and o.name = v_path) then
      raise exception 'La foto del ticket no se subió';
    end if;
  end if;

  insert into public.gastos_supervisores (
    supervisor_id, fecha, monto, categoria, litros, comercio, descripcion, origen, client_id,
    comprobante_path, ticket_fisico, cargado_lat, cargado_lng, cargado_precision_m, created_by)
  values (
    v_actor, p_fecha, round(p_monto, 2), p_categoria, p_litros,
    nullif(left(trim(coalesce(p_comercio, '')), 120), ''), nullif(left(trim(coalesce(p_descripcion, '')), 300), ''),
    'app', p_client_id, p_comprobante_path, 'pendiente',
    p_lat, p_lng, case when p_lat is null then null else p_precision_m end, v_actor)
  returning id into v_id;
  return jsonb_build_object('id', v_id, 'repetido', false);
end $fn$;
revoke all on function public.gasto_supervisor_registrar(uuid, date, numeric, text, numeric, text, text, text, numeric, numeric, integer) from public, anon;
grant execute on function public.gasto_supervisor_registrar(uuid, date, numeric, text, numeric, text, text, text, numeric, numeric, integer) to authenticated;

-- ── Anular (conserva la fila) ───────────────────────────────────────────────
-- El supervisor anula los suyos mientras el ticket no fue recibido; Gerencia/Administración, cualquiera.
create or replace function public.gasto_supervisor_anular(p_id uuid, p_motivo text)
returns jsonb language plpgsql security definer set search_path = public, pg_catalog as $fn$
declare v_actor uuid := public.gasto_supervisor_actor(); g public.gastos_supervisores;
begin
  if v_actor is null then raise exception 'Sesión requerida' using errcode = '42501'; end if;
  if p_motivo is null or length(trim(p_motivo)) < 5 then raise exception 'Indicá el motivo (mínimo 5 caracteres)'; end if;
  select * into g from public.gastos_supervisores where id = p_id for update;
  if g.id is null then raise exception 'Gasto inexistente'; end if;
  if g.estado = 'anulado' then return jsonb_build_object('id', g.id, 'repetido', true); end if;
  if not public.gasto_supervisor_puede_controlar() then
    if g.supervisor_id <> v_actor then raise exception 'No podés anular gastos de otro supervisor' using errcode = '42501'; end if;
    if g.ticket_fisico = 'recibido' then raise exception 'El ticket ya fue recibido: pedí a Administración que lo anule' using errcode = '42501'; end if;
  end if;
  update public.gastos_supervisores
     set estado = 'anulado', anulado_motivo = left(trim(p_motivo), 300), anulado_por = v_actor, anulado_at = now()
   where id = p_id;
  return jsonb_build_object('id', g.id, 'repetido', false);
end $fn$;
revoke all on function public.gasto_supervisor_anular(uuid, text) from public, anon;
grant execute on function public.gasto_supervisor_anular(uuid, text) to authenticated;

-- ── Ticket físico recibido (Gerencia / Administración) ──────────────────────
create or replace function public.gastos_supervisor_ticket_recibido(p_ids uuid[])
returns integer language plpgsql security definer set search_path = public, pg_catalog as $fn$
declare v_actor uuid := public.gasto_supervisor_actor(); v_n integer;
begin
  if v_actor is null or not public.gasto_supervisor_puede_controlar() then
    raise exception 'Sólo Gerencia o Administración marcan tickets recibidos' using errcode = '42501';
  end if;
  update public.gastos_supervisores
     set ticket_fisico = 'recibido', ticket_recibido_por = v_actor, ticket_recibido_at = now()
   where id = any(coalesce(p_ids, '{}')) and ticket_fisico = 'pendiente' and estado = 'registrado';
  get diagnostics v_n = row_count;
  return v_n;
end $fn$;
revoke all on function public.gastos_supervisor_ticket_recibido(uuid[]) from public, anon;
grant execute on function public.gastos_supervisor_ticket_recibido(uuid[]) to authenticated;

-- ── Ver la foto del ticket (el servidor firma lo que la base autoriza) ──────
create or replace function public.gasto_supervisor_ver_ticket(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public, pg_catalog as $fn$
declare v_actor uuid := public.gasto_supervisor_actor(); g public.gastos_supervisores;
begin
  if v_actor is null then raise exception 'Sesión requerida' using errcode = '42501'; end if;
  select * into g from public.gastos_supervisores where id = p_id;
  if g.id is null or g.comprobante_path is null then return null; end if;
  if g.supervisor_id <> v_actor and not public.gasto_supervisor_puede_controlar() then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  return jsonb_build_object('bucket', 'gastos-tickets', 'storage_path', g.comprobante_path);
end $fn$;
revoke all on function public.gasto_supervisor_ver_ticket(uuid) from public, anon;
grant execute on function public.gasto_supervisor_ver_ticket(uuid) to authenticated;

-- Gerencia lee la tabla por la política existente; Administración controla tickets por RPC y además
-- necesita leerlos para la lista de pendientes.
drop policy if exists gastos_supervisores_select_administracion on public.gastos_supervisores;
create policy gastos_supervisores_select_administracion on public.gastos_supervisores
  for select to authenticated
  using (public.gasto_supervisor_puede_controlar());

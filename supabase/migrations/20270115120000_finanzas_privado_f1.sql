-- ═══════════════════════════════════════════════════════════════════════════
-- FINANZAS — espacio privado del titular (F1). NO APLICAR sin autorización.
--
-- Regla: lo ve UNA persona (el titular). No depende de rol, puesto, capacidades,
-- delegación de Gerencia ni admin pleno. Las demás secciones no cambian.
--
-- · fin_titulares: el titular se fija por su auth_user_id en esta tabla (sin
--   políticas: nadie la lee ni la escribe por la API). Quien edita `usuarios`
--   no puede pasarse el acceso cambiando puesto, rol o auth_user_id.
-- · fin_puede_actual(): exige auth.uid() explícito. acceso_habilitado_actual()
--   devuelve TRUE sin usuario (not exists …), así que sola no falla cerrado.
-- · Textos sensibles (descripción, contraparte, CUIT, número de cuenta, condición
--   de las reglas) llegan CIFRADOS desde el servidor (AES-256-GCM, clave fuera de
--   la base). La base guarda sólo el texto cifrado y un HMAC para igualdades.
--   Importes, fechas y categorías quedan en claro (hay que sumarlos): ver límites
--   en docs/finanzas/PRIVACIDAD.md.
-- · Ningún dato real va en esta migración. El titular se da de alta aparte
--   (fin_titular_alta, sólo superusuario/SQL del dueño).
-- ═══════════════════════════════════════════════════════════════════════════

-- 1) Titulares y control de acceso ------------------------------------------------
create table if not exists public.fin_titulares (
  auth_user_id uuid primary key references auth.users(id) on delete cascade,
  usuario_id   uuid not null references public.usuarios(id),
  activo       boolean not null default true,
  alta_at      timestamptz not null default now(),
  baja_at      timestamptz,
  nota         text
);
alter table public.fin_titulares enable row level security;
alter table public.fin_titulares force row level security;
revoke all on public.fin_titulares from public, anon, authenticated, service_role;

create or replace function public.fin_puede_actual()
returns boolean language sql stable security definer set search_path = public, pg_catalog as $fn$
  select auth.uid() is not null
     and exists (select 1 from public.fin_titulares t where t.auth_user_id = auth.uid() and t.activo)
     and exists (select 1 from public.usuarios u where u.auth_user_id = auth.uid() and u.estado = 'activo' and not u.acceso_bloqueado)
$fn$;
revoke all on function public.fin_puede_actual() from public, anon;
grant execute on function public.fin_puede_actual() to authenticated;

-- Corta con «no encontrado» (P0002): no revela que el espacio existe.
create or replace function public.fin_exigir()
returns void language plpgsql stable security definer set search_path = public, pg_catalog as $fn$
begin
  if not public.fin_puede_actual() then raise exception 'no encontrado' using errcode = 'P0002'; end if;
end $fn$;
revoke all on function public.fin_exigir() from public, anon;
grant execute on function public.fin_exigir() to authenticated;

-- Alta/baja del titular: sólo el dueño de la base (SQL directo). Nunca por la API.
create or replace function public.fin_titular_alta(p_usuario_id uuid, p_nota text default null)
returns void language plpgsql security definer set search_path = public, pg_catalog as $fn$
declare v_auth uuid;
begin
  select auth_user_id into v_auth from public.usuarios where id = p_usuario_id and estado = 'activo';
  if v_auth is null then raise exception 'Usuario inexistente, inactivo o sin cuenta de acceso'; end if;
  insert into public.fin_titulares (auth_user_id, usuario_id, nota) values (v_auth, p_usuario_id, p_nota)
    on conflict (auth_user_id) do update set activo = true, baja_at = null, nota = excluded.nota;
end $fn$;
revoke all on function public.fin_titular_alta(uuid, text) from public, anon, authenticated, service_role;

-- 2) Auditoría de accesos (append-only) -------------------------------------------
create table if not exists public.fin_accesos (
  id        bigint generated always as identity primary key,
  at        timestamptz not null default now(),
  auth_uid  uuid,
  permitido boolean not null,
  accion    text not null check (accion ~ '^[a-z_]{2,40}$'),
  objeto    text check (objeto is null or length(objeto) <= 80)
);
create index if not exists fin_accesos_at_idx on public.fin_accesos (at desc);

-- Cualquiera autenticado puede DEJAR constancia (también los intentos denegados);
-- sólo el titular la lee. El detalle es un código de acción, nunca datos.
create or replace function public.fin_registrar_acceso(p_accion text, p_objeto text default null)
returns boolean language plpgsql volatile security definer set search_path = public, pg_catalog as $fn$
declare v_ok boolean := public.fin_puede_actual();
begin
  insert into public.fin_accesos (auth_uid, permitido, accion, objeto)
  values (auth.uid(), v_ok, coalesce(nullif(p_accion, ''), 'acceso'), left(p_objeto, 80));
  return v_ok;
end $fn$;
revoke all on function public.fin_registrar_acceso(text, text) from public, anon;
grant execute on function public.fin_registrar_acceso(text, text) to authenticated;

-- 3) Tablas del espacio -----------------------------------------------------------
create table if not exists public.fin_cuentas (
  id              uuid primary key default gen_random_uuid(),
  banco           text not null check (banco in ('galicia', 'municipal', 'otro')),
  alias           text not null,
  moneda          text not null default 'ARS' check (moneda in ('ARS', 'USD')),
  tipo            text not null default 'corriente' check (tipo in ('corriente', 'caja_ahorro', 'inversion')),
  numero_cifrado  text,
  numero_hmac     text,
  activa          boolean not null default true,
  created_at      timestamptz not null default now(),
  unique (banco, alias)
);

create table if not exists public.fin_importaciones (
  id                uuid primary key default gen_random_uuid(),
  cuenta_id         uuid references public.fin_cuentas(id),
  tipo              text not null check (tipo in ('extracto', 'echeqs_recibidos', 'echeqs_emitidos')),
  formato           text not null check (formato in ('pdf', 'csv')),
  sha256            text not null,
  nombre_cifrado    text,
  desde             date,
  hasta             date,
  leidos            int not null default 0,
  nuevos            int not null default 0,
  ya_cargados       int not null default 0,
  conflictos        int not null default 0,
  dias_distintos    int not null default 0,
  cortes_saldo      int not null default 0,
  controles         jsonb not null default '{}'::jsonb,
  archivo_path      text,
  creado_por        uuid default auth.uid(),
  created_at        timestamptz not null default now(),
  unique (tipo, sha256)
);

create table if not exists public.fin_reglas (
  id                 uuid primary key default gen_random_uuid(),
  prioridad          int not null,
  banco              text not null check (banco in ('galicia', 'municipal', 'todos')),
  tipo               text not null check (tipo in ('texto', 'cuit', 'codigo', 'comercio', 'nombre')),
  condicion_cifrada  text not null,
  condicion_hmac     text,
  signo              text check (signo in ('+', '-')),
  categoria          text not null,
  detalle            text,
  tratamiento        text not null check (tratamiento in ('operativo', 'deuda_vieja', 'reverso', 'inversion', 'traspaso_propio', 'socio', 'personal', 'bandeja')),
  a_bandeja          boolean not null default false,
  motivo_bandeja     text,
  activa             boolean not null default true,
  origen             text not null default 'f0' check (origen in ('f0', 'confirmada', 'manual')),
  desde_movimiento   uuid,
  creado_por         uuid default auth.uid(),
  created_at         timestamptz not null default now()
);
create index if not exists fin_reglas_orden_idx on public.fin_reglas (activa, prioridad);

create table if not exists public.fin_movimientos (
  id                   uuid primary key default gen_random_uuid(),
  cuenta_id            uuid not null references public.fin_cuentas(id),
  fecha                date not null,
  importe_c            bigint not null check (importe_c <> 0),
  n                    smallint not null check (n >= 1),
  saldo_c              bigint,
  codigo               text,
  comprobante          text,
  descripcion_cifrada  text not null,
  contraparte_cifrada  text,
  cuit_hmac            text,
  categoria            text,
  detalle              text,
  tratamiento          text check (tratamiento in ('operativo', 'deuda_vieja', 'reverso', 'inversion', 'traspaso_propio', 'socio', 'personal', 'bandeja')),
  estado               text not null default 'bandeja' check (estado in ('clasificado', 'bandeja')),
  origen               text check (origen in ('regla', 'pareo', 'cruce_echeq', 'manual', 'deducida', 'historico')),
  regla_id             uuid references public.fin_reglas(id),
  otras_reglas         uuid[] not null default '{}',
  motivo_bandeja       text,
  sugerencia           text,
  par_id               uuid references public.fin_movimientos(id),
  naturaleza           text not null default 'real' check (naturaleza in ('real', 'estimado')),
  motivo_cambio        text,
  importacion_id       uuid references public.fin_importaciones(id),
  clasificado_por      uuid,
  clasificado_at       timestamptz,
  created_at           timestamptz not null default now(),
  unique (cuenta_id, fecha, importe_c, n),
  check ((estado = 'bandeja') = (tratamiento is null or tratamiento = 'bandeja'))
);
create index if not exists fin_movimientos_fecha_idx on public.fin_movimientos (cuenta_id, fecha);
create index if not exists fin_movimientos_bandeja_idx on public.fin_movimientos (estado) where estado = 'bandeja';

create table if not exists public.fin_reclasificaciones (
  id                bigint generated always as identity primary key,
  movimiento_id     uuid not null references public.fin_movimientos(id),
  at                timestamptz not null default now(),
  autor             uuid,
  antes             jsonb not null,
  despues           jsonb not null,
  motivo            text,
  regla_creada      uuid references public.fin_reglas(id)
);

create table if not exists public.fin_cheques (
  id                  uuid primary key default gen_random_uuid(),
  sentido             text not null check (sentido in ('recibido', 'emitido')),
  numero              text not null,
  fecha_pago          date,
  importe_c           bigint not null check (importe_c > 0),
  contraparte_cifrada text,
  cuit_hmac           text,
  estado              text,
  importacion_id      uuid references public.fin_importaciones(id),
  movimiento_id       uuid references public.fin_movimientos(id),
  created_at          timestamptz not null default now(),
  unique (sentido, numero)
);

-- Parámetros mensuales cargados a mano por el titular (F.931, aguinaldo, FIMA, MEP…).
create table if not exists public.fin_parametros_mes (
  mes          date not null check (extract(day from mes) = 1),
  clave        text not null check (clave ~ '^[a-z0-9_]{2,40}$'),
  valor        numeric not null,
  naturaleza   text not null check (naturaleza in ('real', 'estimado', 'provisionado', 'proyectado')),
  origen       text,
  nota         text,
  cargado_por  uuid default auth.uid(),
  updated_at   timestamptz not null default now(),
  primary key (mes, clave)
);

-- Histórico recuperado de los análisis manuales (meses sin extractos importados todavía):
-- totales por banco y categoría, y componentes del resultado. Cuando se importan los
-- movimientos del mes, manda lo importado y esto queda como referencia.
create table if not exists public.fin_historico (
  id          uuid primary key default gen_random_uuid(),
  mes         date not null check (extract(day from mes) = 1),
  ambito      text not null check (ambito in ('flujo', 'resultado', 'respaldo')),
  banco       text check (banco in ('galicia', 'municipal', 'consolidado')),
  concepto    text not null,
  valor_c     bigint not null,
  naturaleza  text not null check (naturaleza in ('real', 'estimado', 'provisionado', 'proyectado')),
  fuente      text not null,
  created_at  timestamptz not null default now(),
  unique (mes, ambito, banco, concepto)
);

-- 4) Append-only y registro automático de reclasificaciones -------------------------
create or replace function public.fin_solo_agregar()
returns trigger language plpgsql set search_path = public, pg_catalog as $fn$
begin
  raise exception 'Registro de sólo agregado: no se modifica ni se borra' using errcode = '42501';
end $fn$;

revoke all on function public.fin_solo_agregar() from public, anon, authenticated;

drop trigger if exists fin_accesos_solo_agregar on public.fin_accesos;
create trigger fin_accesos_solo_agregar before update or delete on public.fin_accesos
  for each row execute function public.fin_solo_agregar();
drop trigger if exists fin_reclasificaciones_solo_agregar on public.fin_reclasificaciones;
create trigger fin_reclasificaciones_solo_agregar before update or delete on public.fin_reclasificaciones
  for each row execute function public.fin_solo_agregar();

create or replace function public.fin_movimientos_registrar_cambio()
returns trigger language plpgsql security definer set search_path = public, pg_catalog as $fn$
begin
  if (old.categoria, old.detalle, old.tratamiento, old.estado) is distinct from (new.categoria, new.detalle, new.tratamiento, new.estado) then
    if old.estado = 'clasificado' and coalesce(trim(new.motivo_cambio), '') = '' and new.origen = 'manual' then
      raise exception 'Indicá el motivo del cambio de clasificación';
    end if;
    new.clasificado_por := auth.uid();
    new.clasificado_at := now();
    insert into public.fin_reclasificaciones (movimiento_id, autor, antes, despues, motivo, regla_creada)
    values (old.id, auth.uid(),
      jsonb_build_object('categoria', old.categoria, 'detalle', old.detalle, 'tratamiento', old.tratamiento, 'estado', old.estado, 'origen', old.origen),
      jsonb_build_object('categoria', new.categoria, 'detalle', new.detalle, 'tratamiento', new.tratamiento, 'estado', new.estado, 'origen', new.origen),
      new.motivo_cambio,
      case when new.origen = 'manual' and new.regla_id is distinct from old.regla_id then new.regla_id end);
  end if;
  -- Identidad y origen del movimiento no se tocan después de importado.
  if (old.cuenta_id, old.fecha, old.importe_c, old.n, old.descripcion_cifrada) is distinct from (new.cuenta_id, new.fecha, new.importe_c, new.n, new.descripcion_cifrada) then
    raise exception 'La identidad de un movimiento importado no se modifica';
  end if;
  return new;
end $fn$;
revoke all on function public.fin_movimientos_registrar_cambio() from public, anon, authenticated;
drop trigger if exists fin_movimientos_cambio on public.fin_movimientos;
create trigger fin_movimientos_cambio before update on public.fin_movimientos
  for each row execute function public.fin_movimientos_registrar_cambio();

-- 5) Permisos: revocar los DEFAULT PRIVILEGES y conceder lo mínimo ----------------
do $do$
declare t text;
begin
  foreach t in array array['fin_accesos', 'fin_cuentas', 'fin_importaciones', 'fin_reglas', 'fin_movimientos',
                           'fin_reclasificaciones', 'fin_cheques', 'fin_parametros_mes', 'fin_historico'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated, service_role', t);
    execute format('drop policy if exists %I on public.%I', t || '_titular', t);
    execute format('drop policy if exists %I on public.%I', t || '_bloqueo', t);
    -- Restrictiva de baja laboral (el bucle de 20261110120000 sólo cubrió las tablas que existían).
    execute format('create policy %I on public.%I as restrictive for all to authenticated using (public.acceso_habilitado_actual()) with check (public.acceso_habilitado_actual())', t || '_bloqueo', t);
  end loop;
end $do$;

-- Lectura: titular. Escritura: titular, sólo donde corresponde.
create policy fin_accesos_titular on public.fin_accesos for select to authenticated using (public.fin_puede_actual());
grant select on public.fin_accesos to authenticated;

create policy fin_cuentas_titular on public.fin_cuentas for all to authenticated using (public.fin_puede_actual()) with check (public.fin_puede_actual());
grant select, insert, update on public.fin_cuentas to authenticated;

create policy fin_importaciones_titular on public.fin_importaciones for all to authenticated using (public.fin_puede_actual()) with check (public.fin_puede_actual());
grant select, insert, update on public.fin_importaciones to authenticated;

create policy fin_reglas_titular on public.fin_reglas for all to authenticated using (public.fin_puede_actual()) with check (public.fin_puede_actual());
grant select, insert, update on public.fin_reglas to authenticated;

create policy fin_movimientos_titular on public.fin_movimientos for all to authenticated using (public.fin_puede_actual()) with check (public.fin_puede_actual());
grant select, insert, update on public.fin_movimientos to authenticated;

create policy fin_reclasificaciones_titular on public.fin_reclasificaciones for select to authenticated using (public.fin_puede_actual());
grant select on public.fin_reclasificaciones to authenticated;

create policy fin_cheques_titular on public.fin_cheques for all to authenticated using (public.fin_puede_actual()) with check (public.fin_puede_actual());
grant select, insert, update on public.fin_cheques to authenticated;

create policy fin_parametros_mes_titular on public.fin_parametros_mes for all to authenticated using (public.fin_puede_actual()) with check (public.fin_puede_actual());
grant select, insert, update on public.fin_parametros_mes to authenticated;

create policy fin_historico_titular on public.fin_historico for all to authenticated using (public.fin_puede_actual()) with check (public.fin_puede_actual());
grant select, insert, update on public.fin_historico to authenticated;

-- 6) RPC (el control es la primera línea) ------------------------------------------
-- Guarda un lote ya leído, deduplicado y cifrado por el servidor. Idempotente:
-- la identidad (cuenta, fecha, importe, n) no se duplica; si el saldo difiere de lo
-- ya cargado, se informa el conflicto y NO se pisa.
create or replace function public.fin_movimientos_guardar(p_importacion_id uuid, p_filas jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_catalog as $fn$
declare f jsonb; v_id uuid; v_nuevos int := 0; v_ya int := 0; v_conf jsonb := '[]'::jsonb; v_cuenta uuid; v_prev bigint;
begin
  perform public.fin_exigir();
  select cuenta_id into v_cuenta from public.fin_importaciones where id = p_importacion_id;
  if v_cuenta is null then raise exception 'Importación inexistente'; end if;
  for f in select * from jsonb_array_elements(p_filas) loop
    insert into public.fin_movimientos (cuenta_id, fecha, importe_c, n, saldo_c, codigo, comprobante, descripcion_cifrada, contraparte_cifrada, cuit_hmac,
      categoria, detalle, tratamiento, estado, origen, regla_id, otras_reglas, motivo_bandeja, sugerencia, importacion_id)
    values (v_cuenta, (f->>'fecha')::date, (f->>'importe_c')::bigint, (f->>'n')::smallint, nullif(f->>'saldo_c', '')::bigint, f->>'codigo', f->>'comprobante',
      f->>'descripcion_cifrada', f->>'contraparte_cifrada', f->>'cuit_hmac',
      f->>'categoria', f->>'detalle', f->>'tratamiento', coalesce(f->>'estado', 'bandeja'), f->>'origen', nullif(f->>'regla_id', '')::uuid,
      coalesce((select array_agg(x::uuid) from jsonb_array_elements_text(f->'otras_reglas') x), '{}'), f->>'motivo_bandeja', f->>'sugerencia', p_importacion_id)
    on conflict (cuenta_id, fecha, importe_c, n) do nothing
    returning id into v_id;
    if v_id is null then
      v_ya := v_ya + 1;
      select saldo_c into v_prev from public.fin_movimientos where cuenta_id = v_cuenta and fecha = (f->>'fecha')::date and importe_c = (f->>'importe_c')::bigint and n = (f->>'n')::smallint;
      if v_prev is not null and nullif(f->>'saldo_c', '') is not null and v_prev <> (f->>'saldo_c')::bigint then
        v_conf := v_conf || jsonb_build_object('fecha', f->>'fecha', 'n', f->>'n');
      end if;
    else
      v_nuevos := v_nuevos + 1;
    end if;
    v_id := null;
  end loop;
  update public.fin_importaciones set nuevos = v_nuevos, ya_cargados = v_ya, conflictos = conflictos + jsonb_array_length(v_conf) where id = p_importacion_id;
  return jsonb_build_object('nuevos', v_nuevos, 'ya_cargados', v_ya, 'conflictos', v_conf);
end $fn$;
revoke all on function public.fin_movimientos_guardar(uuid, jsonb) from public, anon;
grant execute on function public.fin_movimientos_guardar(uuid, jsonb) to authenticated;

-- Confirma una clasificación desde la bandeja y, si se pide, crea la regla (prioridad
-- antes de las genéricas). La regla nueva sólo se aplica a lo que se importe después
-- o a lo que el titular re-aplique explícitamente.
create or replace function public.fin_movimiento_confirmar(p_id uuid, p_categoria text, p_detalle text, p_tratamiento text, p_motivo text, p_regla jsonb default null)
returns jsonb language plpgsql security definer set search_path = public, pg_catalog as $fn$
declare v_regla uuid;
begin
  perform public.fin_exigir();
  if p_tratamiento = 'bandeja' then raise exception 'Elegí un tratamiento'; end if;
  if p_regla is not null then
    insert into public.fin_reglas (prioridad, banco, tipo, condicion_cifrada, condicion_hmac, signo, categoria, detalle, tratamiento, origen, desde_movimiento)
    values (coalesce((p_regla->>'prioridad')::int, 50), coalesce(p_regla->>'banco', 'todos'), p_regla->>'tipo', p_regla->>'condicion_cifrada', p_regla->>'condicion_hmac',
      nullif(p_regla->>'signo', ''), p_categoria, p_detalle, p_tratamiento, 'confirmada', p_id)
    returning id into v_regla;
  end if;
  update public.fin_movimientos
     set categoria = p_categoria, detalle = p_detalle, tratamiento = p_tratamiento, estado = 'clasificado',
         origen = 'manual', regla_id = coalesce(v_regla, regla_id), motivo_bandeja = null, motivo_cambio = coalesce(nullif(trim(p_motivo), ''), 'confirmado desde la bandeja')
   where id = p_id;
  if not found then raise exception 'no encontrado' using errcode = 'P0002'; end if;
  return jsonb_build_object('regla_id', v_regla);
end $fn$;
revoke all on function public.fin_movimiento_confirmar(uuid, text, text, text, text, jsonb) from public, anon;
grant execute on function public.fin_movimiento_confirmar(uuid, text, text, text, text, jsonb) to authenticated;

-- Par de traspaso entre cuentas propias (ambos lados quedan enlazados y fuera del flujo).
create or replace function public.fin_parear(p_a uuid, p_b uuid, p_origen text default 'pareo')
returns void language plpgsql security definer set search_path = public, pg_catalog as $fn$
declare a public.fin_movimientos; b public.fin_movimientos;
begin
  perform public.fin_exigir();
  select * into a from public.fin_movimientos where id = p_a for update;
  select * into b from public.fin_movimientos where id = p_b for update;
  if a.id is null or b.id is null then raise exception 'no encontrado' using errcode = 'P0002'; end if;
  if a.cuenta_id = b.cuenta_id or a.importe_c <> -b.importe_c then raise exception 'Un traspaso une dos cuentas distintas por el mismo importe con signo opuesto'; end if;
  if a.par_id is not null or b.par_id is not null then raise exception 'Alguno de los dos ya está pareado'; end if;
  update public.fin_movimientos set par_id = b.id, categoria = 'APORTES / CUENTAS PROPIAS', detalle = 'Traspaso entre cuentas propias', tratamiento = 'traspaso_propio',
    estado = 'clasificado', origen = p_origen, motivo_bandeja = null, motivo_cambio = 'pareo' where id = a.id;
  update public.fin_movimientos set par_id = a.id, categoria = 'APORTES / CUENTAS PROPIAS', detalle = 'Traspaso entre cuentas propias', tratamiento = 'traspaso_propio',
    estado = 'clasificado', origen = p_origen, motivo_bandeja = null, motivo_cambio = 'pareo' where id = b.id;
end $fn$;
revoke all on function public.fin_parear(uuid, uuid, text) from public, anon;
grant execute on function public.fin_parear(uuid, uuid, text) to authenticated;

-- 7) Vistas (security_invoker: corren con los permisos de quien consulta) ----------
create or replace view public.fin_resumen_mes with (security_invoker = true) as
  select m.cuenta_id, date_trunc('month', m.fecha)::date as mes, m.categoria, m.tratamiento, m.estado,
         count(*)::int as cantidad, sum(m.importe_c)::bigint as total_c, sum(abs(m.importe_c))::bigint as total_abs_c
    from public.fin_movimientos m
   group by 1, 2, 3, 4, 5;
revoke all on public.fin_resumen_mes from public, anon, authenticated, service_role;
grant select on public.fin_resumen_mes to authenticated;

-- 8) Archivos: bucket privado propio ------------------------------------------------
insert into storage.buckets (id, name, public) values ('finanzas-privado', 'finanzas-privado', false)
  on conflict (id) do update set public = false;
drop policy if exists fin_storage_titular on storage.objects;
create policy fin_storage_titular on storage.objects for all to authenticated
  using (bucket_id = 'finanzas-privado' and public.fin_puede_actual())
  with check (bucket_id = 'finanzas-privado' and public.fin_puede_actual());

-- 9) Cruce con Precios y paritarias (F3): equilibrio/margen sólo para el titular.
create or replace function public.fin_equilibrio_cliente(p_cliente uuid, p_mes date)
returns numeric language sql stable security definer set search_path = public, pg_catalog as $fn$
  select case when public.fin_puede_actual() then null::numeric /* F3 */ else null end
$fn$;
revoke all on function public.fin_equilibrio_cliente(uuid, date) from public, anon;
grant execute on function public.fin_equilibrio_cliente(uuid, date) to authenticated;

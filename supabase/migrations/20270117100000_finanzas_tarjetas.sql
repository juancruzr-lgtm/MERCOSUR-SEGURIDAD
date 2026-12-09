-- Mis finanzas — Resúmenes de tarjeta de crédito (consumos, conciliación con el pago bancario).
-- Todo dentro del espacio privado del titular: RLS forzada con fin_puede_actual(), restrictiva de
-- baja (acceso_habilitado_actual), sin GRANT a anon y escritura sólo por RPC. Este archivo no
-- contiene datos: comercios y titulares llegan CIFRADOS desde el servidor.
--
-- · fin_tarjeta_resumenes: un resumen por emisor y fecha de cierre (idempotente). Fechas de cierre,
--   vencimiento y próximos; saldo anterior, pagos, total en pesos y dólares; cuotas a vencer.
-- · fin_tarjeta_consumos: cada línea del resumen (consumo, impuesto o comisión) con su
--   clasificación propia. La identidad (resumen, n, fecha, importes, comercio) no se modifica.
-- · fin_tarjeta_titulares: tarjeta (últimos 4) → titular cifrado y socio por defecto para los
--   consumos personales de esa tarjeta.
-- · fin_tarjeta_pagos: qué débito bancario pagó qué resumen (parte en pesos o en dólares). El pago
--   sigue en el flujo de caja; el costo de la empresa sale de los consumos, sin duplicar.
-- · fin_reclasificaciones también registra los cambios de clasificación de consumos (consumo_id).
-- · fin_reglas admite banco = 'tarjeta' (reglas que sólo se aplican a consumos de tarjeta).

-- 0) Ampliaciones de tablas existentes --------------------------------------------------
alter table public.fin_importaciones drop constraint if exists fin_importaciones_tipo_check;
alter table public.fin_importaciones add constraint fin_importaciones_tipo_check
  check (tipo in ('extracto', 'echeqs_recibidos', 'echeqs_emitidos', 'resumen_tarjeta'));

alter table public.fin_reglas drop constraint if exists fin_reglas_banco_check;
alter table public.fin_reglas add constraint fin_reglas_banco_check
  check (banco in ('galicia', 'municipal', 'todos', 'tarjeta'));

-- 1) Tablas -----------------------------------------------------------------------------
create table if not exists public.fin_tarjeta_resumenes (
  id                    uuid primary key default gen_random_uuid(),
  importacion_id        uuid not null unique references public.fin_importaciones(id),
  emisor                text not null check (emisor ~ '^[a-z_]{2,40}$'),
  cierre                date not null,
  vencimiento           date not null,
  cierre_anterior       date,
  vencimiento_anterior  date,
  proximo_cierre        date,
  proximo_vencimiento   date,
  saldo_anterior_ars_c  bigint not null default 0,
  saldo_anterior_usd_c  bigint not null default 0,
  pagos_ars_c           bigint not null default 0,
  pagos_usd_c           bigint not null default 0,
  total_ars_c           bigint not null,
  total_usd_c           bigint not null default 0,
  cuotas_a_vencer       jsonb not null default '[]'::jsonb,
  controles             jsonb not null default '{}'::jsonb,
  created_at            timestamptz not null default now(),
  unique (emisor, cierre),
  check (vencimiento >= cierre)
);

create table if not exists public.fin_tarjeta_titulares (
  tarjeta          text primary key check (tarjeta ~ '^\d{4}$'),
  titular_cifrado  text,
  socio_id         uuid references public.fin_socios(id),
  updated_at       timestamptz not null default now()
);

create table if not exists public.fin_tarjeta_consumos (
  id               uuid primary key default gen_random_uuid(),
  resumen_id       uuid not null references public.fin_tarjeta_resumenes(id) on delete cascade,
  n                smallint not null check (n >= 1),
  tipo             text not null check (tipo in ('consumo', 'impuesto', 'comision')),
  tarjeta          text check (tarjeta is null or tarjeta ~ '^\d{4}$'),
  fecha            date not null,
  comercio_cifrado text not null,
  comercio_hmac    text,
  cuota            smallint check (cuota is null or cuota >= 1),
  cuotas           smallint check (cuotas is null or cuotas >= 1),
  comprobante      text,
  ars_c            bigint not null default 0,
  usd_c            bigint not null default 0,
  moneda_origen    text check (moneda_origen is null or moneda_origen ~ '^[A-Z]{3}$'),
  categoria        text,
  detalle          text,
  tratamiento      text not null default 'bandeja' check (tratamiento in ('operativo', 'personal', 'socio', 'bandeja')),
  estado           text not null default 'bandeja' check (estado in ('clasificado', 'bandeja')),
  origen           text check (origen in ('regla', 'manual', 'tarjeta')),
  regla_id         uuid references public.fin_reglas(id),
  socio_id         uuid references public.fin_socios(id),
  motivo_bandeja   text,
  motivo_cambio    text,
  clasificado_por  uuid,
  clasificado_at   timestamptz,
  created_at       timestamptz not null default now(),
  unique (resumen_id, n),
  check (ars_c <> 0 or usd_c <> 0),
  check ((estado = 'bandeja') = (tratamiento = 'bandeja')),
  check (socio_id is null or tratamiento in ('personal', 'socio'))
);
create index if not exists fin_tarjeta_consumos_resumen_idx on public.fin_tarjeta_consumos (resumen_id);
create index if not exists fin_tarjeta_consumos_bandeja_idx on public.fin_tarjeta_consumos (estado) where estado = 'bandeja';

create table if not exists public.fin_tarjeta_pagos (
  movimiento_id  uuid primary key references public.fin_movimientos(id),
  resumen_id     uuid not null references public.fin_tarjeta_resumenes(id) on delete cascade,
  parte          text not null check (parte in ('pesos', 'dolares')),
  origen         text not null default 'auto' check (origen in ('auto', 'manual')),
  vinculado_por  uuid default auth.uid(),
  vinculado_at   timestamptz not null default now()
);
create index if not exists fin_tarjeta_pagos_resumen_idx on public.fin_tarjeta_pagos (resumen_id);

-- Auditoría única: un cambio es de un movimiento bancario O de un consumo de tarjeta.
alter table public.fin_reclasificaciones alter column movimiento_id drop not null;
alter table public.fin_reclasificaciones add column if not exists consumo_id uuid references public.fin_tarjeta_consumos(id);
alter table public.fin_reclasificaciones drop constraint if exists fin_reclasificaciones_un_objeto;
alter table public.fin_reclasificaciones add constraint fin_reclasificaciones_un_objeto check (num_nonnulls(movimiento_id, consumo_id) = 1);

-- 2) Registro de cambios e identidad inmutable de los consumos ---------------------------
create or replace function public.fin_tarjeta_consumo_registrar_cambio()
returns trigger language plpgsql security definer set search_path = public, pg_catalog as $fn$
begin
  if (old.resumen_id, old.n, old.fecha, old.ars_c, old.usd_c, old.comercio_cifrado, old.tarjeta, old.tipo)
     is distinct from (new.resumen_id, new.n, new.fecha, new.ars_c, new.usd_c, new.comercio_cifrado, new.tarjeta, new.tipo) then
    raise exception 'La identidad de un consumo importado no se modifica';
  end if;
  if (old.categoria, old.detalle, old.tratamiento, old.estado, old.socio_id) is distinct from (new.categoria, new.detalle, new.tratamiento, new.estado, new.socio_id) then
    new.clasificado_por := auth.uid();
    new.clasificado_at := now();
    insert into public.fin_reclasificaciones (consumo_id, autor, antes, despues, motivo, regla_creada)
    values (old.id, auth.uid(),
      jsonb_build_object('categoria', old.categoria, 'detalle', old.detalle, 'tratamiento', old.tratamiento, 'estado', old.estado, 'origen', old.origen, 'socio_id', old.socio_id),
      jsonb_build_object('categoria', new.categoria, 'detalle', new.detalle, 'tratamiento', new.tratamiento, 'estado', new.estado, 'origen', new.origen, 'socio_id', new.socio_id),
      new.motivo_cambio,
      case when new.origen = 'manual' and new.regla_id is distinct from old.regla_id then new.regla_id end);
  end if;
  return new;
end $fn$;
revoke all on function public.fin_tarjeta_consumo_registrar_cambio() from public, anon, authenticated;
drop trigger if exists fin_tarjeta_consumos_cambio on public.fin_tarjeta_consumos;
create trigger fin_tarjeta_consumos_cambio before update on public.fin_tarjeta_consumos
  for each row execute function public.fin_tarjeta_consumo_registrar_cambio();

-- 3) Permisos ---------------------------------------------------------------------------
do $do$
declare t text;
begin
  foreach t in array array['fin_tarjeta_resumenes', 'fin_tarjeta_titulares', 'fin_tarjeta_consumos', 'fin_tarjeta_pagos'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated, service_role', t);
    execute format('drop policy if exists %I on public.%I', t || '_titular', t);
    execute format('drop policy if exists %I on public.%I', t || '_bloqueo', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.fin_puede_actual())', t || '_titular', t);
    execute format('create policy %I on public.%I as restrictive for all to authenticated using (public.acceso_habilitado_actual()) with check (public.acceso_habilitado_actual())', t || '_bloqueo', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $do$;

-- 4) RPC (el control es la primera línea; escritura sólo por acá) ------------------------
-- Guarda un resumen leído, controlado y cifrado por el servidor. Atómico e idempotente: si ya hay
-- un resumen del mismo emisor y cierre, no guarda nada y lo informa.
-- p_resumen: {emisor, cierre, vencimiento, cierre_anterior, vencimiento_anterior, proximo_cierre,
--   proximo_vencimiento, saldo_anterior_ars_c, saldo_anterior_usd_c, pagos_ars_c, pagos_usd_c,
--   total_ars_c, total_usd_c, cuotas_a_vencer, controles, titulares: [{tarjeta, titular_cifrado, socio_id?}]}
-- p_consumos: [{n, tipo, tarjeta, fecha, comercio_cifrado, comercio_hmac, cuota, cuotas, comprobante,
--   ars_c, usd_c, moneda_origen, categoria, detalle, tratamiento, estado, origen, regla_id, socio_id, motivo_bandeja}]
create or replace function public.fin_tarjeta_resumen_guardar(p_importacion_id uuid, p_resumen jsonb, p_consumos jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_catalog as $fn$
declare v_id uuid; v_ya uuid; v_n int; t jsonb;
begin
  perform public.fin_exigir();
  if not exists (select 1 from public.fin_importaciones where id = p_importacion_id and tipo = 'resumen_tarjeta') then
    raise exception 'Importación inexistente';
  end if;
  if jsonb_typeof(p_consumos) <> 'array' then raise exception 'Consumos inválidos'; end if;
  select id into v_ya from public.fin_tarjeta_resumenes where emisor = p_resumen->>'emisor' and cierre = (p_resumen->>'cierre')::date;
  if v_ya is not null then return jsonb_build_object('duplicado', true, 'resumen_id', v_ya); end if;

  insert into public.fin_tarjeta_resumenes (importacion_id, emisor, cierre, vencimiento, cierre_anterior, vencimiento_anterior, proximo_cierre, proximo_vencimiento,
    saldo_anterior_ars_c, saldo_anterior_usd_c, pagos_ars_c, pagos_usd_c, total_ars_c, total_usd_c, cuotas_a_vencer, controles)
  values (p_importacion_id, p_resumen->>'emisor', (p_resumen->>'cierre')::date, (p_resumen->>'vencimiento')::date,
    nullif(p_resumen->>'cierre_anterior', '')::date, nullif(p_resumen->>'vencimiento_anterior', '')::date,
    nullif(p_resumen->>'proximo_cierre', '')::date, nullif(p_resumen->>'proximo_vencimiento', '')::date,
    coalesce((p_resumen->>'saldo_anterior_ars_c')::bigint, 0), coalesce((p_resumen->>'saldo_anterior_usd_c')::bigint, 0),
    coalesce((p_resumen->>'pagos_ars_c')::bigint, 0), coalesce((p_resumen->>'pagos_usd_c')::bigint, 0),
    (p_resumen->>'total_ars_c')::bigint, coalesce((p_resumen->>'total_usd_c')::bigint, 0),
    coalesce(p_resumen->'cuotas_a_vencer', '[]'::jsonb), coalesce(p_resumen->'controles', '{}'::jsonb))
  returning id into v_id;

  for t in select * from jsonb_array_elements(coalesce(p_resumen->'titulares', '[]'::jsonb)) loop
    insert into public.fin_tarjeta_titulares (tarjeta, titular_cifrado) values (t->>'tarjeta', t->>'titular_cifrado')
      on conflict (tarjeta) do update set titular_cifrado = coalesce(public.fin_tarjeta_titulares.titular_cifrado, excluded.titular_cifrado);
  end loop;

  insert into public.fin_tarjeta_consumos (resumen_id, n, tipo, tarjeta, fecha, comercio_cifrado, comercio_hmac, cuota, cuotas, comprobante, ars_c, usd_c, moneda_origen,
    categoria, detalle, tratamiento, estado, origen, regla_id, socio_id, motivo_bandeja)
  select v_id, (f->>'n')::smallint, f->>'tipo', nullif(f->>'tarjeta', ''), (f->>'fecha')::date, f->>'comercio_cifrado', nullif(f->>'comercio_hmac', ''),
    nullif(f->>'cuota', '')::smallint, nullif(f->>'cuotas', '')::smallint, nullif(f->>'comprobante', ''),
    coalesce((f->>'ars_c')::bigint, 0), coalesce((f->>'usd_c')::bigint, 0), nullif(f->>'moneda_origen', ''),
    nullif(f->>'categoria', ''), nullif(f->>'detalle', ''), coalesce(nullif(f->>'tratamiento', ''), 'bandeja'), coalesce(nullif(f->>'estado', ''), 'bandeja'),
    nullif(f->>'origen', ''), nullif(f->>'regla_id', '')::uuid,
    -- El socio por defecto de la tarjeta, sólo para personales o retiros.
    case when coalesce(f->>'tratamiento', '') in ('personal', 'socio')
         then coalesce(nullif(f->>'socio_id', '')::uuid, (select socio_id from public.fin_tarjeta_titulares x where x.tarjeta = nullif(f->>'tarjeta', ''))) end,
    nullif(f->>'motivo_bandeja', '')
  from jsonb_array_elements(p_consumos) f;
  get diagnostics v_n = row_count;
  return jsonb_build_object('duplicado', false, 'resumen_id', v_id, 'consumos', v_n);
end $fn$;
revoke all on function public.fin_tarjeta_resumen_guardar(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.fin_tarjeta_resumen_guardar(uuid, jsonb, jsonb) to authenticated;

-- Clasifica uno o varios consumos (selección múltiple) y, si se pide, crea la regla permanente
-- (banco 'tarjeta'). Atómico. Si el tratamiento es personal o socio y no se indica socio, toma
-- el socio por defecto de cada tarjeta.
create or replace function public.fin_tarjeta_clasificar(p_ids uuid[], p_categoria text, p_detalle text, p_tratamiento text, p_socio_id uuid, p_motivo text, p_regla jsonb default null)
returns jsonb language plpgsql security definer set search_path = public, pg_catalog as $fn$
declare v_regla uuid; v_n int;
begin
  perform public.fin_exigir();
  if p_tratamiento not in ('operativo', 'personal', 'socio') then raise exception 'Elegí un tratamiento'; end if;
  if coalesce(btrim(p_categoria), '') = '' then raise exception 'Elegí una categoría'; end if;
  if p_ids is null or cardinality(p_ids) = 0 or cardinality(p_ids) > 2000 then raise exception 'Elegí entre 1 y 2000 consumos'; end if;
  if p_regla is not null then
    insert into public.fin_reglas (prioridad, banco, tipo, condicion_cifrada, condicion_hmac, signo, categoria, detalle, tratamiento, origen, a_bandeja)
    values (coalesce((p_regla->>'prioridad')::int, 15), 'tarjeta', coalesce(p_regla->>'tipo', 'comercio'), p_regla->>'condicion_cifrada', p_regla->>'condicion_hmac',
      null, p_categoria, p_detalle, p_tratamiento, 'confirmada', false)
    returning id into v_regla;
  end if;
  update public.fin_tarjeta_consumos c
     set categoria = p_categoria, detalle = nullif(btrim(p_detalle), ''), tratamiento = p_tratamiento, estado = 'clasificado', origen = 'manual',
         regla_id = coalesce(v_regla, c.regla_id), motivo_bandeja = null,
         socio_id = case when p_tratamiento in ('personal', 'socio')
                         then coalesce(p_socio_id, (select socio_id from public.fin_tarjeta_titulares x where x.tarjeta = c.tarjeta)) end,
         motivo_cambio = coalesce(nullif(btrim(p_motivo), ''), 'clasificado por el titular')
   where c.id = any(p_ids);
  get diagnostics v_n = row_count;
  if v_n = 0 then raise exception 'no encontrado' using errcode = 'P0002'; end if;
  return jsonb_build_object('actualizados', v_n, 'regla_id', v_regla);
end $fn$;
revoke all on function public.fin_tarjeta_clasificar(uuid[], text, text, text, uuid, text, jsonb) from public, anon;
grant execute on function public.fin_tarjeta_clasificar(uuid[], text, text, text, uuid, text, jsonb) to authenticated;

-- Aplica reglas a consumos que siguen en la bandeja (nunca pisa una clasificación hecha).
-- p_filas: [{id, categoria, detalle, tratamiento, regla_id}]
create or replace function public.fin_tarjeta_aplicar_reglas(p_filas jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_catalog as $fn$
declare v_n int;
begin
  perform public.fin_exigir();
  update public.fin_tarjeta_consumos c
     set categoria = f->>'categoria', detalle = nullif(f->>'detalle', ''), tratamiento = f->>'tratamiento', estado = 'clasificado', origen = 'regla',
         regla_id = nullif(f->>'regla_id', '')::uuid, motivo_bandeja = null, motivo_cambio = 'regla',
         socio_id = case when f->>'tratamiento' in ('personal', 'socio') then (select socio_id from public.fin_tarjeta_titulares x where x.tarjeta = c.tarjeta) end
    from jsonb_array_elements(p_filas) f
   where c.id = (f->>'id')::uuid and c.estado = 'bandeja' and f->>'tratamiento' in ('operativo', 'personal', 'socio') and coalesce(f->>'categoria', '') <> '';
  get diagnostics v_n = row_count;
  return jsonb_build_object('actualizados', v_n);
end $fn$;
revoke all on function public.fin_tarjeta_aplicar_reglas(jsonb) from public, anon;
grant execute on function public.fin_tarjeta_aplicar_reglas(jsonb) to authenticated;

-- Socio por defecto de una tarjeta. Completa el socio de sus consumos personales que no lo tienen
-- (no cambia los que ya tienen uno asignado).
create or replace function public.fin_tarjeta_titular_socio(p_tarjeta text, p_socio_id uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_catalog as $fn$
declare v_n int;
begin
  perform public.fin_exigir();
  update public.fin_tarjeta_titulares set socio_id = p_socio_id, updated_at = now() where tarjeta = p_tarjeta;
  if not found then raise exception 'no encontrado' using errcode = 'P0002'; end if;
  update public.fin_tarjeta_consumos set socio_id = p_socio_id, motivo_cambio = 'socio por defecto de la tarjeta'
   where tarjeta = p_tarjeta and tratamiento in ('personal', 'socio') and socio_id is null and p_socio_id is not null;
  get diagnostics v_n = row_count;
  return jsonb_build_object('completados', v_n);
end $fn$;
revoke all on function public.fin_tarjeta_titular_socio(text, uuid) from public, anon;
grant execute on function public.fin_tarjeta_titular_socio(text, uuid) to authenticated;

-- Vincula (o desvincula) un débito bancario con el resumen que pagó.
create or replace function public.fin_tarjeta_pago_vincular(p_movimiento_id uuid, p_resumen_id uuid, p_parte text, p_origen text default 'manual', p_quitar boolean default false)
returns void language plpgsql security definer set search_path = public, pg_catalog as $fn$
begin
  perform public.fin_exigir();
  if p_quitar then
    delete from public.fin_tarjeta_pagos where movimiento_id = p_movimiento_id;
    return;
  end if;
  if p_parte not in ('pesos', 'dolares') or p_origen not in ('auto', 'manual') then raise exception 'Datos inválidos'; end if;
  if not exists (select 1 from public.fin_movimientos where id = p_movimiento_id and importe_c < 0) then raise exception 'no encontrado' using errcode = 'P0002'; end if;
  if not exists (select 1 from public.fin_tarjeta_resumenes where id = p_resumen_id) then raise exception 'no encontrado' using errcode = 'P0002'; end if;
  insert into public.fin_tarjeta_pagos (movimiento_id, resumen_id, parte, origen) values (p_movimiento_id, p_resumen_id, p_parte, p_origen)
    on conflict (movimiento_id) do update set resumen_id = excluded.resumen_id, parte = excluded.parte, origen = excluded.origen, vinculado_por = auth.uid(), vinculado_at = now();
end $fn$;
revoke all on function public.fin_tarjeta_pago_vincular(uuid, uuid, text, text, boolean) from public, anon;
grant execute on function public.fin_tarjeta_pago_vincular(uuid, uuid, text, text, boolean) to authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- Mis finanzas — control impositivo (primera etapa: IVA). NO APLICAR sin autorización.
--
-- Todo dentro del espacio privado del titular, igual que el resto de fin_*:
--   · RLS forzada con fin_puede_actual() y la restrictiva de baja (acceso_habilitado_actual()).
--   · Sin GRANT a anon ni service_role. Los usuarios autenticados sólo LEEN; toda escritura pasa
--     por RPC SECURITY DEFINER que empiezan con fin_exigir().
--   · Este archivo no contiene datos. CUIT y denominaciones de terceros llegan CIFRADOS (o como
--     HMAC) desde el servidor.
--
-- Qué agrega:
--   1) fin_iva_libros: un Libro IVA Digital por período y secuencia (original = la primera
--      presentación, rectificativas con secuencia mayor). Nunca se pisa: otra presentación del
--      mismo período es otra fila, y la vigente es la de mayor secuencia.
--   2) fin_iva_comprobantes: cada comprobante del libro, de ventas o de compras. Los importes se
--      guardan con el signo de ARCA (las notas de crédito, en negativo). Cada venta se vincula al
--      comprobante ya cargado en Facturación, sin duplicarlo ni modificarlo.
--   3) fin_impuesto_declaraciones: declaraciones juradas presentadas (originales y rectificativas),
--      cada una con su archivo de respaldo.
--   4) fin_impuesto_conceptos: cifras de un período por concepto. Sale del libro (preliminar) o de
--      la declaración jurada (real). Los conceptos están separados: saldo técnico, saldo de libre
--      disponibilidad, retenciones, percepciones y pagos a cuenta. Cada uno figura una sola vez
--      por respaldo.
--   5) fin_impuesto_cancelaciones: con qué se canceló cada obligación.
--      · Medios: dinero (débito bancario), saldo de libre disponibilidad, compensación, retención,
--        percepción o pago a cuenta. Puede no haber movimiento bancario.
--      · Cada fila tiene un respaldo identificable.
--      · Lo imputado a un débito no supera su importe.
--      · Una retención o una percepción no se aplica dos veces.
--      · Sin evidencia del impuesto, la cancelación queda «pendiente».
--      · Las cancelaciones no se borran: se anulan conservando la fila.
--   Ampliación: fin_importaciones admite los tipos libro_iva, ddjj y respaldo_fiscal, y el
--   formato zip.
--
-- Qué NO cambia: facturación, cobranzas, liquidaciones, costos ni el resultado económico. El IVA
-- no es costo, y los pagos tributarios ya están fuera del resultado y dentro del flujo de caja.
-- Las FK a fact_comprobantes y fact_retenciones sólo leen; no modifican esas tablas.
-- Rollback: supabase/rollback/20270120090000_finanzas_control_impositivo_rollback.sql
-- Pruebas:  supabase/pruebas/finanzas-impositivo/run.mjs
-- ═══════════════════════════════════════════════════════════════════════════

-- 0) Ampliaciones de tablas existentes -------------------------------------------------------
alter table public.fin_importaciones drop constraint if exists fin_importaciones_tipo_check;
alter table public.fin_importaciones add constraint fin_importaciones_tipo_check
  check (tipo in ('extracto', 'echeqs_recibidos', 'echeqs_emitidos', 'resumen_tarjeta', 'libro_iva', 'ddjj', 'respaldo_fiscal'));
alter table public.fin_importaciones drop constraint if exists fin_importaciones_formato_check;
alter table public.fin_importaciones add constraint fin_importaciones_formato_check
  check (formato in ('pdf', 'csv', 'zip'));

-- Primer día del mes (los períodos fiscales son mensuales).
create or replace function public.fin_es_periodo(p date) returns boolean
language sql immutable set search_path = public, pg_catalog as $fn$ select p = date_trunc('month', p)::date $fn$;

-- 1) Tablas -----------------------------------------------------------------------------------
create table if not exists public.fin_iva_libros (
  id                    uuid primary key default gen_random_uuid(),
  importacion_id        uuid not null unique references public.fin_importaciones(id),
  periodo               date not null check (public.fin_es_periodo(periodo)),
  secuencia             int  not null check (secuencia >= 0),
  debito_fiscal_c       bigint not null check (debito_fiscal_c >= 0),
  credito_fiscal_c      bigint not null check (credito_fiscal_c >= 0),
  compras_no_fiscal_c   bigint not null default 0,
  totales               jsonb not null default '{}'::jsonb,   -- información consolidada del XML, tal cual
  creado_por            uuid default auth.uid(),
  created_at            timestamptz not null default now(),
  unique (periodo, secuencia)
);

create table if not exists public.fin_iva_comprobantes (
  id                    uuid primary key default gen_random_uuid(),
  libro_id              uuid not null references public.fin_iva_libros(id),
  libro                 text not null check (libro in ('ventas', 'compras')),
  n                     int  not null check (n >= 1),                -- orden en el archivo
  clave                 text not null,                               -- tipo|pv|número (+ |cuit_hmac en compras)
  fecha                 date not null,
  tipo                  int  not null,
  punto_venta           int  not null,
  numero                bigint not null,
  numero_hasta          bigint,
  cuit_hmac             text,
  contraparte_cifrada   text,
  moneda                text not null default 'PES',
  cotizacion            numeric(14, 6) not null default 1,
  neto_c                bigint not null default 0,
  iva_c                 bigint not null default 0,
  credito_computable_c  bigint,                                      -- sólo compras
  no_gravado_c          bigint not null default 0,
  exento_c              bigint not null default 0,
  perc_iva_c            bigint not null default 0,
  perc_nacionales_c     bigint not null default 0,
  perc_iibb_c           bigint not null default 0,
  municipales_c         bigint not null default 0,
  internos_c            bigint not null default 0,
  otros_tributos_c      bigint not null default 0,
  total_c               bigint not null,
  alicuotas             jsonb not null default '[]'::jsonb,          -- [{alicuota, neto_c, iva_c}]
  fact_comprobante_id   uuid references public.fact_comprobantes(id),
  unique (libro_id, libro, clave),
  unique (libro_id, libro, n),
  check ((libro = 'compras') = (credito_computable_c is not null)),
  check (libro = 'ventas' or fact_comprobante_id is null)
);
create index if not exists fin_iva_comprobantes_fact on public.fin_iva_comprobantes (fact_comprobante_id) where fact_comprobante_id is not null;
create index if not exists fin_iva_comprobantes_clave on public.fin_iva_comprobantes (libro, clave);

create table if not exists public.fin_impuesto_declaraciones (
  id                    uuid primary key default gen_random_uuid(),
  importacion_id        uuid not null unique references public.fin_importaciones(id),   -- respaldo: el archivo presentado
  impuesto              text not null check (impuesto ~ '^[a-z_]{2,30}$'),
  formulario            text not null check (formulario ~ '^[0-9A-Za-z._-]{1,20}$'),
  periodo               date not null check (public.fin_es_periodo(periodo)),
  secuencia             int  not null check (secuencia >= 0),          -- 0 = original
  presentada_el         date,
  transaccion           text,
  creado_por            uuid default auth.uid(),
  created_at            timestamptz not null default now(),
  unique (impuesto, periodo, secuencia)
);

create table if not exists public.fin_impuesto_conceptos (
  id                    uuid primary key default gen_random_uuid(),
  impuesto              text not null check (impuesto ~ '^[a-z_]{2,30}$'),
  periodo               date not null check (public.fin_es_periodo(periodo)),
  concepto              text not null check (concepto in (
    'debito_fiscal', 'credito_fiscal',
    'saldo_tecnico_anterior',            -- saldo técnico a favor que viene de la DDJJ anterior
    'saldo_tecnico_a_favor_siguiente',   -- saldo técnico a favor que pasa al período siguiente
    'impuesto_determinado',              -- saldo técnico a pagar del período
    'saldo_ld_anterior',                 -- saldo de libre disponibilidad que viene del período anterior
    'saldo_ld_utilizado',                -- saldo de libre disponibilidad aplicado en esta DDJJ
    'saldo_ld_siguiente',                -- saldo de libre disponibilidad que pasa al período siguiente
    'retenciones', 'percepciones', 'pagos_a_cuenta',
    'saldo_a_pagar', 'saldo_a_favor')),
  importe_c             bigint not null check (importe_c >= 0),
  naturaleza            text not null check (naturaleza in ('real', 'preliminar')),
  libro_id              uuid references public.fin_iva_libros(id),
  declaracion_id        uuid references public.fin_impuesto_declaraciones(id),
  created_at            timestamptz not null default now(),
  check (num_nonnulls(libro_id, declaracion_id) = 1),
  check ((declaracion_id is not null) = (naturaleza = 'real')),     -- sólo la DDJJ es real; el libro es preliminar
  unique (libro_id, concepto),
  unique (declaracion_id, concepto)
);

create table if not exists public.fin_impuesto_cancelaciones (
  id                    uuid primary key default gen_random_uuid(),
  clave                 uuid not null unique,                         -- idempotencia: la elige quien registra
  impuesto              text not null check (impuesto ~ '^[a-z_]{2,30}$'),
  periodo               date not null check (public.fin_es_periodo(periodo)),
  concepto              text not null check (concepto in ('saldo_declaracion', 'anticipo', 'intereses', 'plan_de_pagos', 'otro')),
  medio                 text not null check (medio in ('dinero', 'saldo_libre_disponibilidad', 'compensacion', 'retencion', 'percepcion', 'pago_a_cuenta')),
  fecha                 date not null,
  importe_c             bigint not null check (importe_c > 0),
  movimiento_id         uuid references public.fin_movimientos(id),       -- débito bancario (medio dinero)
  retencion_id          uuid references public.fact_retenciones(id),      -- retención sufrida (medio retención)
  percepcion_id         uuid references public.fin_iva_comprobantes(id),  -- comprobante de compra con la percepción
  declaracion_id        uuid references public.fin_impuesto_declaraciones(id),
  importacion_id        uuid references public.fin_importaciones(id),     -- VEP, constancia de compensación u otro documento
  estado                text not null default 'pendiente' check (estado in ('pendiente', 'conciliado')),
  nota                  text,
  creado_por            uuid default auth.uid(),
  created_at            timestamptz not null default now(),
  anulado_at            timestamptz,
  anulado_por           uuid,
  anulado_motivo        text,
  check ((medio = 'dinero') = (movimiento_id is not null)),
  check ((medio = 'retencion') = (retencion_id is not null)),
  check ((medio = 'percepcion') = (percepcion_id is not null)),
  check (medio not in ('saldo_libre_disponibilidad', 'compensacion', 'pago_a_cuenta') or num_nonnulls(declaracion_id, importacion_id) >= 1),
  check (num_nonnulls(movimiento_id, retencion_id, percepcion_id, declaracion_id, importacion_id) >= 1),
  -- Conciliado = hay evidencia del impuesto y del período, no sólo el débito bancario.
  check (estado = 'pendiente' or num_nonnulls(importacion_id, declaracion_id, retencion_id, percepcion_id) >= 1),
  check ((anulado_at is null) = (anulado_motivo is null))
);
create unique index if not exists fin_impuesto_canc_retencion_unica on public.fin_impuesto_cancelaciones (retencion_id) where retencion_id is not null and anulado_at is null;
create unique index if not exists fin_impuesto_canc_percepcion_unica on public.fin_impuesto_cancelaciones (percepcion_id, impuesto) where percepcion_id is not null and anulado_at is null;
create index if not exists fin_impuesto_canc_mov on public.fin_impuesto_cancelaciones (movimiento_id) where movimiento_id is not null;
create index if not exists fin_impuesto_canc_periodo on public.fin_impuesto_cancelaciones (impuesto, periodo);

-- 2) Integridad -------------------------------------------------------------------------------
-- Libros, comprobantes, declaraciones y conceptos no se modifican ni se borran: una corrección es
-- otra presentación (otra secuencia).
create or replace function public.fin_fiscal_inmutable() returns trigger
language plpgsql set search_path = public, pg_catalog as $fn$
begin
  raise exception 'Los registros fiscales no se modifican ni se borran: cargá la rectificativa (otra secuencia)';
end $fn$;
revoke all on function public.fin_fiscal_inmutable() from public, anon, authenticated;
do $do$
declare t text;
begin
  foreach t in array array['fin_iva_libros', 'fin_iva_comprobantes', 'fin_impuesto_declaraciones', 'fin_impuesto_conceptos'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_inmutable', t);
    execute format('create trigger %I before update or delete on public.%I for each row execute function public.fin_fiscal_inmutable()', t || '_inmutable', t);
  end loop;
end $do$;

-- Cancelaciones:
--   · la identidad (impuesto, período, medio, importe y respaldo de origen) no cambia;
--   · una anulada no vuelve;
--   · no se borran;
--   · lo imputado a un débito no supera su importe;
--   · una retención o percepción no se aplica por más de lo que vale, ni a otro impuesto, ni antes
--     de su período;
--   · el respaldo (declaración o documento) es del MISMO impuesto y período;
--   · «conciliado» exige evidencia según el medio (dinero: VEP o comprobante que detalla impuesto y
--     período; saldo de libre disponibilidad: la declaración que lo aplica) y nunca supera lo que
--     informa la DDJJ vigente ni lo que detalla el documento.
create or replace function public.fin_impuesto_cancelacion_controlar() returns trigger
language plpgsql set search_path = public, pg_catalog as $fn$
declare
  v_mov bigint; v_usado bigint; v_ret record; v_perc record; v_dec record; v_imp record; v_tope bigint; v_grupo text; v_vig uuid;
begin
  if tg_op = 'DELETE' then raise exception 'Las cancelaciones no se borran: se anulan'; end if;
  if tg_op = 'UPDATE' then
    if old.anulado_at is not null then raise exception 'La cancelación está anulada'; end if;
    if (new.clave, new.impuesto, new.periodo, new.concepto, new.medio, new.fecha, new.importe_c, new.movimiento_id, new.retencion_id, new.percepcion_id, new.creado_por, new.created_at)
       is distinct from (old.clave, old.impuesto, old.periodo, old.concepto, old.medio, old.fecha, old.importe_c, old.movimiento_id, old.retencion_id, old.percepcion_id, old.creado_por, old.created_at) then
      raise exception 'Una cancelación no se edita: anulala y registrá otra';
    end if;
    if old.estado = 'conciliado' and new.estado = 'pendiente' then raise exception 'Una cancelación conciliada no vuelve a pendiente: anulala y registrá otra'; end if;
    if new.anulado_at is not null then return new; end if;   -- anular no necesita más controles
  end if;
  -- Restauración de un respaldo: una fila ya anulada se vuelve a insertar tal cual, sin recontar.
  if tg_op = 'INSERT' and new.anulado_at is not null then return new; end if;

  -- Origen del importe ------------------------------------------------------------------------
  if new.movimiento_id is not null then
    select importe_c into v_mov from public.fin_movimientos where id = new.movimiento_id for update;   -- serializa imputaciones concurrentes
    if v_mov is null then raise exception 'Movimiento inexistente'; end if;
    if v_mov >= 0 then raise exception 'Sólo un débito bancario puede cancelar un impuesto'; end if;
    select coalesce(sum(importe_c), 0) into v_usado from public.fin_impuesto_cancelaciones
     where movimiento_id = new.movimiento_id and anulado_at is null and id <> new.id;
    if v_usado + new.importe_c > -v_mov then
      raise exception 'Lo imputado (%) supera el débito bancario (%)', v_usado + new.importe_c, -v_mov;
    end if;
  end if;
  if new.retencion_id is not null then
    select impuesto, importe_c, fecha, anulado_at into v_ret from public.fact_retenciones where id = new.retencion_id;
    if not found or v_ret.anulado_at is not null then raise exception 'Retención inexistente o anulada'; end if;
    if v_ret.impuesto <> new.impuesto then raise exception 'La retención es de % y la cancelación de %', v_ret.impuesto, new.impuesto; end if;
    if new.importe_c > v_ret.importe_c then raise exception 'Se aplica más de lo retenido'; end if;
    if v_ret.fecha is not null and new.periodo < date_trunc('month', v_ret.fecha)::date then
      raise exception 'Una retención no se computa en un período anterior a la fecha en que se sufrió';
    end if;
  end if;
  if new.percepcion_id is not null then
    select c.libro, c.perc_iva_c, l.periodo into v_perc from public.fin_iva_comprobantes c join public.fin_iva_libros l on l.id = c.libro_id where c.id = new.percepcion_id;
    if not found or v_perc.libro <> 'compras' then raise exception 'La percepción debe ser un comprobante de compras'; end if;
    if new.impuesto <> 'iva' then raise exception 'Por ahora sólo se registran percepciones de IVA'; end if;
    if new.importe_c > v_perc.perc_iva_c then raise exception 'Se aplica más de lo percibido'; end if;
    if new.periodo < v_perc.periodo then raise exception 'Una percepción no se computa en un período anterior al de su comprobante'; end if;
  end if;

  -- Respaldo: siempre del MISMO impuesto y período ----------------------------------------------
  if new.declaracion_id is not null then
    select impuesto, periodo, importacion_id into v_dec from public.fin_impuesto_declaraciones where id = new.declaracion_id;
    if not found then raise exception 'Declaración inexistente'; end if;
    if v_dec.impuesto <> new.impuesto or v_dec.periodo <> new.periodo then
      raise exception 'La declaración respaldatoria es de % %, no de % %', v_dec.impuesto, to_char(v_dec.periodo, 'MM/YYYY'), new.impuesto, to_char(new.periodo, 'MM/YYYY');
    end if;
  end if;
  if new.importacion_id is not null then
    select tipo, controles into v_imp from public.fin_importaciones where id = new.importacion_id;
    if not found or v_imp.tipo not in ('respaldo_fiscal', 'ddjj') then raise exception 'El respaldo debe ser un documento fiscal (VEP, constancia o declaración)'; end if;
    if v_imp.tipo = 'ddjj' then
      if not exists (select 1 from public.fin_impuesto_declaraciones d where d.importacion_id = new.importacion_id and d.impuesto = new.impuesto and d.periodo = new.periodo) then
        raise exception 'La declaración respaldatoria no es de ese impuesto y período';
      end if;
    elsif new.estado = 'conciliado' then
      -- El documento debe detallar el impuesto y el período ({items: [{impuesto, periodo, importe_c}]}),
      -- y lo conciliado contra él no puede superar lo que dice para ese impuesto y período.
      select coalesce(sum((i->>'importe_c')::bigint), 0) into v_tope
        from jsonb_array_elements(coalesce(v_imp.controles->'items', '[]'::jsonb)) i
       where i->>'impuesto' = new.impuesto and (i->>'periodo')::date = new.periodo;
      if v_tope = 0 then raise exception 'El documento no detalla un pago de % del período %', new.impuesto, to_char(new.periodo, 'MM/YYYY'); end if;
      select coalesce(sum(importe_c), 0) into v_usado from public.fin_impuesto_cancelaciones
       where importacion_id = new.importacion_id and impuesto = new.impuesto and periodo = new.periodo and estado = 'conciliado' and anulado_at is null and id <> new.id;
      if v_usado + new.importe_c > v_tope then
        raise exception 'Lo conciliado (%) supera lo que el documento detalla para ese impuesto y período (%)', v_usado + new.importe_c, v_tope;
      end if;
    end if;
  end if;

  -- Conciliado = evidencia suficiente según el medio, y nunca más de lo que dice la DDJJ vigente --
  if new.estado = 'conciliado' then
    if new.medio = 'dinero' and not exists (select 1 from public.fin_importaciones where id = new.importacion_id and tipo = 'respaldo_fiscal') then
      raise exception 'Un pago en dinero se concilia con el VEP o comprobante que detalla impuesto y período';
    end if;
    if new.medio = 'saldo_libre_disponibilidad' and new.declaracion_id is null then
      raise exception 'El uso de saldo de libre disponibilidad se concilia con la declaración que lo aplica';
    end if;
    v_grupo := case new.medio when 'retencion' then 'retenciones' when 'percepcion' then 'percepciones'
      when 'saldo_libre_disponibilidad' then 'saldo_ld_utilizado' when 'pago_a_cuenta' then 'pagos_a_cuenta'
      else case when new.concepto = 'saldo_declaracion' then 'saldo_a_pagar' end end;
    select id into v_vig from public.fin_impuesto_declaraciones where impuesto = new.impuesto and periodo = new.periodo order by secuencia desc limit 1;
    if v_grupo is not null and v_vig is not null then
      select coalesce(sum(importe_c), 0) into v_tope from public.fin_impuesto_conceptos where declaracion_id = v_vig and concepto = v_grupo;
      select coalesce(sum(c.importe_c), 0) into v_usado from public.fin_impuesto_cancelaciones c
       where c.impuesto = new.impuesto and c.periodo = new.periodo and c.estado = 'conciliado' and c.anulado_at is null and c.id <> new.id
         and (case c.medio when 'retencion' then 'retenciones' when 'percepcion' then 'percepciones'
              when 'saldo_libre_disponibilidad' then 'saldo_ld_utilizado' when 'pago_a_cuenta' then 'pagos_a_cuenta'
              else case when c.concepto = 'saldo_declaracion' then 'saldo_a_pagar' end end) = v_grupo;
      if v_usado + new.importe_c > v_tope then
        raise exception 'Lo conciliado como % (%) supera lo que informa la declaración vigente (%)', v_grupo, v_usado + new.importe_c, v_tope;
      end if;
    end if;
  end if;
  return new;
end $fn$;
revoke all on function public.fin_impuesto_cancelacion_controlar() from public, anon, authenticated;
drop trigger if exists fin_impuesto_cancelaciones_controlar on public.fin_impuesto_cancelaciones;
create trigger fin_impuesto_cancelaciones_controlar before insert or update or delete on public.fin_impuesto_cancelaciones
  for each row execute function public.fin_impuesto_cancelacion_controlar();

-- 3) Permisos ---------------------------------------------------------------------------------
do $do$
declare t text;
begin
  foreach t in array array['fin_iva_libros', 'fin_iva_comprobantes', 'fin_impuesto_declaraciones', 'fin_impuesto_conceptos', 'fin_impuesto_cancelaciones'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated, service_role', t);
    execute format('drop policy if exists %I on public.%I', t || '_titular', t);
    execute format('drop policy if exists %I on public.%I', t || '_bloqueo', t);
    execute format('create policy %I on public.%I as restrictive for all to authenticated using (public.acceso_habilitado_actual()) with check (public.acceso_habilitado_actual())', t || '_bloqueo', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.fin_puede_actual())', t || '_titular', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $do$;

-- 4) RPC ----------------------------------------------------------------------------------------
-- Guarda un Libro IVA ya leído por el servidor (comprobantes con CUIT en HMAC y contraparte cifrada).
--   · Idempotente: el mismo archivo (misma importación) devuelve lo ya guardado.
--   · Otra presentación del mismo período y secuencia se rechaza: una rectificativa lleva otra
--     secuencia.
--   · Bloqueante: la suma de los comprobantes tiene que dar el débito y el crédito del XML.
--   · Las ventas se vinculan a Facturación y las diferencias se informan, sin corregir nada.
create or replace function public.fin_iva_libro_guardar(p_importacion_id uuid, p_libro jsonb, p_filas jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_catalog as $fn$
declare
  v_imp public.fin_importaciones; v_id uuid; v_otro uuid; f jsonb; v_deb bigint; v_cred bigint; v_perc bigint;
  v_periodo date := (p_libro->>'periodo')::date; v_sec int := (p_libro->>'secuencia')::int;
  v_dif jsonb; v_vinc int; v_nv int; v_nc int;
begin
  perform public.fin_exigir();
  select * into v_imp from public.fin_importaciones where id = p_importacion_id;
  if v_imp.id is null or v_imp.tipo <> 'libro_iva' then raise exception 'Importación inexistente o de otro tipo'; end if;
  select id into v_id from public.fin_iva_libros where importacion_id = p_importacion_id;
  if v_id is null then
    select id into v_otro from public.fin_iva_libros where periodo = v_periodo and secuencia = v_sec;
    if v_otro is not null then
      raise exception 'Ya hay un Libro IVA de % con secuencia %: una rectificativa lleva otra secuencia', to_char(v_periodo, 'MM/YYYY'), v_sec;
    end if;
    insert into public.fin_iva_libros (importacion_id, periodo, secuencia, debito_fiscal_c, credito_fiscal_c, compras_no_fiscal_c, totales)
    values (p_importacion_id, v_periodo, v_sec, (p_libro->>'debito_fiscal_c')::bigint, (p_libro->>'credito_fiscal_c')::bigint,
            coalesce((p_libro->>'compras_no_fiscal_c')::bigint, 0), coalesce(p_libro->'totales', '{}'::jsonb))
    returning id into v_id;
    for f in select * from jsonb_array_elements(p_filas) loop
      insert into public.fin_iva_comprobantes (libro_id, libro, n, clave, fecha, tipo, punto_venta, numero, numero_hasta, cuit_hmac, contraparte_cifrada,
        moneda, cotizacion, neto_c, iva_c, credito_computable_c, no_gravado_c, exento_c, perc_iva_c, perc_nacionales_c, perc_iibb_c, municipales_c,
        internos_c, otros_tributos_c, total_c, alicuotas, fact_comprobante_id)
      values (v_id, f->>'libro', (f->>'n')::int, f->>'clave', (f->>'fecha')::date, (f->>'tipo')::int, (f->>'punto_venta')::int, (f->>'numero')::bigint,
        nullif(f->>'numero_hasta', '')::bigint, nullif(f->>'cuit_hmac', ''), nullif(f->>'contraparte_cifrada', ''),
        coalesce(f->>'moneda', 'PES'), coalesce((f->>'cotizacion')::numeric, 1),
        coalesce((f->>'neto_c')::bigint, 0), coalesce((f->>'iva_c')::bigint, 0),
        case when f->>'libro' = 'compras' then coalesce((f->>'credito_computable_c')::bigint, 0) end,
        coalesce((f->>'no_gravado_c')::bigint, 0), coalesce((f->>'exento_c')::bigint, 0), coalesce((f->>'perc_iva_c')::bigint, 0),
        coalesce((f->>'perc_nacionales_c')::bigint, 0), coalesce((f->>'perc_iibb_c')::bigint, 0), coalesce((f->>'municipales_c')::bigint, 0),
        coalesce((f->>'internos_c')::bigint, 0), coalesce((f->>'otros_tributos_c')::bigint, 0), (f->>'total_c')::bigint,
        coalesce(f->'alicuotas', '[]'::jsonb),
        case when f->>'libro' = 'ventas' then (select c.id from public.fact_comprobantes c
          where c.ambiente = 'produccion' and c.tipo = (f->>'tipo')::int and c.punto_venta = (f->>'punto_venta')::int and c.numero = (f->>'numero')::bigint limit 1) end);
    end loop;
    -- Control contra el XML. Las notas de crédito vienen en negativo: las de compras restituyen
    -- débito y las de ventas restituyen crédito.
    select coalesce(sum(case when libro = 'ventas' and iva_c > 0 then iva_c when libro = 'compras' and iva_c < 0 then -iva_c else 0 end), 0),
           coalesce(sum(case when libro = 'compras' and credito_computable_c > 0 then credito_computable_c when libro = 'ventas' and iva_c < 0 then -iva_c else 0 end), 0),
           coalesce(sum(case when libro = 'compras' then perc_iva_c else 0 end), 0),
           count(*) filter (where libro = 'ventas'), count(*) filter (where libro = 'compras')
      into v_deb, v_cred, v_perc, v_nv, v_nc
      from public.fin_iva_comprobantes where libro_id = v_id;
    if v_deb <> (p_libro->>'debito_fiscal_c')::bigint or v_cred <> (p_libro->>'credito_fiscal_c')::bigint then
      raise exception 'Los comprobantes no suman lo declarado en el libro (débito % contra %, crédito % contra %). No se importó nada.',
        v_deb, p_libro->>'debito_fiscal_c', v_cred, p_libro->>'credito_fiscal_c';
    end if;
    insert into public.fin_impuesto_conceptos (impuesto, periodo, concepto, importe_c, naturaleza, libro_id) values
      ('iva', v_periodo, 'debito_fiscal', v_deb, 'preliminar', v_id),
      ('iva', v_periodo, 'credito_fiscal', v_cred, 'preliminar', v_id),
      ('iva', v_periodo, 'percepciones', greatest(v_perc, 0), 'preliminar', v_id);
    update public.fin_importaciones set leidos = v_nv + v_nc, nuevos = v_nv + v_nc, desde = v_periodo,
      hasta = (v_periodo + interval '1 month - 1 day')::date where id = p_importacion_id;
  end if;
  -- Ventas contra Facturación: vínculo y diferencias (sólo se informan).
  select count(*) filter (where c.fact_comprobante_id is not null),
         coalesce(jsonb_agg(jsonb_build_object('clave', c.clave, 'libro_neto_c', c.neto_c, 'libro_iva_c', c.iva_c,
           'fact_neto_c', fc.neto_c * sign(c.neto_c), 'fact_iva_c', fc.iva_c * sign(c.iva_c), 'vinculada', fc.id is not null))
           filter (where fc.id is null or abs(c.neto_c) <> fc.neto_c or abs(c.iva_c) <> fc.iva_c), '[]'::jsonb)
    into v_vinc, v_dif
    from public.fin_iva_comprobantes c left join public.fact_comprobantes fc on fc.id = c.fact_comprobante_id
   where c.libro_id = v_id and c.libro = 'ventas';
  return jsonb_build_object('libro_id', v_id, 'ventas_vinculadas', v_vinc, 'diferencias_facturacion', v_dif,
    'comprobantes', (select count(*) from public.fin_iva_comprobantes where libro_id = v_id));
end $fn$;
revoke all on function public.fin_iva_libro_guardar(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.fin_iva_libro_guardar(uuid, jsonb, jsonb) to authenticated;

-- Guarda una declaración jurada con sus conceptos.
--   · Idempotente por archivo.
--   · Una rectificativa es otra secuencia y debe ser mayor que la última; la anterior se conserva.
create or replace function public.fin_impuesto_declaracion_guardar(p_importacion_id uuid, p_ddjj jsonb, p_conceptos jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_catalog as $fn$
declare v_imp public.fin_importaciones; v_id uuid; v_max int; c jsonb;
  v_impuesto text := p_ddjj->>'impuesto'; v_periodo date := (p_ddjj->>'periodo')::date; v_sec int := (p_ddjj->>'secuencia')::int;
begin
  perform public.fin_exigir();
  select * into v_imp from public.fin_importaciones where id = p_importacion_id;
  if v_imp.id is null or v_imp.tipo <> 'ddjj' then raise exception 'Importación inexistente o de otro tipo'; end if;
  select id into v_id from public.fin_impuesto_declaraciones where importacion_id = p_importacion_id;
  if v_id is not null then return jsonb_build_object('declaracion_id', v_id, 'ya_cargada', true); end if;
  select max(secuencia) into v_max from public.fin_impuesto_declaraciones where impuesto = v_impuesto and periodo = v_periodo;
  if v_max is not null and v_sec <= v_max then
    raise exception 'Ya hay una declaración de % con secuencia %: la rectificativa debe tener una secuencia mayor', to_char(v_periodo, 'MM/YYYY'), v_max;
  end if;
  insert into public.fin_impuesto_declaraciones (importacion_id, impuesto, formulario, periodo, secuencia, presentada_el, transaccion)
  values (p_importacion_id, v_impuesto, p_ddjj->>'formulario', v_periodo, v_sec, nullif(p_ddjj->>'presentada_el', '')::date, nullif(p_ddjj->>'transaccion', ''))
  returning id into v_id;
  for c in select * from jsonb_array_elements(p_conceptos) loop
    insert into public.fin_impuesto_conceptos (impuesto, periodo, concepto, importe_c, naturaleza, declaracion_id)
    values (v_impuesto, v_periodo, c->>'concepto', (c->>'importe_c')::bigint, 'real', v_id);
  end loop;
  return jsonb_build_object('declaracion_id', v_id, 'ya_cargada', false);
end $fn$;
revoke all on function public.fin_impuesto_declaracion_guardar(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.fin_impuesto_declaracion_guardar(uuid, jsonb, jsonb) to authenticated;

-- Registra una cancelación. Es idempotente por `clave`: la misma clave devuelve la cancelación
-- ya registrada. Los controles están en el trigger.
create or replace function public.fin_impuesto_cancelacion_registrar(p jsonb)
returns uuid language plpgsql security definer set search_path = public, pg_catalog as $fn$
declare v_id uuid;
begin
  perform public.fin_exigir();
  select id into v_id from public.fin_impuesto_cancelaciones where clave = (p->>'clave')::uuid;
  if v_id is not null then return v_id; end if;
  insert into public.fin_impuesto_cancelaciones (clave, impuesto, periodo, concepto, medio, fecha, importe_c, movimiento_id, retencion_id, percepcion_id,
    declaracion_id, importacion_id, estado, nota)
  values ((p->>'clave')::uuid, p->>'impuesto', (p->>'periodo')::date, p->>'concepto', p->>'medio', (p->>'fecha')::date, (p->>'importe_c')::bigint,
    nullif(p->>'movimiento_id', '')::uuid, nullif(p->>'retencion_id', '')::uuid, nullif(p->>'percepcion_id', '')::uuid,
    nullif(p->>'declaracion_id', '')::uuid, nullif(p->>'importacion_id', '')::uuid, coalesce(p->>'estado', 'pendiente'), nullif(p->>'nota', ''))
  returning id into v_id;
  return v_id;
end $fn$;
revoke all on function public.fin_impuesto_cancelacion_registrar(jsonb) from public, anon;
grant execute on function public.fin_impuesto_cancelacion_registrar(jsonb) to authenticated;

-- Concilia una cancelación pendiente agregando su respaldo (VEP, constancia o declaración).
create or replace function public.fin_impuesto_cancelacion_conciliar(p_id uuid, p_importacion_id uuid, p_declaracion_id uuid, p_nota text)
returns void language plpgsql security definer set search_path = public, pg_catalog as $fn$
begin
  perform public.fin_exigir();
  update public.fin_impuesto_cancelaciones
     set importacion_id = coalesce(p_importacion_id, importacion_id), declaracion_id = coalesce(p_declaracion_id, declaracion_id),
         estado = 'conciliado', nota = coalesce(nullif(trim(p_nota), ''), nota)
   where id = p_id and anulado_at is null;
  if not found then raise exception 'no encontrado' using errcode = 'P0002'; end if;
end $fn$;
revoke all on function public.fin_impuesto_cancelacion_conciliar(uuid, uuid, uuid, text) from public, anon;
grant execute on function public.fin_impuesto_cancelacion_conciliar(uuid, uuid, uuid, text) to authenticated;

-- Anula una cancelación conservando la fila y quién, cuándo y por qué la anuló.
create or replace function public.fin_impuesto_cancelacion_anular(p_id uuid, p_motivo text)
returns void language plpgsql security definer set search_path = public, pg_catalog as $fn$
begin
  perform public.fin_exigir();
  if coalesce(trim(p_motivo), '') = '' then raise exception 'Indicá el motivo de la anulación'; end if;
  update public.fin_impuesto_cancelaciones set anulado_at = now(), anulado_por = auth.uid(), anulado_motivo = trim(p_motivo)
   where id = p_id and anulado_at is null;
  if not found then raise exception 'no encontrado' using errcode = 'P0002'; end if;
end $fn$;
revoke all on function public.fin_impuesto_cancelacion_anular(uuid, text) from public, anon;
grant execute on function public.fin_impuesto_cancelacion_anular(uuid, text) to authenticated;

-- 5) Vistas (security_invoker: corren con los permisos de quien consulta) ---------------------
-- La presentación vigente de cada período es la de mayor secuencia; las anteriores siguen guardadas.
create or replace view public.fin_iva_libros_vigentes with (security_invoker = true) as
  select distinct on (periodo) * from public.fin_iva_libros order by periodo, secuencia desc;
create or replace view public.fin_impuesto_declaraciones_vigentes with (security_invoker = true) as
  select distinct on (impuesto, periodo) * from public.fin_impuesto_declaraciones order by impuesto, periodo, secuencia desc;
-- El mismo comprobante en libros vigentes de períodos distintos (posible duplicación).
create or replace view public.fin_iva_comprobantes_repetidos with (security_invoker = true) as
  select c.libro, c.clave, count(*)::int as veces, array_agg(l.periodo order by l.periodo) as periodos
    from public.fin_iva_comprobantes c join public.fin_iva_libros_vigentes l on l.id = c.libro_id
   group by c.libro, c.clave having count(*) > 1;
do $do$
declare v text;
begin
  foreach v in array array['fin_iva_libros_vigentes', 'fin_impuesto_declaraciones_vigentes', 'fin_iva_comprobantes_repetidos'] loop
    execute format('revoke all on public.%I from public, anon, authenticated, service_role', v);
    execute format('grant select on public.%I to authenticated', v);
  end loop;
end $do$;

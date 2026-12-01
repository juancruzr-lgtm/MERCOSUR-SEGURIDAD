-- ============================================================================
-- 20261231100000 · QR genéricos pre-impresos ("stock") para puntos de ronda
-- ============================================================================
--
-- Aplicada en producción el 01/12/2026 (migraciones rondas_qr_stock_generico +
-- rondas_qr_stock_acepta_escaneo; este archivo es el estado final de ambas).
--
-- Los supervisores llevan carteles impresos SIN asignar. Al crear (o mover) un
-- punto, pegan uno y lo escanean desde la app; la asignación copia el token
-- del stock a ronda_punto_qr. Desde ahí el flujo del vigilador
-- (validar_qr_ronda_punto) es exactamente el mismo que con un QR generado.
--
-- Cambio de puesto: se escanea otro cartel con p_regenerar = true; el anterior
-- queda revocado al instante. Sin cartel, el punto sigue valiendo por GPS/foto.
--
-- Lote L1 (100 carteles) cargado aparte: los tokens son credenciales y NO se
-- versionan en el repositorio.

create table if not exists public.ronda_qr_stock (
  id                 uuid primary key default gen_random_uuid(),
  lote               text not null,
  numero             integer not null,
  codigo_corto       text not null unique check (codigo_corto ~ '^[0-9A-F]{6}$'),
  token              text not null unique check (token ~ '^[0-9a-f]{64}$'),
  estado             text not null default 'libre' check (estado in ('libre','asignado','anulado')),
  ronda_punto_qr_id  uuid references public.ronda_punto_qr(id) on delete set null,
  asignado_por       uuid references public.usuarios(id),
  asignado_at        timestamptz,
  created_at         timestamptz not null default now(),
  unique (lote, numero)
);

-- Sólo se accede por la función SECURITY DEFINER: RLS sin políticas.
alter table public.ronda_qr_stock enable row level security;
revoke all on public.ronda_qr_stock from anon, authenticated;

-- p_codigo_corto acepta lo escaneado ("MSQR1.<token>"), el token solo, o el
-- código corto de 6 (carga manual desde el SQL editor).
create or replace function public.asignar_qr_stock_ronda_punto(
  p_ronda_punto_id uuid,
  p_codigo_corto   text,
  p_regenerar      boolean default false
) returns jsonb
language plpgsql
security definer
set search_path to 'public', 'pg_catalog'
as $function$
declare
  v_punto   record;
  v_activa  record;
  v_stock   record;
  v_usuario uuid;
  v_entrada text := btrim(coalesce(p_codigo_corto, ''));
  v_id      uuid;
begin
  -- Desde la app: usuario autenticado con permiso sobre el objetivo.
  -- Desde el SQL editor (session_user = postgres): carga administrativa.
  if auth.uid() is null and session_user <> 'postgres' then
    return jsonb_build_object('contexto', 'sin_usuario');
  end if;

  if upper(left(v_entrada, 6)) = 'MSQR1.' then
    v_entrada := substr(v_entrada, 7);
  end if;

  select rp.id, rp.ronda_base_id, rb.objetivo_id
    into v_punto
    from public.ronda_puntos rp
    join public.rondas_base rb on rb.id = rp.ronda_base_id
   where rp.id = p_ronda_punto_id
   for update of rp;
  if not found then
    return jsonb_build_object('contexto', 'punto_no_encontrado');
  end if;

  if auth.uid() is not null then
    if not public.puede_administrar_rondas_objetivo(v_punto.objetivo_id) then
      return jsonb_build_object('contexto', 'sin_permiso');
    end if;
    v_usuario := public.rondas_usuario_actual_id();
  end if;

  if lower(v_entrada) ~ '^[0-9a-f]{64}$' then
    select s.* into v_stock from public.ronda_qr_stock s
     where s.token = lower(v_entrada) for update;
  elsif upper(v_entrada) ~ '^[0-9A-F]{6}$' then
    select s.* into v_stock from public.ronda_qr_stock s
     where s.codigo_corto = upper(v_entrada) for update;
  else
    return jsonb_build_object('contexto', 'codigo_invalido');
  end if;
  if not found then
    return jsonb_build_object('contexto', 'codigo_inexistente');
  end if;
  if v_stock.estado <> 'libre' then
    return jsonb_build_object('contexto', 'codigo_ya_usado', 'estado', v_stock.estado);
  end if;

  select q.id, q.codigo_corto into v_activa
    from public.ronda_punto_qr q
   where q.ronda_punto_id = p_ronda_punto_id and q.activo;

  if found and not coalesce(p_regenerar, false) then
    return jsonb_build_object('contexto', 'qr_ya_activo',
      'qr', jsonb_build_object('codigo_corto', v_activa.codigo_corto));
  end if;

  if found then
    update public.ronda_punto_qr
       set activo = false, revocado_por = v_usuario, revocado_at = now()
     where id = v_activa.id;
  end if;

  insert into public.ronda_punto_qr (ronda_punto_id, token, codigo_corto, creado_por)
  values (p_ronda_punto_id, v_stock.token, v_stock.codigo_corto, v_usuario)
  returning id into v_id;

  update public.ronda_qr_stock
     set estado = 'asignado', ronda_punto_qr_id = v_id,
         asignado_por = v_usuario, asignado_at = now()
   where id = v_stock.id;

  insert into public.ronda_puntos_auditoria (
    ronda_punto_id, ronda_base_id, campo, valor_anterior, valor_nuevo,
    origen, firma, modificado_por
  ) values (
    p_ronda_punto_id, v_punto.ronda_base_id, 'qr_credencial',
    case when v_activa.id is null then null
         else 'activo:' || v_activa.codigo_corto || ':' || substr(v_activa.id::text, 1, 8) end,
    'stock:' || v_stock.lote || '-' || v_stock.numero || ':' || v_stock.codigo_corto || ':' || substr(v_id::text, 1, 8),
    'manual', null, v_usuario
  );

  return jsonb_build_object(
    'contexto', case when v_activa.id is null then 'asignado' else 'reasignado' end,
    'qr', jsonb_build_object('id', v_id, 'codigo_corto', v_stock.codigo_corto,
                             'lote', v_stock.lote, 'numero', v_stock.numero)
  );
end;
$function$;

revoke all on function public.asignar_qr_stock_ronda_punto(uuid, text, boolean) from public, anon;
grant execute on function public.asignar_qr_stock_ronda_punto(uuid, text, boolean) to authenticated;

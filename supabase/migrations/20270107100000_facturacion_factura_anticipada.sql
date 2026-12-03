-- Facturación anticipada (C&E): el cliente paga el servicio antes de recibirlo.
-- Desde el mes indicado en factura_anticipada_desde (YYYY-MM), la factura de cada mes se hace DURANTE ese mes con las
-- horas PROGRAMADAS; en la factura del mes siguiente va el ajuste reales − facturadas por adelantado.
-- Para eso, el seguro de períodos deja escribir prefacturas del MES EN CURSO sólo a esos contratos (y sólo prefacturas:
-- las horas reales del mes siguen protegidas hasta que venza). Sin dato (null) el contrato se factura como siempre.
alter table public.fact_contratos add column if not exists factura_anticipada_desde text
  check (factura_anticipada_desde is null or factura_anticipada_desde ~ '^[0-9]{4}-(0[1-9]|1[0-2])$');

-- ── Condiciones del contrato: mismo cuerpo que 20261214110000 + factura_anticipada_desde ──────────────────────
create or replace function public.fact_contrato_condiciones_guardar(p_contrato_id uuid, p_datos jsonb)
returns void language plpgsql security definer set search_path = public, pg_catalog as $fn$
declare v_actor uuid := public.facturacion_gate(); k public.fact_contratos;
begin
  select * into k from public.fact_contratos where id = p_contrato_id for update;
  if k.id is null then raise exception 'Contrato inexistente'; end if;
  update public.fact_contratos set
    dias_vencimiento = case when p_datos ? 'dias_vencimiento' then nullif(p_datos->>'dias_vencimiento', '')::int else dias_vencimiento end,
    pago_evento = case when p_datos ? 'pago_evento' then nullif(p_datos->>'pago_evento', '') else pago_evento end,
    pago_dia_mes = case when p_datos ? 'pago_dia_mes' then nullif(p_datos->>'pago_dia_mes', '')::int else pago_dia_mes end,
    mora_tasa = case when p_datos ? 'mora_tasa' then nullif(p_datos->>'mora_tasa', '')::numeric else mora_tasa end,
    mora_tasa_periodo = case when p_datos ? 'mora_tasa_periodo' then nullif(p_datos->>'mora_tasa_periodo', '') else mora_tasa_periodo end,
    mora_metodo = case when p_datos ? 'mora_metodo' then nullif(p_datos->>'mora_metodo', '') else mora_metodo end,
    mora_gracia_dias = case when p_datos ? 'mora_gracia_dias' then coalesce(nullif(p_datos->>'mora_gracia_dias', '')::int, 0) else mora_gracia_dias end,
    mora_condiciones = case when p_datos ? 'mora_condiciones' then nullif(trim(p_datos->>'mora_condiciones'), '') else mora_condiciones end,
    mora_tasa_tipo = case when p_datos ? 'mora_tasa_tipo' then nullif(p_datos->>'mora_tasa_tipo', '') else mora_tasa_tipo end,
    mora_tasa_factor = case when p_datos ? 'mora_tasa_factor' then nullif(p_datos->>'mora_tasa_factor', '')::numeric else mora_tasa_factor end,
    factura_anticipada_desde = case when p_datos ? 'factura_anticipada_desde' then nullif(p_datos->>'factura_anticipada_desde', '') else factura_anticipada_desde end,
    condiciones_documento_id = case when p_datos ? 'condiciones_documento_id' then nullif(p_datos->>'condiciones_documento_id', '')::uuid else condiciones_documento_id end,
    version = version + 1, actualizado_por = v_actor, updated_at = now()
  where id = p_contrato_id;
  perform public.fact_registrar('contrato', p_contrato_id, 'condiciones_comerciales', jsonb_build_object('nuevas', p_datos,
    'anteriores', jsonb_build_object('dias_vencimiento', k.dias_vencimiento, 'pago_evento', k.pago_evento, 'pago_dia_mes', k.pago_dia_mes,
      'mora_tasa', k.mora_tasa, 'mora_tasa_periodo', k.mora_tasa_periodo, 'mora_metodo', k.mora_metodo, 'mora_gracia_dias', k.mora_gracia_dias,
      'mora_condiciones', k.mora_condiciones, 'mora_tasa_tipo', k.mora_tasa_tipo, 'mora_tasa_factor', k.mora_tasa_factor, 'factura_anticipada_desde', k.factura_anticipada_desde)), v_actor);
end $fn$;
revoke all on function public.fact_contrato_condiciones_guardar(uuid, jsonb) from public, anon;
grant execute on function public.fact_contrato_condiciones_guardar(uuid, jsonb) to authenticated, service_role;

-- ── Seguro de períodos: el mes en curso, sólo para contratos con factura anticipada ──────────────────────────
-- Mes vencido (o con excepción de Gerencia) como siempre; además, el mes actual (Argentina) si el contrato factura
-- por adelantado desde ese mes o antes. Nunca meses futuros.
create or replace function public.fact_periodo_escritura_habilitada_contrato(p_mes text, p_contrato_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_catalog as $fn$
  select public.fact_periodo_escritura_habilitada(p_mes)
      or (p_mes = public.fact_mes_actual()
          and exists (select 1 from public.fact_contratos k
                       where k.id = p_contrato_id and k.estado = 'vigente'
                         and k.factura_anticipada_desde is not null and k.factura_anticipada_desde <= p_mes))
$fn$;
revoke all on function public.fact_periodo_escritura_habilitada_contrato(text, uuid) from public, anon;
grant execute on function public.fact_periodo_escritura_habilitada_contrato(text, uuid) to authenticated;

-- Prefacturas: mismo cuerpo que la versión vigente + la excepción del contrato anticipado (horas: sin cambios).
create or replace function public.fact_periodo_proteger()
returns trigger language plpgsql security definer set search_path = public, pg_catalog as $fn$
declare v_mes text;
begin
  if tg_table_name = 'fact_prefacturas' then
    -- Descartar siempre se puede (no factura nada).
    if tg_op = 'UPDATE' and new.estado = 'descartada' then return new; end if;
    v_mes := coalesce(new.periodo_mes, to_char(new.periodo_hasta_excl - 1, 'YYYY-MM'));
    -- Factura anticipada: el mes en curso se puede facturar (horas programadas).
    if public.fact_periodo_escritura_habilitada_contrato(v_mes, new.contrato_id) then return new; end if;
  else
    -- Anular una aprobación siempre se puede.
    if tg_op = 'UPDATE' and new.estado <> 'aprobada' then return new; end if;
    -- Mes de facturación = el del último día del período comercial (calendario o corte).
    v_mes := to_char(new.periodo_hasta_excl - 1, 'YYYY-MM');
  end if;
  if public.fact_periodo_escritura_habilitada(v_mes) then return new; end if;
  raise exception 'Período protegido: % no está vencido (mes actual %). Se puede consultar, pero no aceptar horas, generar, recalcular, aprobar ni emitir. Gerencia puede habilitarlo con una excepción con motivo.',
    v_mes, public.fact_mes_actual() using errcode = '42501';
end $fn$;

-- Recalcular un contrato: mismo cuerpo que la versión vigente + la excepción del contrato anticipado.
create or replace function public.fact_operacion_iniciar(p_tipo text, p_mes text, p_contrato_id uuid default null)
returns uuid language plpgsql security definer set search_path = public, pg_catalog as $fn$
declare v_actor uuid := public.facturacion_gate(); v_id uuid; v_otra record;
begin
  if p_tipo not in ('recalculo_mes', 'recalculo_contrato') then raise exception 'Operación desconocida'; end if;
  if p_mes !~ '^\d{4}-(0[1-9]|1[0-2])$' then raise exception 'Mes inválido (YYYY-MM)'; end if;
  if not (public.fact_periodo_escritura_habilitada(p_mes)
          or (p_tipo = 'recalculo_contrato' and public.fact_periodo_escritura_habilitada_contrato(p_mes, p_contrato_id))) then
    raise exception 'Período protegido: % no está vencido (mes actual %)', p_mes, public.fact_mes_actual() using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtext('fact_operacion:' || p_mes));
  -- Una operación que no terminó en 10 minutos se da por perdida: resultado desconocido.
  update public.fact_operaciones set estado = 'sin_confirmar', terminada_at = now()
   where estado = 'en_curso' and iniciada_at < now() - interval '10 minutes';
  select o.*, trim(coalesce(u.nombre, '') || ' ' || coalesce(u.apellido, '')) quien into v_otra
    from public.fact_operaciones o left join public.usuarios u on u.id = o.iniciada_por
   where o.estado = 'en_curso' and o.mes = p_mes
     and (p_tipo = 'recalculo_mes' or o.tipo = 'recalculo_mes' or o.contrato_id = p_contrato_id)
   order by o.iniciada_at limit 1;
  if found then
    raise exception 'Ya hay un recálculo de % en curso (lo inició % a las %). Esperá a que termine.', p_mes, nullif(v_otra.quien, ''),
      to_char(v_otra.iniciada_at at time zone 'America/Argentina/Buenos_Aires', 'HH24:MI') using errcode = '55P03';
  end if;
  insert into public.fact_operaciones (tipo, mes, contrato_id, iniciada_por) values (p_tipo, p_mes, p_contrato_id, v_actor) returning id into v_id;
  return v_id;
end $fn$;

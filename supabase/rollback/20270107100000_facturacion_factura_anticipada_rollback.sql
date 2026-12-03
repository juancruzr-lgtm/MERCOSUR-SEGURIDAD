-- Rollback 20270107100000_facturacion_factura_anticipada: vuelve las condiciones del contrato a la versión 20261214110000 y quita la columna.
-- Al quitar la columna se pierde qué contratos facturan por adelantado (las prefacturas ya hechas no cambian).
-- Seguro de períodos: vuelve a las versiones previas (sin excepción por contrato anticipado).
create or replace function public.fact_periodo_proteger()
returns trigger language plpgsql security definer set search_path = public, pg_catalog as $fn$
declare v_mes text;
begin
  if tg_table_name = 'fact_prefacturas' then
    -- Descartar siempre se puede (no factura nada).
    if tg_op = 'UPDATE' and new.estado = 'descartada' then return new; end if;
    v_mes := coalesce(new.periodo_mes, to_char(new.periodo_hasta_excl - 1, 'YYYY-MM'));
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

create or replace function public.fact_operacion_iniciar(p_tipo text, p_mes text, p_contrato_id uuid default null)
returns uuid language plpgsql security definer set search_path = public, pg_catalog as $fn$
declare v_actor uuid := public.facturacion_gate(); v_id uuid; v_otra record;
begin
  if p_tipo not in ('recalculo_mes', 'recalculo_contrato') then raise exception 'Operación desconocida'; end if;
  if p_mes !~ '^\d{4}-(0[1-9]|1[0-2])$' then raise exception 'Mes inválido (YYYY-MM)'; end if;
  if not public.fact_periodo_escritura_habilitada(p_mes) then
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

drop function if exists public.fact_periodo_escritura_habilitada_contrato(text, uuid);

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
    condiciones_documento_id = case when p_datos ? 'condiciones_documento_id' then nullif(p_datos->>'condiciones_documento_id', '')::uuid else condiciones_documento_id end,
    version = version + 1, actualizado_por = v_actor, updated_at = now()
  where id = p_contrato_id;
  perform public.fact_registrar('contrato', p_contrato_id, 'condiciones_comerciales', jsonb_build_object('nuevas', p_datos,
    'anteriores', jsonb_build_object('dias_vencimiento', k.dias_vencimiento, 'pago_evento', k.pago_evento, 'pago_dia_mes', k.pago_dia_mes,
      'mora_tasa', k.mora_tasa, 'mora_tasa_periodo', k.mora_tasa_periodo, 'mora_metodo', k.mora_metodo, 'mora_gracia_dias', k.mora_gracia_dias,
      'mora_condiciones', k.mora_condiciones, 'mora_tasa_tipo', k.mora_tasa_tipo, 'mora_tasa_factor', k.mora_tasa_factor)), v_actor);
end $fn$;
revoke all on function public.fact_contrato_condiciones_guardar(uuid, jsonb) from public, anon;
grant execute on function public.fact_contrato_condiciones_guardar(uuid, jsonb) to authenticated, service_role;
alter table public.fact_contratos drop column if exists factura_anticipada_desde;

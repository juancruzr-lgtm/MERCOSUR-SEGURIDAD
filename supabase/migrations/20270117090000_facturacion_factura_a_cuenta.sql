-- Renumerada el 09/12/2026 desde 20270109100000 (número repetido con gastos_supervisores). Contenido sin cambios; en la base figura registrada con otra versión.
-- Servicio eventual (obra de pocos días): Facturación decide cuándo facturar, con «Factura a cuenta» (las horas
-- que elija, p. ej. el 50 % del presupuesto) y «Factura de cierre» (horas hechas menos lo facturado a cuenta).
-- Esos contratos no entran en la generación mensual (la app los saltea) y pueden escribir prefacturas del MES EN
-- CURSO (sólo prefacturas: las horas reales siguen protegidas). Sin la marca (false) todo sigue como siempre.
alter table public.fact_contratos add column if not exists factura_a_cuenta boolean not null default false;

-- ── Condiciones del contrato: mismo cuerpo que 20270107100000 + factura_a_cuenta ─────────────────────────────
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
    factura_a_cuenta = case when p_datos ? 'factura_a_cuenta' then coalesce(nullif(p_datos->>'factura_a_cuenta', '')::boolean, false) else factura_a_cuenta end,
    condiciones_documento_id = case when p_datos ? 'condiciones_documento_id' then nullif(p_datos->>'condiciones_documento_id', '')::uuid else condiciones_documento_id end,
    version = version + 1, actualizado_por = v_actor, updated_at = now()
  where id = p_contrato_id;
  perform public.fact_registrar('contrato', p_contrato_id, 'condiciones_comerciales', jsonb_build_object('nuevas', p_datos,
    'anteriores', jsonb_build_object('dias_vencimiento', k.dias_vencimiento, 'pago_evento', k.pago_evento, 'pago_dia_mes', k.pago_dia_mes,
      'mora_tasa', k.mora_tasa, 'mora_tasa_periodo', k.mora_tasa_periodo, 'mora_metodo', k.mora_metodo, 'mora_gracia_dias', k.mora_gracia_dias,
      'mora_condiciones', k.mora_condiciones, 'mora_tasa_tipo', k.mora_tasa_tipo, 'mora_tasa_factor', k.mora_tasa_factor,
      'factura_anticipada_desde', k.factura_anticipada_desde, 'factura_a_cuenta', k.factura_a_cuenta)), v_actor);
end $fn$;
revoke all on function public.fact_contrato_condiciones_guardar(uuid, jsonb) from public, anon;
grant execute on function public.fact_contrato_condiciones_guardar(uuid, jsonb) to authenticated, service_role;

-- ── Seguro de períodos: el mes en curso también para servicios eventuales ───────────────────────────────────
-- Mismo cuerpo que 20270107100000 + contratos con factura_a_cuenta. Nunca meses futuros.
create or replace function public.fact_periodo_escritura_habilitada_contrato(p_mes text, p_contrato_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_catalog as $fn$
  select public.fact_periodo_escritura_habilitada(p_mes)
      or (p_mes = public.fact_mes_actual()
          and exists (select 1 from public.fact_contratos k
                       where k.id = p_contrato_id and k.estado = 'vigente'
                         and ((k.factura_anticipada_desde is not null and k.factura_anticipada_desde <= p_mes)
                              or k.factura_a_cuenta)))
$fn$;
revoke all on function public.fact_periodo_escritura_habilitada_contrato(text, uuid) from public, anon;
grant execute on function public.fact_periodo_escritura_habilitada_contrato(text, uuid) to authenticated;

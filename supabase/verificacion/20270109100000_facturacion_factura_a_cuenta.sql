-- Verificación post-migración 20270109100000_facturacion_factura_a_cuenta. Sólo lectura; cada fila ok = true.
select 'columna factura_a_cuenta (no nula, false por defecto)' as control,
       exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'fact_contratos'
                and column_name = 'factura_a_cuenta' and is_nullable = 'NO' and column_default = 'false') as ok;
select 'condiciones aceptan factura_a_cuenta' as control,
       position('factura_a_cuenta' in pg_get_functiondef('public.fact_contrato_condiciones_guardar(uuid,jsonb)'::regprocedure)) > 0 as ok;
select 'condiciones sólo para authenticated' as control,
       has_function_privilege('authenticated', 'public.fact_contrato_condiciones_guardar(uuid, jsonb)', 'execute')
       and not has_function_privilege('anon', 'public.fact_contrato_condiciones_guardar(uuid, jsonb)', 'execute') as ok;
select 'excepción del mes en curso incluye servicios eventuales' as control,
       position('factura_a_cuenta' in pg_get_functiondef('public.fact_periodo_escritura_habilitada_contrato(text,uuid)'::regprocedure)) > 0
       and not has_function_privilege('anon', 'public.fact_periodo_escritura_habilitada_contrato(text, uuid)', 'execute') as ok;
select 'contrato anticipado (C&E) sigue habilitado en el mes en curso' as control,
       coalesce((select bool_and(public.fact_periodo_escritura_habilitada_contrato(public.fact_mes_actual(), k.id))
                   from public.fact_contratos k where k.estado = 'vigente' and k.factura_anticipada_desde <= public.fact_mes_actual()), true) as ok;
select 'contrato común sigue protegido en el mes en curso' as control,
       coalesce((select bool_and(not public.fact_periodo_escritura_habilitada_contrato(public.fact_mes_actual(), k.id))
                   from public.fact_contratos k where k.estado = 'vigente' and k.factura_anticipada_desde is null and not k.factura_a_cuenta), true)
       or public.fact_periodo_escritura_habilitada(public.fact_mes_actual()) as ok;
select 'mes futuro sigue protegido' as control,
       not public.fact_periodo_escritura_habilitada_contrato(to_char((now() at time zone 'America/Argentina/Buenos_Aires') + interval '2 months', 'YYYY-MM'), (select id from public.fact_contratos limit 1)) as ok;

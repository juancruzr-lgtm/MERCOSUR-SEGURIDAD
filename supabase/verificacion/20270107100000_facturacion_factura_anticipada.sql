-- Verificación post-migración 20270107100000_facturacion_factura_anticipada. Sólo lectura; cada fila ok = true.
select 'columna factura_anticipada_desde' as control,
       exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'fact_contratos' and column_name = 'factura_anticipada_desde') as ok;
select 'condiciones aceptan factura_anticipada_desde' as control,
       position('factura_anticipada_desde' in pg_get_functiondef('public.fact_contrato_condiciones_guardar(uuid,jsonb)'::regprocedure)) > 0 as ok;
select 'condiciones sólo para authenticated' as control,
       has_function_privilege('authenticated', 'public.fact_contrato_condiciones_guardar(uuid, jsonb)', 'execute')
       and not has_function_privilege('anon', 'public.fact_contrato_condiciones_guardar(uuid, jsonb)', 'execute') as ok;
select 'excepción por contrato anticipado' as control,
       to_regprocedure('public.fact_periodo_escritura_habilitada_contrato(text,uuid)') is not null
       and has_function_privilege('authenticated', 'public.fact_periodo_escritura_habilitada_contrato(text, uuid)', 'execute')
       and not has_function_privilege('anon', 'public.fact_periodo_escritura_habilitada_contrato(text, uuid)', 'execute') as ok;
select 'trigger de prefacturas usa la excepción' as control,
       position('fact_periodo_escritura_habilitada_contrato' in pg_get_functiondef('public.fact_periodo_proteger()'::regprocedure)) > 0 as ok;
select 'recalcular contrato usa la excepción' as control,
       position('fact_periodo_escritura_habilitada_contrato' in pg_get_functiondef('public.fact_operacion_iniciar(text,text,uuid)'::regprocedure)) > 0 as ok;
select 'mes futuro sigue protegido' as control,
       not public.fact_periodo_escritura_habilitada_contrato(to_char((now() at time zone 'America/Argentina/Buenos_Aires') + interval '2 months', 'YYYY-MM'), (select id from public.fact_contratos limit 1)) as ok;

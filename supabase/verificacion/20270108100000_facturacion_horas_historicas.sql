-- Verificación post-migración 20270108100000_facturacion_horas_historicas. Sólo lectura; cada fila ok = true.
select 'tabla con RLS' as control,
       coalesce((select relrowsecurity from pg_class where oid = to_regclass('public.fact_horas_historicas')), false) as ok;
select 'sin escritura directa' as control,
       not has_table_privilege('authenticated', 'public.fact_horas_historicas', 'insert')
       and not has_table_privilege('authenticated', 'public.fact_horas_historicas', 'update')
       and not has_table_privilege('anon', 'public.fact_horas_historicas', 'select') as ok;
select 'carga sólo para authenticated' as control,
       has_function_privilege('authenticated', 'public.fact_horas_historicas_cargar(jsonb, text)', 'execute')
       and not has_function_privilege('anon', 'public.fact_horas_historicas_cargar(jsonb, text)', 'execute') as ok;

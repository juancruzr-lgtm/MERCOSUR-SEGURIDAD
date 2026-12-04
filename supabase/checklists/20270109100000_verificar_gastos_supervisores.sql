-- Verificación de 20270109100000 (sólo lectura).
-- 1) La tabla existe con RLS activa.
select relname, relrowsecurity from pg_class where relname = 'gastos_supervisores';
-- 2) authenticated sólo puede leer (sin insert/update/delete); anon nada.
select grantee, privilege_type from information_schema.role_table_grants
 where table_schema = 'public' and table_name = 'gastos_supervisores' and grantee in ('anon','authenticated')
 order by 1, 2;
-- 3) Política de lectura sólo para Gerencia / admin pleno.
select policyname, cmd, qual from pg_policies where tablename = 'gastos_supervisores';
-- 4) Totales por mes y origen (control contra la planilla).
select to_char(fecha, 'YYYY-MM') mes, origen, count(*) n, sum(monto) total
  from public.gastos_supervisores where estado = 'registrado' group by 1, 2 order by 1, 2;

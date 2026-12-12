-- Post-migración 20270122090000 (sólo lectura).
select p.proname, p.prosecdef, has_function_privilege('anon', p.oid, 'execute') as anon_exec,
       has_function_privilege('authenticated', p.oid, 'execute') as auth_exec
  from pg_proc p where p.proname = 'reactivar_vigilador' and p.pronamespace = 'public'::regnamespace;
-- Esperado: prosecdef = true, anon_exec = false, auth_exec = true.
select conname, pg_get_constraintdef(oid) from pg_constraint
 where conrelid = 'public.solicitudes_admin'::regclass and contype = 'c';
-- Esperado: un único check de tipo que incluye 'reactivar_vigilador'.
select count(*) as reactivaciones from public.solicitudes_admin where tipo = 'reactivar_vigilador';

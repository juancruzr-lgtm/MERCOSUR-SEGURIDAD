-- Rollback de 20261224120000_evaluacion_vigiladores_avance.
--
-- Esta migración REEMPLAZÓ funciones de la Etapa 1 (20261223120000) por la
-- identidad correcta (usuarios.id en vez de auth.uid()) y AGREGÓ otras (Gerencia
-- evalúa, avance para Administración/Gerencia) + recreó la policy de lectura.
-- No hay un estado intermedio "sólo Etapa 1" sin reintroducir el bug de
-- identidad, así que revertir = quitar la capa de avance (funciones + policy).
-- Para volver a dejar SÓLO la Etapa 1, re-aplicá 20261223120000 después de esto.
-- NO toca la tabla evaluaciones_vigilador_supervisor ni sus datos (eso lo revierte
-- el rollback de la Etapa 1).

begin;

-- La policy depende de evaluacion_evaluador_actual(): va primero.
drop policy if exists "Supervisor ve sus evaluaciones; Administracion y Gerencia todas"
  on public.evaluaciones_vigilador_supervisor;

-- Orden seguro: primero las que llaman a las helpers de identidad.
drop function if exists public.evaluacion_vigiladores_avance(text);
drop function if exists public.evaluacion_vigiladores_mias();
drop function if exists public.evaluacion_vigilador_guardar(uuid, integer, integer, integer, integer, integer, integer, integer, text, text, text);
drop function if exists public.evaluacion_vigiladores_de_zona(uuid);
drop function if exists public.evaluacion_es_gerencia(uuid);
drop function if exists public.evaluacion_ve_todo_actual();
drop function if exists public.evaluacion_evaluador_actual();

notify pgrst, 'reload schema';

commit;

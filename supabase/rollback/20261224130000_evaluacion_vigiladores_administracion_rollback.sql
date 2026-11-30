-- Rollback de 20261224130000_evaluacion_vigiladores_administracion.
-- Esta migración agregó la helper evaluacion_es_administracion() y, con
-- create-or-replace, sumó a Administración dentro de evaluacion_vigiladores_de_zona
-- / _mias / _avance.
-- Para revertir del todo: re-aplicá la migración anterior 20261224120000
-- (restaura esas 3 funciones a Supervisor + Gerencia, SIN Administración) y recién
-- después corré este archivo para quitar la helper (así ninguna función queda
-- referenciando algo que ya no existe).
-- No toca datos: las evaluaciones cargadas quedan.

begin;

drop function if exists public.evaluacion_es_administracion(uuid);

notify pgrst, 'reload schema';

commit;

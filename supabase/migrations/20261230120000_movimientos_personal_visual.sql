-- Movimientos de empleados para Visual (JC 30/11): una función que devuelve los
-- ALTAS y BAJAS de un período [p_desde, p_hasta] para armar la planilla de
-- importación de personal de Visual (altas nuevas + bajas con su fecha para
-- inactivar). La usa la ruta app/api/liquidaciones/personal-visual (service_role).
--
-- ALTA = empleado (no supervisor/gerencia/administración, no prueba, no
-- excluir_visual) cuyo INGRESO cae en el período. Ingreso = fecha_ingreso del
-- legajo; si no está, el primer turno trabajado; si tampoco, la fecha de alta en
-- la app. Incluye inactivos (un ingreso del mes puede estar inactivo en la app).
-- BAJA = baja_laboral confirmada con fecha_baja en el período (lleva su fecha
-- para que Visual la inactive).

create or replace function public.movimientos_personal_visual(p_desde date, p_hasta date)
returns table (
  usuario_id uuid, legajo text, legajo_visual text, apellido text, nombre text, cuil text, dni text,
  cuenta_bancaria text, telefono text, email text, fecha_nacimiento date, nacionalidad text, fecha_ingreso date,
  domicilio_calle text, domicilio_numero text, domicilio_piso_depto text, domicilio_localidad text,
  domicilio_provincia text, domicilio_cp text, contacto_emergencia_telefono text,
  obra_social_nombre text, obra_social_codigo text, sueldo_base numeric, fecha_baja date, movimiento text
)
language sql
stable
security definer
set search_path = public, pg_catalog
as $fn$
  with pt as (
    select t.guardia_id, min(t.fecha) as primera
    from public.turnos t
    where coalesce(t.estado,'') <> 'anulado' and t.guardia_id is not null
    group by t.guardia_id
  ),
  sm as (
    select distinct on (s.usuario_id) s.usuario_id, s.importe
    from public.liquidacion_sueldo_mensual s
    where s.vigencia_hasta is null
    order by s.usuario_id, s.vigencia_desde desc
  )
  -- ALTAS (ingreso en el período)
  select u.id, u.legajo, null::text, u.apellido, u.nombre, u.cuil, u.dni,
    null::text, u.telefono, u.email, d.fecha_nacimiento, d.nacionalidad,
    coalesce(d.fecha_ingreso, pt.primera, u.created_at::date),
    d.domicilio_calle, d.domicilio_numero, d.domicilio_piso_depto, d.domicilio_localidad,
    d.domicilio_provincia, d.domicilio_cp, d.contacto_emergencia_telefono,
    d.obra_social_nombre, d.obra_social_codigo, sm.importe, null::date, 'alta'
  from public.usuarios u
  left join public.legajo_datos_personales d on d.empleado_id = u.id
  left join pt on pt.guardia_id = u.id
  left join sm on sm.usuario_id = u.id
  where coalesce(u.es_prueba, false) = false
    and coalesce(u.excluir_visual, false) = false
    and coalesce(u.puesto_organizacional, '') not in ('supervisor','jefe_supervisores','gerencia','administracion')
    and coalesce(d.fecha_ingreso, pt.primera, u.created_at::date) between p_desde and p_hasta

  union all

  -- BAJAS (fecha de baja en el período)
  select u.id, u.legajo, null::text, u.apellido, u.nombre, u.cuil, u.dni,
    null::text, u.telefono, u.email, d.fecha_nacimiento, d.nacionalidad,
    coalesce(d.fecha_ingreso, pt.primera, u.created_at::date),
    d.domicilio_calle, d.domicilio_numero, d.domicilio_piso_depto, d.domicilio_localidad,
    d.domicilio_provincia, d.domicilio_cp, d.contacto_emergencia_telefono,
    d.obra_social_nombre, d.obra_social_codigo, sm.importe, b.fecha_baja, 'baja'
  from public.baja_laboral b
  join public.usuarios u on u.id = b.empleado_id
  left join public.legajo_datos_personales d on d.empleado_id = u.id
  left join pt on pt.guardia_id = u.id
  left join sm on sm.usuario_id = u.id
  where b.estado = 'confirmada'
    and b.fecha_baja between p_desde and p_hasta
    and coalesce(u.excluir_visual, false) = false
$fn$;

-- Devuelve dni/cuil/datos personales: sólo la ruta server-side (service_role).
revoke all on function public.movimientos_personal_visual(date, date) from public, anon, authenticated;

comment on function public.movimientos_personal_visual(date, date) is
  'Altas (ingreso en el período) y bajas (fecha_baja en el período) de empleados, para la planilla de importación de personal de Visual. Sólo server-side.';

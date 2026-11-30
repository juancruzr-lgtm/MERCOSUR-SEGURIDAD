-- Verificación post-migración 20261229100000_turnos_sin_obligacion_sin_fichaje
-- Sólo lectura. Cada fila de control debe dar ok = true.

-- 1. El trigger existe, es BEFORE y cubre INSERT y UPDATE OF turno_id.
select 'trigger existe' as control,
       exists (
         select 1 from pg_trigger
         where tgrelid = 'public.registros_asistencia'::regclass
           and tgname = 'registro_01_fichaje_turno_con_obligacion'
           and not tgisinternal
           and pg_get_triggerdef(oid) like '%BEFORE INSERT OR UPDATE OF turno_id%'
       ) as ok;

-- 2. La función del trigger rechaza los tres estados sin obligación y sólo mira fichajes GPS.
select 'validacion de estado' as control,
       d like '%''reemplazado'', ''anulado'', ''cancelado''%'
       and d like '%fichaje_gps%'
       and d like '%TURNO_SIN_OBLIGACION%' as ok
from (select pg_get_functiondef('public.registros_asistencia_fichaje_turno_con_obligacion()'::regprocedure) d) f;

-- 3. Nadie puede llamar a la función del trigger directamente.
select 'sin execute directo' as control,
       not has_function_privilege('authenticated', 'public.registros_asistencia_fichaje_turno_con_obligacion()', 'execute')
       and not has_function_privilege('anon', 'public.registros_asistencia_fichaje_turno_con_obligacion()', 'execute') as ok;

-- 4. El cierre automático saltea turnos sin obligación y conserva el cálculo en hora argentina.
select 'cierre automatico filtra estado' as control,
       d like '%NOT IN (''reemplazado'', ''anulado'', ''cancelado'')%'
       and d like '%America/Argentina/Buenos_Aires%'
       and d like '%hora_fin <= t.hora_inicio%' as ok
from (select pg_get_functiondef('public.cerrar_turnos_abiertos()'::regprocedure) d) f;

-- 5. Prueba funcional sin dejar rastro: un fichaje GPS sobre un turno anulado
--    tiene que fallar. Corre en una transacción que se deshace siempre.
do $$
declare
  v_turno uuid;
  v_guardia uuid;
begin
  select t.id, t.guardia_id into v_turno, v_guardia
  from public.turnos t where t.estado = 'anulado' and t.guardia_id is not null limit 1;
  if v_turno is null then
    raise notice 'prueba funcional: no hay turnos anulados para probar';
    return;
  end if;
  begin
    insert into public.registros_asistencia (turno_id, guardia_id, hora_entrada_real, tipo_registro)
    values (v_turno, v_guardia, '10:00', 'fichaje_gps');
    raise exception 'FALLA: se pudo fichar en un turno anulado';
  exception when others then
    if sqlerrm like 'TURNO_SIN_OBLIGACION%' then
      raise notice 'prueba funcional ok: %', sqlerrm;
    else
      raise;
    end if;
  end;
end $$;

-- 6. Informativo: fichajes vigentes en turnos sin obligación (historial previo al
--    cambio). Reportes y Facturación les dan 0 h; si alguno se trabajó de verdad,
--    se reactiva el turno con reactivar_turno_anulado_trabajado.
select r.id as registro_id, t.id as turno_id, t.fecha, t.estado,
       r.hora_entrada_real, r.hora_salida_real, r.horas_liquidables, r.cierre_automatico
from public.registros_asistencia r
join public.turnos t on t.id = r.turno_id
where t.estado in ('reemplazado', 'anulado', 'cancelado')
  and r.registro_anulado_at is null
  and r.cobertura_anulada_at is null
  and r.tipo_registro <> 'ausencia'
order by t.fecha desc
limit 50;

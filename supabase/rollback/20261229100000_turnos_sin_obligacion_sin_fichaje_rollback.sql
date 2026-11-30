-- Rollback de 20261229100000_turnos_sin_obligacion_sin_fichaje.sql
-- Quita el trigger que rechaza fichajes en turnos sin obligación y devuelve
-- cerrar_turnos_abiertos() a su versión anterior (sin filtro de estado).
-- No toca datos: los registros creados o cerrados mientras estuvo vigente quedan como están.
begin;

drop trigger if exists registro_01_fichaje_turno_con_obligacion on public.registros_asistencia;
drop function if exists public.registros_asistencia_fichaje_turno_con_obligacion();

create or replace function public.cerrar_turnos_abiertos()
 returns table(registros_cerrados integer, detalle text)
 language plpgsql
 set search_path to 'public', 'pg_catalog'
as $function$
DECLARE
  v_count  integer := 0;
BEGIN
  WITH vencidos AS (
    SELECT
      r.id                    AS registro_id,
      r.hora_entrada_final,
      r.hora_entrada_real,
      t.hora_inicio,
      t.hora_fin
    FROM registros_asistencia r
    JOIN turnos t ON t.id = r.turno_id
    WHERE r.hora_entrada_real IS NOT NULL
      AND r.hora_salida_real  IS NULL
      AND r.hora_salida_final IS NULL
      AND r.cierre_automatico  = false
      -- Fin del turno como timestamptz en Buenos Aires, con 30 min de gracia.
      -- hora_fin <= hora_inicio significa turno nocturno: termina al dia
      -- siguiente. Mismo criterio que aceptar_turno_planilla.
      AND ((t.fecha + CASE WHEN t.hora_fin <= t.hora_inicio THEN 1 ELSE 0 END)::text
           || ' ' || t.hora_fin)::timestamp AT TIME ZONE 'America/Argentina/Buenos_Aires'
          < (now() - interval '30 minutes')
  ),
  cerrados AS (
    UPDATE registros_asistencia ra
    SET
      hora_salida_final  = v.hora_fin,
      horas_liquidables  = calcular_horas_liquidables(
                             v.hora_inicio,
                             v.hora_fin,
                             COALESCE(ra.hora_entrada_final, ra.hora_entrada_real),
                             v.hora_fin
                           ),
      cierre_automatico  = true
    FROM vencidos v
    WHERE ra.id = v.registro_id
    RETURNING ra.id
  )
  SELECT count(*)::integer INTO v_count FROM cerrados;

  RETURN QUERY SELECT v_count, (v_count || ' registro(s) cerrado(s) automáticamente')::text;
END;
$function$;

commit;

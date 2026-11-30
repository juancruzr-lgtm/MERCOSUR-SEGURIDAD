-- Turnos reemplazados, anulados o cancelados: sin fichaje GPS ni cierre automático
--
-- APLICADA en producción el 30/11/2026 (schema_migrations versión 20261130144400).
-- Verificada: controles 1–4 ok y prueba funcional (fichaje en turno anulado
-- rechazado con TURNO_SIN_OBLIGACION, sin dejar registros).
--
-- CAUSA
-- Un turno anulado por cambio de horario (se anula y se carga otro que lo
-- reemplaza) seguía visible en la app del vigilador. El vigilador podía fichar
-- en el turno anulado: ni la RLS de registros_asistencia ni sus triggers miran
-- el estado del turno. Después cerrar_turnos_abiertos() lo cerraba y guardaba
-- horas_liquidables completas, también sin mirar el estado. Resultado: horas de
-- un turno sin obligación (además de las del turno que lo reemplazó, si el
-- vigilador fichó en los dos). anular_fichaje_gps no sirve para limpiarlo
-- porque, con razón, rechaza turnos sin obligación.
--
-- CAMBIO
--   · Trigger registro_01_fichaje_turno_con_obligacion (BEFORE INSERT OR UPDATE
--     OF turno_id): rechaza un fichaje GPS (tipo_registro = 'fichaje_gps') sobre
--     un turno reemplazado, anulado o cancelado. No afecta cargas manuales ni
--     coberturas (tienen sus propias RPC y validaciones) ni toca registros
--     existentes.
--   · cerrar_turnos_abiertos(): mismo cuerpo, más el filtro de estado. Un
--     fichaje abierto en un turno sin obligación ya no se cierra ni recibe horas.
--     (anular_turnos_lote ya impide anular un turno con asistencia, así que eso
--     sólo puede venir de fichajes anteriores a este cambio.)
--   · Lectura: Reportes y Facturación (lib/planilla-objetivo) ya dan 0 h a los
--     registros de turnos sin obligación; la liquidación del vigilador ya los
--     excluía. La app del vigilador deja de mostrarlos.
--   · No modifica datos: los registros ya existentes se conservan como historial.
--   · Fechas en hora argentina: el cálculo del fin de turno no cambia.
--
-- Reversible: supabase/rollback/20261229100000_turnos_sin_obligacion_sin_fichaje_rollback.sql
-- Verificación: supabase/verificacion/20261229100000_turnos_sin_obligacion_sin_fichaje.sql

begin;

create or replace function public.registros_asistencia_fichaje_turno_con_obligacion()
returns trigger
language plpgsql
security definer
set search_path = public, pg_catalog
as $function$
declare
  v_estado text;
begin
  if coalesce(new.tipo_registro, 'fichaje_gps') <> 'fichaje_gps' then
    return new;
  end if;
  if tg_op = 'UPDATE' and new.turno_id is not distinct from old.turno_id then
    return new;
  end if;
  select t.estado into v_estado from public.turnos t where t.id = new.turno_id;
  if coalesce(v_estado, '') in ('reemplazado', 'anulado', 'cancelado') then
    raise exception 'TURNO_SIN_OBLIGACION: el turno está %; no admite fichajes', v_estado
      using errcode = 'P0001';
  end if;
  return new;
end;
$function$;

revoke all on function public.registros_asistencia_fichaje_turno_con_obligacion() from public, anon, authenticated;

drop trigger if exists registro_01_fichaje_turno_con_obligacion on public.registros_asistencia;
create trigger registro_01_fichaje_turno_con_obligacion
  before insert or update of turno_id on public.registros_asistencia
  for each row execute function public.registros_asistencia_fichaje_turno_con_obligacion();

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
      -- Un turno reemplazado, anulado o cancelado no genera horas: no se cierra.
      AND COALESCE(t.estado, '') NOT IN ('reemplazado', 'anulado', 'cancelado')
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

-- Costos de supervisión por supervisor y mes (sólo lectura, sólo Gerencia / admin pleno).
-- Junta, por supervisor, en el mes calendario de Argentina:
--   * gastos registrados (gastos_supervisores, sin anulados);
--   * supervisiones hechas y objetivos distintos;
--   * km por GPS del celular: suma de tramos en línea recta entre puntos consecutivos del mismo día
--     (precisión <= 100 m, tramos < 60 km). El celular graba de a ratos: es un PISO, no el recorrido real;
--   * horas activas: por día, desde la primera hasta la última actividad (punto GPS o supervisión).
-- No modifica nada ni toca turnos, liquidación, rondas, alertas ni evaluación.
create or replace function public.costos_supervision_mes(p_periodo text)
returns table (
  supervisor_id uuid,
  supervisor text,
  gastos_total numeric,
  gastos_cantidad integer,
  supervisiones integer,
  objetivos integer,
  dias_actividad integer,
  dias_gps integer,
  km_gps numeric,
  horas_activas numeric
)
language plpgsql stable security definer set search_path = public, pg_catalog as $fn$
declare
  v_desde timestamptz;
  v_hasta timestamptz;
begin
  if not (public.es_gerencia_actual() or public.tiene_acceso_admin_pleno_actual()) then
    raise exception 'Sólo Gerencia puede ver los costos de supervisión' using errcode = '42501';
  end if;
  if p_periodo is null or p_periodo !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then
    raise exception 'Período inválido (YYYY-MM)';
  end if;
  v_desde := (to_date(p_periodo || '-01', 'YYYY-MM-DD')::timestamp) at time zone 'America/Argentina/Buenos_Aires';
  v_hasta := ((to_date(p_periodo || '-01', 'YYYY-MM-DD') + interval '1 month')::timestamp) at time zone 'America/Argentina/Buenos_Aires';

  return query
  with
  g as (
    select gs.supervisor_id sid, sum(gs.monto) total, count(*)::int n
      from public.gastos_supervisores gs
     where gs.estado = 'registrado'
       and gs.fecha >= to_date(p_periodo || '-01', 'YYYY-MM-DD')
       and gs.fecha < (to_date(p_periodo || '-01', 'YYYY-MM-DD') + interval '1 month')::date
     group by 1),
  s as (
    select sv.supervisor_id sid, count(*)::int n, count(distinct sv.objetivo_id)::int objs
      from public.supervisiones sv
     where sv.created_at >= v_desde and sv.created_at < v_hasta and sv.supervisor_id is not null
     group by 1),
  pts as (
    select rp.supervisor_id sid, rp.client_ts t,
           (rp.client_ts at time zone 'America/Argentina/Buenos_Aires')::date d,
           rp.latitud::float8 la, rp.longitud::float8 lo
      from public.supervisor_route_points rp
     where rp.client_ts >= v_desde and rp.client_ts < v_hasta
       and coalesce(rp.precision_m, 0) <= 100
       and rp.latitud is not null and rp.longitud is not null),
  seq as (
    select pts.*, lag(la) over w pla, lag(lo) over w plo
      from pts window w as (partition by sid, d order by t)),
  tramos as (
    select seq.sid,
           2 * 6371 * asin(sqrt(power(sin(radians(la - pla) / 2), 2)
             + cos(radians(la)) * cos(radians(pla)) * power(sin(radians(lo - plo) / 2), 2))) km
      from seq where pla is not null),
  p as (
    select pts.sid, count(distinct pts.d)::int dias from pts group by 1),
  k as (
    select tramos.sid, sum(km) filter (where km < 60) km from tramos group by 1),
  ev as (
    select pts.sid, pts.t from pts
    union all
    select sv.supervisor_id, sv.created_at from public.supervisiones sv
     where sv.created_at >= v_desde and sv.created_at < v_hasta and sv.supervisor_id is not null),
  h as (
    select x.sid, count(*)::int dias, sum(x.h) horas
      from (select ev.sid, (ev.t at time zone 'America/Argentina/Buenos_Aires')::date d,
                   extract(epoch from max(ev.t) - min(ev.t)) / 3600 h
              from ev group by 1, 2) x
     group by 1),
  ids as (select g.sid from g union select s.sid from s union select p.sid from p)
  select ids.sid,
         coalesce(nullif(trim(coalesce(u.apellido, '') || ' ' || coalesce(u.nombre, '')), ''), 'Sin nombre'),
         coalesce(g.total, 0)::numeric,
         coalesce(g.n, 0),
         coalesce(s.n, 0),
         coalesce(s.objs, 0),
         coalesce(h.dias, 0),
         coalesce(p.dias, 0),
         round(coalesce(k.km, 0)::numeric, 1),
         round(coalesce(h.horas, 0)::numeric, 1)
    from ids
    left join public.usuarios u on u.id = ids.sid
    left join g on g.sid = ids.sid
    left join s on s.sid = ids.sid
    left join p on p.sid = ids.sid
    left join k on k.sid = ids.sid
    left join h on h.sid = ids.sid
   order by 3 desc, 2;
end $fn$;

revoke all on function public.costos_supervision_mes(text) from public, anon;
grant execute on function public.costos_supervision_mes(text) to authenticated;

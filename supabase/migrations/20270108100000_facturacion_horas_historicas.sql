-- Horas facturadas por mes de servicio, anteriores a la app (planilla de facturas correlativas de Administración).
-- Sirven sólo para el gráfico de horas facturadas del Tablero: los meses posteriores salen de las prefacturas
-- emitidas en la app. Sin datos en la migración: se cargan con fact_horas_historicas_cargar (Facturación).
-- Carga idempotente (mismo mes y mismas horas no cambia nada) y con historial de lo que se reemplaza.
create table if not exists public.fact_horas_historicas (
  id          uuid primary key default gen_random_uuid(),
  mes         text not null unique check (mes ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  horas_a     numeric(12,2) not null default 0 check (horas_a >= 0),
  horas_b     numeric(12,2) not null default 0 check (horas_b >= 0),
  horas_total numeric(12,2) generated always as (horas_a + horas_b) stored,
  fuente      text not null check (length(trim(fuente)) >= 3),
  cargado_por uuid references public.usuarios(id) on delete set null,
  cargado_at  timestamptz not null default now()
);

alter table public.fact_horas_historicas enable row level security;
revoke all on public.fact_horas_historicas from public, anon, authenticated;
grant select on public.fact_horas_historicas to authenticated;
drop policy if exists fact_horas_historicas_lectura on public.fact_horas_historicas;
create policy fact_horas_historicas_lectura on public.fact_horas_historicas for select to authenticated
  using (public.facturacion_ver_comprobantes_actual());
do $do$
begin
  if to_regprocedure('public.acceso_habilitado_actual()') is not null then
    drop policy if exists acceso_bloqueado_baja on public.fact_horas_historicas;
    create policy acceso_bloqueado_baja on public.fact_horas_historicas as restrictive for all to authenticated
      using ((select public.acceso_habilitado_actual())) with check ((select public.acceso_habilitado_actual()));
  end if;
end
$do$;

-- Carga: p_filas = [{mes, horas_a, horas_b}]. Devuelve cuántos meses se agregaron o cambiaron.
create or replace function public.fact_horas_historicas_cargar(p_filas jsonb, p_fuente text)
returns integer language plpgsql security definer set search_path = public, pg_catalog as $fn$
declare v_actor uuid := public.facturacion_gate(); f jsonb; v_mes text; v_a numeric; v_b numeric; v_prev public.fact_horas_historicas; v_n integer := 0;
begin
  if jsonb_typeof(p_filas) <> 'array' or jsonb_array_length(p_filas) = 0 then raise exception 'No hay meses para cargar'; end if;
  if length(trim(coalesce(p_fuente, ''))) < 3 then raise exception 'Indicá de dónde salen las horas'; end if;
  for f in select * from jsonb_array_elements(p_filas) loop
    v_mes := f->>'mes'; v_a := coalesce((f->>'horas_a')::numeric, 0); v_b := coalesce((f->>'horas_b')::numeric, 0);
    if v_mes is null or v_mes !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then raise exception 'Mes inválido: %', v_mes; end if;
    if v_a < 0 or v_b < 0 then raise exception 'Horas negativas en %', v_mes; end if;
    select * into v_prev from public.fact_horas_historicas where mes = v_mes for update;
    if v_prev.id is not null and v_prev.horas_a = round(v_a, 2) and v_prev.horas_b = round(v_b, 2) then continue; end if;
    if v_prev.id is null then
      insert into public.fact_horas_historicas (mes, horas_a, horas_b, fuente, cargado_por) values (v_mes, v_a, v_b, trim(p_fuente), v_actor)
      returning * into v_prev;
      perform public.fact_registrar('horas_historicas', v_prev.id, 'alta', jsonb_build_object('mes', v_mes, 'horas_a', v_a, 'horas_b', v_b, 'fuente', trim(p_fuente)), v_actor);
    else
      update public.fact_horas_historicas set horas_a = v_a, horas_b = v_b, fuente = trim(p_fuente), cargado_por = v_actor, cargado_at = now() where id = v_prev.id;
      perform public.fact_registrar('horas_historicas', v_prev.id, 'cambio', jsonb_build_object('mes', v_mes, 'horas_a', v_a, 'horas_b', v_b, 'fuente', trim(p_fuente),
        'anteriores', jsonb_build_object('horas_a', v_prev.horas_a, 'horas_b', v_prev.horas_b, 'fuente', v_prev.fuente)), v_actor);
    end if;
    v_n := v_n + 1;
  end loop;
  return v_n;
end $fn$;
revoke all on function public.fact_horas_historicas_cargar(jsonb, text) from public, anon;
grant execute on function public.fact_horas_historicas_cargar(jsonb, text) to authenticated;

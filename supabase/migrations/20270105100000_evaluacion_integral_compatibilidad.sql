-- Evaluación integral, compatibilidad y prevención de incumplimientos.
--
-- Orden de Gerencia (12/2026). Lo que agrega esta migración:
--
--   1. eval_integral_config            configuración versionada (pesos, umbrales, topes,
--                                       matriz, frecuencias). Nace en SIMULACIÓN.
--   2. eval_vigilador_fuente           evaluaciones de Administración y Operaciones
--                                       (la de Supervisión ya existe: evaluaciones_vigilador_supervisor;
--                                       la de Aplicación es Mi Desempeño: evaluaciones_mensuales).
--   3. eval_vigilador_disponibilidad   disponibilidad declarada (no penaliza).
--   4. eval_vigilador_restricciones    restricciones con motivo y vigencia (expresa = bloquea).
--   5. eval_antecedentes               antecedentes con evidencia, responsable, vigencia y revisión.
--                                       No hay tabla de sanciones en la base: ésta NO sanciona.
--   6. eval_objetivo                   exigencia/riesgo del objetivo, puesto y franja, y necesidades
--                                       por competencia (Administración, Operaciones, Supervisión).
--   7. supervision_valoraciones        evaluación rápida por vigilador en cada supervisión
--                                       (evidencia de la mensual del supervisor, no una quinta fuente).
--   8. supervision_novedad_atribucion  vinculación de novedades con vigiladores por cobertura efectiva
--                                       (también histórica). Asociar por presencia ≠ falta confirmada.
--   9. eval_asignacion_riesgo          riesgo calculado de las asignaciones futuras.
--  10. eval_asignacion_excepciones     asignaciones excepcionales justificadas.
--  11. control_preventivo_obligaciones controles obligatorios para supervisores (idempotentes).
--  12. control_preventivo_eventos      historial (reconocida / intervenida / cumplida / resuelta).
--
-- Reglas:
--   · Nadie escribe directo en las tablas: se escribe por RPC security definer que
--     toma la identidad de auth.uid() (vía evaluacion_evaluador_actual(), que devuelve
--     usuarios.id) y valida rol y alcance.
--   · El vigilador NO ve nada de esto (ninguna política lo alcanza). Mi Desempeño
--     no se toca.
--   · No modifica turnos, asistencia, liquidación, relevos ni la evaluación
--     mensual existente.
--   · Las obligaciones sólo se crean con reglas ACTIVAS en la configuración
--     vigente (nace false). Ningún aviso se envía desde acá.
--
-- Rollback: supabase/rollback/20270105100000_evaluacion_integral_compatibilidad_rollback.sql
-- Sin `select col into variable` (regla del proyecto): se asigna con :=.

begin;

-- ── Rol del que llama ────────────────────────────────────────────────────────
-- 'gerencia' | 'operaciones' | 'administracion' | 'supervisor' | null
create or replace function public.eval_integral_rol_actual()
returns text
language sql
stable
security definer
set search_path = public, pg_catalog
as $fn$
  select case
    when public.puede_acceder_gerencia_actual() then 'gerencia'
    when exists (
      select 1 from public.usuarios u
      where u.auth_user_id = auth.uid() and u.estado = 'activo'
        and u.puesto_organizacional in ('direccion_operativa', 'jefe_supervisores')
    ) then 'operaciones'
    when public.puede_gestionar_personal_actual() then 'administracion'
    when exists (
      select 1 from public.usuarios u
      where u.auth_user_id = auth.uid() and u.estado = 'activo'
        and (u.puesto_organizacional = 'supervisor' or (u.puesto_organizacional is null and lower(u.rol) = 'supervisor'))
    ) then 'supervisor'
    else null
  end
$fn$;

revoke all on function public.eval_integral_rol_actual() from public, anon;
grant execute on function public.eval_integral_rol_actual() to authenticated;

comment on function public.eval_integral_rol_actual() is
  'Rol de la sesion para la evaluacion integral: gerencia, operaciones (direccion operativa y jefe de supervisores), administracion, supervisor o null.';

create or replace function public.eval_integral_ve_todo_actual()
returns boolean
language sql
stable
security definer
set search_path = public, pg_catalog
as $fn$
  select coalesce(public.eval_integral_rol_actual() in ('gerencia', 'operaciones', 'administracion'), false)
$fn$;

revoke all on function public.eval_integral_ve_todo_actual() from public, anon;
grant execute on function public.eval_integral_ve_todo_actual() to authenticated;

-- ── 1. Configuración versionada ──────────────────────────────────────────────
create table if not exists public.eval_integral_config (
  version     integer primary key,
  config      jsonb not null,
  motivo      text not null check (length(btrim(motivo)) >= 5),
  creado_por  uuid references public.usuarios(id),
  creado_at   timestamptz not null default now()
);

comment on table public.eval_integral_config is
  'Configuracion de la evaluacion integral, una fila por version (nunca se pisa). La vigente es la de mayor version.';

insert into public.eval_integral_config (version, config, motivo)
values (1, jsonb_build_object('version', 1, 'reglasActivas', false, 'notificacionesActivas', false),
        'Version inicial de la orden de Gerencia (valores por defecto en lib/evaluacion-integral/config.ts)')
on conflict (version) do nothing;

create or replace function public.eval_integral_config_vigente()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_catalog
as $fn$
  select c.config || jsonb_build_object('version', c.version)
  from public.eval_integral_config c
  order by c.version desc
  limit 1
$fn$;

revoke all on function public.eval_integral_config_vigente() from public, anon;
grant execute on function public.eval_integral_config_vigente() to authenticated;

create or replace function public.eval_integral_config_guardar(p_config jsonb, p_motivo text)
returns integer
language plpgsql
security definer
set search_path = public, pg_catalog
as $fn$
declare
  v_version integer;
begin
  if public.eval_integral_rol_actual() is distinct from 'gerencia' then
    raise exception 'Solo Gerencia configura la evaluacion integral' using errcode = '42501';
  end if;
  if p_config is null or jsonb_typeof(p_config) <> 'object' then
    raise exception 'Configuracion invalida' using errcode = '22023';
  end if;
  if length(btrim(coalesce(p_motivo, ''))) < 5 then
    raise exception 'Indica el motivo del cambio' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtext('eval_integral_config'));
  v_version := coalesce((select max(version) from public.eval_integral_config), 0) + 1;
  insert into public.eval_integral_config (version, config, motivo, creado_por)
  values (v_version, p_config - 'version', btrim(p_motivo), public.evaluacion_evaluador_actual());
  return v_version;
end;
$fn$;

revoke all on function public.eval_integral_config_guardar(jsonb, text) from public, anon;
grant execute on function public.eval_integral_config_guardar(jsonb, text) to authenticated;

-- Reglas activas en la versión vigente (fail-closed: sin fila o sin clave → false).
create or replace function public.eval_integral_reglas_activas()
returns boolean
language sql
stable
security definer
set search_path = public, pg_catalog
as $fn$
  select coalesce((public.eval_integral_config_vigente() ->> 'reglasActivas')::boolean, false)
$fn$;

revoke all on function public.eval_integral_reglas_activas() from public, anon;
grant execute on function public.eval_integral_reglas_activas() to authenticated;

-- ── 2. Evaluaciones de Administración y Operaciones ──────────────────────────
create table if not exists public.eval_vigilador_fuente (
  id            uuid primary key default gen_random_uuid(),
  fuente        text not null check (fuente in ('administracion', 'operaciones')),
  periodo       text not null check (periodo ~ '^\d{4}-\d{2}$'),
  vigilador_id  uuid not null references public.usuarios(id) on delete cascade,
  evaluador_id  uuid not null references public.usuarios(id),
  -- Criterios propios de la fuente (clave → 1..10 o null = sin evaluar).
  criterios     jsonb not null default '{}'::jsonb,
  -- Llevado a las siete competencias por la base (promedio de criterios de la misma competencia).
  competencias  jsonb not null default '{}'::jsonb,
  observaciones text check (observaciones is null or length(observaciones) <= 3000),
  evidencias    jsonb not null default '[]'::jsonb,
  necesidades_capacitacion text check (necesidades_capacitacion is null or length(necesidades_capacitacion) <= 2000),
  estado        text not null default 'borrador' check (estado in ('borrador', 'completa')),
  -- Ratificación de la evaluación anterior sin cambios.
  ratifica_id   uuid references public.eval_vigilador_fuente(id),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint eval_vigilador_fuente_unica unique (fuente, periodo, vigilador_id, evaluador_id),
  constraint eval_vigilador_fuente_no_propia check (evaluador_id <> vigilador_id)
);

create index if not exists eval_vigilador_fuente_vig_idx on public.eval_vigilador_fuente (vigilador_id, periodo);

comment on table public.eval_vigilador_fuente is
  'Evaluaciones de vigiladores por Administracion y Operaciones (criterios 1-10 o sin evaluar). Se escribe solo por eval_vigilador_fuente_guardar.';

-- Criterio → competencia (espejo de lib/evaluacion-integral/fuentes.ts).
create or replace function public.eval_integral_mapa_criterios(p_fuente text)
returns jsonb
language sql
immutable
set search_path = public, pg_catalog
as $fn$
  select case p_fuente
    when 'administracion' then jsonb_build_object(
      'presencia', 'presencia', 'comunicacion', 'comunicacion', 'responsabilidad', 'responsabilidad',
      'predisposicion', 'predisposicion', 'iniciativa', 'iniciativa', 'preparacion', 'preparacion_tecnica',
      'compromisos', 'responsabilidad')
    when 'operaciones' then jsonb_build_object(
      'presencia', 'presencia', 'comunicacion', 'comunicacion', 'aptitud', 'aptitud_seguridad',
      'atencion', 'aptitud_seguridad', 'responsabilidad', 'responsabilidad', 'predisposicion', 'predisposicion',
      'iniciativa', 'iniciativa', 'preparacion', 'preparacion_tecnica', 'confiabilidad', 'responsabilidad')
    else '{}'::jsonb
  end
$fn$;

create or replace function public.eval_vigilador_fuente_guardar(
  p_fuente        text,
  p_vigilador_id  uuid,
  p_criterios     jsonb,
  p_observaciones text default null,
  p_evidencias    jsonb default '[]'::jsonb,
  p_necesidades_capacitacion text default null,
  p_estado        text default 'completa',
  p_ratifica_id   uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_catalog
as $fn$
declare
  v_rol      text := public.eval_integral_rol_actual();
  v_uid      uuid := public.evaluacion_evaluador_actual();
  v_periodo  text := to_char((now() at time zone 'America/Argentina/Buenos_Aires')::date, 'YYYY-MM');
  v_mapa     jsonb := public.eval_integral_mapa_criterios(p_fuente);
  v_crit     jsonb := '{}'::jsonb;
  v_comp     jsonb;
  v_clave    text;
  v_valor    jsonb;
  v_id       uuid;
begin
  if v_uid is null then
    raise exception 'Sin sesion' using errcode = '42501';
  end if;
  if p_fuente not in ('administracion', 'operaciones') then
    raise exception 'Fuente invalida' using errcode = '22023';
  end if;
  if not (v_rol = 'gerencia' or v_rol = p_fuente) then
    raise exception 'Tu puesto no evalua como %', p_fuente using errcode = '42501';
  end if;
  if p_estado not in ('borrador', 'completa') then
    raise exception 'Estado invalido' using errcode = '22023';
  end if;
  if not exists (select 1 from public.usuarios u where u.id = p_vigilador_id and u.estado = 'activo') then
    raise exception 'Vigilador inexistente o inactivo' using errcode = '22023';
  end if;

  -- Sólo criterios conocidos, enteros 1..10 o null (= sin evaluar, nunca cero).
  for v_clave, v_valor in select key, value from jsonb_each(coalesce(p_criterios, '{}'::jsonb)) loop
    if not (v_mapa ? v_clave) then
      raise exception 'Criterio desconocido: %', v_clave using errcode = '22023';
    end if;
    if jsonb_typeof(v_valor) = 'null' then
      continue;
    end if;
    if jsonb_typeof(v_valor) <> 'number' or (v_valor::text)::numeric not between 1 and 10
       or (v_valor::text)::numeric <> trunc((v_valor::text)::numeric) then
      raise exception 'El criterio % debe ser un entero de 1 a 10', v_clave using errcode = '22023';
    end if;
    v_crit := v_crit || jsonb_build_object(v_clave, (v_valor::text)::int);
  end loop;

  if p_estado = 'completa' and v_crit = '{}'::jsonb then
    raise exception 'Una evaluacion completa necesita al menos un criterio' using errcode = '22023';
  end if;

  v_comp := coalesce((
    select jsonb_object_agg(comp, round(avg_v, 2))
    from (
      select v_mapa ->> c.key as comp, avg((c.value::text)::numeric) as avg_v
      from jsonb_each(v_crit) c
      group by 1
    ) x
  ), '{}'::jsonb);

  insert into public.eval_vigilador_fuente as e
    (fuente, periodo, vigilador_id, evaluador_id, criterios, competencias, observaciones, evidencias,
     necesidades_capacitacion, estado, ratifica_id)
  values
    (p_fuente, v_periodo, p_vigilador_id, v_uid, v_crit, v_comp, nullif(btrim(coalesce(p_observaciones, '')), ''),
     coalesce(p_evidencias, '[]'::jsonb), nullif(btrim(coalesce(p_necesidades_capacitacion, '')), ''), p_estado, p_ratifica_id)
  on conflict (fuente, periodo, vigilador_id, evaluador_id) do update
    set criterios = excluded.criterios,
        competencias = excluded.competencias,
        observaciones = excluded.observaciones,
        evidencias = excluded.evidencias,
        necesidades_capacitacion = excluded.necesidades_capacitacion,
        estado = excluded.estado,
        ratifica_id = excluded.ratifica_id,
        updated_at = now()
  returning e.id into v_id;
  return v_id;
end;
$fn$;

revoke all on function public.eval_vigilador_fuente_guardar(text, uuid, jsonb, text, jsonb, text, text, uuid) from public, anon;
grant execute on function public.eval_vigilador_fuente_guardar(text, uuid, jsonb, text, jsonb, text, text, uuid) to authenticated;

-- ── 3. Disponibilidad declarada ──────────────────────────────────────────────
create table if not exists public.eval_vigilador_disponibilidad (
  vigilador_id        uuid primary key references public.usuarios(id) on delete cascade,
  diurna              boolean,
  nocturna            boolean,
  fines_de_semana     boolean,
  coberturas_urgentes boolean,
  cambio_objetivo     boolean,
  observaciones       text check (observaciones is null or length(observaciones) <= 2000),
  actualizado_por     uuid references public.usuarios(id),
  actualizado_at      timestamptz not null default now()
);

comment on table public.eval_vigilador_disponibilidad is
  'Disponibilidad declarada del vigilador. NO penaliza la evaluacion: solo advierte en la programacion.';

create or replace function public.eval_disponibilidad_guardar(
  p_vigilador_id uuid, p_diurna boolean, p_nocturna boolean, p_fines_de_semana boolean,
  p_coberturas_urgentes boolean, p_cambio_objetivo boolean, p_observaciones text default null
)
returns void
language plpgsql
security definer
set search_path = public, pg_catalog
as $fn$
begin
  if public.eval_integral_rol_actual() not in ('gerencia', 'administracion', 'operaciones') or public.eval_integral_rol_actual() is null then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  insert into public.eval_vigilador_disponibilidad as d
    (vigilador_id, diurna, nocturna, fines_de_semana, coberturas_urgentes, cambio_objetivo, observaciones, actualizado_por, actualizado_at)
  values (p_vigilador_id, p_diurna, p_nocturna, p_fines_de_semana, p_coberturas_urgentes, p_cambio_objetivo,
          nullif(btrim(coalesce(p_observaciones, '')), ''), public.evaluacion_evaluador_actual(), now())
  on conflict (vigilador_id) do update set
    diurna = excluded.diurna, nocturna = excluded.nocturna, fines_de_semana = excluded.fines_de_semana,
    coberturas_urgentes = excluded.coberturas_urgentes, cambio_objetivo = excluded.cambio_objetivo,
    observaciones = excluded.observaciones, actualizado_por = excluded.actualizado_por, actualizado_at = now();
end;
$fn$;

revoke all on function public.eval_disponibilidad_guardar(uuid, boolean, boolean, boolean, boolean, boolean, text) from public, anon;
grant execute on function public.eval_disponibilidad_guardar(uuid, boolean, boolean, boolean, boolean, boolean, text) to authenticated;

-- ── 4. Restricciones ─────────────────────────────────────────────────────────
create table if not exists public.eval_vigilador_restricciones (
  id            uuid primary key default gen_random_uuid(),
  vigilador_id  uuid not null references public.usuarios(id) on delete cascade,
  objetivo_id   uuid references public.objetivos(id),
  puesto_id     uuid references public.puestos(id),
  franja        text check (franja in ('diurno', 'nocturno')),
  motivo        text not null check (length(btrim(motivo)) >= 5),
  desde         date,
  hasta         date,
  expresa       boolean not null default false,
  creado_por    uuid references public.usuarios(id),
  creado_at     timestamptz not null default now(),
  anulada_at    timestamptz,
  anulada_por   uuid references public.usuarios(id),
  motivo_anulacion text,
  constraint eval_restriccion_algo check (objetivo_id is not null or puesto_id is not null or franja is not null),
  constraint eval_restriccion_rango check (hasta is null or desde is null or hasta >= desde)
);

create index if not exists eval_vigilador_restricciones_vig_idx on public.eval_vigilador_restricciones (vigilador_id) where anulada_at is null;

create or replace function public.eval_restriccion_guardar(
  p_vigilador_id uuid, p_objetivo_id uuid, p_puesto_id uuid, p_franja text,
  p_motivo text, p_desde date, p_hasta date, p_expresa boolean
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_catalog
as $fn$
declare
  v_id uuid;
begin
  if coalesce(public.eval_integral_rol_actual(), '') not in ('gerencia', 'administracion', 'operaciones') then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  insert into public.eval_vigilador_restricciones
    (vigilador_id, objetivo_id, puesto_id, franja, motivo, desde, hasta, expresa, creado_por)
  values (p_vigilador_id, p_objetivo_id, p_puesto_id, p_franja, btrim(p_motivo), p_desde, p_hasta,
          coalesce(p_expresa, false), public.evaluacion_evaluador_actual())
  returning id into v_id;
  return v_id;
end;
$fn$;

create or replace function public.eval_restriccion_anular(p_id uuid, p_motivo text)
returns void
language plpgsql
security definer
set search_path = public, pg_catalog
as $fn$
begin
  if coalesce(public.eval_integral_rol_actual(), '') not in ('gerencia', 'administracion', 'operaciones') then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  if length(btrim(coalesce(p_motivo, ''))) < 5 then
    raise exception 'Indica el motivo' using errcode = '22023';
  end if;
  update public.eval_vigilador_restricciones
     set anulada_at = now(), anulada_por = public.evaluacion_evaluador_actual(), motivo_anulacion = btrim(p_motivo)
   where id = p_id and anulada_at is null;
end;
$fn$;

revoke all on function public.eval_restriccion_guardar(uuid, uuid, uuid, text, text, date, date, boolean) from public, anon;
grant execute on function public.eval_restriccion_guardar(uuid, uuid, uuid, text, text, date, date, boolean) to authenticated;
revoke all on function public.eval_restriccion_anular(uuid, text) from public, anon;
grant execute on function public.eval_restriccion_anular(uuid, text) to authenticated;

-- ── 5. Antecedentes ──────────────────────────────────────────────────────────
create table if not exists public.eval_antecedentes (
  id              uuid primary key default gen_random_uuid(),
  vigilador_id    uuid not null references public.usuarios(id) on delete cascade,
  tipo            text not null check (tipo in ('dormir', 'abandono', 'rondas', 'presencia', 'trato', 'consignas', 'preparacion', 'impuntualidad', 'otro')),
  gravedad        text not null check (gravedad in ('leve', 'grave')),
  estado          text not null default 'a_verificar' check (estado in ('a_verificar', 'confirmado', 'descartado')),
  fecha_hecho     date not null,
  objetivo_id     uuid references public.objetivos(id),
  descripcion     text not null check (length(btrim(descripcion)) >= 10),
  -- [{tipo:'supervision', id}, {tipo:'foto', path}, {tipo:'documento', id}]
  evidencia       jsonb not null default '[]'::jsonb,
  responsable_id  uuid references public.usuarios(id),
  vigente_hasta   date,
  revisar_el      date,
  bajo_seguimiento boolean not null default true,
  creado_por      uuid references public.usuarios(id),
  creado_at       timestamptz not null default now(),
  revisado_por    uuid references public.usuarios(id),
  revisado_at     timestamptz,
  motivo_revision text,
  -- Un antecedente confirmado necesita evidencia y responsable.
  constraint eval_antecedente_confirmado_con_evidencia check (
    estado <> 'confirmado' or (jsonb_array_length(evidencia) > 0 and responsable_id is not null)
  )
);

create index if not exists eval_antecedentes_vig_idx on public.eval_antecedentes (vigilador_id, estado);

comment on table public.eval_antecedentes is
  'Antecedentes del vigilador para la evaluacion integral. Una observacion entra a_verificar; solo una persona la confirma (con evidencia y responsable). No aplica sanciones.';

create or replace function public.eval_antecedente_registrar(
  p_vigilador_id uuid, p_tipo text, p_gravedad text, p_fecha_hecho date, p_objetivo_id uuid,
  p_descripcion text, p_evidencia jsonb, p_vigente_hasta date, p_revisar_el date
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_catalog
as $fn$
declare
  v_rol text := public.eval_integral_rol_actual();
  v_id  uuid;
begin
  if v_rol is null then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  -- Un supervisor puede registrar (queda a verificar) sólo en objetivos de su alcance.
  if v_rol = 'supervisor' and (p_objetivo_id is null or not public.alcanza_objetivo_actual(p_objetivo_id)) then
    raise exception 'El objetivo no esta en tu alcance' using errcode = '42501';
  end if;
  insert into public.eval_antecedentes
    (vigilador_id, tipo, gravedad, estado, fecha_hecho, objetivo_id, descripcion, evidencia, vigente_hasta, revisar_el, creado_por)
  values (p_vigilador_id, p_tipo, p_gravedad, 'a_verificar', p_fecha_hecho, p_objetivo_id, btrim(p_descripcion),
          coalesce(p_evidencia, '[]'::jsonb), p_vigente_hasta, p_revisar_el, public.evaluacion_evaluador_actual())
  returning id into v_id;
  return v_id;
end;
$fn$;

create or replace function public.eval_antecedente_revisar(
  p_id uuid, p_estado text, p_motivo text, p_gravedad text default null,
  p_vigente_hasta date default null, p_revisar_el date default null, p_bajo_seguimiento boolean default null
)
returns void
language plpgsql
security definer
set search_path = public, pg_catalog
as $fn$
declare
  v_uid uuid := public.evaluacion_evaluador_actual();
begin
  if coalesce(public.eval_integral_rol_actual(), '') not in ('gerencia', 'operaciones', 'administracion') then
    raise exception 'Solo Administracion, Operaciones o Gerencia revisan antecedentes' using errcode = '42501';
  end if;
  if p_estado not in ('confirmado', 'descartado', 'a_verificar') then
    raise exception 'Estado invalido' using errcode = '22023';
  end if;
  if length(btrim(coalesce(p_motivo, ''))) < 5 then
    raise exception 'Indica el motivo de la revision' using errcode = '22023';
  end if;
  update public.eval_antecedentes
     set estado = p_estado,
         gravedad = coalesce(p_gravedad, gravedad),
         vigente_hasta = coalesce(p_vigente_hasta, vigente_hasta),
         revisar_el = coalesce(p_revisar_el, revisar_el),
         bajo_seguimiento = coalesce(p_bajo_seguimiento, bajo_seguimiento),
         responsable_id = case when p_estado = 'confirmado' then coalesce(responsable_id, v_uid) else responsable_id end,
         revisado_por = v_uid,
         revisado_at = now(),
         motivo_revision = btrim(p_motivo)
   where id = p_id;
  if not found then
    raise exception 'Antecedente inexistente' using errcode = '22023';
  end if;
end;
$fn$;

revoke all on function public.eval_antecedente_registrar(uuid, text, text, date, uuid, text, jsonb, date, date) from public, anon;
grant execute on function public.eval_antecedente_registrar(uuid, text, text, date, uuid, text, jsonb, date, date) to authenticated;
revoke all on function public.eval_antecedente_revisar(uuid, text, text, text, date, date, boolean) from public, anon;
grant execute on function public.eval_antecedente_revisar(uuid, text, text, text, date, date, boolean) to authenticated;

-- ── 6. Evaluación de objetivos ───────────────────────────────────────────────
create table if not exists public.eval_objetivo (
  id            uuid primary key default gen_random_uuid(),
  objetivo_id   uuid not null references public.objetivos(id) on delete cascade,
  puesto_id     uuid references public.puestos(id),
  franja        text check (franja in ('diurno', 'nocturno')),
  fuente        text not null check (fuente in ('administracion', 'operaciones', 'supervision')),
  evaluador_id  uuid not null references public.usuarios(id),
  -- factor → 1..10 / null; necesidades: competencia → 1..10 / null.
  factores      jsonb not null default '{}'::jsonb,
  necesidades   jsonb not null default '{}'::jsonb,
  -- Datos de Administración que no son factores (importancia comercial, exigencias administrativas…).
  detalle       jsonb not null default '{}'::jsonb,
  riesgo_critico_confirmado boolean not null default false,
  habilitaciones text[] not null default '{}',
  dotacion_simultanea integer check (dotacion_simultanea is null or dotacion_simultanea between 1 and 50),
  acompanamiento_posible boolean,
  observaciones text check (observaciones is null or length(observaciones) <= 3000),
  estado        text not null default 'completa' check (estado in ('borrador', 'completa')),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create unique index if not exists eval_objetivo_unica
  on public.eval_objetivo (objetivo_id, coalesce(puesto_id, '00000000-0000-0000-0000-000000000000'::uuid), coalesce(franja, ''), fuente, evaluador_id);

comment on table public.eval_objetivo is
  'Exigencia y riesgo del objetivo (o de un puesto/franja) y necesidades por competencia. Inicial y ante cambios: guardar de nuevo actualiza.';

-- Historial de cambios del objetivo (ante cambios se conserva lo anterior).
create table if not exists public.eval_objetivo_historial (
  id            uuid primary key default gen_random_uuid(),
  eval_objetivo_id uuid not null,
  fila          jsonb not null,
  reemplazada_at timestamptz not null default now(),
  reemplazada_por uuid references public.usuarios(id)
);

create or replace function public.eval_objetivo_guardar(
  p_objetivo_id uuid, p_puesto_id uuid, p_franja text, p_factores jsonb, p_necesidades jsonb,
  p_detalle jsonb, p_riesgo_critico boolean, p_habilitaciones text[], p_dotacion integer,
  p_acompanamiento boolean, p_observaciones text, p_estado text default 'completa'
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_catalog
as $fn$
declare
  v_rol    text := public.eval_integral_rol_actual();
  v_uid    uuid := public.evaluacion_evaluador_actual();
  v_fuente text;
  v_previa public.eval_objetivo%rowtype;
  v_id     uuid;
  v_k      text;
  v_v      jsonb;
begin
  if v_rol is null or v_uid is null then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  v_fuente := case v_rol when 'supervisor' then 'supervision' when 'gerencia' then 'operaciones' else v_rol end;
  if v_rol = 'supervisor' and not public.alcanza_objetivo_actual(p_objetivo_id) then
    raise exception 'El objetivo no esta en tu alcance' using errcode = '42501';
  end if;
  -- Un riesgo crítico CONFIRMADO lo marca Operaciones o Gerencia, no Administración ni el supervisor.
  if coalesce(p_riesgo_critico, false) and v_rol not in ('operaciones', 'gerencia') then
    raise exception 'Solo Operaciones o Gerencia confirman un riesgo critico' using errcode = '42501';
  end if;
  if p_puesto_id is not null and not exists (select 1 from public.puestos p where p.id = p_puesto_id and p.objetivo_id = p_objetivo_id) then
    raise exception 'El puesto no es de ese objetivo' using errcode = '22023';
  end if;
  for v_k, v_v in select key, value from jsonb_each(coalesce(p_factores, '{}'::jsonb) || coalesce(p_necesidades, '{}'::jsonb)) loop
    if jsonb_typeof(v_v) <> 'null' and (jsonb_typeof(v_v) <> 'number' or (v_v::text)::numeric not between 1 and 10) then
      raise exception 'El valor de % debe ir de 1 a 10', v_k using errcode = '22023';
    end if;
  end loop;

  v_previa := (select e from public.eval_objetivo e
                where e.objetivo_id = p_objetivo_id
                  and e.puesto_id is not distinct from p_puesto_id
                  and e.franja is not distinct from p_franja
                  and e.fuente = v_fuente and e.evaluador_id = v_uid);
  if v_previa.id is not null then
    insert into public.eval_objetivo_historial (eval_objetivo_id, fila, reemplazada_por)
    values (v_previa.id, to_jsonb(v_previa), v_uid);
    update public.eval_objetivo set
      factores = coalesce(p_factores, '{}'::jsonb), necesidades = coalesce(p_necesidades, '{}'::jsonb),
      detalle = coalesce(p_detalle, '{}'::jsonb), riesgo_critico_confirmado = coalesce(p_riesgo_critico, false),
      habilitaciones = coalesce(p_habilitaciones, '{}'), dotacion_simultanea = p_dotacion,
      acompanamiento_posible = p_acompanamiento, observaciones = nullif(btrim(coalesce(p_observaciones, '')), ''),
      estado = coalesce(p_estado, 'completa'), updated_at = now()
    where id = v_previa.id;
    return v_previa.id;
  end if;

  insert into public.eval_objetivo
    (objetivo_id, puesto_id, franja, fuente, evaluador_id, factores, necesidades, detalle, riesgo_critico_confirmado,
     habilitaciones, dotacion_simultanea, acompanamiento_posible, observaciones, estado)
  values (p_objetivo_id, p_puesto_id, p_franja, v_fuente, v_uid, coalesce(p_factores, '{}'::jsonb), coalesce(p_necesidades, '{}'::jsonb),
          coalesce(p_detalle, '{}'::jsonb), coalesce(p_riesgo_critico, false), coalesce(p_habilitaciones, '{}'), p_dotacion,
          p_acompanamiento, nullif(btrim(coalesce(p_observaciones, '')), ''), coalesce(p_estado, 'completa'))
  returning id into v_id;
  return v_id;
end;
$fn$;

revoke all on function public.eval_objetivo_guardar(uuid, uuid, text, jsonb, jsonb, jsonb, boolean, text[], integer, boolean, text, text) from public, anon;
grant execute on function public.eval_objetivo_guardar(uuid, uuid, text, jsonb, jsonb, jsonb, boolean, text[], integer, boolean, text, text) to authenticated;

-- ── 7. Valoración rápida en cada supervisión ─────────────────────────────────
create table if not exists public.supervision_valoraciones (
  id              uuid primary key default gen_random_uuid(),
  supervision_id  uuid not null references public.supervisiones(id) on delete cascade,
  vigilador_id    uuid not null references public.usuarios(id),
  presencia       text check (presencia in ('bueno', 'regular', 'malo', 'no_observado')),
  comunicacion    text check (comunicacion in ('bueno', 'regular', 'malo', 'no_observado')),
  atencion        text check (atencion in ('bueno', 'regular', 'malo', 'no_observado')),
  consignas       text check (consignas in ('bueno', 'regular', 'malo', 'no_observado')),
  predisposicion  text check (predisposicion in ('bueno', 'regular', 'malo', 'no_observado')),
  explicacion     text check (explicacion is null or length(explicacion) <= 1000),
  creado_por      uuid not null references public.usuarios(id),
  created_at      timestamptz not null default now(),
  constraint supervision_valoracion_unica unique (supervision_id, vigilador_id),
  constraint supervision_valoracion_malo_explicado check (
    'malo' not in (coalesce(presencia, ''), coalesce(comunicacion, ''), coalesce(atencion, ''), coalesce(consignas, ''), coalesce(predisposicion, ''))
    or length(btrim(coalesce(explicacion, ''))) >= 10
  )
);

create index if not exists supervision_valoraciones_vig_idx on public.supervision_valoraciones (vigilador_id, created_at);

comment on table public.supervision_valoraciones is
  'Evaluacion rapida (Bueno/Regular/Malo/No observado) de cada vigilador en una supervision. Evidencia de la evaluacion mensual del supervisor, no una quinta fuente.';

create or replace function public.supervision_valoracion_guardar(
  p_supervision_id uuid, p_vigilador_id uuid, p_presencia text, p_comunicacion text,
  p_atencion text, p_consignas text, p_predisposicion text, p_explicacion text default null
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_catalog
as $fn$
declare
  v_uid uuid := public.evaluacion_evaluador_actual();
  v_sup public.supervisiones%rowtype;
  v_id  uuid;
begin
  if v_uid is null then
    raise exception 'Sin sesion' using errcode = '42501';
  end if;
  v_sup := (select s from public.supervisiones s where s.id = p_supervision_id);
  if v_sup.id is null then
    raise exception 'Supervision inexistente' using errcode = '22023';
  end if;
  -- Sólo quien hizo la supervisión, y dentro de las 24 h (igual que la carga en la visita).
  if v_sup.supervisor_id <> v_uid then
    raise exception 'Solo quien hizo la supervision la valora' using errcode = '42501';
  end if;
  if v_sup.created_at < now() - interval '24 hours' then
    raise exception 'La valoracion rapida se carga dentro de las 24 h de la supervision' using errcode = '22023';
  end if;
  if p_vigilador_id = v_uid then
    raise exception 'No podes valorarte a vos mismo' using errcode = '22023';
  end if;
  insert into public.supervision_valoraciones as v
    (supervision_id, vigilador_id, presencia, comunicacion, atencion, consignas, predisposicion, explicacion, creado_por)
  values (p_supervision_id, p_vigilador_id, p_presencia, p_comunicacion, p_atencion, p_consignas, p_predisposicion,
          nullif(btrim(coalesce(p_explicacion, '')), ''), v_uid)
  on conflict (supervision_id, vigilador_id) do update set
    presencia = excluded.presencia, comunicacion = excluded.comunicacion, atencion = excluded.atencion,
    consignas = excluded.consignas, predisposicion = excluded.predisposicion, explicacion = excluded.explicacion
  returning v.id into v_id;
  return v_id;
end;
$fn$;

revoke all on function public.supervision_valoracion_guardar(uuid, uuid, text, text, text, text, text, text) from public, anon;
grant execute on function public.supervision_valoracion_guardar(uuid, uuid, text, text, text, text, text, text) to authenticated;

-- ── 8. Vinculación de novedades (cobertura efectiva) ─────────────────────────
-- Intervalos efectivos de cobertura: registros de asistencia no anulados de
-- turnos que generan obligación; el horario real (o final corregido) manda y,
-- si falta, el del turno. Cruce de medianoche: la salida pasa al día siguiente.
create or replace function public.eval_cobertura_efectiva(p_desde date, p_hasta date)
returns table (vigilador_id uuid, objetivo_id uuid, turno_id uuid, inicio timestamptz, fin timestamptz)
language sql
stable
security definer
set search_path = public, pg_catalog
as $fn$
  select coalesce(r.guardia_final_id, r.guardia_id, t.guardia_id),
         coalesce(r.objetivo_final_id, t.objetivo_id),
         t.id,
         (t.fecha + coalesce(r.hora_entrada_final, r.hora_entrada_real, t.hora_inicio)) at time zone 'America/Argentina/Buenos_Aires',
         (t.fecha + coalesce(r.hora_salida_final, r.hora_salida_real, t.hora_fin)
           + case when coalesce(r.hora_salida_final, r.hora_salida_real, t.hora_fin)
                       <= coalesce(r.hora_entrada_final, r.hora_entrada_real, t.hora_inicio)
                  then interval '1 day' else interval '0' end) at time zone 'America/Argentina/Buenos_Aires'
  from public.turnos t
  join public.registros_asistencia r
    on r.turno_id = t.id and r.registro_anulado_at is null and r.cobertura_anulada_at is null
  where t.fecha between p_desde - 1 and p_hasta
    and coalesce(t.estado, '') not in ('reemplazado', 'anulado', 'cancelado')
$fn$;

revoke all on function public.eval_cobertura_efectiva(date, date) from public, anon, authenticated;

create table if not exists public.supervision_novedad_atribucion (
  id              uuid primary key default gen_random_uuid(),
  supervision_id  uuid not null references public.supervisiones(id) on delete cascade,
  objetivo_id     uuid not null references public.objetivos(id),
  -- null cuando la novedad es del objetivo o no se pudo determinar quién cubría.
  vigilador_id    uuid references public.usuarios(id),
  turno_id        uuid references public.turnos(id),
  tipo            text not null check (tipo in ('identificado', 'identificado_texto', 'unico_presente', 'general_presentes', 'objetivo', 'no_determinable')),
  regla           text not null,
  -- Sugerencia de revisión (texto con «durmiendo», «abandono»): NO es un antecedente.
  sugiere_antecedente text check (sugiere_antecedente in ('dormir', 'abandono')),
  -- Sólo una persona, después de mirar el registro original.
  falta_confirmada boolean not null default false,
  confirmada_por  uuid references public.usuarios(id),
  confirmada_at   timestamptz,
  calculado_at    timestamptz not null default now(),
  version_reglas  integer not null default 1
);

create unique index if not exists supervision_novedad_atribucion_unica
  on public.supervision_novedad_atribucion (supervision_id, coalesce(vigilador_id, '00000000-0000-0000-0000-000000000000'::uuid));
create index if not exists supervision_novedad_atribucion_vig_idx on public.supervision_novedad_atribucion (vigilador_id);

comment on table public.supervision_novedad_atribucion is
  'Vinculacion de cada supervision con novedad a los vigiladores que cubrian (o al objetivo). Asociar por presencia no es una falta: falta_confirmada la marca una persona.';

-- Recalcula (idempotente) la vinculación de un rango. No pisa confirmaciones humanas.
create or replace function public.eval_atribuir_novedades(p_desde date, p_hasta date)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $fn$
declare
  v_n integer;
begin
  if coalesce(public.eval_integral_rol_actual(), '') not in ('gerencia', 'operaciones', 'administracion')
     and coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  if p_hasta < p_desde or p_hasta - p_desde > 92 then
    raise exception 'Rango invalido (maximo 92 dias)' using errcode = '22023';
  end if;

  drop table if exists tmp_atr;
  create temporary table tmp_atr on commit drop as
  with sup as (
    select s.id, s.objetivo_id, s.created_at, coalesce(s.observaciones, '') as texto,
           lower(translate(coalesce(s.observaciones, ''), 'áéíóúÁÉÍÓÚ', 'aeiouAEIOU')) as tn
    from public.supervisiones s
    join public.objetivos o on o.id = s.objetivo_id
    where coalesce(o.es_prueba, false) = false
      and (s.created_at at time zone 'America/Argentina/Buenos_Aires')::date between p_desde and p_hasta
      and btrim(coalesce(s.observaciones, '')) <> ''
      and lower(btrim(s.observaciones)) !~ '^(sin novedad(es)?|s/n|todo (ok|bien|en orden|normal)|ok|normal|sin observaciones?)[ .!]*$'
  ),
  cob as (
    select c.* from public.eval_cobertura_efectiva(p_desde, p_hasta) c
  ),
  presentes as (
    select s.id as sid, c.vigilador_id, min(c.turno_id::text)::uuid as turno_id
    from sup s join cob c on c.objetivo_id = s.objetivo_id and s.created_at between c.inicio and c.fin
    where c.vigilador_id is not null
    group by s.id, c.vigilador_id
  ),
  ident as (
    select v.supervision_id as sid, v.vigilador_id from public.supervision_valoraciones v
    where v.supervision_id in (select id from sup)
  ),
  nombrados as (
    select p.sid, p.vigilador_id, p.turno_id
    from presentes p
    join sup s on s.id = p.sid
    join public.usuarios u on u.id = p.vigilador_id
    where length(btrim(coalesce(u.apellido, ''))) >= 3
      and s.tn ~ ('\m' || lower(translate(btrim(u.apellido), 'áéíóúÁÉÍÓÚ', 'aeiouAEIOU')) || '\M')
  ),
  clasif as (
    select s.*,
      (s.tn ~ '(luz|luces|iluminaci|lampara|camara|alarma|porton|cerradura|candado|bano|garita|filtraci|techo|electric|internet|wifi|senal|linterna|matafuego|extintor|cerco|alambrado|perimetr|calefac|ventilador|mobiliario)'
       and s.tn !~ '(durm|dorm|uniforme|ausente|abandon|tarde|trato|no realiz|no hizo|no cumpl|ronda|alcohol|aliento|discut|grit)') as infra,
      case when s.tn ~ '(durmi|dormi|dormido|dormida|durmiendo)' then 'dormir'
           when s.tn ~ '(abandon|no estaba en (el|su) puesto|puesto vacio)' then 'abandono' end as sug,
      (select count(*) from presentes p where p.sid = s.id) as n_pres,
      (select count(*) from nombrados n where n.sid = s.id) as n_nomb,
      (select count(*) from ident i where i.sid = s.id) as n_ident
    from sup s
  )
  -- R1 identificados
  select c.id as sid, c.objetivo_id, i.vigilador_id, (select p.turno_id from presentes p where p.sid = c.id and p.vigilador_id = i.vigilador_id) as turno_id,
         'identificado'::text as tipo, 'R1'::text as regla, c.sug
  from clasif c join ident i on i.sid = c.id where c.n_ident > 0
  union all
  -- R2 objetivo
  select c.id, c.objetivo_id, null, null, 'objetivo', 'R2', c.sug from clasif c where c.n_ident = 0 and c.infra
  union all
  -- R3 único presente
  select c.id, c.objetivo_id, p.vigilador_id, p.turno_id, 'unico_presente', 'R3', c.sug
  from clasif c join presentes p on p.sid = c.id where c.n_ident = 0 and not c.infra and c.n_pres = 1
  union all
  -- R4 nombrado en el texto
  select c.id, c.objetivo_id, n.vigilador_id, n.turno_id, 'identificado_texto', 'R4', c.sug
  from clasif c join nombrados n on n.sid = c.id where c.n_ident = 0 and not c.infra and c.n_pres > 1 and c.n_nomb = 1
  union all
  -- R5 general: todos los presentes
  select c.id, c.objetivo_id, p.vigilador_id, p.turno_id, 'general_presentes', 'R5', c.sug
  from clasif c join presentes p on p.sid = c.id where c.n_ident = 0 and not c.infra and c.n_pres > 1 and c.n_nomb <> 1
  union all
  -- R6 no determinable (no se inventa)
  select c.id, c.objetivo_id, null, null, 'no_determinable', 'R6', c.sug from clasif c where c.n_ident = 0 and not c.infra and c.n_pres = 0;

  -- Borra lo calculado del rango que ya no corresponde, salvo confirmaciones humanas.
  delete from public.supervision_novedad_atribucion a
   where a.falta_confirmada = false
     and a.supervision_id in (
       select s.id from public.supervisiones s
       where (s.created_at at time zone 'America/Argentina/Buenos_Aires')::date between p_desde and p_hasta)
     and not exists (
       select 1 from tmp_atr t where t.sid = a.supervision_id and t.vigilador_id is not distinct from a.vigilador_id and t.tipo = a.tipo);

  insert into public.supervision_novedad_atribucion as a
    (supervision_id, objetivo_id, vigilador_id, turno_id, tipo, regla, sugiere_antecedente, calculado_at)
  select t.sid, t.objetivo_id, t.vigilador_id, t.turno_id, t.tipo, t.regla, t.sug, now() from tmp_atr t
  on conflict (supervision_id, coalesce(vigilador_id, '00000000-0000-0000-0000-000000000000'::uuid)) do update set
    tipo = case when a.falta_confirmada then a.tipo else excluded.tipo end,
    regla = case when a.falta_confirmada then a.regla else excluded.regla end,
    turno_id = excluded.turno_id,
    sugiere_antecedente = excluded.sugiere_antecedente,
    calculado_at = now();

  v_n := (select count(*) from tmp_atr);
  return (select jsonb_build_object(
    'filas', v_n,
    'por_tipo', coalesce(jsonb_object_agg(tipo, n), '{}'::jsonb))
    from (select tipo, count(*) n from tmp_atr group by tipo) x);
end;
$fn$;

revoke all on function public.eval_atribuir_novedades(date, date) from public, anon;
grant execute on function public.eval_atribuir_novedades(date, date) to authenticated, service_role;

create or replace function public.eval_novedad_confirmar_falta(p_atribucion_id uuid, p_confirmada boolean)
returns void
language plpgsql
security definer
set search_path = public, pg_catalog
as $fn$
begin
  if coalesce(public.eval_integral_rol_actual(), '') not in ('gerencia', 'operaciones', 'administracion') then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  update public.supervision_novedad_atribucion
     set falta_confirmada = coalesce(p_confirmada, false),
         confirmada_por = public.evaluacion_evaluador_actual(),
         confirmada_at = now()
   where id = p_atribucion_id and vigilador_id is not null;
end;
$fn$;

revoke all on function public.eval_novedad_confirmar_falta(uuid, boolean) from public, anon;
grant execute on function public.eval_novedad_confirmar_falta(uuid, boolean) to authenticated;

-- ── 9. Riesgo calculado de asignaciones ──────────────────────────────────────
create table if not exists public.eval_asignacion_riesgo (
  turno_id      uuid not null references public.turnos(id) on delete cascade,
  vigilador_id  uuid not null references public.usuarios(id) on delete cascade,
  objetivo_id   uuid not null references public.objetivos(id),
  puesto_id     uuid references public.puestos(id),
  fecha         date not null,
  nivel         text not null check (nivel in ('normal', 'seguimiento', 'reforzado', 'excepcional', 'critico')),
  bloqueada     boolean not null default false,
  motivos       jsonb not null default '[]'::jsonb,
  problemas     text[] not null default '{}',
  compatibilidad integer,
  definitivo    boolean not null default false,
  config_version integer not null,
  calculado_at  timestamptz not null default now(),
  primary key (turno_id, vigilador_id)
);

create index if not exists eval_asignacion_riesgo_fecha_idx on public.eval_asignacion_riesgo (fecha, nivel);

comment on table public.eval_asignacion_riesgo is
  'Riesgo calculado de cada asignacion futura (lo recalcula el servidor ante cambios). Solo lectura para la interfaz.';

-- ── 10. Asignaciones excepcionales ───────────────────────────────────────────
create table if not exists public.eval_asignacion_excepciones (
  id             uuid primary key default gen_random_uuid(),
  turno_id       uuid not null references public.turnos(id),
  vigilador_id   uuid not null references public.usuarios(id),
  objetivo_id    uuid not null references public.objetivos(id),
  motivo         text not null check (motivo in ('sin_alternativa', 'emergencia_temporal', 'acompanado', 'caracteristicas_puesto', 'otro')),
  justificacion  text not null check (length(btrim(justificacion)) >= 15),
  nivel_riesgo   text not null check (nivel_riesgo in ('normal', 'seguimiento', 'reforzado', 'excepcional', 'critico')),
  motivos_riesgo jsonb not null default '[]'::jsonb,
  medidas        jsonb not null default '[]'::jsonb,
  autorizado_por uuid not null references public.usuarios(id),
  autorizado_at  timestamptz not null default now(),
  anulada_at     timestamptz,
  anulada_por    uuid references public.usuarios(id)
);

create unique index if not exists eval_asignacion_excepciones_vigente
  on public.eval_asignacion_excepciones (turno_id, vigilador_id) where anulada_at is null;

comment on table public.eval_asignacion_excepciones is
  'Riesgo asumido en forma consciente y documentada. No elimina alertas ni controles; no puede ignorar restricciones expresas ni habilitaciones.';

create or replace function public.eval_excepcion_registrar(
  p_turno_id uuid, p_vigilador_id uuid, p_motivo text, p_justificacion text,
  p_nivel_riesgo text, p_motivos_riesgo jsonb, p_medidas jsonb
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_catalog
as $fn$
declare
  v_uid    uuid := public.evaluacion_evaluador_actual();
  v_turno  public.turnos%rowtype;
  v_franja text;
  v_id     uuid;
begin
  if coalesce(public.eval_integral_rol_actual(), '') not in ('gerencia', 'operaciones', 'administracion') then
    raise exception 'Solo Administracion, Operaciones o Gerencia autorizan una asignacion excepcional' using errcode = '42501';
  end if;
  v_turno := (select t from public.turnos t where t.id = p_turno_id);
  if v_turno.id is null then
    raise exception 'Turno inexistente' using errcode = '22023';
  end if;
  if coalesce(v_turno.estado, '') in ('reemplazado', 'anulado', 'cancelado') then
    raise exception 'El turno no admite cambios' using errcode = '22023';
  end if;
  v_franja := case when extract(hour from v_turno.hora_inicio) between 6 and 17 then 'diurno' else 'nocturno' end;
  -- Restricción expresa vigente → no se autoriza (la excepción es de categoría, no de reglas).
  if exists (
    select 1 from public.eval_vigilador_restricciones r
    where r.vigilador_id = p_vigilador_id and r.expresa and r.anulada_at is null
      and (r.desde is null or r.desde <= v_turno.fecha) and (r.hasta is null or r.hasta >= v_turno.fecha)
      and (r.objetivo_id is null or r.objetivo_id = v_turno.objetivo_id)
      and (r.puesto_id is null or r.puesto_id = v_turno.puesto_id)
      and (r.franja is null or r.franja = v_franja)
  ) then
    raise exception 'Hay una restriccion expresa vigente: no se puede autorizar' using errcode = '42501';
  end if;
  -- Habilitación obligatoria: credencial vigente si el objetivo/puesto la exige.
  if exists (
    select 1 from public.eval_objetivo e
    where e.objetivo_id = v_turno.objetivo_id and (e.puesto_id is null or e.puesto_id = v_turno.puesto_id)
      and 'credencial_vigente' = any (e.habilitaciones)
  ) and not exists (
    select 1 from public.habilitacion_credenciales c
    where c.empleado_id = p_vigilador_id and c.anulada_at is null and (c.vence_el is null or c.vence_el >= v_turno.fecha)
  ) then
    raise exception 'Falta la credencial vigente que exige el puesto' using errcode = '42501';
  end if;

  insert into public.eval_asignacion_excepciones
    (turno_id, vigilador_id, objetivo_id, motivo, justificacion, nivel_riesgo, motivos_riesgo, medidas, autorizado_por)
  values (p_turno_id, p_vigilador_id, v_turno.objetivo_id, p_motivo, btrim(p_justificacion), p_nivel_riesgo,
          coalesce(p_motivos_riesgo, '[]'::jsonb), coalesce(p_medidas, '[]'::jsonb), v_uid)
  on conflict (turno_id, vigilador_id) where anulada_at is null do update set
    motivo = excluded.motivo, justificacion = excluded.justificacion, nivel_riesgo = excluded.nivel_riesgo,
    motivos_riesgo = excluded.motivos_riesgo, medidas = excluded.medidas,
    autorizado_por = excluded.autorizado_por, autorizado_at = now()
  returning id into v_id;
  return v_id;
end;
$fn$;

revoke all on function public.eval_excepcion_registrar(uuid, uuid, text, text, text, jsonb, jsonb) from public, anon;
grant execute on function public.eval_excepcion_registrar(uuid, uuid, text, text, text, jsonb, jsonb) to authenticated;

-- ── 11. Controles preventivos obligatorios ───────────────────────────────────
create table if not exists public.control_preventivo_obligaciones (
  id              uuid primary key default gen_random_uuid(),
  clave           text not null unique,
  vigilador_id    uuid not null references public.usuarios(id),
  objetivo_id     uuid not null references public.objetivos(id),
  puesto_id       uuid references public.puestos(id),
  turno_id        uuid not null references public.turnos(id),
  tipo_control    text not null check (tipo_control in ('supervision_imprevista', 'verificacion_atencion', 'seguimiento_rondas',
                    'verificacion_uniforme', 'observacion_atencion_publico', 'verificacion_protocolo', 'control_practico', 'seguimiento_ingresos')),
  nivel           text not null check (nivel in ('normal', 'reforzado', 'intensivo', 'critico')),
  motivo          text not null,
  supervisor_responsable_id uuid references public.usuarios(id),
  plazo_desde     timestamptz not null,
  plazo_hasta     timestamptz not null,
  estado          text not null default 'pendiente' check (estado in ('pendiente', 'cumplido', 'vencido', 'no_aplica', 'a_verificar')),
  estado_motivo   text,
  evidencia       jsonb not null default '{}'::jsonb,
  supervision_id  uuid references public.supervisiones(id),
  excepcion_id    uuid references public.eval_asignacion_excepciones(id),
  config_version  integer not null,
  -- Ciclo de la alerta: cuatro hitos independientes.
  reconocida_at   timestamptz,
  reconocida_por  uuid references public.usuarios(id),
  intervenida_at  timestamptz,
  intervenida_por uuid references public.usuarios(id),
  cumplida_at     timestamptz,
  riesgo_resuelto_at  timestamptz,
  riesgo_resuelto_por uuid references public.usuarios(id),
  creado_at       timestamptz not null default now(),
  actualizado_at  timestamptz not null default now(),
  constraint control_preventivo_plazo check (plazo_hasta > plazo_desde)
);

create index if not exists control_preventivo_obligaciones_sup_idx
  on public.control_preventivo_obligaciones (supervisor_responsable_id, estado, plazo_hasta);
create index if not exists control_preventivo_obligaciones_estado_idx
  on public.control_preventivo_obligaciones (estado, plazo_hasta);

comment on table public.control_preventivo_obligaciones is
  'Controles preventivos obligatorios para supervisores. Clave idempotente turno+vigilador+tipo. El vigilador no los ve.';

create table if not exists public.control_preventivo_eventos (
  id             uuid primary key default gen_random_uuid(),
  obligacion_id  uuid not null references public.control_preventivo_obligaciones(id) on delete cascade,
  evento         text not null,
  usuario_id     uuid references public.usuarios(id),
  comentario     text,
  detalle        jsonb not null default '{}'::jsonb,
  at             timestamptz not null default now()
);

create index if not exists control_preventivo_eventos_obl_idx on public.control_preventivo_eventos (obligacion_id, at);

-- Alta idempotente. Sólo con reglas activas; la llama el servidor (service role) u Operaciones/Gerencia.
create or replace function public.control_preventivo_sincronizar(p_obligaciones jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $fn$
declare
  v_nuevas  integer;
  v_version integer := coalesce((public.eval_integral_config_vigente() ->> 'version')::int, 1);
begin
  if coalesce(public.eval_integral_rol_actual(), '') not in ('gerencia', 'operaciones')
     and coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  if not public.eval_integral_reglas_activas() then
    return jsonb_build_object('nuevas', 0, 'simulacion', true);
  end if;
  insert into public.control_preventivo_obligaciones
      (clave, vigilador_id, objetivo_id, puesto_id, turno_id, tipo_control, nivel, motivo,
       supervisor_responsable_id, plazo_desde, plazo_hasta, excepcion_id, config_version)
    select o->>'clave', (o->>'vigilador_id')::uuid, (o->>'objetivo_id')::uuid, nullif(o->>'puesto_id', '')::uuid,
           (o->>'turno_id')::uuid, o->>'tipo_control', o->>'nivel', coalesce(o->>'motivo', ''),
           nullif(o->>'supervisor_responsable_id', '')::uuid, (o->>'plazo_desde')::timestamptz, (o->>'plazo_hasta')::timestamptz,
           nullif(o->>'excepcion_id', '')::uuid, v_version
    from jsonb_array_elements(coalesce(p_obligaciones, '[]'::jsonb)) o
    -- El turno tiene que seguir con ese vigilador y generar obligación.
    where exists (select 1 from public.turnos t where t.id = (o->>'turno_id')::uuid
                    and t.guardia_id = (o->>'vigilador_id')::uuid
                    and coalesce(t.estado, '') not in ('reemplazado', 'anulado', 'cancelado'))
    on conflict (clave) do nothing;
  get diagnostics v_nuevas = row_count;

  -- Evento de alta para las recién creadas (las de esta transacción sin eventos).
  insert into public.control_preventivo_eventos (obligacion_id, evento, detalle)
  select o.id, 'creada', '{}'::jsonb
  from public.control_preventivo_obligaciones o
  where o.creado_at = now()
    and not exists (select 1 from public.control_preventivo_eventos e where e.obligacion_id = o.id);
  return jsonb_build_object('nuevas', v_nuevas, 'simulacion', false);
end;
$fn$;

revoke all on function public.control_preventivo_sincronizar(jsonb) from public, anon;
grant execute on function public.control_preventivo_sincronizar(jsonb) to authenticated, service_role;

-- Verificación automática (idempotente). Espejo de estadoObligacion (lib/evaluacion-integral/controles.ts).
create or replace function public.control_preventivo_verificar()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $fn$
declare
  v_gracia interval := make_interval(hours => coalesce((public.eval_integral_config_vigente() ->> 'graciaVencimientoHoras')::int, 2));
  v_cambios integer;
begin
  if coalesce(public.eval_integral_rol_actual(), '') not in ('gerencia', 'operaciones')
     and coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;

  drop table if exists tmp_cpv;
  create temporary table tmp_cpv on commit drop as
  select o.id,
    case
      when coalesce(t.estado, '') in ('reemplazado', 'anulado', 'cancelado') then 'no_aplica'
      when t.guardia_id is distinct from o.vigilador_id then 'no_aplica'
      when s.id is not null then 'cumplido'
      when o.evidencia ? 'manual' then 'cumplido'
      when now() <= o.plazo_hasta + v_gracia then 'pendiente'
      when r.asistio = false then 'no_aplica'
      when r.asistio is null then 'a_verificar'
      else 'vencido'
    end as estado,
    s.id as supervision_id,
    case
      when coalesce(t.estado, '') in ('reemplazado', 'anulado', 'cancelado') then 'El turno quedo ' || t.estado
      when t.guardia_id is distinct from o.vigilador_id then 'El vigilador ya no esta asignado'
      when s.id is not null then 'Supervision registrada dentro del turno'
      when o.evidencia ? 'manual' then 'Evidencia manual registrada'
      when now() <= o.plazo_hasta + v_gracia then 'Dentro del plazo'
      when r.asistio = false then 'El vigilador no presto ese turno'
      when r.asistio is null then 'Sin dato de asistencia'
      else 'Vencio el plazo sin control registrado'
    end as motivo
  from public.control_preventivo_obligaciones o
  join public.turnos t on t.id = o.turno_id
  left join lateral (
    select sv.id from public.supervisiones sv
    join public.supervision_valoraciones v on v.supervision_id = sv.id and v.vigilador_id = o.vigilador_id
    where sv.objetivo_id = o.objetivo_id and sv.created_at between o.plazo_desde and o.plazo_hasta
      and o.tipo_control in ('supervision_imprevista', 'verificacion_atencion', 'verificacion_uniforme',
                             'observacion_atencion_publico', 'verificacion_protocolo')
    order by sv.created_at limit 1
  ) s on true
  left join lateral (
    select case
      when exists (select 1 from public.registros_asistencia ra where ra.turno_id = o.turno_id
                     and coalesce(ra.guardia_final_id, ra.guardia_id) = o.vigilador_id and ra.registro_anulado_at is null) then true
      when (o.plazo_hasta + interval '12 hours') < now() then false
      else null end as asistio
  ) r on true
  where o.estado in ('pendiente', 'a_verificar');

  with upd as (
    update public.control_preventivo_obligaciones o
       set estado = x.estado, estado_motivo = x.motivo,
           supervision_id = coalesce(x.supervision_id, o.supervision_id),
           cumplida_at = case when x.estado = 'cumplido' then coalesce(o.cumplida_at, now()) else o.cumplida_at end,
           actualizado_at = now()
      from tmp_cpv x
     where x.id = o.id and x.estado <> o.estado
    returning o.id, o.estado, o.estado_motivo
  )
  insert into public.control_preventivo_eventos (obligacion_id, evento, comentario)
  select upd.id, 'estado:' || upd.estado, upd.estado_motivo from upd;
  get diagnostics v_cambios = row_count;

  return jsonb_build_object('actualizadas', v_cambios);
end;
$fn$;

revoke all on function public.control_preventivo_verificar() from public, anon;
grant execute on function public.control_preventivo_verificar() to authenticated, service_role;

-- Acciones humanas sobre una obligación / alerta.
create or replace function public.control_preventivo_accion(
  p_id uuid, p_accion text, p_comentario text default null, p_supervision_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = public, pg_catalog
as $fn$
declare
  v_rol text := public.eval_integral_rol_actual();
  v_uid uuid := public.evaluacion_evaluador_actual();
  v_o   public.control_preventivo_obligaciones%rowtype;
begin
  v_o := (select o from public.control_preventivo_obligaciones o where o.id = p_id);
  if v_o.id is null then
    raise exception 'Control inexistente' using errcode = '22023';
  end if;
  if v_rol is null or (v_rol = 'supervisor' and v_o.supervisor_responsable_id is distinct from v_uid) or v_rol = 'administracion' and p_accion <> 'reconocer' then
    raise exception 'Sin permiso sobre este control' using errcode = '42501';
  end if;
  if p_accion = 'reconocer' then
    update public.control_preventivo_obligaciones set reconocida_at = coalesce(reconocida_at, now()), reconocida_por = coalesce(reconocida_por, v_uid), actualizado_at = now() where id = p_id;
  elsif p_accion = 'intervenir' then
    if v_rol not in ('operaciones', 'gerencia') then
      raise exception 'Intervenir corresponde a Operaciones' using errcode = '42501';
    end if;
    if length(btrim(coalesce(p_comentario, ''))) < 5 then
      raise exception 'Describi la intervencion' using errcode = '22023';
    end if;
    update public.control_preventivo_obligaciones set intervenida_at = now(), intervenida_por = v_uid, actualizado_at = now() where id = p_id;
  elsif p_accion = 'evidencia' then
    if length(btrim(coalesce(p_comentario, ''))) < 5 and p_supervision_id is null then
      raise exception 'La evidencia necesita una supervision o una descripcion' using errcode = '22023';
    end if;
    update public.control_preventivo_obligaciones
       set evidencia = evidencia || jsonb_build_object('manual', jsonb_build_object('por', v_uid, 'at', now(), 'texto', btrim(coalesce(p_comentario, '')))),
           supervision_id = coalesce(p_supervision_id, supervision_id), actualizado_at = now()
     where id = p_id;
  elsif p_accion = 'resolver_riesgo' then
    if v_rol not in ('operaciones', 'gerencia') then
      raise exception 'Resolver el riesgo corresponde a Operaciones o Gerencia' using errcode = '42501';
    end if;
    if length(btrim(coalesce(p_comentario, ''))) < 10 then
      raise exception 'Explica por que el riesgo esta resuelto' using errcode = '22023';
    end if;
    update public.control_preventivo_obligaciones set riesgo_resuelto_at = now(), riesgo_resuelto_por = v_uid, actualizado_at = now() where id = p_id;
  else
    raise exception 'Accion invalida' using errcode = '22023';
  end if;
  insert into public.control_preventivo_eventos (obligacion_id, evento, usuario_id, comentario, detalle)
  values (p_id, p_accion, v_uid, nullif(btrim(coalesce(p_comentario, '')), ''),
          jsonb_build_object('supervision_id', p_supervision_id));
end;
$fn$;

revoke all on function public.control_preventivo_accion(uuid, text, text, uuid) from public, anon;
grant execute on function public.control_preventivo_accion(uuid, text, text, uuid) to authenticated;

-- ── Permisos de lectura (RLS). Nadie escribe directo. ────────────────────────
do $$
declare
  t text;
begin
  foreach t in array array[
    'eval_integral_config', 'eval_vigilador_fuente', 'eval_vigilador_disponibilidad', 'eval_vigilador_restricciones',
    'eval_antecedentes', 'eval_objetivo', 'eval_objetivo_historial', 'supervision_valoraciones',
    'supervision_novedad_atribucion', 'eval_asignacion_riesgo', 'eval_asignacion_excepciones',
    'control_preventivo_obligaciones', 'control_preventivo_eventos'
  ] loop
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- Administración, Operaciones y Gerencia ven todo lo interno.
create policy "Evaluacion integral: config la leen los gestores" on public.eval_integral_config
  for select to authenticated using (public.eval_integral_ve_todo_actual());
create policy "Evaluacion integral: fuentes las leen los gestores" on public.eval_vigilador_fuente
  for select to authenticated using (public.eval_integral_ve_todo_actual());
create policy "Evaluacion integral: disponibilidad la leen los gestores" on public.eval_vigilador_disponibilidad
  for select to authenticated using (public.eval_integral_ve_todo_actual());
create policy "Evaluacion integral: restricciones las leen los gestores" on public.eval_vigilador_restricciones
  for select to authenticated using (public.eval_integral_ve_todo_actual());
create policy "Evaluacion integral: historial de objetivos lo leen los gestores" on public.eval_objetivo_historial
  for select to authenticated using (public.eval_integral_ve_todo_actual());
create policy "Evaluacion integral: riesgo lo leen los gestores" on public.eval_asignacion_riesgo
  for select to authenticated using (public.eval_integral_ve_todo_actual());
create policy "Evaluacion integral: excepciones las leen los gestores" on public.eval_asignacion_excepciones
  for select to authenticated using (public.eval_integral_ve_todo_actual());

-- Antecedentes: gestores todos; el supervisor sólo los que cargó él (no ve los de otros).
create policy "Evaluacion integral: antecedentes" on public.eval_antecedentes
  for select to authenticated using (
    public.eval_integral_ve_todo_actual() or creado_por = public.evaluacion_evaluador_actual());

-- Objetivos: gestores todos; el supervisor, objetivos de su alcance.
create policy "Evaluacion integral: objetivos" on public.eval_objetivo
  for select to authenticated using (
    public.eval_integral_ve_todo_actual() or public.alcanza_objetivo_actual(objetivo_id));

-- Valoraciones rápidas: gestores; el supervisor las suyas.
create policy "Evaluacion integral: valoraciones rapidas" on public.supervision_valoraciones
  for select to authenticated using (
    public.eval_integral_ve_todo_actual() or creado_por = public.evaluacion_evaluador_actual());

create policy "Evaluacion integral: novedades vinculadas" on public.supervision_novedad_atribucion
  for select to authenticated using (
    public.eval_integral_ve_todo_actual() or public.alcanza_objetivo_actual(objetivo_id));

-- Controles: gestores; el supervisor, los que tiene a cargo. El vigilador nunca.
create policy "Control preventivo: obligaciones" on public.control_preventivo_obligaciones
  for select to authenticated using (
    public.eval_integral_ve_todo_actual() or supervisor_responsable_id = public.evaluacion_evaluador_actual());
create policy "Control preventivo: eventos" on public.control_preventivo_eventos
  for select to authenticated using (
    exists (select 1 from public.control_preventivo_obligaciones o where o.id = obligacion_id
              and (public.eval_integral_ve_todo_actual() or o.supervisor_responsable_id = public.evaluacion_evaluador_actual())));

commit;

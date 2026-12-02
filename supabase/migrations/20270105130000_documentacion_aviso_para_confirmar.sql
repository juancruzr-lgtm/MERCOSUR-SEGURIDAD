-- Documentación: aviso de documentos pendientes de conformidad y seguimiento.
--
-- AUDITORÍA (02/12/2026): las alertas documentales no contemplaban los
-- documentos que carga Administración y esperan la constancia de la persona
-- (estado pendiente_aceptacion). Aunque se encendieran los avisos, nadie se
-- enteraba de que tenía algo para confirmar. Esta migración:
--   · agrega el motivo 'para_confirmar' (un aviso por documento, clave
--     'conf:<documento>', nunca se repite; sólo personas activas con usuario
--     de la app y sólo si la sección Documentación está habilitada para el
--     personal);
--   · lo mantiene visible en la app mientras el documento siga pendiente;
--   · agrega documentacion_seguimiento_conformidades() para Administración:
--     quién recibió el aviso (en la app y por push), quién abrió, quién
--     respondió y quién sigue pendiente.
-- No genera respuestas ni cambia estados de documentos. El envío push lo hace
-- /api/cron/documentacion-alertas con el mecanismo existente (web push +
-- notificaciones_enviadas para no repetir).
--
-- ROLLBACK: supabase/rollback/20270105130000_documentacion_aviso_para_confirmar_rollback.sql
-- Idempotente: sí.

begin;

alter table public.documentacion_alertas drop constraint if exists documentacion_alertas_motivo_check;
alter table public.documentacion_alertas add constraint documentacion_alertas_motivo_check
  check (motivo in ('vencido','por_vencer','faltante','solicitado','para_confirmar'));

create index if not exists ix_documentacion_alertas_documento on public.documentacion_alertas (documento_id) where documento_id is not null;

create or replace function public.documentacion_alertas_generar()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $fn$
declare
  v_c       public.documentacion_alertas_config%rowtype;
  v_mes     text := to_char(current_date, 'YYYY-MM');
  v_venc    integer := 0;
  v_falt    integer := 0;
  v_conf    integer := 0;
  v_sol     integer := 0;
  v_n       integer;
begin
  v_c := (select c from public.documentacion_alertas_config c where c.id = 1);
  if v_c.id is null or not v_c.activo then
    return jsonb_build_object('activo', false, 'nuevas', 0);
  end if;

  -- Vencidos y por vencer (sólo lo vigente, sólo personas activas).
  insert into public.documentacion_alertas (empleado_id, documento_id, tipo, motivo, vence_el, clave)
  select d.empleado_id, d.id, d.tipo,
         case when d.vence_el < current_date then 'vencido' else 'por_vencer' end,
         d.vence_el,
         'doc:' || d.id || ':' || case when d.vence_el < current_date then 'vencido' else 'por_vencer' end || ':' || d.vence_el
  from public.documentacion_documentos d
  join public.usuarios u on u.id = d.empleado_id
  where d.estado in ('aprobado','aceptado') and d.vence_el is not null
    and d.vence_el <= current_date + v_c.dias_aviso
    and u.estado = 'activo' and coalesce(u.es_prueba, false) = false
  on conflict (clave) do nothing;
  get diagnostics v_venc = row_count;

  -- Solicitados sin respuesta (una vez por mes).
  insert into public.documentacion_alertas (empleado_id, tipo, motivo, clave)
  select s.empleado_id, s.tipo, 'solicitado', 'sol:' || s.empleado_id || ':' || s.tipo || ':' || v_mes
  from (
    select distinct on (x.empleado_id, x.tipo) x.* from public.documentacion_situaciones x
    order by x.empleado_id, x.tipo, x.id desc
  ) s
  join public.usuarios u on u.id = s.empleado_id
  where s.situacion = 'solicitado' and u.estado = 'activo' and coalesce(u.es_prueba, false) = false
    and not exists (select 1 from public.documentacion_documentos d
                    where d.empleado_id = s.empleado_id and d.tipo = s.tipo
                      and d.estado not in ('subiendo','anulado','reemplazado','rechazado'))
  on conflict (clave) do nothing;
  get diagnostics v_sol = row_count;

  -- Faltantes obligatorios (sólo si se pidió; una vez por mes; vigiladores).
  if v_c.incluir_faltantes then
    insert into public.documentacion_alertas (empleado_id, tipo, motivo, clave)
    select u.id, t.codigo, 'faltante', 'falta:' || u.id || ':' || t.codigo || ':' || v_mes
    from public.usuarios u
    cross join public.documentacion_tipos t
    where u.estado = 'activo' and coalesce(u.es_prueba, false) = false
      and (u.puesto_organizacional = 'vigilador' or (u.puesto_organizacional is null and lower(coalesce(u.rol, '')) in ('guardia','vigilador')))
      and t.activo and t.requisito = 'obligatorio' and t.sensibilidad <> 'reservado_gerencia'
      and not exists (select 1 from public.documentacion_documentos d
                      where d.empleado_id = u.id and d.tipo = t.codigo
                        and d.estado in ('aprobado','aceptado','pendiente_revision','pendiente_aceptacion'))
      and not exists (select 1 from (
                        select distinct on (x.tipo) x.situacion from public.documentacion_situaciones x
                        where x.empleado_id = u.id and x.tipo = t.codigo order by x.tipo, x.id desc) s
                      where s.situacion = 'no_corresponde')
    on conflict (clave) do nothing;
    get diagnostics v_falt = row_count;
  end if;

  -- Documentos que cargó Administración y esperan la constancia de la persona.
  -- Un aviso por documento (nunca se repite). Sólo si la persona puede
  -- responder en la app (sección Documentación habilitada para el personal) y
  -- sólo personas activas y reales.
  if coalesce((select h.empleados from public.legajo_habilitacion h where h.modulo = 'documentacion'), false) then
    insert into public.documentacion_alertas (empleado_id, documento_id, tipo, motivo, clave)
    select d.empleado_id, d.id, d.tipo, 'para_confirmar', 'conf:' || d.id
    from public.documentacion_documentos d
    join public.usuarios u on u.id = d.empleado_id
    join public.documentacion_tipos t on t.codigo = d.tipo
    where d.estado = 'pendiente_aceptacion' and d.anulado_at is null and d.reemplazado_at is null
      and u.estado = 'activo' and u.auth_user_id is not null and coalesce(u.es_prueba, false) = false
      and t.sensibilidad <> 'reservado_gerencia'
    on conflict (clave) do nothing;
    get diagnostics v_conf = row_count;
  end if;

  v_n := v_venc + v_sol + v_falt + v_conf;
  return jsonb_build_object('activo', true, 'nuevas', v_n, 'vencimientos', v_venc,
                            'solicitados', v_sol, 'faltantes', v_falt, 'para_confirmar', v_conf, 'dias_aviso', v_c.dias_aviso);
end;
$fn$;

revoke all on function public.documentacion_alertas_generar() from public, anon, authenticated;
grant execute on function public.documentacion_alertas_generar() to service_role;

create or replace function public.documentacion_mis_alertas()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_catalog
as $fn$
declare
  v_actor uuid := public.documentacion_usuario_actual();
  v_c     public.documentacion_alertas_config%rowtype;
begin
  v_c := (select c from public.documentacion_alertas_config c where c.id = 1);
  if v_actor is null or v_c.id is null or not v_c.activo or not v_c.avisar_persona then
    return jsonb_build_object('activo', false, 'alertas', '[]'::jsonb);
  end if;
  return jsonb_build_object('activo', true, 'alertas', (
    select coalesce(jsonb_agg(jsonb_build_object(
        'id', a.id, 'tipo', a.tipo, 'tipo_nombre', t.nombre, 'motivo', a.motivo, 'vence_el', a.vence_el, 'creada_at', a.creada_at)
        order by a.creada_at desc), '[]'::jsonb)
    from public.documentacion_alertas a
    join public.documentacion_tipos t on t.codigo = a.tipo
    left join public.documentacion_documentos d on d.id = a.documento_id
    where a.empleado_id = v_actor and t.sensibilidad <> 'reservado_gerencia'
      and (
        -- «Para confirmar» se muestra mientras el documento siga esperando su
        -- constancia, aunque haya tocado «Entendido» o pasen los 60 días.
        (a.motivo = 'para_confirmar' and d.estado = 'pendiente_aceptacion' and d.anulado_at is null and d.reemplazado_at is null)
        or (a.motivo <> 'para_confirmar' and a.vista_at is null and a.creada_at > now() - interval '60 days')
      )
  ));
end;
$fn$;

revoke all on function public.documentacion_mis_alertas() from public, anon;
grant execute on function public.documentacion_mis_alertas() to authenticated;

-- Seguimiento para Administración y Gerencia.
create or replace function public.documentacion_seguimiento_conformidades()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_catalog
as $fn$
begin
  if not public.documentacion_puede_gestionar() then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(x order by x->>'situacion', x->>'apellido', x->>'nombre')
    from (
      select jsonb_build_object(
        'documento_id', d.id, 'empleado_id', d.empleado_id,
        'nombre', u.nombre, 'apellido', u.apellido, 'legajo', u.legajo, 'persona_activa', u.estado = 'activo',
        'tipo', d.tipo, 'tipo_nombre', t.nombre, 'cargado_at', d.creado_at,
        'aviso_at', a.creada_at, 'aviso_visto_at', a.vista_at,
        'push_at', (select min(n.created_at) from public.notificaciones_enviadas n
                     where n.usuario_id = d.empleado_id and n.tipo = 'documentacion_para_confirmar:' || d.id),
        'abierto_at', (select min(c.at) from public.documentacion_constancias c where c.documento_id = d.id and c.tipo = 'lectura'),
        'respondido_at', d.respondido_at, 'respuesta', d.respuesta, 'estado', d.estado,
        'situacion', case
          when d.respondido_at is not null then 'respondio'
          when u.estado <> 'activo' then 'persona_inactiva'
          when a.id is null then 'sin_aviso'
          else 'pendiente' end
      ) x
      from public.documentacion_documentos d
      join public.usuarios u on u.id = d.empleado_id
      join public.documentacion_tipos t on t.codigo = d.tipo
      left join public.documentacion_alertas a on a.clave = 'conf:' || d.id
      where d.anulado_at is null and d.reemplazado_at is null
        and (d.estado = 'pendiente_aceptacion' or a.id is not null)
        and t.sensibilidad <> 'reservado_gerencia'
    ) s
  ), '[]'::jsonb);
end;
$fn$;

revoke all on function public.documentacion_seguimiento_conformidades() from public, anon;
grant execute on function public.documentacion_seguimiento_conformidades() to authenticated;

commit;

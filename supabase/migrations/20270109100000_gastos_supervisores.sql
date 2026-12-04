-- Gastos de supervisores (combustible, peajes, estacionamiento, etc.).
-- Primera etapa: Gerencia importa la planilla mensual de Administración (origen 'planilla') para medir costo por km,
-- por supervisión y por hora activa. Más adelante el supervisor cargará cada gasto desde Cierre (origen 'app') con
-- foto del ticket; por eso ya están los campos del comprobante y su entrega física.
-- Nadie escribe directo en la tabla desde el navegador: la lectura es sólo para Gerencia y la carga va por service role
-- (importación) o por las RPC que agregue el módulo de carga.
create table if not exists public.gastos_supervisores (
  id uuid primary key default gen_random_uuid(),
  supervisor_id uuid not null references public.usuarios(id),
  fecha date not null,
  monto numeric(14,2) not null check (monto > 0),
  categoria text not null default 'sin_clasificar'
    check (categoria in ('combustible','peaje','estacionamiento','lavado','reparacion','otro','sin_clasificar')),
  litros numeric(10,2) check (litros is null or litros > 0),
  descripcion text,
  origen text not null check (origen in ('planilla','app')),
  -- Identidad de la fila de origen (archivo|hoja|celda) para que reimportar no duplique.
  origen_ref text,
  comprobante_path text,
  ticket_fisico text not null default 'no_aplica'
    check (ticket_fisico in ('no_aplica','pendiente','recibido')),
  estado text not null default 'registrado' check (estado in ('registrado','anulado')),
  anulado_motivo text,
  anulado_por uuid references public.usuarios(id),
  anulado_at timestamptz,
  created_by uuid references public.usuarios(id),
  created_at timestamptz not null default now(),
  constraint gastos_supervisores_anulacion_ck
    check (estado <> 'anulado' or (anulado_motivo is not null and length(trim(anulado_motivo)) > 0 and anulado_at is not null))
);

create unique index if not exists gastos_supervisores_origen_ref_uk
  on public.gastos_supervisores (origen, origen_ref) where origen_ref is not null;
create index if not exists gastos_supervisores_sup_fecha_idx
  on public.gastos_supervisores (supervisor_id, fecha);

alter table public.gastos_supervisores enable row level security;

drop policy if exists gastos_supervisores_select_gerencia on public.gastos_supervisores;
create policy gastos_supervisores_select_gerencia on public.gastos_supervisores
  for select to authenticated
  using (public.es_gerencia_actual() or public.tiene_acceso_admin_pleno_actual());

revoke all on public.gastos_supervisores from anon;
revoke insert, update, delete, truncate on public.gastos_supervisores from authenticated;
grant select on public.gastos_supervisores to authenticated;

comment on table public.gastos_supervisores is
  'Gastos de supervisores. Importados de la planilla de Administración (origen planilla) o cargados desde la app (origen app). Las anulaciones conservan la fila.';

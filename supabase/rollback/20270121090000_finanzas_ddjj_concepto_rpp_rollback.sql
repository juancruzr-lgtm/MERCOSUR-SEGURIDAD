-- Rollback de 20270121090000_finanzas_ddjj_concepto_rpp.sql.
-- Vuelve a la lista de conceptos anterior. Si ya hay conceptos combinados cargados (DDJJ importadas),
-- se niega: primero hay que respaldar y quitar esas declaraciones con el procedimiento de
-- docs/finanzas/IMPUESTOS.md. No borra nada por sí mismo.
do $do$
begin
  if exists (select 1 from public.fin_impuesto_conceptos where concepto = 'ret_perc_pagos_a_cuenta') then
    raise exception 'Hay conceptos ret_perc_pagos_a_cuenta cargados: respaldar y quitar esas declaraciones antes del rollback';
  end if;
end $do$;
alter table public.fin_impuesto_conceptos drop constraint if exists fin_impuesto_conceptos_concepto_check;
alter table public.fin_impuesto_conceptos add constraint fin_impuesto_conceptos_concepto_check check (concepto in (
  'debito_fiscal', 'credito_fiscal',
  'saldo_tecnico_anterior', 'saldo_tecnico_a_favor_siguiente', 'impuesto_determinado',
  'saldo_ld_anterior', 'saldo_ld_utilizado', 'saldo_ld_siguiente',
  'retenciones', 'percepciones', 'pagos_a_cuenta',
  'saldo_a_pagar', 'saldo_a_favor'));

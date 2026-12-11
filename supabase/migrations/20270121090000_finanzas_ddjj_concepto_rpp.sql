-- Mis finanzas · Impuestos: concepto «retenciones, percepciones y pagos a cuenta» de la DDJJ de IVA.
--
-- El comprobante de la declaración jurada de IVA (F.2051) informa en UN solo renglón el «Total de
-- retenciones, percepciones y pagos a cuenta neto de restituciones». La estructura sólo admitía los
-- tres conceptos por separado, y separarlos exigiría inventar importes. Se agrega el concepto
-- combinado tal como lo declara ARCA.
--
-- Alcance: sólo amplía la lista de conceptos admitidos en fin_impuesto_conceptos. No crea, cambia ni
-- borra datos; no toca permisos, funciones ni otras tablas. Compatible con todo lo existente.
-- Rollback: supabase/rollback/20270121090000_finanzas_ddjj_concepto_rpp_rollback.sql (se niega a
-- correr si ya hay conceptos combinados cargados).

alter table public.fin_impuesto_conceptos drop constraint if exists fin_impuesto_conceptos_concepto_check;
alter table public.fin_impuesto_conceptos add constraint fin_impuesto_conceptos_concepto_check check (concepto in (
  'debito_fiscal', 'credito_fiscal',
  'saldo_tecnico_anterior', 'saldo_tecnico_a_favor_siguiente', 'impuesto_determinado',
  'saldo_ld_anterior', 'saldo_ld_utilizado', 'saldo_ld_siguiente',
  'retenciones', 'percepciones', 'pagos_a_cuenta',
  'ret_perc_pagos_a_cuenta',            -- total combinado, como lo informa la DDJJ de IVA
  'saldo_a_pagar', 'saldo_a_favor'));

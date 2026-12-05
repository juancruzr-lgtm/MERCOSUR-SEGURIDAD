-- Rollback de 20270115120100: vuelve a aceptar cualquier movimiento en Cobranzas.
drop trigger if exists fact_movimientos_solo_creditos_de_cobro on public.fact_movimientos_bancarios;
drop function if exists public.fact_movimientos_solo_creditos_de_cobro();

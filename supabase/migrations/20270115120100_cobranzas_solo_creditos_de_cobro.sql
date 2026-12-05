-- ═══════════════════════════════════════════════════════════════════════════
-- COBRANZAS: separar los movimientos privados (F1 de Finanzas). NO APLICAR sin autorización.
--
-- fact_movimientos_bancarios la leen Gerencia y Administración (facturacion_puede_actual).
-- El importador de Cobranzas guardaba TODO el extracto, débitos incluidos (sueldos
-- individuales, retiros, compras, inversiones, transferencias a socios). Desde ahora
-- sólo entran CRÉDITOS (los dos tipos: «cobranza_posible» y «no_cobranza», porque la
-- pantalla de Cobranzas deja rescatar a mano un crédito mal marcado con «Sí es cobranza» y
-- el Tablero muestra «Ingresos que no son cobranza»). Los débitos viven sólo en
-- fin_movimientos (titular). Cobranzas no usaba los débitos en ningún cálculo.
--
-- No cambia ninguna regla de Cobranzas: clasificarMovimiento() sigue igual; cobros,
-- aplicaciones y reclasificaciones posteriores (fact_movimiento_clasificar) no cambian.
-- La tabla estaba vacía en producción al 05/12/2026: no hay nada que mover.
-- ═══════════════════════════════════════════════════════════════════════════
create or replace function public.fact_movimientos_solo_creditos_de_cobro()
returns trigger language plpgsql set search_path = public, pg_catalog as $fn$
begin
  if new.importe_c <= 0 then
    raise exception 'Los débitos del extracto no se guardan en Cobranzas (van al espacio privado de Finanzas)' using errcode = '23514';
  end if;
  return new;
end $fn$;

drop trigger if exists fact_movimientos_solo_creditos_de_cobro on public.fact_movimientos_bancarios;
create trigger fact_movimientos_solo_creditos_de_cobro before insert or update of importe_c on public.fact_movimientos_bancarios
  for each row execute function public.fact_movimientos_solo_creditos_de_cobro();

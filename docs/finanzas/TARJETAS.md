# Mis finanzas — Gastos con tarjeta (informe técnico)

Sin datos: este documento no contiene importes, comercios, titulares ni movimientos.

## Qué resuelve

El pago bancario de la tarjeta corporativa figuraba en la estructura de costos por lo pagado en el
mes, sin detalle. Incluía consumos personales de los titulares de tarjetas adicionales, y
percepciones que son pagos a cuenta de impuestos. Eso inflaba el costo por hora, el precio de
equilibrio y bajaba la rentabilidad por cliente.

## Flujo

1. **Importación** (`POST /api/finanzas/tarjetas`, multipart). El navegador pasa el PDF a texto
   con pdf.js; el archivo original se guarda cifrado en el bucket privado.
2. **Lectura** (`lib/finanzas/tarjetas.ts › leerResumenTarjeta`):
   - fechas del ciclo (cierre y vencimiento anterior, actual y próximo);
   - saldo anterior, pagos, total en pesos y dólares;
   - consumos (fecha, marca, comercio, cuota, comprobante, moneda);
   - subtotales por tarjeta y titular;
   - impuestos y comisiones del resumen;
   - cuotas a vencer.
3. **Controles bloqueantes** (si alguno falla, no se guarda nada):
   - saldo anterior + pagos + consumos = total a pagar, en pesos y en dólares;
   - suma de consumos de cada tarjeta = su subtotal;
   - resumen ya importado (emisor + cierre, o mismo archivo) = no se duplica.
4. **Clasificación**: reglas `fin_reglas` con `banco = 'tarjeta'`, que sólo aplican a consumos de
   tarjeta. Reglas base: comisiones y sellos → gastos bancarios; percepciones → «impuestos a cuenta»
   (no son costo). Lo que no tiene regla queda sin clasificar, sin alertas. La clasificación del
   titular es individual o múltiple, con regla permanente opcional por comercio. Esa regla se
   aplica a lo que esté sin clasificar y a lo que se importe después; nunca pisa lo ya clasificado.
5. **Socios**: cada tarjeta tiene un socio por defecto para sus consumos personales; un consumo
   puede llevar otro.
6. **Conciliación** con los débitos bancarios de la categoría tarjeta:
   - la parte en pesos es el débito igual al total en pesos, entre el cierre y 10 días después
     del vencimiento;
   - la parte en dólares es otro débito del mismo día (±2) con un tipo de cambio razonable;
   - tipo de cambio efectivo = pesos debitados ÷ dólares del resumen;
   - un resumen sin pagar usa el último tipo de cambio conocido, rotulado estimado;
   - el vínculo también se puede hacer o quitar a mano;
   - un débito sin resumen queda como «pendiente de descomposición».

## Costo sin duplicar (tablero del gerente)

Estructura corregida =

- estructura anterior (pagos del mes en los extractos)
- − pagos a personal clasificados como proveedores
- − débitos de tarjeta vinculados a un resumen (mes del débito)
- \+ consumos de empresa del ciclo (mes = centro entre cierre anterior y cierre)
- \+ consumos sin clasificar (se mantienen hasta que el titular los clasifique).

Otras reglas del cálculo:

- Los personales y retiros salen del costo y se ven en Caja, por socio.
- Las percepciones se muestran, pero no son costo.
- El pago sigue en el flujo de caja.
- La pestaña «Esquema de gastos» muestra el cálculo anterior y el corregido.

## Seguridad y privacidad

- Tablas `fin_tarjeta_*` con RLS forzada para el titular (`fin_puede_actual`) y la restrictiva de
  baja; sólo lectura para `authenticated`.
- Escritura sólo por RPC `security definer` que empiezan con `fin_exigir()`. Sin titular, cortan
  con P0002.
- Comercio y titular se guardan cifrados (AES-256-GCM, clave fuera de la base), con HMAC del
  comercio para igualdades.
- Los cambios de clasificación quedan en `fin_reclasificaciones` (`consumo_id`), que es de sólo
  agregado. La identidad de un consumo no se modifica.
- La ruta usa la sesión del titular y no escribe datos en logs.
- Migración: `supabase/migrations/20270117100000_finanzas_tarjetas.sql`. Rollback:
  `supabase/rollback/20270117100000_finanzas_tarjetas_rollback.sql`.

## Pruebas

`tests/finanzas-tarjetas.test.ts`, con datos ficticios, cubre:

- lectura y controles;
- reglas de tarjeta;
- conciliación y tipo de cambio;
- mes del ciclo;
- costo sin duplicar, con regresión sin datos de tarjeta;
- suscripciones y cuotas;
- privacidad (sesión del titular, cifrado, RPC con `fin_exigir`, RLS, sin alertas).

## Pendiente conocido

- Otros medios de pago con tarjeta que se debitan como «servicios» o desde otro banco quedan por
  lo pagado hasta importar sus resúmenes.

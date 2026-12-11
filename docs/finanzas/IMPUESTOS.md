# Mis finanzas — Impuestos (control impositivo)

Sección **Impuestos**. Empieza con IVA y está preparada para sumar Ganancias, IIBB, impuesto a los débitos y créditos, DReI y contribuciones. Este documento no contiene datos: todo lo cargado es privado del titular.

## Qué muestra (por período)
Cada importe se muestra separado:
- **generado** (Libro IVA, preliminar);
- **declarado** (DDJJ, real);
- **compensado** o cancelado sin dinero (saldo de libre disponibilidad, compensaciones, retenciones, percepciones, pagos a cuenta);
- **pagado en dinero** (débito bancario conciliado con su VEP).

Nunca se presenta una estimación como pago. El crédito fiscal es un efecto financiero (menos dinero a desembolsar), no una ganancia: el IVA no forma parte del resultado económico.

## Estructura — migración `20270120090000_finanzas_control_impositivo.sql`
| Tabla | Qué guarda |
|---|---|
| `fin_iva_libros` | Un Libro IVA Digital por período y secuencia. La original y las rectificativas se conservan; la vigente es la de mayor secuencia. |
| `fin_iva_comprobantes` | Cada comprobante del libro, con el signo de ARCA. Las ventas se vinculan a `fact_comprobantes` sin modificarlo. |
| `fin_impuesto_declaraciones` | DDJJ presentadas, cada una con su archivo de respaldo. Una rectificativa es otra secuencia. |
| `fin_impuesto_conceptos` | Cifras por concepto. El libro es preliminar y la DDJJ real. Cada concepto figura una vez por respaldo. |
| `fin_impuesto_cancelaciones` | Con qué se canceló cada obligación, con o sin débito bancario, y su estado (pendiente o conciliado). |

### Reglas que garantiza la base
- **Importación idempotente:** el mismo archivo no se duplica. Otra presentación con la misma secuencia se rechaza.
- **Bloqueante:** los comprobantes deben sumar el débito y el crédito fiscal del XML.
- Lo imputado a un débito bancario no supera su importe.
- Una retención o una percepción se aplica una sola vez:
  - nunca por más de su importe;
  - nunca a otro impuesto;
  - nunca a un período anterior al suyo.
- **Conciliado exige respaldo del mismo impuesto y período:**
  - Pago en dinero: el VEP o comprobante, cuyo detalle (`controles.items`: impuesto, período, importe) incluye ese impuesto y período.
  - Saldo de libre disponibilidad: la declaración que lo aplica.
  - Lo conciliado nunca supera lo que detalla el documento ni lo que informa la DDJJ vigente (saldo a pagar, saldo de libre disponibilidad utilizado, retenciones, percepciones, pagos a cuenta).
  - Una cancelación conciliada no vuelve a pendiente.
- Libros, comprobantes, declaraciones y conceptos no se modifican ni se borran. Las cancelaciones se anulan con motivo; no se borran.
- **Acceso:** sólo el titular, igual que el resto de Mis finanzas. RLS forzada y escritura sólo por RPC con `fin_exigir()`.

## Compatibilidad (verificada en producción sin modificar datos, 11/12/2026)
- **Numeración:**
  - `20270120090000` es posterior a todas las migraciones del repositorio (la última es `20270119090000`) y no la usa ninguna otra rama.
  - Al aplicarse con la herramienta de Supabase, la versión registrada es la fecha de aplicación, igual que en las migraciones fin_* anteriores.
- **Columnas y funciones:** las que se referencian existen con los tipos esperados (`fin_importaciones`, `fin_movimientos`, `fact_comprobantes`, `fact_retenciones`, `fin_puede_actual`, `fin_exigir`, `acceso_habilitado_actual`).
- **Nombres:** no hay tablas ni funciones con los nombres nuevos.
- **Checks:** los datos actuales de `fin_importaciones` cumplen los checks ampliados (sólo se agregan valores).

## Respaldo, rollback y restauración
1. **Respaldo:** `supabase/rollback/20270120090000_finanzas_control_impositivo_respaldo.sql`.
   - Copia las 5 tablas y las importaciones fiscales al esquema privado `fin_respaldo`, sin permisos para la API.
   - Guarda la cantidad de filas y la huella md5 de cada tabla.
   - No pisa un respaldo anterior.
2. **Rollback:** `…_rollback.sql`.
   - **Se niega a correr** si hay datos y no hay un respaldo con la misma cantidad de filas.
   - No toca movimientos, facturación ni retenciones.
   - Los archivos cifrados del bucket quedan.
3. **Restauración:** volver a aplicar la migración y correr `…_restaurar.sql`.
   - Inserta en orden; las cancelaciones pasan otra vez por sus controles.
   - Al final compara filas y huellas con el respaldo; si algo no coincide, deshace todo.

## Pruebas
- **`supabase/pruebas/finanzas-impositivo/run.mjs` (PGlite): 61/61.** Cubre:
  - permisos;
  - idempotencia;
  - rectificativas;
  - topes;
  - conciliación por impuesto, período e importe;
  - inmutabilidad;
  - respaldo → rollback → reaplicación → restauración con huellas iguales.
- **`tests/finanzas-libro-iva.test.ts`:** lector del Libro IVA con datos ficticios. Validado también en local con los libros reales de julio a octubre de 2026, que no se suben al repositorio: cuadran con el XML y se guardan completos.

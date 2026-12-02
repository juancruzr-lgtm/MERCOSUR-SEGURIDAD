# Rollback

Orden **inverso** al de aplicación. Cada archivo es idempotente.

1. Etapa 4: `notificacionesActivas=false` (nueva versión de configuración) o quitar `EVAL_INTEGRAL_AVISOS`.
2. Etapa 3:
   - guardar una versión con `reglasActivas=false`: la base deja de crear controles al instante, sin desplegar;
   - quitar el cron con `supabase/rollback/20270105120000_evaluacion_integral_cron_rollback.sql`.
3. Interfaz: bajar o quitar `NEXT_PUBLIC_EVAL_INTEGRAL` y volver a desplegar.
4. Base:
   1. Primero `supabase/rollback/20270105110000_evaluacion_integral_controles_alertas_rollback.sql`: quita los triggers de eventos (AFTER) y las funciones auxiliares, y restaura `eval_excepcion_registrar`, `control_preventivo_verificar` y `control_preventivo_accion` como estaban en 100000. No borra datos.
   2. Después `supabase/rollback/20270105100000_evaluacion_integral_compatibilidad_rollback.sql`: **borra** las tablas de evaluación integral. Exportar antes lo que se quiera conservar (evaluaciones cargadas por Administración y Operaciones).

Ninguna de estas migraciones agrega triggers que rechacen escrituras en `turnos`. Tampoco tocan liquidación, asistencia, fichajes, relevos ni Mi Desempeño. Las pruebas `tests/db/evaluacion-integral*.test.ts` verifican los rollbacks y su orden.

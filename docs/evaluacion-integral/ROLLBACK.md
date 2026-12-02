# Rollback

Orden **inverso** al de aplicación. Cada archivo es idempotente.

1. Etapa 4: `notificacionesActivas=false` (nueva versión de configuración) o quitar `EVAL_INTEGRAL_AVISOS`.
2. Etapa 3 (reglas):
   - Guardar una versión con `reglasActivas=false`. Con eso, el trigger deja de bloquear y la base deja de crear obligaciones. Es inmediato y no necesita desplegar.
   - Quitar el cron: `supabase/rollback/20270105120000_evaluacion_integral_cron_rollback.sql`.
3. Etapas 1 y 2 (interfaz): bajar o quitar `NEXT_PUBLIC_EVAL_INTEGRAL` y volver a desplegar.
4. Base:
   - Primero `supabase/rollback/20270105110000_evaluacion_integral_bloqueos_controles_rollback.sql`: quita los triggers de `turnos` y `supervision_valoraciones` y restaura las versiones previas de `control_preventivo_verificar` y `control_preventivo_accion`. No borra datos.
   - Después `supabase/rollback/20270105100000_evaluacion_integral_compatibilidad_rollback.sql`: **borra** las tablas de evaluación integral (evaluaciones, antecedentes, excepciones, controles). Exportar antes lo que se quiera conservar.
   - **Importante:** no aplicar el rollback de 100000 sin antes el de 110000. El trigger de `turnos` depende de funciones de 100000, y en ese orden las escrituras de turnos fallarían. La prueba `tests/db/evaluacion-integral-bloqueos.test.ts › rollback` verifica el orden correcto.

Nada de esto toca liquidación, asistencia, fichajes, relevos ni Mi Desempeño: el trigger nunca modifica filas, sólo puede rechazar una asignación nueva con las reglas activas.

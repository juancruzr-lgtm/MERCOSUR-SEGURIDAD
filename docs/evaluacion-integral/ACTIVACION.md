# Activación por etapas (§19)

**Cada etapa requiere la autorización expresa de Gerencia (Juan Cruz Romero).** Nunca usar `supabase db push`: aplicar cada archivo a mano, en orden, y verificar con el guard en modo remoto (`npm run migraciones:guard -- --remoto ...`, sólo lectura).

| Etapa | Qué se enciende | Interruptor | Efectos reales |
|---|---|---|---|
| 0 (hoy) | Nada | `NEXT_PUBLIC_EVAL_INTEGRAL` ausente | Ninguno |
| 1 Evaluaciones | Acceso «Evaluaciones», formularios de Administración y Operaciones (borradores, pendientes, ratificación), evaluación de objetivos, consulta documental, informes, valoración rápida del supervisor | `NEXT_PUBLIC_EVAL_INTEGRAL=1` + migraciones `20270105100000` y `20270105110000` | Sólo se guardan evaluaciones. Sin restricciones ni controles. |
| 2 Simulación | Compatibilidad y advertencia **informativa** en la programación | `NEXT_PUBLIC_EVAL_INTEGRAL=2` | Ninguno: las reglas siguen en simulación |
| 3 Reglas activas | Controles obligatorios en Revisión Operativa y en la app del supervisor; excepción exigida; bloqueos en el servidor | `NEXT_PUBLIC_EVAL_INTEGRAL=3` + Gerencia guarda una versión con `reglasActivas=true` + migración `20270105120000` (cron) | Bloqueo de asignaciones por restricción expresa o habilitación faltante; obligaciones y vencimientos |
| 4 Notificaciones | Avisos de controles vencidos | `notificacionesActivas=true` (config) + `EVAL_INTEGRAL_AVISOS=1` (servidor) | Avisos push/WhatsApp |

Configuración muestra la etapa de la interfaz y avisa si los interruptores no son coherentes (por ejemplo, reglas activas con interfaz < 3).

## Pasos
1. **Etapa 1**
   - Aplicar `20270105100000_evaluacion_integral_compatibilidad.sql` y `20270105110000_evaluacion_integral_bloqueos_controles.sql`. Antes, probar cada rollback en una rama de Supabase o en local.
   - Encender `NEXT_PUBLIC_EVAL_INTEGRAL=1` y volver a desplegar (es una variable de compilación).
   - Correr «Vincular novedades» del historial (Configuración).
   - Administración y Operaciones evalúan vigiladores y objetivos.
   - Marcar «exige credencial vigente» **sólo** en los objetivos o puestos donde la ley o el contrato lo exigen, después de verificarlo.
2. **Etapa 2**
   - Encender `NEXT_PUBLIC_EVAL_INTEGRAL=2`.
   - Revisar el Resumen: distribución ABC, cobertura, asignaciones con riesgo, controles estimados y carga por supervisor.
   - Ajustar los parámetros si hace falta: cada cambio es una versión nueva.
3. **Etapa 3**
   - Resolver primero las decisiones pendientes (`DECISIONES-GERENCIA.md`), en especial la de los vigiladores programados sin credencial registrada: con el requisito marcado, **el servidor rechazará esas asignaciones**.
   - Gerencia guarda una versión con `reglasActivas=true` y el motivo.
   - Aplicar `20270105120000_evaluacion_integral_cron.sql` y encender `NEXT_PUBLIC_EVAL_INTEGRAL=3`.
   - Correr `POST /api/evaluacion-integral/sincronizar` en dry-run y comparar el resultado con la simulación.
4. **Etapa 4**
   - `notificacionesActivas=true` y `EVAL_INTEGRAL_AVISOS=1`.

## Verificación después de cada etapa
- `select count(*) from cron.job where jobname='eval_integral_sincronizar'` debe dar 0 hasta la etapa 3.
- `select public.eval_integral_reglas_activas()` debe dar false hasta la etapa 3.
- Programar un turno normal sigue funcionando igual (con las reglas en simulación, el trigger no actúa).

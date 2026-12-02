Título: Evaluación integral, compatibilidad y prevención de incumplimientos (+ cumplimiento documental)

## Resumen
Implementa la orden de Gerencia «Evaluación integral, compatibilidad y prevención de incumplimientos», más la integración de la gestión documental como 8ª dimensión (10 %).

- Puntaje integral por fuentes (Administración 40 / Supervisión 30 / Operaciones 20 / Aplicación 10). La falta de datos no se cuenta como cero: se informan la cobertura y si el resultado es provisional. Topes por antecedentes graves (grave vigente → máximo B; reincidencia → C).
- ABC de objetivos con pesos 25/25/20/15/10/5, particularizado por puesto y franja; un riesgo crítico confirmado lo eleva a A.
- Compatibilidad (radar y ranking) y riesgo de asignación con la matriz §14. Advierte y no bloquea sólo por la categoría. La excepción justificada se exige recién con las reglas activas.
- Requisitos que ninguna excepción levanta: restricción expresa y habilitación legal (credencial vigente registrada, cuando el objetivo la exige). Se controlan en la interfaz, la lógica y la RPC.
- Controles preventivos obligatorios: idempotentes, con sorteo imprevisible, ciclo reconocida / intervenida / cumplida / resuelta y escalamiento de los vencidos.
- Valoración rápida del supervisor: Bueno / Regular / Malo / No observado; es evidencia de la mensual, no una quinta fuente.
- Vinculación de novedades con vigiladores por cobertura efectiva.
- Cumplimiento documental: reutiliza Documentación y Habilitaciones (`situacionDeTipo`, trámites, credenciales). Separa el estado del documento de la responsabilidad: no resta por demoras de Administración ni de organismos externos. Incluye indicadores del personal y de la gestión administrativa.
- Configuración versionada. Las reglas y los avisos nacen apagados (simulación).

## Seguridad y activación
- Migración `20270105100000_evaluacion_integral_compatibilidad.sql` con rollback. **NO aplicada.** Tiene RLS en las 13 tablas y RPC security definer que toman la identidad de `auth.uid()`. El vigilador no ve nada.
- La interfaz está detrás de `NEXT_PUBLIC_EVAL_INTEGRAL=1`: con el interruptor apagado no cambia nada en producción.
- `POST /api/evaluacion-integral/sincronizar` corre en dry-run por defecto.
- Procedimiento de activación (requiere autorización de Gerencia):
  1. Aplicar la migración.
  2. Vincular las novedades del historial.
  3. Administración y Operaciones evalúan vigiladores y objetivos.
  4. Revisar la simulación.
  5. Encender el interruptor.
  6. Gerencia guarda una versión con `reglasActivas=true`.
  7. Programar el cron de sincronización.

## Pruebas
- 76 pruebas nuevas: lógica, documental y base con PGlite (permisos, rollback).
- `migraciones:guard` OK.
- `tsc:baseline` sin errores nuevos.

## Simulación con datos reales (02/12/2026)
- 56 vigiladores con datos, todos provisionales (cobertura promedio 0,37).
- Ningún objetivo evaluado: la matriz todavía no se aplica.
- 16 de los 40 vigiladores con turnos en los próximos 14 días no tienen una credencial vigente registrada.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

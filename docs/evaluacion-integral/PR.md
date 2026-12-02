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

## Auditoría de finalización (orden de Gerencia 02/12/2026)
- **§10 Bloqueos en el servidor.** Nueva migración `20270105110000_evaluacion_integral_bloqueos_controles.sql` (+ rollback): trigger BEFORE en `turnos`. Con `reglasActivas=true`, la restricción expresa vigente y la habilitación legal exigida (credencial vigente registrada) rechazan la asignación por cualquier camino: `asignar_vigilador_turnos`, `/api/turnos/editar` (service role, ahora responde 409 `EVAL_BLOQUEO_ASIGNACION`), programación mensual, reemplazos y coberturas. Nunca bloquea por ABC; no toca turnos terminados ni cambios que no reasignan.
- **§12 Evidencia.** Un control presencial ya no se cumple con texto: exige una supervisión real (objetivo, dentro del turno, no incompleta, dentro del radio si el objetivo tiene coordenadas, con valoración del vigilador). Los controles remotos (rondas, ingresos) aceptan una constancia escrita. La vía excepcional la solicita el responsable con motivo y la autoriza OTRA persona de Operaciones o Gerencia; queda en evidencia y eventos.
- **§13 Automatización.** Triggers: reemplazo, anulación o reasignación del turno, y valoración cargada, re-verifican al instante. Cron `eval_integral_sincronizar` en una migración aparte (`20270105120000`, etapa 3). Sincronizar elimina el riesgo de asignaciones que ya no existen.
- Detalle: `docs/evaluacion-integral/HALLAZGOS.md`, `PRUEBAS.md`, `ACTIVACION.md`, `ROLLBACK.md`, `DECISIONES-GERENCIA.md`.

## Seguridad y activación
- Migraciones `20270105100000`, `20270105110000` y `20270105120000` (cron), cada una con rollback. **NO aplicadas.** Tiene RLS en las 13 tablas y RPC security definer que toman la identidad de `auth.uid()`. El vigilador no ve nada.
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

## Pruebas (entorno limpio, Node 22, `npm ci`)
- `tsc:baseline`: 0 errores nuevos. `migraciones:guard`: OK. `next build`: OK.
- Vitest completo: 4685 pruebas pasan y 2 fallan; las 2 son preexistentes de main (rollback faltante de `20261224120000`, texto de Facturas y cobros). Las ~14 suites que fallaban en Node 20 pasan en Node 22.
- 96 pruebas de evaluación integral: lógica, documental y rendimiento, más PGlite (RLS, bloqueos §10, evidencia §12, eventos §13, caso Laromet §18 de punta a punta y rollbacks).
- Rendimiento con datos sintéticos (300 vigiladores, 3720 turnos): 95 ms para la programación mensual completa, 7,6 ms de alternativas por turno.

## Datos reales (sólo lectura, 02/12/2026)
- Mi Desempeño de noviembre: 63 evaluaciones publicadas el 02/12 (verificado, sin tocar).
- 16 de los 40 programados en los próximos 14 días no tienen credencial vigente registrada: 7 con trámite abierto, 10 con credencial vencida, 6 que nunca la registraron.
- Los DNI pendientes de aceptación no tienen ninguna aceptación registrada, por eso la gracia documental queda sin efectos definitivos.
- Detalle en `docs/evaluacion-integral/SIMULACION.md`. Decisiones en `DECISIONES-GERENCIA.md`.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

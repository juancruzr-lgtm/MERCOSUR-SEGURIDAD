# Hallazgos y correcciones

**Principio vigente (decisión de Gerencia, 02/12/2026): la evaluación integral genera alertas, no bloqueos de programación.**

## 1. Bloqueos → alertas (orden de cierre, punto 1)
- **Antes:**
  - la versión previa de esta rama agregaba un trigger BEFORE en `turnos` que rechazaba asignaciones por restricción expresa o por credencial faltante;
  - `riesgoAsignacion` marcaba esas asignaciones como `bloqueada`;
  - la interfaz impedía guardar sin justificación cuando el riesgo era excepcional o crítico;
  - `eval_excepcion_registrar` rechazaba registrar la justificación si había una restricción o faltaba la credencial.
- **Ahora:**
  - la migración `20270105110000_evaluacion_integral_controles_alertas.sql` no crea ningún trigger de bloqueo y redefine `eval_excepcion_registrar` sin esos rechazos;
  - las restricciones y habilitaciones son `advertenciasGraves`: la restricción expresa sube al nivel **crítico** y la habilitación faltante a **excepcional**, y ambas generan controles;
  - la justificación es **opcional**: sin ella la asignación se guarda igual y queda «sin justificar» en Revisión Operativa;
  - `/api/turnos/editar` volvió a quedar idéntico a main.
- **No se tocó:** los bloqueos preexistentes de otros módulos (superposición de turnos, turnos sin obligación, permisos).
- **Pruebas:** `tests/db/evaluacion-integral-controles.test.ts` (asignación permitida por cliente, service role, reemplazo y cobertura; ningún trigger BEFORE de evaluación sobre `turnos`; justificación registrable), `tests/evaluacion-integral*.test.ts` y Laromet.

## 2. Controles preventivos obligatorios (punto 2) — se mantienen
- Se generan automáticamente por nivel y problema (dormir → supervisión imprevista + verificación de atención; rondas; uniforme y presencia; protocolo; ingresos y relevos; práctica y capacitación).
- Son idempotentes por turno, vigilador y tipo de control.
- Cada control tiene responsable, plazo, motivo, evidencia, estado y eventos.
- Un control vencido o sin responsable aparece en **Revisión Operativa**, que es la pantalla de Operaciones.

## 3. Evidencia presencial (punto 3)
- **Hallazgo:** una supervisión de un objetivo sin coordenadas se daba por válida y el control quedaba cumplido sin verificar la ubicación.
- **Corrección:**
  - con la ubicación verificada (coordenadas del objetivo, GPS con precisión de 200 m o menos y dentro del radio), el control queda **cumplido**;
  - si la ubicación no es verificable, queda **«a verificar»**. Lo confirma otra persona de Operaciones o Gerencia (`confirmar_ubicacion`, con explicación; nunca quien hizo la supervisión) y queda auditado;
  - fuera del radio, la supervisión no acredita;
  - la vía excepcional se mantiene: solicitud del responsable y autorización de otra persona.

## 4. Cobertura efectiva (punto 4)
- **Hallazgo:** si no había registro de asistencia 12 horas después del plazo, el control pasaba a «no aplica» («el vigilador no prestó el turno»). Eso es incorrecto: la falta de un registro no prueba ausencia.
- **Corrección:** se usa la regla existente `public.turno_coberturas` (fichaje, foto o ronda, constatación del supervisor, excepción autorizada, reemplazos):
  - el titular prestó el turno con evidencia y no hubo control → **vencido**;
  - otro vigilador cubrió el turno con evidencia → **no aplica**;
  - no se puede determinar → **«a verificar»**, sin límite de tiempo.

  No se modificó ninguna regla de asistencia, liquidación, fichajes ni relevos.

## 5. Circuito de aceptación documental (punto 5) — causa encontrada
Consultas de sólo lectura en producción, 02/12/2026:

| Verificación | Resultado |
|---|---|
| ¿El vigilador recibe aviso? | **No.** `documentacion_alertas_config`: `activo=false`, `avisar_persona=false`. Nunca se generó ninguna alerta documental (0 filas) y no hay ningún cron que las genere. Además, el catálogo de alertas no tiene un motivo «para confirmar»: aunque se encendieran los avisos, un documento cargado por Administración y pendiente de constancia **no** se avisaría. |
| ¿Puede acceder a los documentos? | El menú existe (Mi legajo → Documentación), pero **la sección está deshabilitada para el personal**: `legajo_habilitacion` (módulo `documentacion`) tiene `empleados=false` desde el 09/10/2026. Nunca se registró una lectura (0 constancias de tipo «lectura»). |
| ¿Puede aceptarlos? | **No.** `documentacion_responder` llama a `legajo_exigir_habilitado('documentacion')`, que rechaza la respuesta con «Esta sección del legajo todavía no está habilitada». |
| ¿Queda registrada? | 0 respuestas en toda la historia; 56 documentos esperando constancia (19 DNI). |
| ¿Errores en la app móvil? | No hay evidencia de un error de código en la pantalla. El circuito está apagado por configuración: ningún vigilador pudo completarlo. |

- **Conclusión:** la falta de aceptaciones **no es responsabilidad de los vigiladores**. Administración cargó documentos para confirmar (17 DNI el 18/11) mientras la sección estaba deshabilitada para el personal.
- **Corrección en esta rama:**
  - el motor lee `legajo_habilitacion`. Si el personal no puede responder, lo pendiente de su constancia queda **neutral**, a cargo de Administración y con el motivo explicado, **aun con efectos definitivos**. No se penaliza de forma retroactiva;
  - las penalizaciones siguen apagadas (`documentalEfectosDefinitivos=false`);
  - no se generaron aceptaciones ficticias.
- **Pendiente de Gerencia:** habilitar la sección, encender los avisos y evaluar el motivo de alerta «para confirmar». Es configuración y funcionalidad del módulo de Documentación, fuera del alcance de esta rama. Ver `DECISIONES-GERENCIA.md`.

## 6. Evaluaciones y navegación (punto 6)
Guardias → **Evaluaciones** reúne:
- Mi Desempeño (automática)
- Evaluación de Supervisores
- Evaluación de Administración
- Evaluación de Operaciones
- Evaluación integral
- Evaluación de objetivos
- Compatibilidad
- Documentación y antecedentes
- Historial y perfiles
- Configuración autorizada

A esto se suma la tarjeta del Panel Principal. La Compatibilidad y la clasificación provisional pasan a la etapa 1. Los ids del menú lateral no cambiaron.

## 7. Automatización (punto 7)
- Reemplazo, anulación o reasignación de un turno, y valoración cargada → re-verificación inmediata.
- Cambios de evaluaciones, categorías, antecedentes o requisitos de objetivos → el cron recalcula el riesgo del horizonte. Los controles futuros que ya no corresponden pasan a «no aplica» (`control_preventivo_retirar`, con evento, sin borrar). Los nuevos se crean sin duplicados (clave única).
- El cron y las notificaciones siguen desactivados hasta su etapa.

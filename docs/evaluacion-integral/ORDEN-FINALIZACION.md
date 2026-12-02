# Orden de Gerencia (02/12/2026): finalización, auditoría e integración de la Evaluación Integral

Transcripción ordenada de la orden, para que el trabajo continúe en la nube sin depender de la computadora local.
No empezar de nuevo: continuar sobre `feat/evaluacion-integral-compatibilidad` (commits 4a567ea, 24ba497, 2de7340 y los posteriores). Ver `INFORME.md` y `PR.md` en esta carpeta.

## Límites (vigentes)
- No aplicar migraciones en producción, no activar reglas reales, no publicar evaluaciones, no activar notificaciones, no mergear sin autorización expresa de Gerencia.
- No modificar las reglas existentes de liquidación, asistencia, fichajes, relevos, programación ni Mi Desempeño.
- Producción (Supabase `rngdjslzfcjtepgzmzrs`): sólo consultas de lectura.
- No subir secretos ni datos personales innecesarios.
- No modificar desarrollos ajenos para ocultar errores preexistentes.
- Sí se puede: completar el desarrollo, ejecutar pruebas, corregir errores, actualizar la rama y abrir/actualizar el PR. Decisiones técnicas menores: autónomas. Informar sólo bloqueos reales o decisiones de Gerencia.
- Reglas de AGENTS.md: migraciones nuevas con número mayor al piso de `npm run migraciones:guard` y rollback en `supabase/rollback/`; nunca `supabase db push`; `npm run tsc:baseline` sin errores nuevos; commits con `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`; cuerpo del PR terminado en `🤖 Generated with [Claude Code](https://claude.com/claude-code)`.

## 2. Recuperación
- Verificar el estado frente a main (la rama estaba 6 commits atrás) e integrar main de forma segura, preservando los desarrollos de otros agentes.

## 3. Objetivo funcional
Que Mercosur pueda: conocer capacidades y antecedentes de los vigiladores; identificar necesidades por objetivo, puesto y turno; detectar asignaciones riesgosas; permitir excepciones justificadas; exigir controles adicionales; verificar que los supervisores los cumplan; alertar a Operaciones y Gerencia ante incumplimientos. No se considera terminado sólo porque existan las pantallas.

## 4. Estructura de Evaluaciones
- Acceso común «Evaluaciones» que reúna: Mi Desempeño (automática existente), Evaluaciones de Supervisores, de Administración, de Operaciones, Evaluación integral de vigiladores, Evaluación de objetivos, Compatibilidad, Historial y antecedentes. Hoy el acceso está en Guardias: revisar la navegación sin duplicar pantallas (ojo: `tests/menu-admin-nav.test.ts` fija los ids del menú).
- Completar el acceso desde el Panel Principal con indicadores útiles y clicables.

## 5. Formularios de Administración y Operaciones
Evaluar vigiladores y objetivos; guardar borradores; ver pendientes; consultar anteriores; ratificar o modificar sólo lo que cambió; observaciones y evidencias; consultar información existente sin recargarla. Evaluaciones de cada sector independientes. Sin exposición a usuarios no autorizados. Prioridad: que estén disponibles para reunir datos reales antes de activar reglas (etapa 1 separada del resto).

## 6. Motor
- Fuentes: Administración 40, Supervisión 30, Operaciones 20, Aplicación 10.
- Dimensiones: Responsabilidad 20, Aptitud 25, Predisposición 15, Comunicación 10, Presencia 10, Iniciativa 5, Preparación técnica 5, Cumplimiento documental 10.
- Verificar: ponderaciones no aplicadas dos veces; la documentación influye efectivamente según la fórmula; cada fuente evalúa sólo lo que puede conocer; los datos faltantes no son notas negativas; provisionales identificados; cobertura visible; detalle por competencia conservado; diferencias relevantes entre evaluadores.
- Documentar con ejemplos numéricos el camino de las evaluaciones individuales al puntaje integral y la categoría. Mi Desempeño intacto.

## 7. ABC
A 80–100; B 60–<80; C <60; Sin evaluar = información insuficiente. Verificar antecedentes graves, reincidencia, vigencia y revisión. Una buena nota no oculta antecedentes críticos confirmados. Mostrar la categoría calculada, la ajustada y el motivo. Parámetros configurables y simulables.

## 8. Objetivos
Aportes de Administración, Supervisión y Operaciones según su responsabilidad. Factores 25/25/20/15/10/5. Usar los protocolos vigentes para SUGERIR necesidades (sin volverlas definitivas sin validación humana). Distinguir objetivo, puesto y turno. El acompañamiento se considera en la asignación concreta y no reduce la importancia general del objetivo.

## 9. Documentación
- Conservar la integración. Verificar: completa, vencida, por vencer, solicitada y no presentada, pendiente de aceptación, pendiente de revisión, nunca solicitada, trámites externos, credenciales y habilitaciones. Responsabilidades del vigilador, Administración y organismos bien distinguidas. La renovación de credenciales a cargo de la empresa no perjudica al vigilador.
- Revisar con consultas de sólo lectura: los 16 de 40 programados sin credencial vigente registrada; los 7 trámites abiertos; los 6 que nunca tuvieron credencial registrada; los 17 DNI cargados el 18/11 pendientes de aceptación; los obligatorios nunca solicitados. Distinguir documentación inexistente de documentación no registrada. Preparar un listado accionable para Administración (responsable y situación por caso) — sin datos personales innecesarios en GitHub.
- Plazo de gracia de 15 días: revisarlo. NO penalizar automáticamente los 17 DNI desde el 04/12 sin verificar que el vigilador fue informado, que puede acceder, que la aceptación funciona y que la obligación es suya. Regla configurable y sin efectos definitivos hasta validarla.

## 10. Bloqueos obligatorios (auditoría prioritaria)
`app/api/evaluacion-integral/riesgo/route.ts` es de sólo lectura y la asignación sigue por los mecanismos existentes. Verificar que los bloqueos no dependan sólo de la interfaz. Auditar: programación individual, programación mensual, modificación de turnos, reemplazos, coberturas urgentes, operaciones por RPC o API. Con las reglas activas, una restricción expresa vigente o una habilitación legal obligatoria faltante no se puede saltear por otro mecanismo. Sin bloqueos generales por ABC. No asumir que todos los objetivos tienen los mismos requisitos legales: verificar obligaciones y configuración antes de activar. Conservar las reglas existentes de programación y cobertura.

## 11. Compatibilidad y excepciones
Matriz: A/A, A/B, A/C, B/B, B/C Normal; B/A Reforzado; C/A Excepcional; C/B Reforzado; C/C Seguimiento. Considerar además competencias, antecedentes, disponibilidad, restricciones, documentación, habilitaciones, puesto y turno, acompañamiento e información faltante. Vigilador sin evaluar en objetivo A → advertencia de información insuficiente. Nunca mostrar como segura una asignación sólo porque faltan evaluaciones. Alternativas que respeten disponibilidad y programación. Excepciones con responsable, motivo, fecha, riesgo y medidas. Una excepción no elimina la obligación de control.

## 12. Control preventivo obligatorio
- Integración con Revisión Operativa y SupervisorMobile. Medidas: dormir → supervisión imprevista + verificación de atención; rondas → seguimiento reforzado; presencia → uniforme; trato → atención al público; consignas → protocolo; preparación → control práctico + capacitación; impuntualidad → ingresos y relevos; abandono → supervisión imprevista + atención.
- Cada obligación con responsable, plazo, vigilador, objetivo, puesto, turno, motivo y evidencia. Reutilizar el sistema de alertas existente, sin circuitos paralelos de intervención.
- EVIDENCIA: `lib/evaluacion-integral/controles.ts` admite evidencia manual para cumplir un control que requiere visita presencial. Corregirlo: un control presencial sólo se cumple con una supervisión real (ubicación, fecha, horario, objetivo, supervisor, valoración del vigilador). La evidencia manual excepcional debe ser justificada, autorizada y auditada. Distinguir presenciales de remotos.
- Frecuencias: respetar mínimos de protocolos, suficientes para el riesgo, que el acompañamiento no las reduzca indebidamente, sin duplicaciones, realizables, con imprevisibilidad. Simular la cantidad y la distribución por supervisor.

## 13. Automatización
Controles y alertas automáticos sin depender de que alguien abra una pantalla (auditar cron, procesos programados y eventos). Circuito completo ante: nueva asignación riesgosa, reemplazo, cambio de evaluación, nuevo antecedente, cambio de categoría, cambio de necesidades del objetivo, vencimiento de un control, anulación o reemplazo de turno. Idempotencia, sin duplicados. Reconocer ≠ intervenir ≠ cumplir ≠ resolver. Escalamiento a Operaciones y detección de controles sin responsable. Notificaciones reales apagadas.

## 14. Novedades y supervisiones
Reglas de atribución: identificado → ese vigilador; único presente → él; varios y general → todos; individualiza a uno → individual; infraestructura → novedad del objetivo. Asociación por presencia ≠ responsabilidad confirmada. Verificar turnos nocturnos, reemplazos y cobertura efectiva. Conservar texto original, fotos y acceso a la supervisión. Valoración rápida de 5 puntos en SupervisorMobile sin duplicar preguntas existentes.

## 15. Rendimiento
Medir antes de decidir: programación mensual, selección sucesiva de vigiladores, reemplazos, alternativas, varios objetivos, sincronización. Optimizar y usar caché sólo donde convenga; un cambio de evaluación, antecedente, restricción o habilitación no puede dejar el riesgo desactualizado.

## 16. Pruebas en entorno limpio
Con dependencias completas y la versión de Node del proyecto: TypeScript, build de producción, vitest completo, las 76 pruebas nuevas, base de datos (PGlite), migraciones y rollback, permisos y RLS, regresiones, integración, navegación y pantallas. Reproducir y documentar las 14 suites que fallaron localmente (Node 20 sin WebSocket) y el test de rollback de `20261224120000_evaluacion_vigiladores_avance.sql` (preexistente en main). Probar especialmente los caminos que podrían saltear un bloqueo o cerrar un control sin evidencia.

## 17. Simulación con datos reales (noviembre 2026)
Verificar las 63 evaluaciones de Mi Desempeño publicadas el 02/12 por otra persona (no recalcular, corregir ni republicar). Simular distribución ABC, cobertura, compatibilidad, asignaciones riesgosas, antecedentes, estado documental, controles adicionales, carga por supervisor y alertas por falta de evaluación. No inventar evaluaciones humanas; separar escenarios hipotéticos de resultados reales.

## 18. Prueba funcional prioritaria (caso equivalente a Laromet)
Escenario controlado (sin alertas reales ni tocar producción): vigilador con antecedente confirmado de dormir asignado a un objetivo sensible. Demostrar: 1) detección del antecedente; 2) advertencia a Administración; 3) alternativas compatibles; 4) excepción justificada; 5) controles obligatorios generados; 6) el supervisor los recibe; 7) el cumplimiento exige evidencia válida; 8) sin control → alerta de vencimiento; 9) Operaciones interviene; 10) el resultado queda para futuras evaluaciones.

## 19. Activación por etapas
1. Evaluaciones: formularios, evaluación de objetivos, consulta documental e informes, sin restricciones ni controles reales.
2. Simulación con evaluaciones reales y revisión de carga.
3. Reglas activas (autorización de Gerencia): advertencias, excepciones y controles obligatorios.
4. Notificaciones y escalamiento automático.
Comprobar que los interruptores separan realmente estas etapas (hoy hay un único `NEXT_PUBLIC_EVAL_INTEGRAL`, más `reglasActivas`, `notificacionesActivas` y `EVAL_INTEGRAL_AVISOS`).

## 20. PR y entrega
Abrir el PR desde el entorno remoto y mantenerlo actualizado. Dejar en GitHub (sin secretos ni datos personales innecesarios): informe técnico, resultados de pruebas, hallazgos, simulación, capturas, procedimiento de activación, procedimiento de rollback, decisiones pendientes de Gerencia e instrucciones para Administración, Supervisores y Operaciones.

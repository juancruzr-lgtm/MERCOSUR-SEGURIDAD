# Hallazgos de la auditoría de finalización (02/12/2026)

Cada hallazgo indica la sección de la orden, qué se encontró, qué se corrigió y dónde está la prueba.

## §10 Bloqueos obligatorios — CRÍTICO, corregido
- **Hallazgo:** la restricción expresa y la habilitación legal obligatoria se controlaban en la interfaz (`AdvertenciaAsignacion`), en la lógica (`riesgoAsignacion`) y en la RPC de excepciones (`eval_excepcion_registrar`), pero **no** en los caminos que asignan. `/api/riesgo` es de sólo lectura. Por lo tanto `asignar_vigilador_turnos`, `/api/turnos/editar` (que usa la service role), la programación mensual, los reemplazos (turno nuevo con `reemplaza_turno_id`), las coberturas y cualquier escritura directa autorizada por RLS podían saltear el bloqueo.
- **Corrección:** el trigger `turnos_eval_integral_bloqueo` (BEFORE INSERT/UPDATE en `public.turnos`) en la migración `20270105110000`. Todos los caminos escriben `turnos`, así que ninguno lo saltea, tampoco la service role.
  - Actúa sólo con `reglasActivas=true`. Falla cerrado: sin configuración, no bloquea (igual que hoy).
  - Nunca bloquea por la categoría ABC.
  - Deja pasar los turnos `reemplazado`, `anulado` y `cancelado`, los de objetivos pausados, los turnos ya terminados (las correcciones históricas no afectan liquidación ni asistencia) y los UPDATE que no reasignan (cerrar u observar un turno).
  - Reactivar un turno anulado sí cuenta como asignación nueva.
  - `/api/turnos/editar` devuelve 409 `EVAL_BLOQUEO_ASIGNACION` con un mensaje legible (`lib/evaluacion-integral/bloqueos.ts`).
- **Pruebas:** `tests/db/evaluacion-integral-bloqueos.test.ts` (§10). Cubre el cliente con RLS, la service role, los reemplazos y coberturas, otro objetivo, el turno pasado, el UPDATE sin reasignación, la reactivación, la credencial vencida y vigente, y confirma que una categoría C con antecedente no bloquea.
- **Requisito antes de activar:** hoy **ningún objetivo declara** `credencial_vigente` (no hay filas en `eval_objetivo`: la migración no está aplicada). Hay que verificar objetivo por objetivo qué exige la ley o el contrato antes de marcarlo. No se asume que todos tengan los mismos requisitos.

## §12 Evidencia de controles presenciales — CRÍTICO, corregido
- **Hallazgo:** en `controles.ts`, la regla `requiere_visita && evidenciaManual → cumplido` dejaba cumplido un control presencial con texto libre. La RPC `control_preventivo_accion('evidencia')` aceptaba cualquier texto de 5 caracteres o más, y aceptaba un `p_supervision_id` sin validarlo. Además, `control_practico` figuraba como presencial en TypeScript pero no en SQL (no se podía cumplir con una visita).
- **Corrección** (TypeScript y SQL alineados):
  - Un control presencial se cumple **sólo** con una supervisión real. La supervisión tiene que ser del mismo objetivo, estar dentro del plazo del turno, no estar `incompleta` y no haberla hecho el propio vigilador. Además tiene que incluir la valoración de ese vigilador. Si el objetivo tiene coordenadas, debe estar dentro del radio (+ la precisión del GPS, con un tope de 200 m).
  - La evidencia guarda: supervisión, supervisor, fecha y hora, distancia y si la ubicación fue verificada.
  - Los controles remotos (rondas, ingresos) aceptan una constancia escrita de 15 caracteres o más.
  - **Vía excepcional:** el responsable la solicita con un motivo (30 caracteres o más). La autoriza **otra persona** de Operaciones o Gerencia, con fundamento. Las dos acciones quedan en `evidencia` y en `control_preventivo_eventos`.
  - Si la valoración se carga después de la visita (hasta 24 h), el control pasa de vencido a cumplido automáticamente: la visita real ocurrió dentro del plazo.
- **Pruebas:** `tests/db/evaluacion-integral-bloqueos.test.ts` (§12) y `tests/evaluacion-integral.test.ts` («§12: un texto no cumple…»).
- **Observación:** si el objetivo no tiene coordenadas cargadas, la ubicación queda registrada pero no se verifica (`ubicacion_verificada=false`). Ver las decisiones pendientes.

## §13 Automatización — corregido
- **Hallazgo:** no había ningún cron. La sincronización dependía de que alguien la disparara. Tampoco se limpiaba el riesgo de asignaciones que ya no existían (quedaban filas del vigilador anterior tras una reasignación).
- **Corrección:**
  - Eventos (triggers idempotentes): reemplazo, anulación o reasignación del turno → «no aplica» al instante. Valoración rápida cargada → cumplimiento al instante.
  - El cron `eval_integral_sincronizar` (7 y 37 de cada hora) está en una migración **aparte**, `20270105120000`, para aplicarla en la etapa 3. Toma el secreto del job existente, igual que los otros crons.
  - `sincronizar` borra el riesgo calculado de asignaciones que ya no existen.
  - Reconocer, intervenir, cumplir y resolver siguen siendo hitos separados. Un control vencido escala a Revisión Operativa (Operaciones), y los controles sin responsable se marcan «Sin responsable». Las notificaciones reales siguen apagadas.

## §11 Información insuficiente — corregido
- **Hallazgo:** un vigilador sin evaluar en un objetivo A daba nivel «normal» y **no** advertía.
- **Corrección:** el campo `informacionInsuficiente` (vigilador sin evaluar, o compatibilidad provisional en un objetivo A) obliga a mostrar la advertencia. No sube el nivel ni bloquea.

## §9 Plazo de gracia documental — corregido (sin efectos definitivos)
- **Hallazgo:** desde el 04/12, los 17 DNI cargados el 18/11 iban a restar automáticamente.
- **Corrección:** la configuración `documentalEfectosDefinitivos=false` (por defecto). Lo vencido por gracia queda «a verificar» y no resta; la alerta se sigue mostrando. Gerencia la habilita cuando se valide la regla.
- **Dato relevante (producción, sólo lectura):** de los DNI pendientes de aceptación, **ninguno** tiene respuesta registrada, y en noviembre no se registró ninguna aceptación de documentos en todo el sistema. Antes de responsabilizar al vigilador hay que verificar que la aceptación funciona y que el vigilador fue informado (ver `DECISIONES-GERENCIA.md`).

## §19 Interruptores — corregido
- **Hallazgo:** con `NEXT_PUBLIC_EVAL_INTEGRAL=1` se encendía todo junto. Además, la advertencia de la programación consultaba `/api/evaluacion-integral/riesgo` **siempre**, aun con el interruptor apagado (una llamada innecesaria en producción).
- **Corrección:** las etapas 1, 2 y 3 de la interfaz (`etapaEvaluacionIntegral`), más `reglasActivas` (servidor), más `notificacionesActivas` + `EVAL_INTEGRAL_AVISOS` (avisos). La advertencia sólo se monta desde la etapa 2. Configuración avisa si los interruptores son incoherentes.

## §4 y §5 Acceso y formularios
- Acceso común «Evaluaciones» en Guardias y tarjeta del Panel Principal con indicadores clicables. El menú lateral no se tocó: `tests/menu-admin-nav.test.ts` fija sus ids.
- Los formularios de Administración y Operaciones ya tenían borrador, precarga de la evaluación anterior y ratificación (`FichaVigilador`). Se agregaron los filtros «Pendientes de Administración» y «Pendientes de Operaciones».

## Preexistentes (no se tocaron)
Ver `PRUEBAS.md`.

Título: Evaluación integral, compatibilidad y prevención de incumplimientos (+ cumplimiento documental)

## Resumen
**La evaluación integral genera alertas, no bloqueos nuevos de programación** (decisión de Gerencia del 02/12/2026). Administración y Operaciones conservan la decisión de cobertura. Los riesgos se informan con su gravedad y generan controles preventivos obligatorios.

- **Puntaje integral por fuentes:** Administración 40, Supervisión 30, Operaciones 20, Aplicación 10.
  - 8 competencias; la octava es el cumplimiento documental, con un peso del 10 %.
  - La falta de datos no se cuenta como cero; se informan la cobertura y si el resultado es provisional.
- **ABC de vigiladores y objetivos.** Matriz de compatibilidad. Un vigilador sin evaluar en un objetivo A advierte por información insuficiente.
- **Advertencias graves, que no bloquean:**
  - restricción registrada → nivel crítico;
  - habilitación o credencial faltante → nivel excepcional;
  - antecedentes, competencias, ABC y documentación elevan el nivel o se informan.

  La justificación es opcional. `eval_excepcion_registrar` ya no la rechaza.
- **Controles preventivos obligatorios:**
  - idempotentes, con responsable, plazo, motivo, evidencia, estado y eventos;
  - un control vencido llega a Operaciones (Revisión Operativa);
  - ciclo reconocida → intervenida → cumplida → resuelta.
- **Evidencia presencial:** sólo la acredita una supervisión real.
  - Ubicación verificada → cumplido.
  - Sin coordenadas o con GPS impreciso → «a verificar» hasta que otra persona de Operaciones o Gerencia lo confirme.
  - Vía excepcional: solicitud del responsable y autorización de otra persona, auditada.
- **Cobertura efectiva:** usa la regla existente `turno_coberturas`. La falta de registro no prueba ausencia; si no se puede determinar, el caso queda «a verificar».
- **Automatización:**
  - reemplazos, anulaciones, reasignaciones y valoraciones re-verifican al instante;
  - el cron de 30 minutos recalcula el riesgo y retira los controles futuros que ya no corresponden;
  - sin duplicados.
- **Acceso común «Evaluaciones»:** en Guardias y en el Panel Principal. Los ids del menú no cambian.
- **Documentación:** se investigó por qué no hubo aceptaciones. La sección está deshabilitada para el personal desde el 09/10 y los avisos están apagados. No se imputa al vigilador y las penalizaciones siguen apagadas.

## Seguridad y activación
- Migraciones **no aplicadas**, cada una con su rollback:
  - `20270105100000_evaluacion_integral_compatibilidad.sql`;
  - `20270105110000_evaluacion_integral_controles_alertas.sql`;
  - `20270105150000_evaluacion_integral_cron.sql` (etapa 3).
- RLS en todas las tablas nuevas. Las RPC son security definer y toman la identidad de `auth.uid()`. El vigilador no ve nada.
- Ningún trigger nuevo rechaza escrituras en `turnos`. No se tocan liquidación, asistencia, fichajes, relevos ni Mi Desempeño.
- Cuatro etapas separadas:
  1. `NEXT_PUBLIC_EVAL_INTEGRAL=1`: evaluaciones;
  2. `=2`: alertas al programar;
  3. `=3` + `reglasActivas` + cron: controles;
  4. `notificacionesActivas` + `EVAL_INTEGRAL_AVISOS`: avisos.
- Procedimiento exacto de la etapa 1 en `docs/evaluacion-integral/ACTIVACION.md`.

## Pruebas (entorno limpio, Node 22, `npm ci`)
- `tsc:baseline`: 0 errores nuevos · `next build`: OK · `migraciones:guard`: OK.
- Vitest completo: 4691 pasan, 2 fallan. Las 2 son **preexistentes de main** (rollback faltante de `20261224120000` y un texto de Facturas y cobros); ninguna es atribuible a la rama.
- Base de datos (PGlite): 112 de 112. Evaluación integral: 102 de 102, incluido el caso Laromet de punta a punta.
- Capturas de pantalla (entorno de prueba, datos ficticios) en `docs/evaluacion-integral/capturas/`.

## Datos reales (sólo lectura, 02/12/2026)
- Mi Desempeño de noviembre: 63 evaluaciones publicadas el 02/12 (sin tocar).
- 16 de los 40 programados no tienen credencial vigente registrada: alerta grave, sin bloqueo.
- 56 documentos esperan la constancia del personal y hay 0 respuestas registradas (sección deshabilitada para empleados).

Documentación: `docs/evaluacion-integral/` (INFORME, HALLAZGOS, PRUEBAS, SIMULACION, ACTIVACION, ROLLBACK, DECISIONES-GERENCIA, INSTRUCCIONES-ROLES).

🤖 Generated with [Claude Code](https://claude.com/claude-code)

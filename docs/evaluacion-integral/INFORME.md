# Evaluación integral, compatibilidad y prevención — informe de traspaso

Rama: `feat/evaluacion-integral-compatibilidad`, integrada con main, PR en borrador https://github.com/juancruzr-lgtm/MERCOSUR-SEGURIDAD/pull/471 (sin mergear).
Compare: https://github.com/juancruzr-lgtm/MERCOSUR-SEGURIDAD/compare/main...feat/evaluacion-integral-compatibilidad

No se aplicó ninguna migración, no se publicó nada, no se activaron reglas ni avisos. Producción sólo se leyó.

## Qué existía y se reutilizó
- Evaluación mensual de supervisores (`evaluaciones_vigilador_supervisor`) → fuente Supervisión (mapeo de criterios a competencias).
- Mi Desempeño (`evaluaciones_mensuales`, nota_final) → fuente Aplicación (no se recalcula ni se publica nada).
- Supervisiones y observaciones → vinculación con vigiladores por cobertura efectiva (turnos + ingresos/egresos).
- Documentación del legajo (`lib/documentacion.ts`: `situacionDeTipo`, tipos, marcas solicitado/no corresponde) y Habilitaciones (trámites, pasos con responsable, credenciales registradas) → 8ª dimensión, sin cargas nuevas.
- `habilitacion_credenciales` como requisito legal (sólo la credencial REGISTRADA cuenta; los 6 meses de antecedentes son referencia, no vencimiento: regla existente respetada).
- Conflictos de turnos de la programación: la advertencia se suma al lado, no los reemplaza.
- Control preventivo existente (sólo lectura, NEXT_PUBLIC_CONTROL_PREVENTIVO) queda igual; lo nuevo son controles OBLIGATORIOS con tablas.

## Qué se desarrolló
- `lib/evaluacion-integral/*`: config versionada, puntaje por fuentes (cobertura, provisional, topes por antecedentes), ABC de objetivos (puesto/franja), compatibilidad y riesgo de asignación (matriz §14 + agravantes), controles obligatorios idempotentes con sorteo imprevisible, vinculación de novedades, documental, motor, simulación, acceso.
- Migración `20270105100000_evaluacion_integral_compatibilidad.sql` + rollback (13 tablas con RLS, RPC security definer con rol y alcance desde auth.uid()).
- API: `/api/evaluacion-integral/{riesgo,simulacion,sincronizar}` (sincronizar en dry-run por defecto).
- Interfaz (detrás de `NEXT_PUBLIC_EVAL_INTEGRAL=1`): Guardias → «Evaluación integral» (Resumen, Vigiladores + ficha, Objetivos, Compatibilidad, Configuración); Revisión Operativa → controles obligatorios / excepciones / riesgo futuro; programación (Centro Operativo del objetivo) → advertencia + excepción justificada; app del supervisor → valoración rápida y «Mis controles».

## Cumplimiento documental (8ª dimensión, 10 %)
Pesos: Responsabilidad 20, Aptitud 25, Predisposición 15, Comunicación 10, Presencia 10, Iniciativa 5, Preparación técnica 5, Documental 10.
Se calcula solo y entra en Administración y Aplicación (pesa su 10 % dentro de cada fuente, sin duplicar).
Estado ≠ responsabilidad: sólo resta lo que es del vigilador y pasó la gracia (15 días, configurable). Presentado/observado/lo que carga Administración/faltantes no pedidos/credencial sin trámite → no restan. Trámite presentado ante organismo → demora externa.
Habilitación legal: si el objetivo la exige y falta, es una advertencia grave que eleva el nivel y genera controles (no bloquea; decisión de Gerencia del 02/12).

## Simulación con datos reales (02/12/2026)
- 56 vigiladores con datos: A 31, B 20, C 1, sin evaluar 4 (antes de la dimensión documental); todos provisionales (cobertura ~0,37: faltan Administración 40 % y Operaciones 20 %).
- 0 objetivos evaluados → la matriz no se aplica todavía; 0 alertas y 0 controles hasta que se evalúen.
- Documentación: casi todos los obligatorios salvo DNI y credencial nunca se pidieron (no cuentan contra nadie: indicador «faltantes no solicitados»). 17 DNI cargados por Administración el 18/11 esperan la constancia del vigilador: cuentan en contra desde el 04/12 si no se acepta (calibrar la gracia).
- **16 de 40 vigiladores con turnos en los próximos 14 días no tienen credencial vigente registrada** (7 con trámite abierto, 6 sin ninguna registrada). Se muestra como alerta grave; nunca bloquea.

## Activación (requiere autorización de Gerencia)
1. Aplicar la migración (no `db push`) y verificar con el rollback a mano.
2. Correr «Vincular novedades» sobre el historial (Configuración).
3. Administración y Operaciones evalúan vigiladores y objetivos (marcar «exige credencial» donde corresponda).
4. Revisar la simulación (Resumen). Encender `NEXT_PUBLIC_EVAL_INTEGRAL=1`.
5. Gerencia guarda una versión con reglasActivas=true (con motivo).
6. Programar `POST /api/evaluacion-integral/sincronizar?aplicar=1` (cron con Bearer). Avisos: notificacionesActivas + `EVAL_INTEGRAL_AVISOS=1`.

## Avisos
- Se instaló `@electric-sql/pglite` 0.2.17 en `node_modules` del repo principal para las pruebas de base (ya estaba declarado en package.json).
- Mi Desempeño de noviembre: hoy hay 63 evaluaciones publicadas el 02/12 por otra persona (no por esta sesión).
- No existe tabla de sanciones: los antecedentes se cargan en `eval_antecedentes` (entran «a verificar»).

## Cierre del PR 471 (orden de Gerencia, 02/12/2026)
**La evaluación integral genera alertas, no bloqueos nuevos de programación.**
- Migraciones **no aplicadas**, cada una con su rollback:
  - `20270105100000` (base);
  - `20270105110000_evaluacion_integral_controles_alertas.sql`: controles, evidencia, cobertura y eventos; sin bloqueos;
  - `20270105150000` (cron, etapa 3).
- **Controles preventivos obligatorios:** se mantienen. La evidencia presencial es sólo una supervisión real. Si la ubicación no es verificable, el control queda «a verificar» hasta que otra persona lo confirme. La cobertura efectiva usa la regla existente y, si no se puede determinar, queda «a verificar».
- **Documentación:** la falta de aceptaciones se debe a que la sección está deshabilitada para el personal y los avisos están apagados, no a los vigiladores. No se les imputa y las penalizaciones siguen apagadas.
- **Navegación:** el acceso común está en Guardias → Evaluaciones y en el Panel Principal. La compatibilidad y la clasificación provisional están desde la etapa 1.

Documentos de esta carpeta:
- `HALLAZGOS.md` y `PRUEBAS.md` (incluye las capturas en `capturas/`);
- `SIMULACION.md`;
- `ACTIVACION.md` (procedimiento exacto de la etapa 1);
- `ROLLBACK.md`;
- `DECISIONES-GERENCIA.md`;
- `INSTRUCCIONES-ROLES.md`.

## Puesta en funcionamiento (02/12/2026)
La etapa 1 y la documentación personal **están funcionando en producción**. Ver `ESTADO-PRODUCCION.md`.

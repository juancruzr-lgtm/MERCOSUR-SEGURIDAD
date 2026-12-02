# Estado en producción (02/12/2026)

Autorización de Gerencia: merge del PR 471, etapa 1 de la Evaluación Integral y circuito de documentación personal con avisos.

## Funcionando en producción
| Qué | Estado | Cómo se verificó |
|---|---|---|
| PR 471 | Mergeado (`7d5d6e7`) y desplegado en Vercel (producción, «Deployment has completed») | Estado del commit en GitHub; el código nuevo figura en los archivos publicados de mercosur-seguridad.vercel.app |
| Migraciones `20270105100000` y `20270105110000` | Aplicadas y registradas con la misma versión | 13 tablas creadas; `reglasActivas=false`; 0 controles; sin cron de evaluación; **ningún trigger de bloqueo en `turnos`** |
| Evaluación integral, etapa 1 | Activa. Rige el valor autorizado «1» porque la variable no está definida en Vercel | El código publicado compila `NEXT_PUBLIC_EVAL_INTEGRAL ?? "1"` |
| Evaluación de Administración | Funciona | Guardado real como Administración, con reversión: borrador y completa |
| Evaluación de Operaciones (vigiladores y objetivos) | Funciona | Guardado real como Operaciones, con reversión |
| Separación de formularios | Funciona | Administración no evalúa como Operaciones; el supervisor no usa esos formularios (rechazado) |
| Evaluación de Supervisores | Sin cambios (módulo existente) | Se integra como fuente Supervisión |
| Roles | Correctos | Gerencia (2) → gerencia · jefe de supervisores (2) y dirección operativa (1) → operaciones · Administración (3) → administracion · supervisores (4) → supervisor · vigiladores → sin acceso |
| Documentación para el personal | **Habilitada** (`legajo_habilitacion.documentacion.empleados = true`) | El vigilador ve su legajo |
| Aceptación y observación | Funciona | Prueba con un vigilador real, con reversión: sin abrir el documento se rechaza; después de abrirlo, la conformidad queda registrada con su constancia. Además, **una aceptación real** de un DNI, 32 segundos después de recibir el push |
| Avisos documentales | Activos (`activo`, `avisar_persona`; faltantes no) | Tarea diaria `documentacion-alertas` a las 08:07 (hora de Argentina) |
| Aviso «para confirmar» (nuevo) | Funciona | 23 avisos registrados, uno por documento |
| Push con el mecanismo existente | Funciona | 10 personas lo recibieron; 9 sin notificaciones activas en el teléfono (sólo ven el cartel al abrir la app) |
| Sin duplicados | Verificado | Segunda corrida: 0 avisos nuevos, 0 push |
| Seguimiento para Administración | Funciona | Documentación → Vencimientos → «Documentos para confirmar por la persona»: 22 pendientes, 1 respondió, 33 de personas inactivas. El vigilador no puede verlo |
| Integración con la evaluación integral | Activa | El motor lee la habilitación y los avisos: el plazo corre desde el aviso. Penalizaciones definitivas **apagadas** |

## Los 56 documentos pendientes de conformidad
- **23 documentos de 19 vigiladores activos** (DNI, acta de credencial, alta ARCA, embargos): avisados el 02/12 en la app. 10 de ellos además recibieron push. 1 ya respondió.
- **33 documentos de 28 personas inactivas** (bajas, telegramas, alta o baja de ARCA): **no se avisan**. Quedan en el seguimiento como «persona inactiva» para que Administración decida si los anula.
- No se generó ninguna aceptación ficticia. El plazo de cada persona corre desde el aviso del 02/12, no desde la carga.

Además, la primera corrida registró 10 avisos de documentos vencidos o por vencer: el mecanismo que ya existía, ahora encendido.

## No activado (según la orden)
- Controles preventivos obligatorios sobre servicios reales: `reglasActivas=false`; el cron `20270105150000` no está aplicado.
- Penalizaciones documentales definitivas: `documentalEfectosDefinitivos=false`.
- Alertas en la programación (etapa 2) y notificaciones de controles (etapa 4).

## Vercel
Desde este entorno no hay acceso a Vercel. La etapa 1 rige igual porque el código toma «1» cuando la variable no está definida. Recomendación: cargar `NEXT_PUBLIC_EVAL_INTEGRAL=1` en Vercel (Production) para dejarlo explícito. Para apagar la interfaz: `0`.

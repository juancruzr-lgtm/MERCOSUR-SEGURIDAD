# Pruebas (entorno limpio, Node 22)

Contenedor nuevo, `npm ci` y **Node 22.23.5** (la del CI). Rama `feat/evaluacion-integral-compatibilidad` integrada con `origin/main`. Fecha: 02/12/2026.

| Verificación | Resultado |
|---|---|
| `npm run tsc:baseline` | OK: 132 = línea base, **0 errores nuevos** |
| `next build` (`NEXT_PUBLIC_EVAL_INTEGRAL=1`) | OK |
| `npx vitest run` completo | 286 archivos · **4691 pasan**, 2 fallan, 2 omitidos. Las 2 fallas son **preexistentes de main** (abajo) |
| Pruebas de base de datos (PGlite, `tests/db`) | 8 archivos, **112 de 112** |
| Evaluación integral (6 archivos) | **102 de 102** |
| `npm run migraciones:guard` | OK |
| Migraciones y rollback | Aplicación de `20270105100000` + `20270105110000` y rollback en orden inverso (PGlite) |
| Permisos y RLS | `tests/db/permisos.test.ts`, `rls-alcance-total.test.ts` y las pruebas de permisos de evaluación integral: OK |

## Fallas: preexistentes de main vs. atribuibles a la rama
- **Preexistentes de main** (archivos que la rama no toca):
  1. `tests/integracion-oct2026.test.ts › cada migración nueva tiene su rollback aparte`: falta el rollback de `20261224120000_evaluacion_vigiladores_avance.sql`.
  2. `tests/facturacion-intereses-informativos.test.ts › se ve en Facturas y cobros…`: el texto cambió en main (`1378e64`).
- **Atribuibles a esta rama:** **ninguna**.
- Las ~14 suites que fallaban en Node 20 (falta de WebSocket) pasan en Node 22.

## Validación funcional en entorno aislado (PGlite, perfiles ficticios)
| Caso | Prueba |
|---|---|
| Asignación riesgosa permitida con advertencia | `evaluacion-integral-controles › alertas, no bloqueos`; Laromet |
| Credencial faltante informada sin bloqueo nuevo | `controles` (DB) y `evaluacion-integral-documental` (advertencia grave, nivel excepcional) |
| Restricción registrada informada sin bloqueo nuevo | `controles` (DB) y `evaluacion-integral` (alerta crítica) |
| Justificación no es un bloqueo encubierto | `controles › la justificación…` |
| Generación automática de controles, sin duplicados | `controles › automatización`; Laromet paso 5 |
| Supervisión presencial con evidencia válida | `controles › ubicación verificada → cumplido` |
| Supervisión sin ubicación verificable | `controles › sin coordenadas / GPS > 200 m → a verificar; confirmación por otra persona` |
| Control vencido | `controles › fichó y no hubo control`; Laromet paso 8 |
| Cobertura efectiva pendiente de confirmación | `controles › sin registro ni constancia → a verificar`; reemplazo con evidencia → no aplica |
| Intervención de Operaciones | `controles › permisos`; Laromet paso 9 |
| Excepción justificada y auditada | vía excepcional con cuatro ojos; justificación de la asignación |
| Permisos de cada sector | vigilador no ve nada; supervisor sólo lo suyo; Administración sólo reconoce; Operaciones interviene y confirma |
| Sin regresiones en programación y liquidación | asignación por todas las vías sin trigger de bloqueo; suites de turnos, liquidación, cierre y asistencia en verde |
| Caso Laromet de punta a punta | `tests/db/evaluacion-integral-laromet.test.ts` (10 pasos) |

## Navegación y capturas
Las capturas están en `capturas/`. Se tomaron en un **entorno de prueba con datos ficticios**: servidor de desarrollo con Supabase simulado y respuestas generadas por el propio motor con datos sintéticos, sin datos reales. Se revisaron la navegación entre pestañas y la apertura de la ficha desde la lista.

| Archivo | Pantalla |
|---|---|
| 01 | Acceso común «Evaluaciones» (Guardias) |
| 02 | Tarjeta del Panel Principal |
| 03 | Resumen (clasificación provisional, alertas, controles estimados) |
| 04 | Pendientes de Administración |
| 05 | Ficha del vigilador y formulario (perfil, fuentes, restricciones, antecedentes) |
| 06 | Evaluación de objetivos |
| 07 | Compatibilidad |
| 08 | Configuración |
| 09–11 | Alertas al programar: antecedente de dormir, restricción registrada, credencial faltante. En las tres se puede confirmar la asignación |
| 12 | Revisión Operativa: controles (vencido, a verificar por ubicación, a verificar por cobertura, sin responsable) |
| 13 | App del supervisor: «Mis controles» |

## Rendimiento (datos sintéticos)
300 vigiladores, 60 objetivos y 3720 turnos:
- programación mensual completa: 61 ms;
- alternativas: 7,4 ms por turno.

El cálculo no necesita caché persistente.

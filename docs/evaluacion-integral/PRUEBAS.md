# Pruebas en entorno limpio (§16)

Entorno: contenedor nuevo, `npm ci` y **Node 22.23.5** (la del CI: `.github/workflows/ci.yml`, `node-version: 22`). Rama `feat/evaluacion-integral-compatibilidad` integrada con `origin/main` (merge `fb482f6`).

| Verificación | Resultado |
|---|---|
| `npm run tsc:baseline` | OK: 132 errores = línea base, **0 nuevos** |
| `npm run migraciones:guard` | OK: sin errores (sólo avisos de la historia legada) |
| `next build` (con `NEXT_PUBLIC_EVAL_INTEGRAL=3`) | OK |
| `npx vitest run` completo | 286 archivos: 282 pasan, 2 fallan, 2 omitidos · 4689 pruebas: **4685 pasan, 2 fallan** (preexistentes, abajo) |
| Pruebas de evaluación integral | **96 de 96** pasan (6 archivos) |

## Pruebas de la rama
- `tests/evaluacion-integral.test.ts`: lógica, matriz, caso Laromet, §11 información insuficiente, §12 evidencia, errores de bloqueo.
- `tests/evaluacion-integral-documental.test.ts`: 8ª dimensión y §9 gracia sin efectos definitivos.
- `tests/evaluacion-integral-rendimiento.test.ts`: §15.
- `tests/db/evaluacion-integral.test.ts` (PGlite): RLS, RPC, excepciones, controles y rollback de 100000.
- `tests/db/evaluacion-integral-bloqueos.test.ts` (PGlite), §10, §12 y §13:
  - el bloqueo por cliente con RLS, por service role, en reemplazos, en coberturas y al reactivar un turno;
  - los casos que no bloquean: turno pasado, UPDATE sin reasignación, categoría ABC;
  - la evidencia: texto rechazado, supervisión sin valoración, fuera de radio, válida;
  - la valoración tardía, el control remoto y la vía excepcional con cuatro ojos;
  - el evento de reemplazo;
  - el rollback en orden.
- `tests/db/evaluacion-integral-laromet.test.ts` (PGlite): §18, los 10 pasos de punta a punta.

Los caminos que podrían saltear un bloqueo o cerrar un control sin evidencia se probaron en la base, no en la interfaz. Nota: `asignar_vigilador_turnos` no está en el snapshot de PGlite, pero escribe `public.turnos`, y el trigger actúa sobre cualquier escritura a esa tabla (también se probó con la service role).

## Rendimiento (§15) — datos sintéticos
300 vigiladores, 60 objetivos y 3720 turnos (un mes, 2 por objetivo y día):

| Medición | Tiempo |
|---|---|
| Indexar | 1,1 ms |
| Riesgo de la programación mensual completa | 95 ms (≈ 26 µs/turno) |
| Alternativas entre 300 candidatos | 7,6 ms por turno |

El costo real está en la lectura de tablas (I/O), no en el cálculo: no hace falta caché persistente. El riesgo se calcula en vivo para la advertencia. El bloqueo se evalúa en la base en el momento de escribir, por lo que **nunca** queda desactualizado ante un cambio de evaluación, antecedente, restricción o habilitación. `eval_asignacion_riesgo` es sólo una vista derivada para Revisión Operativa, se refresca con el cron y ahora se limpia de asignaciones que ya no existen.

Trigger de turnos:
- con las reglas apagadas cuesta una lectura de la configuración vigente;
- con las reglas activas suma 2 o 3 búsquedas indexadas (restricciones por vigilador, `eval_objetivo` por objetivo y credenciales por empleado).

**Recomendación antes de la etapa 3:** verificar que exista un índice en `habilitacion_credenciales(empleado_id)` en producción.

## Fallas preexistentes (no se tocó código ajeno)
1. `tests/integracion-oct2026.test.ts › cada migración nueva tiene su rollback aparte`: falta `supabase/rollback/20261224120000_evaluacion_vigiladores_avance_rollback.sql`. Viene de main y no es de esta rama.
2. `tests/facturacion-intereses-informativos.test.ts › se ve en Facturas y cobros…`: espera el texto «Intereses por mora (informativo)» en `components/facturacion/FacturasCobros.tsx`, que cambió en main (`1378e64`). No es de esta rama.
3. Las ~14 suites que fallaban localmente en Node 20 por falta de WebSocket **pasan en Node 22**: era el entorno local, no el código. El CI ya usa Node 22.

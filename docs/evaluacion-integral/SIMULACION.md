# Simulación y datos de producción (§9, §17)

Producción (`rngdjslzfcjtepgzmzrs`) se consultó **sólo con SELECT agregados** el 02/12/2026. No se publica ningún dato personal en este documento: el listado nominal para Administración se arma desde la pestaña Vigiladores → «Alertas documentales» una vez aplicada la etapa 1. También puede pedirse como consulta a Gerencia, fuera de GitHub.

## Estado verificado
- La migración de evaluación integral **no está aplicada**: no existen sus tablas, no hay cron, y la última migración registrada es `20261207100100`.
- Mi Desempeño de noviembre: **63 evaluaciones, todas publicadas el 02/12/2026** (por otra persona). Coincide con lo informado. No se recalculó, corrigió ni republicó nada.

## Documentación y habilitaciones (§9) — resultados reales
Vigiladores con turnos en los próximos 14 días: **40**.

| Situación | Cantidad | Responsable principal |
|---|---|---|
| Sin credencial vigente registrada | **16** | — (desglose abajo) |
| · con trámite de habilitación abierto | 7 | Organismo / Administración según el paso |
| · con una credencial registrada pero vencida | 10 | Empresa: abrir la renovación (no perjudica al vigilador) |
| · nunca tuvieron credencial registrada | 6 | Administración: verificar si existe y no está cargada |
| Trámites de habilitación abiertos (total) | 11 (4 ya presentados ante el organismo) | Organismo externo para los presentados |

**Inexistente ≠ no registrada:** el documento «credencial» del legajo no está cargado en 29 de 57 vigiladores activos. La credencial que cuenta como habilitación es la de `habilitacion_credenciales`. Antes de considerar a alguien inhabilitado, Administración tiene que verificar físicamente los 6 casos sin ninguna credencial registrada.

DNI pendientes de aceptación:
- 19 en total; **17 fueron cargados el 18/11** por Administración.
- Los 19 vigiladores tienen usuario en la app.
- 17 están activos (2 no están activos: no corresponde reclamarles).
- **0 tienen respuesta registrada.**
- En todo el sistema no se registró ninguna aceptación de documentos desde noviembre.
- Hasta verificar que el circuito de aceptación funciona y que el vigilador fue avisado, la regla queda sin efectos definitivos (`documentalEfectosDefinitivos=false`).

Obligatorios **nunca solicitados ni cargados**, por tipo (57 vigiladores activos):
- CODEM, estudios médicos, RNR, CUIL y domicilio: 57.
- Antecedentes provinciales, acta de credencial y alta ARCA: 56.
- Credencial (documento): 29.
- DNI: 9.

Ninguno de ellos cuenta en contra de nadie en la nota (indicador «faltantes no solicitados»). Es una tarea de Administración: decidir qué pedir y cuándo.

## Simulación del motor (datos del 02/12, sesión anterior)
- 56 vigiladores con datos: A 31, B 20, C 1, sin evaluar 4. **Todos provisionales**: la cobertura promedio es 0,37 porque faltan Administración (40 %) y Operaciones (20 %).
- **0 objetivos evaluados**, así que la matriz de compatibilidad no se aplica todavía. Por eso hay 0 asignaciones riesgosas, 0 controles estimados y 0 carga por supervisor. Con la nueva regla §11, los vigiladores sin evaluar en objetivos A (cuando existan) van a advertir «información insuficiente».
- Estos son **resultados reales**. Cualquier cifra de controles o de carga por supervisor que aparezca antes de evaluar los objetivos sería hipotética, y no se informa.

## Escenarios hipotéticos (no son datos reales)
- El caso Laromet (§18) se demostró de punta a punta en una base de prueba con perfiles ficticios (`tests/db/evaluacion-integral-laromet.test.ts`). Un vigilador A con antecedente grave de dormir en un objetivo A da riesgo excepcional y genera 2 controles por turno (supervisión imprevista + verificación de atención). Con nivel intensivo son al menos 2 turnos controlados por semana, unos 25 minutos de supervisor por turno.
- Rendimiento con 300 vigiladores y 60 objetivos sintéticos: ver `PRUEBAS.md`.

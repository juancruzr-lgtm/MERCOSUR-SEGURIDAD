# Decisiones de Gerencia

## Resueltas (orden de cierre del PR 471, 02/12/2026)
- **La evaluación integral genera alertas, no bloqueos de programación.** Incompatibilidad ABC, competencias insuficientes, antecedentes graves, restricciones registradas, documentación o credenciales faltantes o vencidas y evaluaciones insuficientes se informan como advertencias de su gravedad. Ninguna impide asignar. La justificación es opcional y no es un bloqueo encubierto.
- **Los controles preventivos obligatorios se mantienen.** Cada uno tiene responsable, plazo, motivo, evidencia y estado. Un control vencido llega a Operaciones (Revisión Operativa).
- **Supervisión presencial.** Sólo la acredita una supervisión real. La vía excepcional se mantiene: la solicita el responsable y la autoriza otra persona de Operaciones o Gerencia, con justificación y auditoría.
- **Ubicación no verificable** (sin coordenadas del objetivo o sin GPS confiable): el control queda «a verificar» hasta que otra persona de Operaciones o Gerencia confirma la presencia.
- **Cobertura efectiva.** La falta de registro no prueba que el vigilador no trabajó; si no se puede determinar, el caso queda «a verificar».
- **Penalizaciones documentales:** desactivadas hasta verificar el circuito de aceptación.
- **Menú lateral:** no se cambia por ahora. El acceso común está en Guardias → Evaluaciones y en el Panel Principal.
- **Cron:** cada 30 minutos (minutos 7 y 37), y sólo desde la etapa 3.

## Pendientes
1. **Autorizar la etapa 1** (`ACTIVACION.md`): aplicar las migraciones `20270105100000` y `20270105110000` y encender `NEXT_PUBLIC_EVAL_INTEGRAL=1`. Las etapas 2, 3 y 4 se autorizan por separado.
2. **Circuito de aceptación documental** (ver `HALLAZGOS.md`). Hoy el personal **no puede** dar su constancia: el módulo «documentacion» está deshabilitado para empleados desde el 09/10, y además el aviso al vigilador y la generación de alertas están apagados. Decidir:
   - (a) habilitar la sección Documentación para el personal (`legajo_habilitacion`, módulo `documentacion`, `empleados = true`);
   - (b) si se encienden los avisos documentales a la persona;
   - (c) comunicar a los vigiladores qué tienen pendiente.

   Recién después de verificar que las aceptaciones se registran se puede evaluar la activación de `documentalEfectosDefinitivos`, nunca de forma retroactiva.
3. **Merge del PR 471:** queda en borrador hasta la autorización expresa.

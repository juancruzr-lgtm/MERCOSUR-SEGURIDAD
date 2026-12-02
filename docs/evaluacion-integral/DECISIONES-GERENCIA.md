# Decisiones pendientes de Gerencia

1. **Autorizar las etapas** (ver `ACTIVACION.md`):
   - etapa 1: aplicar las migraciones `20270105100000` y `20270105110000` y encender `NEXT_PUBLIC_EVAL_INTEGRAL=1`;
   - etapas 2, 3 y 4, cada una por separado.
2. **Qué objetivos exigen credencial vigente.** Con las reglas activas, el servidor rechaza asignar a quien no la tenga registrada. Hoy 16 de los 40 programados no tienen una credencial vigente registrada. Elegir entre:
   - (a) regularizar el registro antes de la etapa 3;
   - (b) marcar el requisito sólo donde la ley o el contrato lo exijan, después de verificarlo.
3. **DNI pendientes de aceptación (17 del 18/11).** Ninguna aceptación quedó registrada en todo noviembre. Antes de dar efectos definitivos a la gracia de 15 días hay que:
   - confirmar que la aceptación funciona en la app del vigilador;
   - confirmar que se les avisó;
   - confirmar que la obligación es del vigilador.

   Después, habilitar `documentalEfectosDefinitivos` en Configuración.
4. **Vía excepcional de controles presenciales.** Queda implementada con solicitud del responsable y autorización de otra persona de Operaciones o Gerencia. ¿Se mantiene, o se elimina y sólo vale la supervisión real?
5. **Objetivos sin coordenadas.** La supervisión se acepta con la ubicación registrada pero no verificada contra el radio. ¿Se exige cargar coordenadas a todos los objetivos con controles antes de la etapa 3?
6. **Menú lateral.** El acceso «Evaluaciones» quedó en Guardias y en el Panel Principal. ¿Se lo quiere como ítem propio del menú? Requiere actualizar a sabiendas `tests/menu-admin-nav.test.ts`, que hoy fija los ids.
7. **Frecuencia del cron:** cada 30 minutos (minutos 7 y 37). Confirmar o ajustar.
8. **Merge del PR:** queda en borrador hasta la autorización expresa.

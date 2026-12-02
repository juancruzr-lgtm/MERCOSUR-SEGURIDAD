# Activación por etapas

**La evaluación integral genera alertas, no bloqueos.** En ninguna etapa impide asignar vigiladores a objetivos, puestos o turnos. Los bloqueos preexistentes de otros módulos (por ejemplo, la superposición de turnos) siguen como estaban.

Cada etapa requiere la autorización expresa de Gerencia. Nunca usar `supabase db push`.

| Etapa | Qué habilita | Interruptores | Efecto sobre servicios reales |
|---|---|---|---|
| 1 Evaluaciones | Evaluar vigiladores (Administración, Operaciones), evaluar objetivos, consultar evaluaciones existentes, antecedentes, documentación, perfiles de competencias, compatibilidad y clasificación **provisional**, pendientes por sector, valoración rápida del supervisor | Migraciones `20270105100000` + `20270105110000`; `NEXT_PUBLIC_EVAL_INTEGRAL=1` | Ninguno: sin controles, sin penalizaciones, sin cron, sin notificaciones |
| 2 Advertencias | Alerta en la programación (Centro Operativo del objetivo) y simulación de controles y carga | `NEXT_PUBLIC_EVAL_INTEGRAL=2` | Sólo advierte; no genera controles |
| 3 Controles | Controles preventivos obligatorios sobre servicios reales, vencimientos, Revisión Operativa y «Mis controles» | `NEXT_PUBLIC_EVAL_INTEGRAL=3` + config `reglasActivas=true` (Gerencia) + migración `20270105120000` (cron) | Controles y alertas a Operaciones |
| 4 Notificaciones | Avisos de controles vencidos | `notificacionesActivas=true` + `EVAL_INTEGRAL_AVISOS=1` | Avisos |

Las penalizaciones documentales (`documentalEfectosDefinitivos`) son un interruptor aparte, en Configuración. Quedan apagadas hasta que Gerencia lo decida (ver `DECISIONES-GERENCIA.md`).

## Procedimiento exacto — Etapa 1

**Antes de empezar** (verificado en producción el 02/12, sólo lectura):
- existen `evaluacion_evaluador_actual`, `alcanza_objetivo_actual`, `turno_coberturas`, `asistencia_evidencia_tipo`, `habilitacion_credenciales` (con índice por empleado), `puestos`, `supervisiones` y `legajo_habilitacion`;
- la última migración registrada es `20261207100100`;
- no existe ninguna tabla de evaluación integral.

1. **Respaldo:** exportar el esquema `public` y verificar que no haya escrituras en curso (opcional, recomendado).
2. **Guard en modo remoto (sólo lectura):**
   ```bash
   npm run migraciones:guard -- --remoto --db-url "$URL_SOLO_LECTURA"
   ```
3. **Aplicar a mano, en este orden** (SQL editor de Supabase o `psql`, cada archivo completo, que ya trae su `begin/commit`):
   1. `supabase/migrations/20270105100000_evaluacion_integral_compatibilidad.sql`
   2. `supabase/migrations/20270105110000_evaluacion_integral_controles_alertas.sql`

   **No** aplicar `20270105120000_evaluacion_integral_cron.sql` (es de la etapa 3).
4. **Registrar** ambas versiones en `supabase_migrations.schema_migrations`, como se hace con las migraciones aplicadas a mano (ver `docs/migraciones/MAPA-HISTORIAL.md`), y actualizar el mapa (`piso_version`).
5. **Verificar** (todas deben dar lo indicado):
   ```sql
   select public.eval_integral_reglas_activas();                                  -- false
   select count(*) from cron.job where jobname = 'eval_integral_sincronizar';    -- 0
   select count(*) from public.control_preventivo_obligaciones;                  -- 0
   select count(*) from pg_trigger where tgrelid = 'public.turnos'::regclass
     and tgname like '%eval%';                                                    -- 0 (ningún bloqueo)
   ```
   Programar un turno de prueba en un objetivo de prueba tiene que funcionar igual que antes.
6. **Interfaz:** en Vercel, `NEXT_PUBLIC_EVAL_INTEGRAL=1` y volver a desplegar (es una variable de compilación). No definir `EVAL_INTEGRAL_AVISOS`.
7. **Primeros pasos:**
   - Administración y Operaciones entran a **Guardias → Evaluaciones** y usan los filtros «Pendientes de Administración» y «Pendientes de Operaciones».
   - Operaciones evalúa los objetivos.
   - Gerencia puede correr «Vincular novedades» (Configuración) sobre el historial.
8. **Qué NO se activa en la etapa 1:**
   - controles preventivos sobre servicios reales (`reglasActivas` sigue en false y no hay cron);
   - penalizaciones documentales;
   - notificaciones;
   - alertas en la programación (etapa 2).

## Etapas siguientes (resumen)
- **Etapa 2:** `NEXT_PUBLIC_EVAL_INTEGRAL=2`. Revisar el Resumen (alertas, controles estimados y carga por supervisor) con evaluaciones reales.
- **Etapa 3:** Gerencia guarda una versión con `reglasActivas=true`; aplicar `20270105120000`; `NEXT_PUBLIC_EVAL_INTEGRAL=3`; correr `POST /api/evaluacion-integral/sincronizar` en dry-run y comparar con la simulación.
- **Etapa 4:** `notificacionesActivas=true` y `EVAL_INTEGRAL_AVISOS=1`.

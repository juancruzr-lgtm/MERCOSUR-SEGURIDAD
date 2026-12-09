# Mis finanzas — privacidad, límites y custodia de claves (F1)

Espacio privado de un **único titular** dentro de la app: cuentas propias, extractos (PDF/CSV
de Galicia y Municipal), listados de eCheqs, clasificación por reglas, bandeja de pendientes,
parámetros del mes y costos/equilibrio. Estado: **rama local, migraciones sin aplicar en
ningún entorno real**. Este documento no contiene datos.

## 1. Qué garantiza

| Quién | ¿Ve algo de Finanzas? | Cómo se impide |
|---|---|---|
| Cualquier usuario de la app (vigilador, supervisor, jefe, Administración) | No | RLS forzada en todas las `fin_*` con `fin_puede_actual()`; sin GRANT a `anon`; RPC con `fin_exigir()` |
| **Gerencia** (puesto, capacidad `ver_dashboard_gerencial`, delegación de Gerencia) | No | El control no mira puesto, rol ni capacidades: sólo `fin_titulares.auth_user_id = auth.uid()` |
| **Admin pleno** de la app (override `acceso_admin_pleno`) | No | Ídem. `tiene_acceso_admin_pleno_actual()` no participa |
| El propio titular dado de baja (`acceso_bloqueado`) | No | Política restrictiva `_bloqueo` en cada tabla |
| Llamadas sin usuario (`anon`, claims sin `sub`, `service_role` sin JWT) | No | `fin_puede_actual()` exige `auth.uid()` no nulo (a diferencia de `acceso_habilitado_actual()`, que devuelve verdadero sin usuario) |
| Precios y paritarias / Facturación | No ven costos ni márgenes | `fin_equilibrio_cliente()` devuelve NULL a quien no es titular |
| Cobranzas (Gerencia + Administración) | Sólo **créditos** del extracto | Los débitos (sueldos, retiros, compras, socios) no se guardan en `fact_movimientos_bancarios` (filtro en la ruta + trigger) |

Las rutas `/api/finanzas/*` responden **404** a quien no es titular (no revelan que la sección
existe) y registran el intento en `fin_accesos` (append-only; el titular lo lee, nadie lo borra).
El menú «Mis finanzas» aparece sólo si la base responde `fin_puede_actual() = true`.

Alta del titular: `select public.fin_titular_alta('<usuarios.id>')` desde el editor SQL del
dueño del proyecto. La función no se puede ejecutar desde la app (revocada a `anon`,
`authenticated` y `service_role`).

## 2. Qué se cifra y qué no

Cifrado de aplicación AES-256-GCM (`lib/finanzas/cifrado.ts`), con la clave **fuera de la base**:

- Cifrado: descripción del movimiento, contraparte, número de cuenta, nombre del archivo, el
  archivo original (en el bucket privado `finanzas-privado`), las condiciones de las reglas
  (contienen CUIT, nombres y comercios) y los datos de cheques (librador o beneficiario).
- Para buscar por igualdad sin descifrar (CUIT, número de cuenta) se guarda un HMAC con una
  subclave derivada (HKDF). No permite recuperar el valor.
- **En claro**: fecha, importe, saldo, código de operación, categoría, detalle, tratamiento y
  estado. Se necesitan para sumar, filtrar y graficar en la base. El *detalle* puede contener un
  nombre si la regla usa `{contraparte}`; el titular lo decide al crear la regla.

## 3. Límites (lo que esta protección NO cubre)

1. **Administradores de la base (Supabase)**: el dueño del proyecto, el personal de Supabase o
   quien tenga la contraseña de Postgres o la `service_role` puede leer las tablas sin RLS.
   Verían **importes, fechas, saldos y categorías**, pero no las descripciones, contrapartes,
   cuentas, reglas ni archivos, que están cifrados. Los backups tienen el mismo alcance.
2. **Administradores del hosting (Vercel)**: la clave `FIN_CLAVES` es una variable de entorno
   del servidor. Quien administre el proyecto en Vercel, o pueda desplegar código, puede leerla
   o hacer que el servidor descifre. Con eso y acceso a la base, ve todo.
3. **Quien pueda desplegar código** en la app puede cambiar los controles. Los mitiga el
   proceso de revisión: rama protegida, PR y pruebas de privacidad en CI.
4. **El dispositivo del titular**: lo que se muestra en pantalla o se exporta a CSV queda bajo
   su custodia. La app no guarda nada en el navegador (ver §5).
5. **Metadatos**: `fin_accesos` registra cuándo entra el titular. Los logs de Vercel y de
   Supabase registran las URL de `/api/finanzas/*`, pero no los cuerpos.
6. **Supabase Storage**: guarda el archivo cifrado; quien lo descargue sin la clave no puede
   leerlo.

## 4. Custodia de la clave: opciones evaluadas

| Opción | Protege frente a | Costo / fricción | Veredicto |
|---|---|---|---|
| A. Variable de entorno del servidor (Vercel), **implementada** | Admins de base, backups, filtraciones de la base, usuarios de la app | Ninguna | **Recomendada para F1**: es simple y no se puede perder por olvido |
| B. Supabase Vault (`pgsodium`) | Lo mismo que A, pero la clave vive junto a los datos | Bajo | **Descartada**: el admin de la base tendría datos y clave a la vez |
| C. Frase del titular (la clave se deriva en el navegador; E2E) | **También** frente a admins de Vercel y de la base | Alto: hay que tipearla en cada sesión, no hay búsqueda en el servidor, los lectores y reglas corren en el navegador y, si se olvida, **se pierde todo** | Posible F4 si el titular lo pide; hoy no lo justifica |
| D. KMS externo (AWS/GCP) con política de acceso | Admins de Vercel sin acceso al KMS | Medio (cuenta y facturación aparte) | Mejora sobre A si los admins de Vercel no son de confianza |

**Recomendación**: A ahora, con dos condiciones operativas:

- `FIN_CLAVES` marcada como *Sensitive* en Vercel, cargada sólo en Production y en el
  entorno de prueba (con una clave distinta), y que la cargue sólo el titular;
- una **copia offline** de la clave en custodia del titular. Sin la clave, lo cifrado no se
  recupera.

Generar una clave (en la computadora del titular, nunca en el chat ni en el repo):

```
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

Formato: `FIN_CLAVES={"v1":"<base64>"}` y `FIN_CLAVE_ACTIVA=v1`.

**Rotación**:

1. Agregar `v2` a `FIN_CLAVES`.
2. Poner `FIN_CLAVE_ACTIVA=v2`.
3. Re-cifrar (script de mantenimiento, F2).
4. Los HMAC **no** se recalculan: usan la versión fija `FIN_CLAVE_HMAC` (v1 por defecto). Sólo si se retira esa versión hay que recalcularlos.
5. Quitar `v1`.

Mientras `v1` siga en `FIN_CLAVES`, lo viejo se sigue leyendo.

## 5. Caché, service worker, RSC, logs, IA

- **Respuestas API**: `Cache-Control: private, no-store`, `Vary: Authorization`, `X-Robots-Tag: noindex`.
- **Service worker** (`public/sw.js`): `/api/` ya estaba excluido; se agregaron además las rutas de Finanzas.
- **RSC y HTML**: la pantalla es un componente cliente cargado con `ssr: false` dentro del
  dashboard. Los datos llegan sólo por `/api/finanzas/*`: nada financiero viaja en el HTML ni en
  el payload RSC, y nada queda en `localStorage` ni en `sessionStorage`.
- **PDF**: se convierte a texto en el navegador. pdf.js se baja del mismo CDN que ya usaba la
  app; el archivo no sale de la computadora para eso.
- **Logs**: las rutas registran sólo el código de error de la base (`errorBase`). Los mensajes
  de lectura no incluyen importes.
- **IA / externos**: ningún dato de Finanzas se envía a servicios de IA, notificaciones,
  WhatsApp ni monitoreo.

## 6. Pruebas

`tests/db/finanzas-privacidad.test.ts` corre sobre Postgres 16 en memoria (PGlite) con el
esquema real y perfiles ficticios:

- **P1–P13**:
  - titular sí;
  - seis perfiles no (incluidos Gerencia, Gerencia delegada y admin pleno);
  - claims sin `sub`;
  - `anon`;
  - escalamiento (alta de titular desde la app);
  - titular de baja;
  - Storage;
  - cruce con Precios y paritarias.
- Auditoría de accesos append-only, reclasificación auditada, dedup y conflicto de saldo en el
  RPC, pareo, y separación de Cobranzas.
- **Auditoría de catálogo** (debe dar 0 filas): RLS forzada, políticas con el control, sin GRANT
  peligrosos, vistas `security_invoker`, `SECURITY DEFINER` con control, bucket privado.
- El rollback no deja nada.

`tests/finanzas-modulos.test.ts` cubre lectores, dedup, clasificador, pareo, cifrado,
importación y costos, todo con datos ficticios.

## 7. Antes de usarlo con datos reales (no hecho)

1. Revisión de esta rama y autorización del titular.
2. Aplicar las dos migraciones primero en un proyecto de prueba. Allí:
   - cargar la clave de prueba;
   - dar de alta un titular de prueba;
   - repetir P1–P13 contra la API real, con sesiones reales de cada perfil.
3. Recién después, producción: aplicar, cargar la clave y dar de alta al titular por SQL.
4. Importar extractos reales sólo con autorización expresa.

## 8. Tablero del gerente (migración 20270116100000)

Sección «Tablero del gerente» dentro de Mis finanzas, desde julio de 2026: horas, facturado vs cobrado, composición, margen por cliente, esquema de gastos y caja. Agrega cuatro tablas, con las mismas garantías que el resto de `fin_*`:
- RLS forzada con `fin_puede_actual()` y la restrictiva de baja;
- sin GRANT a `anon` ni a `service_role`;
- sin DELETE directo;
- las RPC son `SECURITY DEFINER` y llaman a `fin_exigir()`.

| Tabla | Qué guarda | Qué NO guarda |
|---|---|---|
| `fin_costo_persona_mes` | Por mes y persona: sueldo de recibo, extras, horas liquidables y bloque. Se reemplaza el mes entero con `fin_costos_persona_guardar` | Nombre y CUIL. La persona va como `usuario_id`; si no tiene usuario en la app, sólo como HMAC del CUIL |
| `fin_socios` / `fin_movimiento_socio` | A qué socio corresponde cada gasto personal o retiro | Los nombres de los socios no están en el código: son datos del titular |
| `fin_ingreso_ajuste` | Ingreso devengado y no facturado por cliente y mes (alta directa; baja por `fin_ingreso_ajuste_borrar`) | — |

La planilla de sueldos se lee en el navegador. Al servidor viajan sólo importes y `usuario_id`. El CUIL viaja únicamente si la fila no trae usuario, y se usa para cruzarlo con `usuarios`: no se guarda.

Pruebas: `tests/finanzas-gerente.test.ts` (cálculo) y `tests/db/finanzas-gerente-privacidad.test.ts` (titular sí, otros perfiles y `anon` no, catálogo y rollback).

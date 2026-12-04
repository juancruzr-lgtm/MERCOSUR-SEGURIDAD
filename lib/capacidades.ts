/**
 * lib/capacidades.ts — ROLES 1 (infraestructura)
 *
 * Separa lo que hoy está fundido en `usuarios.rol`:
 *   1. PUESTO organizacional  → `usuarios.puesto_organizacional` (nullable en transición)
 *   2. CAPACIDADES            → qué puede hacer (mapa por puesto, acá)
 *   3. ALCANCE operativo      → sobre qué datos (propio / zonas_asignadas / todas)
 *
 * COMPATIBILIDAD (crítica): mientras `puesto_organizacional` sea null, gobierna
 * el `rol` viejo mediante un FALLBACK que reproduce EXACTAMENTE el comportamiento
 * actual. Como ROLES 1 no hace backfill y ningún módulo consume todavía estos
 * helpers, el comportamiento de producción NO cambia. La migración de
 * consumidores (reemplazar `rol === 'admin'` por `tieneCapacidad(...)`) empieza
 * en PRs posteriores, módulo por módulo.
 *
 * Estructura del negocio (Juan, 08/09/2026): Operación y Administración son
 * ramas FUNCIONALES distintas, no una única escalera.
 *   Operación:  vigilador → supervisor → jefe_supervisores → direccion_operativa
 *   Administración: rama aparte, con sus propias capacidades.
 *   Gerencia: capa empresarial por encima; única con acceso económico/sensible.
 */

export type PuestoOrganizacional =
  | 'vigilador'
  | 'supervisor'
  | 'jefe_supervisores'
  | 'direccion_operativa'
  | 'administracion'
  | 'gerencia'

export const PUESTOS: readonly PuestoOrganizacional[] = [
  'vigilador', 'supervisor', 'jefe_supervisores', 'direccion_operativa', 'administracion', 'gerencia',
] as const

export function esPuestoValido(v: unknown): v is PuestoOrganizacional {
  return typeof v === 'string' && (PUESTOS as readonly string[]).includes(v)
}

/**
 * Capacidades. Cada una nace de un check/módulo REAL de hoy o del roadmap
 * Liquidación ya aprobado (no se inventan capacidades sueltas).
 */
export type Capacidad =
  // Operación
  | 'ver_operacion'
  | 'gestionar_turnos'
  | 'gestionar_personal'
  | 'gestionar_objetivos'
  | 'supervisar_zona'
  | 'supervisar_todas_zonas'
  | 'revisar_planillas'
  | 'revisar_operativa'
  | 'ver_desempeno'
  | 'configurar_sistema'
  // Capacidades OPERATIVAS estrechas (JC 10/09): habilitan la administración de
  // la operación dentro del ALCANCE (supervisor: sus zonas; jefe: todas). NO
  // implican configurar_sistema, económico ni gestión de roles. La autorización
  // real la hace la base (alcance + RPC SECURITY DEFINER); acá gobiernan la UI.
  //  · gestionar_objetivos_operativos: crear objetivo (con zona en alcance) y
  //    crear/editar puestos de trabajo de objetivos del alcance.
  //  · gestionar_personal_operativo: alta/baja de VIGILADORES (no supervisores
  //    ni jerárquicos) dentro del ámbito operativo.
  | 'gestionar_objetivos_operativos'
  | 'gestionar_personal_operativo'
  // Preparación de Liquidación (padrón, Excel, 000, expedientes, consolidar,
  // generar Visual). NO es económico/banco: Administración la tiene; el acceso
  // al banco/Finanzas queda bajo capacidades económicas separadas (Gerencia).
  | 'preparar_liquidacion'
  // Gerencial / económico (sensible)
  | 'ver_dashboard_gerencial'
  | 'ver_liquidacion'
  | 'editar_liquidacion'
  | 'exportar_visual'
  | 'exportar_banco'
  | 'ver_finanzas'
  | 'gestionar_facturacion' // entra a Facturación (Administración sin la marca: sólo consulta de comprobantes)
  | 'facturacion_completa' // todas las pestañas y acciones de Facturación
  | 'configurar_economico'
  | 'gestionar_usuarios_roles'

export type AlcanceOperativo = 'propio' | 'zonas_asignadas' | 'todas'

// ── Clasificación EXPLÍCITA por rama (ROLES 4, aclaración de JC 08/09) ────────
// Regla: capacidades explícitas, SIN herencia por jerarquía. Estar arriba de
// alguien NO concede sus permisos. Administración PUEDE intervenir sobre objetos
// operativos (asimetría deliberada); Operaciones NO hereda lo administrativo;
// Dirección Operativa tiene alcance operativo global pero NO capacidades
// administrativas/económicas.

// OPERACIÓN — ver/supervisar/ejecutar la operación (rama Operaciones).
// `revisar_planillas` y `gestionar_turnos` también las tiene Administración
// (intervención administrativa sobre la operación): capacidad compartida, no herencia.
const OPERACION_SUPERVISOR: Capacidad[] = [
  'ver_operacion', 'supervisar_zona', 'revisar_planillas', 'revisar_operativa', 'ver_desempeno',
]
// ADMINISTRATIVO — gestión administrativa de objetos operativos (rama Administración).
const ADMINISTRATIVO: Capacidad[] = ['gestionar_personal', 'gestionar_objetivos']
// OPERATIVO ACOTADO — administración de la operación dentro del alcance, sin ser
// administración general. supervisor + jefe (jefe = alcance 'todas').
const OPERATIVO_ALCANCE: Capacidad[] = ['gestionar_objetivos_operativos', 'gestionar_personal_operativo']
// GERENCIAL/ECONÓMICO — sensible; SOLO gerencia (incl. gestión de usuarios/roles).
const GERENCIAL_ECONOMICO: Capacidad[] = [
  'ver_dashboard_gerencial', 'ver_liquidacion', 'editar_liquidacion',
  'exportar_visual', 'exportar_banco', 'ver_finanzas', 'gestionar_facturacion', 'facturacion_completa',
  'configurar_economico', 'gestionar_usuarios_roles',
]

// ADMIN PLENO — el conjunto COMPLETO (lo que un rol=admin veía/hacía antes de
// ROLES). Es el mismo set del fallback legacy. Se usa: (1) como fallback por rol
// cuando no hay puesto; (2) como OVERRIDE per-usuario (columna acceso_admin_pleno)
// que se SUMA a las capacidades del puesto sin cambiarlo (ver capacidadesDe).
const ADMIN_PLENO: Capacidad[] = [
  'ver_operacion', ...OPERACION_SUPERVISOR, 'gestionar_turnos', ...ADMINISTRATIVO,
  'supervisar_todas_zonas', 'configurar_sistema', 'preparar_liquidacion', ...GERENCIAL_ECONOMICO,
]

// Capacidades de LIQUIDACIÓN. El override per-usuario (acceso_admin_pleno) da
// acceso amplio PERO NO liquidaciones (JC 20/09): ver/preparar/consolidar/generar
// Excel-Visual/reimportar/exportar banco quedan SÓLO para Administración/Gerencia.
const LIQUIDACION_CAPS: Capacidad[] = [
  'preparar_liquidacion', 'ver_liquidacion', 'editar_liquidacion', 'exportar_visual', 'exportar_banco',
]
// Económico/gerencial sensible (JC 21/09): el override acceso_admin_pleno TAMPOCO
// lo concede. Sergio conserva gestión de roles, configuración y operación, pero NO
// finanzas/dashboard económico/facturación/económico. El acceso económico pleno se
// obtiene por clasificación Gerencia o por DELEGACIÓN gerencial (acceso_gerencia_delegado).
const ECONOMICO_GERENCIAL_SENSIBLE: Capacidad[] = [
  'ver_finanzas', 'ver_dashboard_gerencial', 'configurar_economico', 'gestionar_facturacion', 'facturacion_completa',
]
// Set efectivo del override acceso_admin_pleno = ADMIN_PLENO menos liquidación y
// menos económico/gerencial sensible.
const ADMIN_PLENO_OVERRIDE: Capacidad[] = ADMIN_PLENO.filter(
  c => !LIQUIDACION_CAPS.includes(c) && !ECONOMICO_GERENCIAL_SENSIBLE.includes(c),
)

/**
 * Mapa CANÓNICO puesto → capacidades (explícito, sin herencia por jerarquía).
 *  · supervisor/jefe: OPERACIÓN + programación de turnos de SU alcance (zona/todas
 *    lo acota `alcanceDe`; la capacidad dice QUÉ, el alcance dice DÓNDE).
 *  · direccion_operativa: OPERACIÓN con alcance global; dirige supervisión.
 *    NO administrativo (gestionar_personal/objetivos) ni económico.
 *  · administracion: rama administrativa; interviene sobre la operación
 *    (personal, objetivos, turnos, planillas) pero NO supervisa zonas ni tiene económico.
 *  · gerencia: transversal + económico/sensible.
 * configurar_sistema (obs/IA/técnico): provisional en dir_op+administracion+gerencia
 *   para preservar el acceso actual; pendiente de confirmar si debe angostarse.
 */
const CAPACIDADES_POR_PUESTO: Record<PuestoOrganizacional, Capacidad[]> = {
  vigilador: [], // sólo su propia operación (se resuelve por alcance 'propio')
  supervisor: [...OPERACION_SUPERVISOR, 'gestionar_turnos', ...OPERATIVO_ALCANCE],
  jefe_supervisores: [...OPERACION_SUPERVISOR, 'gestionar_turnos', 'supervisar_todas_zonas', ...OPERATIVO_ALCANCE],
  // Dir. Operativa dirige la OPERACIÓN global: turnos + objetivos en su dimensión
  // operativa + supervisión. NO gestiona personal (administrativo) ni económico.
  // Suma gestionar_objetivos_operativos para poder crear objetivos por alcance.
  direccion_operativa: [...OPERACION_SUPERVISOR, 'gestionar_turnos', 'gestionar_objetivos', 'gestionar_objetivos_operativos', 'supervisar_todas_zonas', 'configurar_sistema'],
  administracion: ['ver_operacion', 'revisar_operativa', 'revisar_planillas', 'gestionar_turnos', ...ADMINISTRATIVO, 'gestionar_objetivos_operativos', 'gestionar_personal_operativo', 'configurar_sistema', 'preparar_liquidacion', 'gestionar_facturacion'],
  gerencia: [
    'ver_operacion', ...OPERACION_SUPERVISOR, 'gestionar_turnos', ...ADMINISTRATIVO, ...OPERATIVO_ALCANCE, 'supervisar_todas_zonas',
    'configurar_sistema', 'preparar_liquidacion', ...GERENCIAL_ECONOMICO,
  ],
}

const ALCANCE_POR_PUESTO: Record<PuestoOrganizacional, AlcanceOperativo> = {
  vigilador: 'propio',
  supervisor: 'zonas_asignadas',
  jefe_supervisores: 'todas',
  direccion_operativa: 'todas',
  administracion: 'todas',
  gerencia: 'todas',
}

/**
 * FALLBACK por rol viejo (SOLO mientras puesto_organizacional sea null).
 * Reproduce el comportamiento ACTUAL: admin = todo (como hoy), supervisor = sus
 * zonas, guardia/vigilador = lo propio. NO afirma un puesto (no es "admin →
 * administracion"): sólo mantiene el acceso vigente hasta el backfill aprobado.
 */
function capacidadesLegadasPorRol(rol?: string | null): Capacidad[] {
  const r = String(rol ?? '').trim().toLowerCase()
  if (r === 'admin') {
    // Hoy un admin ve/hace todo. Se conserva idéntico durante la transición
    // (sólo aplica a cuentas sin puesto seteado, p.ej. es_prueba).
    return [...ADMIN_PLENO]
  }
  if (r === 'supervisor') return [...OPERACION_SUPERVISOR, 'gestionar_turnos']
  return [] // guardia / vigilador
}

function alcanceLegadoPorRol(rol?: string | null): AlcanceOperativo {
  const r = String(rol ?? '').trim().toLowerCase()
  if (r === 'admin') return 'todas'
  if (r === 'supervisor') return 'zonas_asignadas'
  return 'propio'
}

/** Sujeto mínimo para resolver capacidades: identidad heredada + puesto nuevo. */
export interface SujetoAcceso {
  rol?: string | null
  puesto_organizacional?: string | null
  /**
   * Acceso EXPLÍCITO a la interfaz de Administración (config por usuario), aparte
   * del puesto. Abre la VISTA admin; NO concede capacidades: cada módulo sigue
   * gateado por capability + RLS (ver `shellDeUsuario` y `esAdminPleno`).
   */
  acceso_interfaz_admin?: boolean | null
  /**
   * OVERRIDE individual de ACCESO ADMIN PLENO (columna `acceso_admin_pleno`).
   * Cuando es true, se SUMAN las capacidades de ADMIN_PLENO a las del puesto,
   * SIN cambiar el puesto ni el alcance (clasificación intacta). Es la palanca
   * per-usuario para casos como Sergio (jefe_supervisores + admin pleno). El
   * espejo en la base son las funciones `tiene_acceso_admin_pleno_actual()` y su
   * OR en los gates de acceso (personal, roles, liquidación).
   */
  acceso_admin_pleno?: boolean | null
  /**
   * DELEGACIÓN GERENCIAL temporal (Fase 2D). Booleano YA RESUELTO por vigencia
   * (activo && desde<=now && (hasta null || hasta>now) && sin revocar) al cargar
   * el perfil, desde la tabla `gerencia_delegaciones`. Cuando es true, se SUMAN
   * TODAS las capacidades de Gerencia (incluye Liquidaciones y económico) SIN
   * cambiar puesto ni clasificación. El espejo en la base es
   * `puede_acceder_gerencia_actual()` (para RLS/RPC) y `tiene_delegacion_gerencia`.
   */
  acceso_gerencia_delegado?: boolean | null
  /**
   * Facturación completa para Administración (columna `acceso_facturacion`; sólo la
   * cambia Gerencia). Sin la marca, Administración sólo consulta comprobantes. Espejo en
   * la base: `facturacion_puede_actual()` / `facturacion_ver_comprobantes_actual()`.
   */
  acceso_facturacion?: boolean | null
}

/** Puesto canónico si está seteado y es válido; null durante la transición. */
export function puestoDe(u: SujetoAcceso | null | undefined): PuestoOrganizacional | null {
  return u && esPuestoValido(u.puesto_organizacional) ? u.puesto_organizacional : null
}

/**
 * Capacidades efectivas. Con puesto seteado manda el mapa canónico; sin puesto
 * (transición) manda el fallback por rol viejo. NUNCA mezcla las dos fuentes.
 */
export function capacidadesDe(u: SujetoAcceso | null | undefined): Set<Capacidad> {
  const puesto = puestoDe(u)
  const base = puesto ? CAPACIDADES_POR_PUESTO[puesto] : capacidadesLegadasPorRol(u?.rol)
  const set = new Set(base)
  // Override per-usuario: suma el set admin pleno SIN cambiar puesto/alcance,
  // EXCLUYENDO liquidación y económico/gerencial sensible.
  if (u?.acceso_admin_pleno === true) for (const c of ADMIN_PLENO_OVERRIDE) set.add(c)
  // Delegación gerencial temporal (Fase 2D): acceso funcional COMPLETO a Gerencia
  // (incluye Liquidaciones y económico) mientras la delegación esté vigente. SUMA
  // acceso; NO cambia puesto ni clasificación (alcanceDe/puestoDe siguen igual).
  if (u?.acceso_gerencia_delegado === true) for (const c of ADMIN_PLENO) set.add(c)
  if (u?.acceso_facturacion === true && puesto === 'administracion') set.add('facturacion_completa')
  return set
}

export function tieneCapacidad(u: SujetoAcceso | null | undefined, cap: Capacidad): boolean {
  return capacidadesDe(u).has(cap)
}

/** Alcance operativo canónico (o legado por rol durante la transición). */
export function alcanceDe(u: SujetoAcceso | null | undefined): AlcanceOperativo {
  const puesto = puestoDe(u)
  return puesto ? ALCANCE_POR_PUESTO[puesto] : alcanceLegadoPorRol(u?.rol)
}

/** Helpers de lectura para los consumidores (evitan comparar strings sueltos). */
export const CAPACIDADES_POR_PUESTO_LECTURA = CAPACIDADES_POR_PUESTO
export const ALCANCE_POR_PUESTO_LECTURA = ALCANCE_POR_PUESTO

/**
 * Shell de la app por PUESTO (política de navegación). Fail-closed: puesto/rol
 * desconocido NO cae al shell admin, devuelve 'denegado'.
 *   vigilador → guardia; supervisor → supervisor (incluye a Sergio: admin de
 *   identidad, supervisor de puesto ⇒ su alcance queda zonificado en ese shell);
 *   jefe_supervisores/direccion_operativa/administracion/gerencia → admin
 *   (todos con alcance 'todas'). Con puesto null (transición, sólo es_prueba) se
 *   cae al rol viejo; un rol desconocido queda 'denegado'.
 */
export type ShellApp = 'guardia' | 'supervisor' | 'admin' | 'denegado'
export function shellDeUsuario(u: SujetoAcceso | null | undefined): ShellApp {
  if (!u) return 'denegado'
  // Acceso explícito a la interfaz admin (config por usuario). Sólo cambia el
  // SHELL; capacidades y alcance siguen siendo los del puesto (p.ej. Sergio:
  // supervisor, Rosario). La vista queda LIMITADA por `esAdminPleno`.
  if (u.acceso_interfaz_admin === true) return 'admin'
  const puesto = puestoDe(u)
  if (puesto) {
    if (puesto === 'vigilador') return 'guardia'
    if (puesto === 'supervisor') return 'supervisor'
    return 'admin'
  }
  const rol = String(u.rol ?? '').trim().toLowerCase()
  if (rol === 'guardia' || rol === 'vigilador') return 'guardia'
  if (rol === 'supervisor') return 'supervisor'
  if (rol === 'admin') return 'admin'
  return 'denegado'
}

/**
 * ADMIN PLENO: quién ve TODA la interfaz administrativa (Configuración/Sistema:
 * zonas operativas, servicios, checklists, turnos base, observación, referencias
 * IA). Se decide por la CAPACIDAD `configurar_sistema`, NO por el puesto.
 *
 * REGLA (JC, 10/09): `jefe_supervisores` es jerarquía/alcance OPERATIVO; NO
 * concede administración plena del sistema. Config/Sistema depende de la
 * capability específica. Hoy tienen `configurar_sistema`: direccion_operativa,
 * administracion, gerencia y el admin legado sin puesto (fallback por rol). NO
 * la tienen supervisor NI jefe_supervisores → no son admin pleno. Un supervisor
 * que llega al shell admin por `acceso_interfaz_admin` (Sergio) tampoco.
 *
 * Cada módulo sensible sigue además con su propio gate (Liquidación/Finanzas por
 * capacidades económicas, RLS en la base): esto sólo gobierna la VISTA de config.
 */
export function esAdminPleno(u: SujetoAcceso | null | undefined): boolean {
  return tieneCapacidad(u, 'configurar_sistema')
}

/**
 * ¿Se le ofrece administrar las rondas nativas de un objetivo (configuración,
 * alertas, historial)? Espejo de UI de `puede_administrar_rondas_objetivo`, que
 * decide por ALCANCE (zona del supervisor, o todas): sin alcance propio de la
 * operación no se ofrece. Reemplaza el viejo `rol === 'admin' || 'supervisor'`
 * de la ficha del objetivo. La base revalida objetivo por objetivo.
 */
export function puedeAdministrarRondas(u: SujetoAcceso | null | undefined): boolean {
  if (alcanceDe(u) === 'propio') return false
  return tieneCapacidad(u, 'supervisar_zona')
    || tieneCapacidad(u, 'supervisar_todas_zonas')
    || tieneCapacidad(u, 'gestionar_objetivos_operativos')
}

/**
 * Clasificación GERENCIA REAL (no acceso delegado ni admin_pleno): puesto
 * `gerencia`, o admin sin puesto (transición). SÓLO Gerencia real otorga/revoca
 * delegaciones gerenciales y hace escaladas privilegiadas (asignar gerencia,
 * acceso_admin_pleno). El espejo en la base es `es_gerencia_actual()`.
 */
export function esGerenciaReal(u: SujetoAcceso | null | undefined): boolean {
  const puesto = puestoDe(u)
  if (puesto) return puesto === 'gerencia'
  return String(u?.rol ?? '').trim().toLowerCase() === 'admin'
}

/**
 * ¿Puede ver y cargar la cuenta bancaria / CBU de los empleados? Administración y
 * Gerencia (o delegación gerencial): la carga Administración, que arma los pagos
 * (JC 04/12/2026). Misma regla que la base para leerla (usuarios_cuentas_bancarias:
 * puede_liquidar_actual o puede_acceder_gerencia_actual). El override
 * acceso_admin_pleno no la da (no incluye preparar_liquidacion).
 */
export function puedeCargarCuentaBancaria(u: SujetoAcceso | null | undefined): boolean {
  return tieneCapacidad(u, 'ver_finanzas') || tieneCapacidad(u, 'preparar_liquidacion')
}

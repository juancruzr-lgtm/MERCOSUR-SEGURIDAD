// Mis finanzas — margen de contribución, estructura fija y simulación comercial (sin datos: puro).
//
// Distinciones (decisión del titular, 09/12/2026):
//   · directo ≠ variable, indirecto ≠ fijo. El comportamiento de cada costo es una clasificación
//     COMPLEMENTARIA a los grupos A–E; se apoya en su naturaleza y se contrasta con los meses reales.
//   · Contribución de un cliente = ingresos − costo laboral directo − variables atribuibles − impuestos
//     sobre sus ventas. Lo que queda sostiene la estructura. Un cliente con contribución positiva
//     ayuda a sostener la empresa aunque su resultado después de repartir la estructura sea negativo.
//   · Perder un contrato NO hace desaparecer de inmediato los sueldos: hay preaviso, reasignación o
//     desvinculación. La estructura baja sólo por escalones (supervisores) y con tiempo.
//   · Nada de esto modifica datos reales.
import type { CalculoMes, CostoMes, MargenCliente, Rubro } from './gerente'
import { totalesGrupo } from './gerente'

const suma = <T,>(xs: T[], f: (x: T) => number) => xs.reduce((a, x) => a + f(x), 0)

// ---------------------------------------------------------------- comportamiento del costo
export type Comportamiento = 'variable' | 'semivariable' | 'fijo' | 'extraordinario' | 'sin_datos'
export interface ConceptoCosto {
  concepto: string
  importe: number
  comportamiento: Comportamiento
  /** Sube cuando se agregan horas (costo incremental de un servicio nuevo). */
  incremental: 'si' | 'por_escalones' | 'no'
  /** Se puede evitar al perder un contrato. */
  evitable: 'si' | 'con_demora' | 'por_escalones' | 'no'
  atribuible: boolean
  criterio: string
  /** Elasticidad observada (variación % del costo ÷ variación % de las horas) entre los meses reales; null sin datos suficientes. */
  elasticidad: number | null
  evidencia: string
}

/** Rubros laborales que siguen a las horas prestadas (costo directo y variable). */
const LABORAL: Rubro[] = ['sueldos_vig', 'cargas_vig', 'extras_vig']
const EVENTUAL: Rubro[] = ['eventuales_pagados', 'sin_costo']

/** Elasticidad por mínimos cuadrados en logaritmos; null si hay menos de 3 meses o las horas casi no variaron. */
export function elasticidad(puntos: { horas: number; costo: number }[]): number | null {
  const p = puntos.filter((x) => x.horas > 0 && x.costo > 0)
  if (p.length < 3) return null
  const hs = p.map((x) => x.horas)
  if ((Math.max(...hs) - Math.min(...hs)) / Math.min(...hs) < 0.05) return null
  const X = p.map((x) => Math.log(x.horas)), Y = p.map((x) => Math.log(x.costo))
  const mx = X.reduce((a, b) => a + b, 0) / X.length, my = Y.reduce((a, b) => a + b, 0) / Y.length
  const sxx = X.reduce((a, x) => a + (x - mx) ** 2, 0)
  return sxx ? X.reduce((a, x, i) => a + (x - mx) * (Y[i] - my), 0) / sxx : null
}

/**
 * Comportamiento de cada concepto del mes. El criterio se basa en la naturaleza del costo; la
 * elasticidad de los meses reales lo contrasta (sin inventar: con pocos meses o poca variación de
 * horas, «sin datos suficientes»). El costo sin grupo asignado no tiene comportamiento conocido: se
 * trata como fijo (conservador) y se rotula.
 */
export function comportamientoCostos(k: CostoMes, historia: CostoMes[]): ConceptoCosto[] {
  const r = k.rubros, t = totalesGrupo(k.grupos)
  const reales = historia.filter((x) => x.nat === 'real' && x.horas > 0 && x.grupos.length)
  const ev = (f: (x: CostoMes) => number) => {
    const e = elasticidad(reales.map((x) => ({ horas: x.horas, costo: f(x) })))
    return { e, txt: e == null ? `sin datos suficientes (${reales.length} mes(es) reales; las horas deben variar más del 5 %)` : `elasticidad ${e.toFixed(2)} en ${reales.length} meses (1 = acompaña las horas; 0 = no cambia)` }
  }
  const g = (x: CostoMes, k2: keyof ReturnType<typeof totalesGrupo>) => totalesGrupo(x.grupos)[k2]
  const sub = (x: CostoMes, re: RegExp) => suma(x.grupos.filter((y) => re.test(y.sub)), (y) => y.importe)
  const lab = ev((x) => suma(LABORAL, (q) => x.rubros[q]))
  const evt = ev((x) => suma(EVENTUAL, (q) => x.rubros[q]))
  const sup = ev((x) => x.rubros.supervision + x.rubros.gastos_supervisores)
  const adm = ev((x) => x.rubros.administracion)
  const est = ev((x) => g(x, 'indirecto') - x.rubros.supervision - x.rubros.gastos_supervisores - sub(x, /Aguinaldo|Otros haberes/))
  const fis = ev((x) => g(x, 'fiscal'))
  const aguVig = sub(k, /^Aguinaldo.*vigiladores|^Otros haberes.*vigiladores/)
  const indOtros = t.indirecto - r.supervision - r.gastos_supervisores - sub(k, /^(Aguinaldo|Otros haberes).*supervisión/)
  const admOtros = t.administrativo - r.administracion - sub(k, /^(Aguinaldo|Otros haberes).*administración/)
  return [
    { concepto: 'Sueldos, cargas y extras de vigiladores', importe: suma(LABORAL, (q) => r[q]), comportamiento: 'variable', incremental: 'si', evitable: 'con_demora', atribuible: true,
      criterio: 'acompaña las horas prestadas, pero no desaparece al perder un contrato: preaviso, reasignación o desvinculación', elasticidad: lab.e, evidencia: lab.txt },
    { concepto: 'Eventuales (pagos y estimados)', importe: suma(EVENTUAL, (q) => r[q]), comportamiento: 'variable', incremental: 'si', evitable: 'si', atribuible: true,
      criterio: 'cubre faltantes: es lo primero que se deja de usar si sobran horas', elasticidad: evt.e, evidencia: evt.txt },
    { concepto: 'Aguinaldo y otros haberes de vigiladores', importe: aguVig, comportamiento: 'variable', incremental: 'si', evitable: 'con_demora', atribuible: false,
      criterio: 'proporcional a los sueldos (carga del titular, sin controles)', elasticidad: null, evidencia: 'sigue a los sueldos' },
    { concepto: 'Vigiladores sin turnos y horas no trabajadas', importe: r.sin_turnos + r.no_trabajadas, comportamiento: 'fijo', incremental: 'no', evitable: 'no', atribuible: false,
      criterio: 'sueldo que se paga sin horas prestadas (vacaciones, licencias, jornadas cortas)', elasticidad: null, evidencia: 'no depende de las horas vendidas' },
    { concepto: 'Supervisión y gastos de supervisores', importe: r.supervision + r.gastos_supervisores + sub(k, /^(Aguinaldo|Otros haberes).*supervisión/), comportamiento: 'semivariable', incremental: 'por_escalones', evitable: 'por_escalones', atribuible: false,
      criterio: 'escalonado: cambia cuando la cantidad de horas exige (o libera) un supervisor', elasticidad: sup.e, evidencia: sup.txt },
    { concepto: 'Vehículos, combustible, seguros y comunicaciones', importe: indOtros, comportamiento: 'semivariable', incremental: 'por_escalones', evitable: 'por_escalones', atribuible: false,
      criterio: 'acompaña a la supervisión (escalones)', elasticidad: est.e, evidencia: est.txt },
    { concepto: 'Administración (sueldos y cargas)', importe: r.administracion + sub(k, /^(Aguinaldo|Otros haberes).*administración/), comportamiento: 'fijo', incremental: 'por_escalones', evitable: 'no', atribuible: false,
      criterio: 'no cambia con las horas vendidas en el rango actual', elasticidad: adm.e, evidencia: adm.txt },
    { concepto: 'Oficina, tecnología, honorarios y balance anual', importe: admOtros, comportamiento: 'fijo', incremental: 'no', evitable: 'no', atribuible: false,
      criterio: 'gastos de funcionamiento de la empresa', elasticidad: null, evidencia: 'no dependen de las horas' },
    { concepto: 'IIBB, DReI e impuestos bancarios', importe: t.fiscal, comportamiento: 'variable', incremental: 'si', evitable: 'si', atribuible: true,
      criterio: 'proporcionales a las ventas y al dinero que se mueve', elasticidad: fis.e, evidencia: fis.txt },
    { concepto: 'Gastos extraordinarios', importe: t.extraordinario, comportamiento: 'extraordinario', incremental: 'no', evitable: 'no', atribuible: false,
      criterio: 'fuera del costo habitual; no se proyectan', elasticidad: null, evidencia: 'identificados por pago sin antecedentes' },
    { concepto: 'Costo sin grupo asignado', importe: t.sin_asignar, comportamiento: 'sin_datos', incremental: 'no', evitable: 'no', atribuible: false,
      criterio: 'comportamiento desconocido hasta clasificarlo: se trata como FIJO (no se supone que baje al perder un cliente)', elasticidad: null, evidencia: 'pendiente en la bandeja' },
  ].filter((x) => Math.abs(x.importe) >= 1) as ConceptoCosto[]
}

// ---------------------------------------------------------------- contribución por cliente
export interface ContribucionCliente {
  cliente: string; nat: MargenCliente['nat']
  horas: number; ingresos: number; precioHora: number | null
  laboral: number; variables: number; impuestos: number
  contribucion: number; contribucionHora: number | null; contribucionPct: number | null
  estructura: number; resultado: number
  /** pierde: no cubre ni su costo variable · sostiene: contribuye aunque el resultado repartido sea negativo · gana: positivo después de la estructura. */
  tipo: 'pierde' | 'sostiene' | 'gana' | 'sin_precio'
  modalidad: MargenCliente['modalidad']; abonoVigente: number | null; estimadoCon: MargenCliente['estimadoCon']
}

export function contribucionCliente(x: MargenCliente): ContribucionCliente {
  const r = x.rubros
  const laboral = r.sueldos_vig + r.cargas_vig + r.extras_vig
  const variables = r.eventuales_pagados + r.sin_costo
  const impuestos = r.iibb + r.drei
  const contribucion = x.ingresos - laboral - variables - impuestos
  const estructura = x.costo - laboral - variables - impuestos
  const resultado = x.ingresos - x.costo
  return {
    cliente: x.cliente, nat: x.nat, horas: x.horas, ingresos: x.ingresos, precioHora: x.horas && x.ingresos ? x.ingresos / x.horas : null,
    laboral, variables, impuestos, contribucion, contribucionHora: x.horas ? contribucion / x.horas : null,
    contribucionPct: x.ingresos ? contribucion / x.ingresos : null, estructura, resultado,
    tipo: !x.ingresos && x.horas ? 'sin_precio' : contribucion < 0 ? 'pierde' : resultado < 0 ? 'sostiene' : 'gana',
    modalidad: x.modalidad ?? null, abonoVigente: x.abonoVigente ?? null, estimadoCon: x.estimadoCon ?? null,
  }
}

/** Estructura fija del mes: todo el costo que no es variable atribuible a clientes (sin extraordinarios). */
export function estructuraFija(c: CalculoMes) {
  const cs = c.clientes.map(contribucionCliente)
  const variable = suma(cs, (x) => x.laboral + x.variables + x.impuestos)
  const extraordinario = totalesGrupo(c.costo.grupos).extraordinario
  const fijo = c.costo.costo - variable - extraordinario
  return { fijo, variable, extraordinario, contribucion: suma(cs, (x) => x.contribucion), clientes: cs }
}

/** Clientes ordenados por contribución con la cobertura acumulada de la estructura fija. */
export function coberturaEstructura(c: CalculoMes) {
  const { fijo, clientes } = estructuraFija(c)
  const orden = [...clientes].sort((a, b) => b.contribucion - a.contribucion)
  let acum = 0
  const filas = orden.map((x, i) => { acum += x.contribucion; return { ...x, orden: i + 1, acumulada: acum, cubierto: fijo > 0 ? acum / fijo : null } })
  const necesarios = filas.find((x) => x.acumulada >= fijo)?.orden ?? null
  const total = suma(clientes, (x) => Math.max(0, x.contribucion))
  const share = (n: number) => (total ? suma(orden.slice(0, n), (x) => Math.max(0, x.contribucion)) / total : null)
  return {
    fijo, filas, necesarios, excedente: acum - fijo,
    dependencia: { principal: orden[0]?.cliente ?? null, top1: share(1), top3: share(3), top5: share(5), sinPrincipalCubre: orden.length > 1 ? acum - Math.max(0, orden[0].contribucion) >= fijo : false },
  }
}

/** Punto de equilibrio con la composición real de clientes (contribución ponderada por sus horas). */
export function equilibrioEmpresa(c: CalculoMes) {
  const { fijo, clientes, extraordinario } = estructuraFija(c)
  const horas = suma(clientes, (x) => x.horas), ingresos = suma(clientes, (x) => x.ingresos), contribucion = suma(clientes, (x) => x.contribucion)
  const mcHora = horas ? contribucion / horas : 0, mcPct = ingresos ? contribucion / ingresos : 0
  const horasEq = mcHora > 0 ? fijo / mcHora : null
  const nSup = c.costo.dotacion.supervisores, horasPorSup = nSup ? c.costo.horas / nSup : null
  const costoSup = nSup ? (c.costo.rubros.supervision + c.costo.rubros.gastos_supervisores) / nSup : 0
  return {
    escalon: { supervisores: nSup, horasPorSupervisor: horasPorSup, costoSupervisor: costoSup, administrativos: c.costo.dotacion.administrativos },
    fijo, extraordinario, horas, ingresos, contribucion, mcHora, mcPct,
    horasEq, facturacionEq: mcPct > 0 ? fijo / mcPct : null,
    diferenciaHoras: horasEq == null ? null : horas - horasEq,
    margenSeguridad: horasEq == null || !horas ? null : (horas - horasEq) / horas,
    /** Costo fijo por hora para distintos niveles de horas vendidas (60 % a 140 % del mes). */
    curva: [0.6, 0.7, 0.8, 0.9, 1, 1.1, 1.2, 1.3, 1.4].map((f) => ({ f, horas: horas * f, fijoHora: horas ? fijo / (horas * f) : null, totalHora: horas ? (fijo + (horas * f) * (horas ? (c.costo.costo - fijo - extraordinario) / horas : 0)) / (horas * f) : null })),
  }
}

// ---------------------------------------------------------------- pérdida de clientes
export interface OpcionesPerdida {
  /** Horas que pueden absorber los vigiladores reasignados (por defecto: horas cubiertas hoy por eventuales). */
  horasReasignables?: number
  /** Si los vigiladores dedicados que no se reasignan se desvinculan (si no, siguen cobrando sin horas). */
  desvincular?: boolean
  /** Días de cobro de cada cliente (para el impacto en caja). */
  plazos?: Record<string, number>
  /** Fecha de ingreso por usuario_id (antigüedad para la indemnización). */
  antiguedad?: Record<string, string>
  hoy?: string
}
export interface Horizonte { dias: 0 | 30 | 90 | 180; ingresos: number; costoEvitado: number; costoQuePermanece: number; resultado: number; margen: number | null; costoHora: number | null; fijoHora: number | null; caja: number; nota: string }

/** Indemnización estimada (art. 245 + preaviso + integración, LCT) con la remuneración bruta estimada. */
export function costoDesvinculacion(costoMensual: number, tasaCargas: number, ingreso: string | undefined, hoy: string) {
  const bruto = costoMensual / (1 + tasaCargas) / 0.83 // el costo de la planilla es neto + cargas: bruto ≈ neto / 0,83
  const anios = ingreso ? Math.max(0, (Date.parse(hoy) - Date.parse(ingreso)) / (365.25 * 864e5)) : null
  const periodos = anios == null ? 1 : Math.max(1, Math.floor(anios) + (anios % 1 > 0.25 ? 1 : 0))
  const preaviso = anios != null && anios >= 5 ? 2 : 1
  return { bruto, anios, total: bruto * (periodos + preaviso + 0.5), conAntiguedad: anios != null }
}

/**
 * Pérdida de uno o varios clientes, a 0, 30, 90 y 180 días. Inmediato: desaparecen ingresos e
 * impuestos; el personal sigue (preaviso). A 30 días: los reasignables reemplazan eventuales; los
 * dedicados que no se reasignan se desvinculan (costo único) o siguen sin horas. A 90 días: los
 * supervisores que sobran por escalón. A 180: igual (la administración no baja). Caja: los ingresos
 * se dejan de cobrar al vencer el plazo de cobro de cada cliente.
 */
export function simularPerdida(c: CalculoMes, perdidos: string[], o: OpcionesPerdida = {}) {
  const k = c.costo, set = new Set(perdidos), hoy = o.hoy ?? new Date().toISOString().slice(0, 10)
  const cs = c.clientes.filter((x) => set.has(x.cliente)).map(contribucionCliente)
  const ingresos = suma(cs, (x) => x.ingresos), horas = suma(cs, (x) => x.horas), impuestos = suma(cs, (x) => x.impuestos)
  const laboralCli = suma(cs, (x) => x.laboral), variablesCli = suma(cs, (x) => x.variables)
  // Personas: parte de sus horas en los clientes perdidos.
  const personas = k.personasVig.map((p) => {
    const h = suma(p.clientes.filter((x) => set.has(x.cliente)), (x) => x.horas)
    return { ...p, hPerdidas: h, parte: p.horas ? h / p.horas : 0 }
  }).filter((p) => p.hPerdidas > 0)
  const dedicados = personas.filter((p) => p.parte >= 0.5).sort((a, b) => b.hPerdidas - a.hPerdidas)
  const costoEvH = k.horasSinCosto ? (k.rubros.sin_costo + k.rubros.eventuales_pagados) / k.horasSinCosto : 0
  let capacidad = Math.max(0, o.horasReasignables ?? k.horasSinCosto)
  const reasignados: typeof dedicados = [], separados: typeof dedicados = []
  for (const p of dedicados) { if (capacidad >= p.horas * 0.8) { reasignados.push(p); capacidad -= p.horas } else separados.push(p) }
  const hReasig = suma(reasignados, (p) => p.horas)
  const ahorroEventuales = Math.min(k.rubros.sin_costo + k.rubros.eventuales_pagados, hReasig * costoEvH)
  const desv = separados.map((p) => costoDesvinculacion(p.costo, k.tasaCargas, o.antiguedad?.[p.usuario_id], hoy))
  const desvincular = o.desvincular ?? true
  const costoDesv = desvincular ? suma(desv, (d) => d.total) : 0
  const sueldoSeparados = suma(separados, (p) => p.costo)
  // Escalón de supervisión: horas por supervisor hoy.
  const nSup = k.dotacion.supervisores, horasPorSup = nSup ? k.horas / nSup : null
  const supSobran = horasPorSup ? Math.floor(horas / horasPorSup) : 0
  const costoSup = nSup ? (k.rubros.supervision + k.rubros.gastos_supervisores) / nSup : 0
  const ahorroSup = Math.min(nSup, supSobran) * costoSup
  // Los eventuales de los clientes perdidos dejan de usarse de inmediato.
  const base = { ingresos: k.ingresos, costo: k.costo, horas: k.horas }
  const horasNuevas = base.horas - horas
  const ef = estructuraFija(c)
  const mk = (dias: Horizonte['dias'], evitado: number, unico: number, nota: string): Horizonte => {
    const ing = base.ingresos - ingresos, costo = base.costo - evitado
    const cajaMeses = dias / 30
    const lagIngresos = suma(cs, (x) => x.ingresos * Math.max(0, cajaMeses - (o.plazos?.[x.cliente] ?? 30) / 30))
    const ahorroAcum = dias === 0 ? 0 : (impuestos + variablesCli) * cajaMeses + (dias >= 30 ? (ahorroEventuales + (desvincular ? sueldoSeparados : 0)) * (cajaMeses - 1) : 0) + (dias >= 90 ? ahorroSup * (cajaMeses - 3) : 0)
    return {
      dias, ingresos: ing, costoEvitado: evitado, costoQuePermanece: costo, resultado: ing - costo - unico, margen: ing ? (ing - costo - unico) / ing : null,
      costoHora: horasNuevas > 0 ? costo / horasNuevas : null, fijoHora: horasNuevas > 0 ? (ef.fijo - (dias >= 90 ? ahorroSup : 0)) / horasNuevas : null,
      caja: -lagIngresos + ahorroAcum - (dias >= 30 ? costoDesv : 0), nota,
    }
  }
  // Equilibrio con la mezcla que queda (contribución por hora de los clientes que siguen).
  const restantes = c.clientes.filter((x) => !set.has(x.cliente)).map(contribucionCliente)
  const hRest = suma(restantes, (x) => x.horas), mcRest = hRest ? suma(restantes, (x) => x.contribucion) / hRest : 0
  const eqTras = (fijo: number) => (mcRest > 0 ? fijo / mcRest : null)
  const ev0 = impuestos + variablesCli
  const ev30 = ev0 + ahorroEventuales + (desvincular ? sueldoSeparados : 0)
  const ev90 = ev30 + ahorroSup
  return {
    clientes: cs, ingresos, horas, impuestos, laboral: laboralCli, variables: variablesCli,
    personas: personas.length, dedicados: dedicados.length, reasignados: reasignados.length, separados: separados.length,
    horasReasignadas: hReasig, ahorroEventuales, costoDesvinculacion: costoDesv, sinAntiguedad: desv.filter((d) => !d.conAntiguedad).length,
    equilibrioAntes: equilibrioEmpresa(c).horasEq, equilibrioDespues: eqTras(ef.fijo - ahorroSup), horasQueQuedan: hRest, mcHoraQueQueda: mcRest,
    capacidadEventuales: k.horasSinCosto,
    parciales: personas.length - dedicados.length, supervisoresQueSobran: Math.min(nSup, supSobran), ahorroSupervision: ahorroSup,
    horizontes: [
      mk(0, ev0, 0, 'Inmediato: se dejan de facturar las horas; el personal sigue cobrando (preaviso). Bajan los impuestos sobre esas ventas y los eventuales de esos clientes.'),
      mk(30, ev30, costoDesv, `A 30 días: ${reasignados.length} vigilador(es) reasignados reemplazan eventuales; ${separados.length} ${desvincular ? 'desvinculados (costo único en el mes)' : 'siguen cobrando sin horas'}; ${personas.length - dedicados.length} con parte de sus horas en el cliente siguen en otros objetivos.`),
      mk(90, ev90, 0, `A 90 días: ${Math.min(nSup, supSobran)} supervisor(es) que sobran por escalón (${horasPorSup ? Math.round(horasPorSup) : '—'} h por supervisor hoy).`),
      mk(180, ev90, 0, 'A 180 días: la administración y el resto de la estructura no bajan.'),
    ] as Horizonte[],
  }
}

// ---------------------------------------------------------------- nuevos contratos
export interface NuevoContrato {
  horas: number; precioHora: number; costoLaboralHora: number
  /** Recursos adicionales mensuales que pide el servicio (vehículo, equipamiento, comunicaciones…). */
  recursosMes: number
  /** Costo único de puesta en marcha (uniformes, equipos). Se muestra aparte del resultado mensual. */
  inicial: number
  /** Si se suman supervisores por escalón automáticamente (según horas por supervisor actuales). */
  escalones: boolean
  margenObjetivo: number
}

export function simularNuevo(c: CalculoMes, n: NuevoContrato) {
  const k = c.costo, ef = estructuraFija(c)
  const tasa = k.ingresos ? (k.rubros.iibb + k.rubros.drei) / k.ingresos : 0.05
  const nSup = k.dotacion.supervisores, horasPorSup = nSup ? k.horas / nSup : null
  const costoSup = nSup ? (k.rubros.supervision + k.rubros.gastos_supervisores) / nSup : 0
  const supNuevos = n.escalones && horasPorSup ? Math.max(0, Math.ceil((k.horas + n.horas) / horasPorSup) - Math.ceil(k.horas / horasPorSup)) : 0
  const horasVig = k.dotacion.vigiladores ? (k.horas - k.horasSinCosto) / k.dotacion.vigiladores : null
  const vigNecesarios = horasVig ? Math.ceil(n.horas / horasVig) : null
  const ingresos = n.horas * n.precioHora, impuestos = ingresos * tasa, laboral = n.horas * n.costoLaboralHora
  const contribucion = ingresos - impuestos - laboral
  const escalon = supNuevos * costoSup
  const incremental = contribucion - n.recursosMes - escalon
  const horasTot = k.horas + n.horas
  const costoTot = k.costo + impuestos + laboral + n.recursosMes + escalon
  const precioMinimo = n.horas ? (n.costoLaboralHora + (n.recursosMes + escalon) / n.horas) / (1 - tasa) : null
  // Integral: su costo laboral, sus recursos y escalones, y su parte (por horas) de la estructura existente.
  const propioHora = n.horas ? n.costoLaboralHora + (n.recursosMes + escalon) / n.horas : n.costoLaboralHora
  const parteEstructura = horasTot ? ef.fijo / horasTot : 0
  const integral = (propioHora + parteEstructura) / (1 - tasa)
  return {
    ingresos, impuestos, laboral, contribucion, contribucionHora: n.horas ? contribucion / n.horas : null,
    supervisoresNuevos: supNuevos, costoEscalon: escalon, vigiladoresNecesarios: vigNecesarios, horasPorVigilador: horasVig, horasPorSupervisor: horasPorSup,
    resultadoIncremental: incremental, inicial: n.inicial, recuperoMeses: incremental > 0 && n.inicial ? n.inicial / incremental : null,
    costoHoraAntes: k.horas ? k.costo / k.horas : null, costoHoraDespues: horasTot ? costoTot / horasTot : null,
    margenAntes: k.ingresos ? (k.ingresos - k.costo) / k.ingresos : null, margenDespues: k.ingresos + ingresos ? (k.ingresos + ingresos - costoTot) / (k.ingresos + ingresos) : null,
    precioMinimo, precioIntegral: integral,
    precioObjetivo: 1 - tasa - n.margenObjetivo > 0 ? (propioHora + parteEstructura) / (1 - tasa - n.margenObjetivo) : null,
    tasaImpuestos: tasa,
    equilibrioDespues: (() => { const e0 = equilibrioEmpresa(c); const mc = (e0.contribucion + contribucion) / (e0.horas + n.horas); return mc > 0 ? (e0.fijo + n.recursosMes + escalon) / mc : null })(),
  }
}

/** Fijo vs variable por mes (historia). */
export function historiaFijoVariable(cs: CalculoMes[]) {
  return cs.filter((c) => c.costo.grupos.length).map((c) => { const e = estructuraFija(c); return { mes: c.costo.mes, horas: c.costo.horas, fijo: e.fijo, variable: e.variable, extraordinario: e.extraordinario } })
}

/**
 * Mis finanzas — modelo económico único.
 *
 * Toda pantalla de resultado (Resumen, Resultado, Clientes, Gastos, Composición, Contribución,
 * Simulador, equilibrio) toma sus cifras de acá, que a su vez sale del cálculo del tablero del gerente
 * (`armarGerente`). No hay otra fórmula para el mismo indicador. Los meses sin costos por persona
 * (anteriores al modelo) quedan como «histórico» con su fuente, sin mezclarse.
 *
 * Confirmado / estimado / pendiente: los ingresos estimados son los meses o clientes sin comprobante
 * (abono o tarifa vigente, remito, precio anterior); los costos estimados o provisionados son los
 * rubros no reales (eventuales sin pago, cargas provisionadas, aguinaldo provisionado, anuales
 * normalizados); los pendientes son los consumos de tarjeta sin clasificar (cuentan como costo hasta
 * clasificarlos: el resultado no se infla). El costo sin grupo económico es costo confirmado de la
 * empresa al que sólo le falta el grupo.
 */
import { GRUPOS, type GrupoEconomico } from './estructura-economica'
import { totalesGrupo, type CalculoMes } from './gerente'
import { equilibrioEmpresa, estructuraFija, contribucionCliente } from './contribucion'
import type { ClienteMes, MesResultado, Naturaleza, Valor } from './tablero'

export interface ModeloMes {
  mes: string
  /** real: costos por persona del mes; estimado: costo medio de otro mes (sin liquidación importada). */
  nat: 'real' | 'estimado'
  horas: number
  ingresos: number; ingresosConfirmados: number; ingresosEstimados: number
  grupos: Record<GrupoEconomico, number>
  costo: number; costoConfirmado: number; costoEstimado: number; costoPendiente: number
  /** Costo sin grupo económico (A–E), sin contar la tarjeta: pendiente, no confirmado. */
  sinGrupo: number
  /** De lo pendiente, lo que podría no ser costo de la empresa (tarjeta sin clasificar, tarjeta sin resumen, efectivo sin destino, sin clasificar). */
  dudoso: number
  /** Costos que todavía faltan incorporar (hoy no están en el costo). */
  faltantes: { aguinaldo: number; embargos: number; total: number }
  /** Parte conciliada: confirmado ÷ total. */
  conciliado: { ingresos: number | null; costos: number | null }
  /** Ingresos estimados sin abono, tarifa ni remito vigente (precio del último mes facturado). */
  ingresosSinTarifa: number
  /** Consumos de tarjeta sin clasificar incluidos en el costo (podrían ser personales). */
  tarjetaSinClasificar: number
  resultado: number
  /**
   * Tres resultados, sin mezclar respaldos:
   * - documentado: ingresos con comprobante − costos con documento (planilla, extractos, tarjetas, efectivo; incluye lo
   *   pagado sin grupo asignado, que es dinero que salió);
   * - provisional (= resultado): + servicio prestado sin facturar a la tarifa vigente − obligaciones devengadas
   *   respaldadas (cargas con tasa hasta el F.931, aguinaldo devengado, impuestos sobre lo facturado, anuales 1/12);
   * - proyectado: − estimaciones sin respaldo (horas sin liquidación al costo medio, promedios del análisis anterior).
   */
  resultados: { documentado: number; provisional: number; proyectado: number }
  /** Obligaciones devengadas respaldadas incluidas en el provisional (no documentadas todavía). */
  costoProvisionado: number
  /** Lo que falta determinar y su posible incidencia (no está en el costo). */
  sinDeterminar: { concepto: string; horas?: number; incidencia: number; fuente: string }[]
  /** Rango con fundamento: si los pendientes no fueran costo de la empresa (máximo) o si los ingresos estimados no se facturaran (mínimo). */
  rango: { min: number; max: number }
  habitual: number
  fijo: number; variable: number; contribucion: number
  equilibrioHoras: number | null; equilibrioFacturacion: number | null; margenSeguridad: number | null
  porHora: {
    operativo: number | null; administrativo: number | null; fiscal: number | null; extraordinario: number | null
    total: number | null; habitual: number | null; incremental: number | null; equilibrio: number | null; precio: number | null; margen: number | null
  }
  clientes: { cliente: string; contribucion: number; resultado: number; ingresos: number; horas: number }[]
}

const suma = <T,>(xs: T[], f: (x: T) => number) => xs.reduce((a, x) => a + f(x), 0)
const ph = (v: number, h: number) => (h ? v / h : null)

/** `aguinaldoReferencia`: provisión del último mes anterior con aguinaldo cargado (para detectar el que falta). */
export function modeloDelMes(c: CalculoMes, aguinaldoReferencia = 0, embargosReferencia = 0): ModeloMes {
  const k = c.costo, g = totalesGrupo(k.grupos), h = k.horas
  const ingresosEstimados = suma(c.clientes, (x) => x.aFacturar)
  const nat = (n: string) => suma(k.grupos.filter((x) => x.nat === n), (x) => x.importe)
  // Pendiente = todo el costo sin grupo económico, incluidos los consumos de tarjeta sin clasificar:
  // cuenta en el costo (el resultado no se infla) pero no es confirmado.
  // Estimado = estimaciones y provisiones (eventuales sin pago, IIBB, anuales normalizados) + cargas con tasa.
  const costoPendiente = k.nat === 'real' ? g.sin_asignar : 0
  // Los consumos de tarjeta y movimientos en la bandeja quedan como «Sin clasificar».
  const DUDOSO = /^(Sin clasificar|Consumos de tarjeta sin clasificar|Extracciones de efectivo|Tarjeta sin resumen)/
  const dudoso = k.nat === 'real' ? suma(k.grupos.filter((x) => x.grupo === 'sin_asignar' && DUDOSO.test(x.sub)), (x) => x.importe) : 0
  const aguinaldoFalta = k.nat === 'real' && !k.rubros.aguinaldo ? aguinaldoReferencia : 0
  // Embargos de los sueldos del mes todavía no depositados (se pagan a mediados del mes siguiente).
  const embargosFalta = k.nat === 'real' && !k.embargos ? embargosReferencia : 0
  // Provisionado: obligaciones devengadas con respaldo (cargas con tasa, aguinaldo devengado, IIBB/DReI, anuales).
  const costoProvisionado = k.nat === 'real' ? k.cargasProvisionadas + suma(k.grupos.filter((x) => x.nat === 'provisionado' && x.sub !== 'Cargas sociales de vigiladores'), (x) => x.importe) : 0
  // Estimado sin respaldo que esté dentro del costo (sólo si se pidió valuar horas sin liquidación).
  const costoHipotetico = k.nat === 'real' ? nat('estimado') : k.costo
  const costoEstimado = k.nat === 'real' ? costoHipotetico + costoProvisionado : k.costo
  const ingresosSinTarifa = suma(c.clientes.filter((x) => x.estimadoCon === 'precio_anterior'), (x) => x.aFacturar)
  const costoConfirmado = k.costo - costoPendiente - costoEstimado
  const ef = estructuraFija(c), eq = equilibrioEmpresa(c)
  const resultado = k.ingresos - k.costo
  const sd = k.sinDocumentar ?? { horas: 0, estimado: 0, personas: 0 }
  const excl = k.excluidos ?? []
  const sinDeterminar: ModeloMes['sinDeterminar'] = [
    ...(sd.horas ? [{ concepto: `Horas de ${sd.personas} persona(s) sin liquidación ni pago identificado (bajas o eventuales)`, horas: sd.horas, incidencia: sd.estimado, fuente: 'turnos del mes; costo medio sólo como referencia' }] : []),
    ...excl.map((x) => ({ concepto: x.concepto, incidencia: x.importe, fuente: x.fuente })),
    ...(aguinaldoFalta ? [{ concepto: 'Aguinaldo del mes sin cargar', incidencia: aguinaldoFalta, fuente: 'provisión del último mes con aguinaldo' }] : []),
    ...(embargosFalta ? [{ concepto: 'Embargos de los sueldos del mes sin depositar', incidencia: embargosFalta, fuente: 'último mes con embargos' }] : []),
  ]
  const documentado = k.nat === 'real' ? (k.ingresos - ingresosEstimados) - (k.costo - costoProvisionado - costoHipotetico) : 0
  const provisional = k.nat === 'real' ? k.ingresos - (k.costo - costoHipotetico) : resultado
  const proyectado = k.nat === 'real' ? provisional - costoHipotetico - (costoHipotetico ? 0 : sd.estimado) - suma(excl, (x) => x.importe) : resultado
  const habitual = k.costo - g.extraordinario
  const variableHora = ph(ef.variable, h)
  const tasaFiscal = k.ingresos ? (k.rubros.iibb + k.rubros.drei) / k.ingresos : 0
  return {
    mes: k.mes, nat: k.nat === 'real' ? 'real' : 'estimado', horas: h,
    ingresos: k.ingresos, ingresosConfirmados: k.ingresos - ingresosEstimados, ingresosEstimados,
    grupos: g, costo: k.costo, costoConfirmado, costoEstimado, costoPendiente, tarjetaSinClasificar: k.tarjetaBandeja,
    sinGrupo: g.sin_asignar - (k.nat === 'real' ? k.tarjetaBandeja : 0), ingresosSinTarifa, dudoso: Math.max(0, dudoso),
    faltantes: { aguinaldo: aguinaldoFalta, embargos: embargosFalta, total: aguinaldoFalta + embargosFalta },
    conciliado: { ingresos: k.ingresos ? (k.ingresos - ingresosEstimados) / k.ingresos : null, costos: k.costo ? costoConfirmado / k.costo : null },
    // Rango en los dos sentidos. Desfavorable: falta incorporar costos (aguinaldo sin cargar) y no se
    // cobran los ingresos estimados sin tarifa documentada. Favorable: lo dudoso resulta no ser costo de la empresa.
    resultado, resultados: { documentado, provisional, proyectado }, costoProvisionado, sinDeterminar, rango: { min: resultado - ingresosSinTarifa - aguinaldoFalta - embargosFalta, max: resultado + Math.max(0, dudoso) },
    habitual, fijo: ef.fijo, variable: ef.variable, contribucion: ef.contribucion,
    equilibrioHoras: eq.horasEq, equilibrioFacturacion: eq.facturacionEq, margenSeguridad: eq.margenSeguridad,
    porHora: {
      operativo: ph(g.directo + g.indirecto, h), administrativo: ph(g.administrativo, h), fiscal: ph(g.fiscal, h), extraordinario: ph(g.extraordinario, h),
      total: ph(k.costo, h), habitual: ph(habitual, h), incremental: variableHora,
      equilibrio: h && tasaFiscal < 1 ? (habitual - (k.rubros.iibb + k.rubros.drei)) / h / (1 - tasaFiscal) : null,
      precio: ph(k.ingresos, h), margen: ph(resultado, h),
    },
    clientes: c.clientes.map(contribucionCliente).map((x) => ({ cliente: x.cliente, contribucion: x.contribucion, resultado: x.resultado, ingresos: x.ingresos, horas: x.horas })),
  }
}

/** Grupos con costo (A–E y sin asignar) en el orden aprobado. */
export const GRUPOS_COSTO = GRUPOS.filter((x) => x.costo)

const V = (v: number, nat: Naturaleza, fuente: string): Valor => ({ v, nat, fuente })

/**
 * Tablero unificado: los meses que calcula el modelo reemplazan su fila de resultado (ingresos, costo,
 * resultado, horas, precio y costo por hora) y la de clientes (margen propio, no estimado con el
 * promedio). Los componentes heredados (sueldos, cargas…) quedan sólo como referencia histórica.
 */
export function unificarResultado<T extends { resultado: MesResultado[]; clientes: ClienteMes[] }>(t: T, calculos: CalculoMes[]): T & { modelo: Record<string, ModeloMes> } {
  const modelo: Record<string, ModeloMes> = {}
  for (const c of calculos) {
    const ref = calculos.filter((x) => x.costo.mes < c.costo.mes && x.costo.nat === 'real' && x.costo.rubros.aguinaldo > 0).pop()
    const refEmb = calculos.filter((x) => x.costo.mes < c.costo.mes && x.costo.nat === 'real' && (x.costo.embargos ?? 0) > 0).pop()
    modelo[c.costo.mes] = modeloDelMes(c, ref?.costo.rubros.aguinaldo ?? 0, refEmb?.costo.embargos ?? 0)
  }
  const resultado = t.resultado.map((r): MesResultado => {
    const m = modelo[r.mes]
    if (!m) return r
    const natIng: Naturaleza = m.ingresosEstimados ? 'estimado' : 'real'
    return {
      ...r,
      ingresos: V(m.ingresos, natIng, m.ingresosEstimados ? `comprobantes del período + ${Math.round(m.ingresosEstimados / 100).toLocaleString('es-AR')} $ estimados sin comprobante` : 'comprobantes y remitos del período de servicio'),
      horas: V(m.horas * 100, 'real', 'horas de turnos del mes'),
      costo: m.costo, resultado: m.resultado, margen: m.ingresos ? m.resultado / m.ingresos : null,
      precioHora: m.porHora.precio, costoHora: m.porHora.total, completo: true, modelo: m,
    }
  })
  const enModelo = new Set(Object.keys(modelo))
  const clientes: ClienteMes[] = [
    ...t.clientes.filter((x) => !enModelo.has(x.mes)),
    ...calculos.flatMap((c) => c.clientes.map((x) => ({
      mes: c.costo.mes, cliente: x.cliente, ingresos: x.ingresos, horas: x.horas, precioHora: x.precioHora,
      margenEstimado: x.margenPct, bajoEquilibrio: x.ingresos ? x.margen < 0 : null,
    }))),
  ]
  return { ...t, resultado, clientes, modelo }
}

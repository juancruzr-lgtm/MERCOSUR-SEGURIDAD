// Tablero del gerente: cálculo puro con datos FICTICIOS (clientes A/B, personas p1…).
import { describe, expect, it } from 'vitest'
import {
  RUBROS, SIN_ASIGNAR, armarGerente, calcularMes, deudaPorCliente, estimarMes, horasTurno, hoyArgentina, leerHojaCostos, personalesPorSocio, tramoDe,
  type EntradaGerente,
 detalleEventual, leerDetalleEventual, conciliarLaborales, resumenLaborales, abonosVigentes, clienteDeObjetivoSinContrato } from '@/lib/finanzas/gerente'
import type { MesResultado, Valor } from '@/lib/finanzas/tablero'
import { equilibrioDelMes, totalesGrupo } from '@/lib/finanzas/gerente'
import { grupoDe } from '@/lib/finanzas/estructura-economica'

const OCT = '2026-10-01', SEP = '2026-09-01'
const V = (v: number | null, nat: Valor['nat'] = 'real'): Valor => ({ v, nat, fuente: 'prueba' })
const resultado = (mes: string, o: Partial<Record<'cargas' | 'estructura' | 'aguinaldo' | 'otros' | 'drei' | 'iibb' | 'ingresos', Valor>> = {}): MesResultado => ({
  mes, ingresos: o.ingresos ?? V(1_000_000), sueldos: V(0), extras: V(0), cargas: o.cargas ?? V(null, 'falta'), aguinaldo: o.aguinaldo ?? V(0), otros: o.otros ?? V(0),
  estructura: o.estructura ?? V(0), drei: o.drei ?? V(0), iibb: o.iibb ?? V(45_000, 'estimado'), horas: V(null, 'falta'),
  costo: null, resultado: null, margen: null, precioHora: null, costoHora: null, completo: false, resultadoHistorico: null, resultadoHistoricoNat: null, resultadoHistoricoFuente: null,
})
const base = (o: Partial<EntradaGerente> = {}): EntradaGerente => ({
  meses: [OCT], mesEnCurso: '2026-12-01', hoy: '2026-12-09',
  turnos: [
    { mes: OCT, cliente: 'A', usuario_id: 'p1', horas: 75 }, { mes: OCT, cliente: 'B', usuario_id: 'p1', horas: 25 },
    { mes: OCT, cliente: 'B', usuario_id: 'p2', horas: 100 },
  ],
  horasFacturadas: [], ingresos: [{ mes: OCT, cliente: 'A', ingresos: 600_000 }, { mes: OCT, cliente: 'B', ingresos: 400_000 }], ajustes: [],
  costos: [
    { mes: OCT, usuario_id: 'p1', bloque: 'vigilador', sueldo_c: 100_000, extras_c: 20_000 },
    { mes: OCT, usuario_id: 'p2', bloque: 'vigilador', sueldo_c: 100_000, extras_c: 0 },
    { mes: OCT, usuario_id: 's1', bloque: 'supervisor', sueldo_c: 40_000, extras_c: 0 },
  ],
  resultado: [resultado(OCT, { cargas: V(50_000), estructura: V(30_000) })], flujo: [], gastosSupervisores: [{ mes: OCT, total_c: 10_000 }],
  saldos: [], plazos: {}, cobros: [], facturas: [], personales: [], ...o,
})

describe('utilidades', () => {
  it('horas de turno: cruza medianoche y 24 h', () => {
    expect(horasTurno('08:00:00', '16:00:00')).toBe(8)
    expect(horasTurno('20:00:00', '08:00:00')).toBe(12)
    expect(horasTurno('07:00:00', '07:00:00')).toBe(24)
    expect(horasTurno(null, '08:00')).toBe(0)
  })
  it('hoy en Argentina (UTC−3)', () => {
    expect(hoyArgentina(new Date('2026-12-10T02:00:00Z'))).toBe('2026-12-09')
  })
  it('tramos de antigüedad', () => {
    expect([0, 1, 30, 31, 61, 91].map(tramoDe)).toEqual(['a vencer', '1–30 días', '1–30 días', '31–60 días', '61–90 días', 'más de 90 días'])
  })
})

describe('lectura de la planilla de liquidación', () => {
  const U1 = '11111111-1111-4111-8111-111111111111'
  const hoja = [
    ['Básico', 1], [], ['', '', '', '', '', '', '', '', '', '', ''],
    ['LEGAJO VISUAL', 'CUIL', 'NOMBRE', 'HORAS LIQUIDABLES', 'usuario_id', 'periodo', 'SUELDO DEL MES', 'EXTRAS DEL MES'],
    ['BLOQUE 1 - VIGILADORES'],
    ['L1', '20-11111111-1', 'Persona ficticia', 200, U1, '2026-10', 1000.5, 100],
    ['L2', '20222222222', 'Persona ficticia', 150, '', '2026-10', 900, 0],
    ['L3', '', 'Sin datos', 0, '', '2026-10', 50, 0],
    ['BLOQUE 2 - SUPERVISORES'],
    ['L4', '20333333333', 'Persona ficticia', 0, '', '2026-10', 800, 10],
    ['BLOQUE 3 - ADMINISTRATIVOS'],
    ['', '', '', '', '', '', 0, 0],
    ['TOTAL', '', '', '', '', '', 2750.5, 110],
  ]
  it('lee bloques, ignora TOTAL y filas sin identificación, y no devuelve nombres', () => {
    const r = leerHojaCostos(hoja)
    expect(r.periodo).toBe(OCT)
    expect(r.filas).toHaveLength(3)
    expect(r.filas[0]).toEqual({ usuario_id: U1, cuil: '20111111111', bloque: 'vigilador', sueldo_c: 100050, extras_c: 10000, horas_liq: 200 })
    expect(r.filas[1]).toMatchObject({ usuario_id: null, cuil: '20222222222', bloque: 'vigilador' })
    expect(r.filas[2]).toMatchObject({ bloque: 'supervisor', sueldo_c: 80000 })
    expect(JSON.stringify(r.filas)).not.toMatch(/ficticia/i)
    expect(r.avisos.join(' ')).toMatch(/usuario ni CUIL/)
  })
  it('rechaza una hoja que no es la planilla de la app', () => {
    expect(() => leerHojaCostos([['A', 'B'], [1, 2]])).toThrow(/SUELDO DEL MES/)
  })
})

describe('costo y margen por cliente', () => {
  it('reparte cada vigilador por SUS horas, cargas con el F.931 real, indirecto por horas e IIBB por lo facturado', () => {
    const c = calcularMes(OCT, base())!
    // Cargas reales = 50.000 / sueldos 240.000.
    expect(c.costo.tasaCargas).toBeCloseTo(50_000 / 240_000)
    expect(c.costo.tasaCargasNat).toBe('real')
    const a = c.clientes.find((x) => x.cliente === 'A')!, b = c.clientes.find((x) => x.cliente === 'B')!
    // p1: 75 % en A; p2: todo en B.
    expect(a.rubros.sueldos_vig).toBeCloseTo(75_000)
    expect(b.rubros.sueldos_vig).toBeCloseTo(25_000 + 100_000)
    expect(a.rubros.extras_vig).toBeCloseTo(15_000)
    // Indirecto por horas: A tiene 75 de 200 horas.
    expect(a.rubros.supervision).toBeCloseTo(40_000 * (1 + 50_000 / 240_000) * 75 / 200, 0)
    expect(a.rubros.gastos_supervisores).toBeCloseTo(10_000 * 75 / 200)
    expect(a.rubros.estructura).toBeCloseTo(30_000 * 75 / 200)
    // IIBB 4,5 % de lo facturado a cada uno.
    expect(a.rubros.iibb).toBeCloseTo(27_000)
    expect(b.rubros.iibb).toBeCloseTo(18_000)
    // La suma de los clientes es el costo del mes.
    const suma = c.clientes.reduce((s, x) => s + x.costo, 0)
    expect(suma).toBeCloseTo(c.costo.costo)
    expect(c.costo.costo).toBeCloseTo(RUBROS.reduce((s, r) => s + c.costo.rubros[r.k], 0))
    expect(a.margenHora).toBeCloseTo((600_000 - a.costo) / 75)
    expect(a.precioHora).toBeCloseTo(8_000)
  })
  it('sin F.931 real: 27,3 % provisionado', () => {
    const c = calcularMes(OCT, base({ resultado: [resultado(OCT)] }))!
    expect(c.costo.tasaCargas).toBe(0.273)
    expect(c.costo.tasaCargasNat).toBe('provisionado')
  })
  it('vigilador sin turnos va a indirecto; horas sin liquidación: sin documento no hay costo (sólo proyección, o si se pide valuarlas)', () => {
    const e = base({
      costos: [...base().costos, { mes: OCT, usuario_id: 'p9', bloque: 'vigilador', sueldo_c: 10_000, extras_c: 0 }],
      turnos: [...base().turnos, { mes: OCT, cliente: 'A', usuario_id: 'eventual', horas: 20 }],
    })
    const c = calcularMes(OCT, e)!
    expect(c.costo.rubros.sin_turnos).toBeGreaterThan(0)
    expect(c.costo.horasSinCosto).toBe(20)
    const directoHora = (c.costo.rubros.sueldos_vig + c.costo.rubros.cargas_vig + c.costo.rubros.extras_vig) / 200
    // Por defecto no entran al costo ni se reparten entre clientes: quedan como «sin documentar» con su referencia.
    expect(c.costo.rubros.sin_costo).toBe(0)
    expect(c.costo.sinDocumentar.horas).toBe(20)
    expect(c.costo.sinDocumentar.estimado).toBeCloseTo(20 * directoHora, -1)
    expect(calcularMes(OCT, { ...e, valuarSinCosto: true })!.clientes.find((x) => x.cliente === 'A')!.rubros.sin_costo).toBeCloseTo(20 * directoHora)
  })
  it('eventuales: el pago confirmado reemplaza al estimado, el parcial estima sólo lo que falta y sale de la estructura', () => {
    const e = base({ turnos: [...base().turnos, { mes: OCT, cliente: 'A', usuario_id: 'ev1', horas: 20 }, { mes: OCT, cliente: 'B', usuario_id: 'ev2', horas: 10 }] })
    const antes = calcularMes(OCT, e)!
    const estTodo = antes.costo.eventualesEstimadoTodo
    expect(antes.costo.rubros.sin_costo).toBeCloseTo(estTodo)
    const est2 = antes.costo.eventuales.find((x) => x.usuario_id === 'ev2')!.estimado
    const c = calcularMes(OCT, { ...e, eventuales: [
      { id: 'm1', mesPago: OCT, periodo: OCT, usuario_id: 'ev1', importe_c: 5_000, parcial: false },
      { id: 'm2', mesPago: OCT, periodo: OCT, usuario_id: 'ev2', importe_c: 1_000, parcial: true },
    ] })!
    expect(c.costo.rubros.eventuales_pagados).toBe(6_000)
    expect(c.costo.rubros.sin_costo).toBeCloseTo(Math.max(0, est2 - 1_000))
    expect(c.costo.eventuales.map((x) => x.estado).sort()).toEqual(['pagado', 'parcial'])
    // El pago estaba en la estructura del mes del pago: sale una vez.
    expect(c.costo.estructuraEventuales).toBe(Math.min(6_000, antes.costo.rubros.estructura))
    expect(c.costo.rubros.estructura).toBeCloseTo(antes.costo.rubros.estructura - c.costo.estructuraEventuales)
    expect(c.clientes.reduce((x, y) => x + y.costo, 0)).toBeCloseTo(c.costo.costo)
  })
  it('conciliación laboral: liquidado, eventual o sin costo; hasta el día 15 se imputa al mes anterior', () => {
    const P = (id: string, fecha: string, uid: string) => ({ id, fecha, importe_c: 100, categoria: 'PROVEEDORES', bandeja: false, usuario_id: uid, por: 'cuil' as const })
    const r = conciliarLaborales([P('a', '2026-11-05', 'liq'), P('b', '2026-11-20', 'liq'), P('c', '2026-11-03', 'ev'), P('d', '2026-11-10', 'nadie')],
      new Set(['2026-10-01|liq', '2026-11-01|liq']), new Set(['2026-10-01|ev']))
    expect(r.map((x) => [x.id, x.tipo, x.periodo])).toEqual([['a', 'liquidado', '2026-10-01'], ['b', 'liquidado', '2026-11-01'], ['c', 'eventual', '2026-10-01'], ['d', 'sin_costo_laboral', '2026-11-01']])
    expect(resumenLaborales('2026-11-01', r)).toEqual({ fueraPlanilla: 0, liquidado: 200, eventual: 100, sinCosto: 100, nSinCosto: 1, enBandeja: 0 })
  })
  it('sueldo de horas no trabajadas: se detecta y, si se decide, pasa a indirecto sin cambiar el total', () => {
    const e = base({
      costos: [...base().costos, { mes: OCT, usuario_id: 'p3', bloque: 'vigilador', sueldo_c: 100_000, extras_c: 0 }, { mes: OCT, usuario_id: 'p4', bloque: 'vigilador', sueldo_c: 100_000, extras_c: 0 }],
      turnos: [...base().turnos, { mes: OCT, cliente: 'A', usuario_id: 'p3', horas: 100 }, { mes: OCT, cliente: 'B', usuario_id: 'p4', horas: 20 }],
    })
    const c = calcularMes(OCT, e)!
    expect(c.costo.noTrabajadas.n).toBe(1)
    expect(c.costo.noTrabajadas.personas[0].usuario_id).toBe('p4')
    expect(c.costo.rubros.no_trabajadas).toBe(0)
    const r = calcularMes(OCT, { ...e, repartirNoTrabajadas: true })!
    expect(r.costo.rubros.no_trabajadas).toBeCloseTo(c.costo.noTrabajadas.exceso)
    expect(r.costo.costo).toBeCloseTo(c.costo.costo)
    expect(r.clientes.reduce((x, y) => x + y.costo, 0)).toBeCloseTo(r.costo.costo)
    const dirB = (x: typeof c) => x.clientes.find((y) => y.cliente === 'B')!.rubros.sueldos_vig
    expect(dirB(r)).toBeLessThan(dirB(c))
  })
  it('detalle de eventual: ida y vuelta', () => {
    expect(leerDetalleEventual(detalleEventual('2026-10-01', 'X Y', true))).toEqual({ periodo: '2026-10-01', parcial: true, nombre: 'X Y' })
    expect(leerDetalleEventual('PROVEEDOR')).toBeNull()
  })
  it('ajuste de ingreso devengado suma al cliente y queda aparte', () => {
    const c = calcularMes(OCT, base({ ajustes: [{ mes: OCT, cliente: 'B', importe_c: 50_000, motivo: 'horas × precio pactado' }] }))!
    const b = c.clientes.find((x) => x.cliente === 'B')!
    expect(b.facturado).toBe(400_000); expect(b.ajuste).toBe(50_000); expect(b.ingresos).toBe(450_000)
  })
  it('mes sin costos: estimado con el costo por hora del mes de referencia', () => {
    const e = base({ meses: [SEP, OCT], turnos: [...base().turnos, { mes: SEP, cliente: 'A', usuario_id: 'p1', horas: 100 }], ingresos: [...base().ingresos, { mes: SEP, cliente: 'A', ingresos: 500_000 }] })
    const ref = calcularMes(OCT, e)!
    const est = estimarMes(SEP, e, ref)
    expect(est.costo.nat).toBe('estimado')
    expect(est.clientes[0].nat).toBe('estimado')
    expect(est.costo.costo - est.costo.rubros.iibb - est.costo.rubros.drei).toBeCloseTo((ref.costo.costo - ref.costo.rubros.iibb - ref.costo.rubros.drei) / 200 * 100)
    const g = armarGerente(e)
    expect(g.calculos.map((x) => [x.costo.mes, x.costo.nat])).toEqual([[SEP, 'estimado'], [OCT, 'real']])
  })
  it('el mes en curso no se calcula: sus horas son programadas', () => {
    const g = armarGerente(base({ mesEnCurso: OCT }))
    expect(g.calculos).toHaveLength(0)
    expect(g.horas.every((h) => h.programadas)).toBe(true)
  })
})

describe('deuda y socios', () => {
  it('antigüedad desde el vencimiento; sin vencimiento = emisión + plazo del contrato', () => {
    const d = deudaPorCliente({ hoy: '2026-12-09', plazos: { A: 60 }, saldos: [
      { cliente: 'A', fecha_emision: '2026-11-01', vto: null, total_c: 100, saldo_c: 100 }, // vence 31/12: a vencer
      { cliente: 'A', fecha_emision: '2026-08-01', vto: '2026-09-01', total_c: 100, saldo_c: 40 }, // 99 días
      { cliente: 'A', fecha_emision: '2026-08-01', vto: '2026-09-01', total_c: 100, saldo_c: 0 },
    ] })
    expect(d).toHaveLength(1)
    expect(d[0].total).toBe(140)
    expect(d[0].tramos['a vencer']).toBe(100)
    expect(d[0].tramos['más de 90 días']).toBe(40)
    expect(d[0].plazo).toBe(60)
  })
  it('personales y retiros por socio; sin socio = familia sin asignar', () => {
    const s = personalesPorSocio({ meses: [OCT], personales: [
      { id: '1', mes: OCT, detalle: 'x', importe_c: -100, tratamiento: 'personal', socio: 'Socio 1' },
      { id: '2', mes: OCT, detalle: 'y', importe_c: -300, tratamiento: 'socio', socio: 'Socio 2' },
      { id: '3', mes: OCT, detalle: 'z', importe_c: -50, tratamiento: 'personal', socio: null },
    ] })
    expect(s).toEqual(expect.arrayContaining([
      { mes: OCT, socio: 'Socio 1', personales: 100, retiros: 0 },
      { mes: OCT, socio: 'Socio 2', personales: 0, retiros: 300 },
      { mes: OCT, socio: SIN_ASIGNAR, personales: 50, retiros: 0 },
    ]))
  })
})

describe('ingresos del mes sin factura todavía («a facturar»)', () => {
  const NOV = '2026-11-01'
  const conNov = (ingNovB?: number) => base({
    meses: [OCT, NOV],
    turnos: [...base().turnos, { mes: NOV, cliente: 'A', usuario_id: 'p1', horas: 50 }, { mes: NOV, cliente: 'B', usuario_id: 'p2', horas: 125 }],
    ingresos: [...base().ingresos, { mes: NOV, cliente: 'A', ingresos: 420_000 }, ...(ingNovB != null ? [{ mes: NOV, cliente: 'B', ingresos: ingNovB }] : [])],
    costos: [...base().costos, ...base().costos.map((c) => ({ ...c, mes: NOV }))],
    resultado: [resultado(OCT, { cargas: V(50_000), estructura: V(30_000) }), resultado(NOV, { cargas: V(50_000), estructura: V(30_000) })],
  })
  it('cliente con horas y sin factura: horas × su precio por hora del último mes facturado', () => {
    const b = calcularMes(NOV, conNov())!.clientes.find((x) => x.cliente === 'B')!
    // octubre: B facturó 400.000 por 125 h → 3.200 por hora; noviembre 125 h.
    expect(b.facturado).toBe(0)
    expect(b.aFacturar).toBe(400_000)
    expect(b.ingresos).toBe(400_000)
  })
  it('por horas × precio del remito: la factura fija es una parte, el resto queda a facturar', () => {
    const e = { ...conNov(100_000), preciosRemito: [{ cliente: 'B', desde: '2026-11-01', hasta: '2026-11-30', precio_c: 3_000 }] }
    const b = calcularMes(NOV, e)!.clientes.find((x) => x.cliente === 'B')!
    // 125 h × 3.000 = 375.000; ya facturado 100.000 → 275.000 a facturar (remito).
    expect(b.facturado).toBe(100_000)
    expect(b.aFacturar).toBe(275_000)
    expect(b.ingresos).toBe(375_000)
  })
  it('si ya tiene factura del mes, no se estima nada', () => {
    const b = calcularMes(NOV, conNov(380_000))!.clientes.find((x) => x.cliente === 'B')!
    expect(b.aFacturar).toBe(0)
    expect(b.ingresos).toBe(380_000)
  })
})

describe('pagos a personal dentro de estructura', () => {
  it('reconoce al personal por apellido y primer nombre, sin tildes ni mayúsculas', async () => {
    const { esPagoAPersonal } = await import('@/lib/finanzas/gerente')
    const personal = [{ nombre: 'Ana María', apellido: 'Pérez' }]
    expect(esPagoAPersonal('PEREZ ANA', personal)).toBe(true)
    expect(esPagoAPersonal('Transferencia a Ana Perez Gomez', personal)).toBe(true)
    expect(esPagoAPersonal('Perez Distribuidora', personal)).toBe(false)
    expect(esPagoAPersonal(null, personal)).toBe(false)
  })
  it('se restan de la estructura del mes y quedan informados', () => {
    const e = base({ pagosPersonal: [{ id: 'm1', mes: OCT, importe_c: -12_000 }] })
    const k = calcularMes(OCT, e)!.costo
    expect(k.estructuraPersonal).toBe(12_000)
    expect(k.rubros.estructura).toBe(18_000)
  })
})

describe('auditoría del costo por hora', () => {
  it('descompone sin recalcular: directo + indirecto = costo; filas = rubros; clientes = empresa', async () => {
    const { auditoriaCosto } = await import('@/lib/finanzas/gerente')
    const e = base({ pagosPersonal: [{ id: 'm1', mes: OCT, importe_c: -12_000 }] })
    const c = calcularMes(OCT, e)!
    const a = auditoriaCosto(c, null, null)
    expect(a.directo + a.indirecto).toBe(c.costo.costo)
    const dir = RUBROS.filter((r) => r.directo).reduce((s, r) => s + c.costo.rubros[r.k], 0)
    expect(a.directo).toBe(dir)
    expect(a.controles.filter((x) => x.ok === false).map((x) => x.control)).toEqual([])
    const est = a.filas.find((f) => f.concepto === '· − Pagos a personal de la app')!
    expect(est.importe).toBe(-12_000)
    expect(a.filas.find((f) => f.concepto === 'Cargas sociales de vigiladores')!.nat).toBe(c.costo.tasaCargasNat)
  })
  it('compara por hora contra el mes anterior', async () => {
    const { auditoriaCosto } = await import('@/lib/finanzas/gerente')
    const e = base()
    const c = calcularMes(OCT, e)!
    const a = auditoriaCosto(c, c, null)
    for (const f of a.filas.filter((x) => !x.detalle)) expect(f.horaAnterior).toBe(f.hora)
  })
})

describe('gastos anuales normalizados', () => {
  it('en el costo cuenta 1/12 por mes; el pago queda en la caja; meses previos usan el próximo pago', async () => {
    const { anualNormalizado } = await import('@/lib/finanzas/gerente')
    const an = [{ mes: '2026-11-01', detalle: 'Balance anual', importe_c: -120_000 }, { mes: '2026-11-01', detalle: 'Balance anual', importe_c: -120_000 }]
    expect(anualNormalizado('2026-11-01', an)).toEqual({ pagado: 240_000, normalizado: 20_000 })
    expect(anualNormalizado('2026-07-01', an)).toEqual({ pagado: 0, normalizado: 20_000 })
    expect(anualNormalizado('2027-10-01', an)).toEqual({ pagado: 0, normalizado: 20_000 })
    expect(anualNormalizado('2027-11-01', an)).toEqual({ pagado: 0, normalizado: 0 })
  })
  it('la estructura del mes reemplaza el pago por la cuota mensual', () => {
    const sin = calcularMes(OCT, base())!.costo
    const con = calcularMes(OCT, base({ anuales: [{ mes: OCT, detalle: 'Balance anual', importe_c: -12_000 }] }))!.costo
    expect(con.anualPagado).toBe(12_000)
    expect(con.anualNormalizado).toBe(1_000)
    expect(con.rubros.estructura).toBe(sin.rubros.estructura - 11_000)
  })
})

describe('estructura económica', () => {
  it('clasifica sin inventar: lo desconocido queda sin asignar', () => {
    expect(grupoDe({ categoria: 'PROVEEDORES', detalle: 'Combustible YPF' }).grupo).toBe('indirecto')
    expect(grupoDe({ categoria: 'HONORARIOS', detalle: 'Balance anual' }).sub).toBe('Balance anual')
    expect(grupoDe({ categoria: 'GASTOS BANCARIOS', detalle: 'Impuesto débitos y créditos' }).grupo).toBe('fiscal')
    expect(grupoDe({ categoria: 'PROVEEDORES', detalle: 'Transferencia a tercero' }).grupo).toBe('sin_asignar')
    expect(grupoDe({ categoria: 'GASTOS PERSONALES DE LA FAMILIA', tratamiento: 'personal' }).grupo).toBe('familiar')
    expect(grupoDe({ categoria: 'FINANCIERO', tratamiento: 'inversion' }).grupo).toBe('inversion')
    expect(grupoDe({ categoria: 'COSTO FISCAL', tratamiento: 'operativo' }).grupo).toBe('fiscal')
    expect(grupoDe({ categoria: 'EFECTIVO', tratamiento: 'traspaso_propio' }).grupo).toBe('inversion')
    expect(grupoDe({ categoria: 'IMPUESTOS Y CARGAS', detalle: 'VEP F.931' }).grupo).toBe('no_costo')
  })
  it('los grupos suman exactamente el costo del mes (la diferencia queda a la vista)', () => {
    const e = base({ lineasEstructura: [{ id: 'm1', mes: OCT, origen: 'banco', grupo: 'indirecto', sub: 'Combustible operativo', importe_c: 12_000 }] })
    const c = calcularMes(OCT, e)!
    const t = c.costo.grupos.reduce((a, x) => a + x.importe, 0)
    expect(Math.round(t)).toBe(Math.round(c.costo.costo))
    expect(c.costo.grupos.find((x) => x.sub === 'Combustible operativo')?.importe).toBe(12_000)
    expect(c.costo.grupos.find((x) => /Diferencia/.test(x.sub))?.importe).toBe(18_000)
    const g = totalesGrupo(c.costo.grupos)
    expect(g.familiar).toBe(0)
    const eq = equilibrioDelMes(c.costo)
    expect(eq.equilibrio).toBeGreaterThan(0)
    expect(eq.precioObjetivo(0.1)!).toBeGreaterThan(eq.equilibrio!)
  })
  it('sin factura: estima con la tarifa normal vigente, no con el precio de otro mes; avisa desvíos', () => {
    const tarifas = [{ cliente: 'B', concepto: 'hora', desde: '2026-10-01', hasta: null, precio_c: 5_000 }, { cliente: 'A', concepto: 'hora', desde: '2026-10-01', hasta: null, precio_c: 3_000 }]
    const c = calcularMes(OCT, base({ ingresos: [{ mes: OCT, cliente: 'A', ingresos: 600_000 }], tarifas }))!
    const b = c.clientes.find((x) => x.cliente === 'B')!
    expect(b.aFacturar).toBe(125 * 5_000)
    expect(c.costo.revisionIngresos.find((x) => x.cliente === 'B')?.base).toBe('tarifa')
    // A facturó 600.000 por 75 h con tarifa 3.000 (esperado 225.000): desvío
    expect(c.costo.revisionIngresos.find((x) => x.cliente === 'A' && x.tipo === 'desvio_tarifa')).toBeTruthy()
  })
})

describe('pagos a personal por encima de la planilla', () => {
  it('lo que supera la planilla queda como costo laboral (quien cobra por transferencia y figura con 0)', () => {
    const pl = new Map([['2026-10-01|s1', { monto: 0, bloque: 'supervisor' }], ['2026-10-01|v1', { monto: 1_000_000, bloque: 'vigilador' }]])
    const xs = conciliarLaborales([
      { id: 'a', fecha: '2026-11-10', importe_c: 160_000_000, categoria: 'PROVEEDORES', bandeja: false, usuario_id: 's1', por: 'nombre' },
      { id: 'b', fecha: '2026-11-05', importe_c: 1_000_000, categoria: 'PROVEEDORES', bandeja: false, usuario_id: 'v1', por: 'cuil' },
    ], new Set(['2026-10-01|s1', '2026-10-01|v1']), new Set(), pl)
    expect(xs[0].excedente_c).toBe(160_000_000 - 100_000)
    expect(xs[0].bloque).toBe('supervisor')
    expect(xs[1].excedente_c).toBeUndefined()
    expect(resumenLaborales('2026-11-01', xs).fueraPlanilla).toBe(160_000_000 - 100_000)
  })
})

describe('abonos por sede', () => {
  it('los abonos por sede reemplazan al general desde que empiezan, aunque el general no esté cerrado', () => {
    const t = [
      { concepto: 'abono', desde: '2026-10-01', objetivo: null, precio_c: 100 },
      { concepto: 'abono', desde: '2026-11-01', objetivo: 'o1', precio_c: 80 },
      { concepto: 'abono', desde: '2026-11-01', objetivo: 'o2', precio_c: 20 },
    ]
    expect(abonosVigentes(t).reduce((a, p) => a + p.precio_c, 0)).toBe(100)
    expect(abonosVigentes(t.slice(0, 1)).map((p) => p.precio_c)).toEqual([100])
    expect(abonosVigentes([...t.slice(0, 1), { concepto: 'abono', desde: '2026-12-01', objetivo: null, precio_c: 120 }]).map((p) => p.precio_c)).toEqual([120])
  })
})

describe('objetivos sin contrato', () => {
  it('se asignan por alias o por el primer nombre si es único; si hay duda, no', () => {
    const f = clienteDeObjetivoSinContrato([{ id: 'l', razon_social: 'LAROMET S A' }, { id: 'm1', razon_social: 'MUNICIPALIDAD DE ROSARIO' }, { id: 'm2', razon_social: 'MUNICIPALIDAD DE FUNES' }], [{ cliente_id: 'x', alias: 'Ecco Sur' }])
    expect(f('Laromet')).toBe('l')
    expect(f('LAROMET IRIGOYEN')).toBe('l')
    expect(f('Municipalidad')).toBeNull()
    expect(f('ECCO SUR')).toBe('x')
    expect(f('ECCO')).toBeNull()
  })
})

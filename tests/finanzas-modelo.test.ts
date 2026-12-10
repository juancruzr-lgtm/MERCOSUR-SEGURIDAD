// Modelo económico único: datos FICTICIOS (clientes A/B, personas p1…). Comprueba que todas las
// pantallas reciben las mismas cifras y que las partes suman al todo.
import { describe, expect, it } from 'vitest'
import { calcularMes, totalesGrupo, type EntradaGerente } from '@/lib/finanzas/gerente'
import { equilibrioEmpresa, estructuraFija } from '@/lib/finanzas/contribucion'
import { GRUPOS_COSTO, modeloDelMes, unificarResultado } from '@/lib/finanzas/modelo'
import type { ClienteMes, MesResultado, Valor } from '@/lib/finanzas/tablero'
import { sujetoDe, EMPRESA } from '@/lib/finanzas/composicion-hora'
import { RUBROS } from '@/lib/finanzas/gerente'

const OCT = '2026-10-01', NOV = '2026-11-01'
const V = (v: number | null, nat: Valor['nat'] = 'real'): Valor => ({ v, nat, fuente: 'prueba' })
const fila = (mes: string): MesResultado => ({
  mes, ingresos: V(1_000_000), sueldos: V(999), extras: V(0), cargas: V(50_000), aguinaldo: V(0), otros: V(0), estructura: V(30_000), drei: V(0), iibb: V(45_000, 'estimado'), horas: V(null, 'falta'),
  costo: 1, resultado: 999_999, margen: null, precioHora: null, costoHora: null, completo: false, resultadoHistorico: null, resultadoHistoricoNat: null, resultadoHistoricoFuente: null,
})
const e: EntradaGerente = {
  meses: [OCT], mesEnCurso: '2026-12-01', hoy: '2026-12-09',
  turnos: [{ mes: OCT, cliente: 'A', usuario_id: 'p1', horas: 100 }, { mes: OCT, cliente: 'B', usuario_id: 'p2', horas: 100 }],
  horasFacturadas: [], ingresos: [{ mes: OCT, cliente: 'A', ingresos: 600_000 }, { mes: OCT, cliente: 'B', ingresos: 400_000 }], ajustes: [],
  costos: [
    { mes: OCT, usuario_id: 'p1', bloque: 'vigilador', sueldo_c: 200_000, extras_c: 0 },
    { mes: OCT, usuario_id: 'p2', bloque: 'vigilador', sueldo_c: 200_000, extras_c: 0 },
    { mes: OCT, usuario_id: 's1', bloque: 'supervisor', sueldo_c: 40_000, extras_c: 0 },
  ],
  resultado: [fila(OCT)], flujo: [], gastosSupervisores: [], saldos: [], plazos: {}, cobros: [], facturas: [], personales: [],
}
const c = calcularMes(OCT, e)!
const m = modeloDelMes(c)

describe('modelo económico único', () => {
  it('los grupos de costo suman el costo total; confirmado + estimado + pendiente = costo', () => {
    const g = totalesGrupo(c.costo.grupos)
    expect(GRUPOS_COSTO.reduce((a, x) => a + g[x.k], 0)).toBeCloseTo(m.costo)
    expect(m.costoConfirmado + m.costoEstimado + m.costoPendiente).toBeCloseTo(m.costo)
    expect(m.ingresosConfirmados + m.ingresosEstimados).toBeCloseTo(m.ingresos)
  })
  it('resultado = ingresos − costo, y el de los clientes suma el de la empresa', () => {
    expect(m.resultado).toBeCloseTo(c.costo.ingresos - c.costo.costo)
    expect(m.clientes.reduce((a, x) => a + x.resultado, 0)).toBeCloseTo(m.resultado, 0)
    expect(m.clientes.reduce((a, x) => a + x.ingresos, 0)).toBeCloseTo(m.ingresos)
  })
  it('fijo y equilibrio son los mismos que la pestaña de contribución', () => {
    expect(m.fijo).toBeCloseTo(estructuraFija(c).fijo)
    expect(m.equilibrioHoras).toBe(equilibrioEmpresa(c).horasEq)
    expect(m.porHora.total! * m.horas).toBeCloseTo(m.costo)
  })
  it('aguinaldo sin cargar: falta incorporar la provisión del mes anterior y baja el extremo desfavorable', () => {
    const sinAg = modeloDelMes(c, 50_000)
    expect(sinAg.faltantes.aguinaldo).toBe(50_000)
    expect(sinAg.rango.min).toBeCloseTo(sinAg.resultado - 50_000 - sinAg.ingresosSinTarifa)
    expect(sinAg.conciliado.costos! + (sinAg.costoEstimado + sinAg.costoPendiente) / sinAg.costo).toBeCloseTo(1)
  })
  it('embargos judiciales: suman al costo directo una sola vez y los grupos siguen cerrando', () => {
    const ce = calcularMes(OCT, { ...e, embargos: [{ mes: OCT, importe_c: 7_000 }] })!
    expect(ce.costo.costo - c.costo.costo).toBeCloseTo(7_000)
    expect(totalesGrupo(ce.costo.grupos).directo - totalesGrupo(c.costo.grupos).directo).toBeCloseTo(7_000)
    expect(GRUPOS_COSTO.reduce((a, x) => a + totalesGrupo(ce.costo.grupos)[x.k], 0)).toBeCloseTo(ce.costo.costo)
  })
  it('gastos de supervisión: sólo la planilla; los reembolsos bancarios no suman al costo', () => {
    const sinPl = calcularMes(OCT, { ...e, reembolsos: [{ mes: OCT, importe_c: 9_000 }] })!
    expect(sinPl.costo.rubros.gastos_supervisores).toBe(0)
    expect(sinPl.costo.costo).toBeCloseTo(c.costo.costo)
    const conPl = calcularMes(OCT, { ...e, reembolsos: [{ mes: OCT, importe_c: 9_000 }], gastosSupervisores: [{ mes: OCT, total_c: 4_000 }] } as any)!
    expect(conPl.costo.rubros.gastos_supervisores).toBe(4_000)
    expect(GRUPOS_COSTO.reduce((a, x) => a + totalesGrupo(sinPl.costo.grupos)[x.k], 0)).toBeCloseTo(sinPl.costo.costo)
  })
  it('composición de la hora: los rubros de la empresa y de cada cliente suman su costo total (la barra no duplica subtotales)', () => {
    const emp = sujetoDe(c, EMPRESA)!
    expect(RUBROS.reduce((a, r) => a + emp.rubros[r.k], 0)).toBeCloseTo(c.costo.costo)
    expect(emp.ingresos).toBeCloseTo(c.costo.ingresos)
    for (const x of c.clientes) { const s = sujetoDe(c, x.cliente)!; expect(RUBROS.reduce((a, r) => a + s.rubros[r.k], 0)).toBeCloseTo(x.costo) }
  })
  it('tres resultados: documentado, provisional (= resultado) y proyectado; los promedios estimados no son costo', () => {
    const r = { ...fila(OCT), otros: V(70_000, 'estimado'), aguinaldo: V(20_000, 'provisionado') }
    const e2: EntradaGerente = { ...e, resultado: [r], turnos: [...e.turnos, { mes: OCT, cliente: 'A', usuario_id: 'baja1', horas: 10 }] }
    const c2 = calcularMes(OCT, e2)!, m2 = modeloDelMes(c2)
    // El promedio de otros haberes queda fuera del costo; el aguinaldo devengado entra como provisionado.
    expect(c2.costo.rubros.otros).toBe(0)
    expect(c2.costo.rubros.aguinaldo).toBe(20_000)
    expect(c2.costo.excluidos.map((x) => x.importe)).toEqual([70_000])
    // Las horas sin liquidación no son costo: quedan sin determinar con su referencia.
    expect(c2.costo.rubros.sin_costo).toBe(0)
    expect(m2.sinDeterminar.some((x) => x.horas === 10)).toBe(true)
    expect(m2.resultados.provisional).toBeCloseTo(m2.resultado)
    expect(m2.resultados.documentado).toBeCloseTo(m2.resultado + m2.costoProvisionado - m2.ingresosEstimados)
    expect(m2.resultados.proyectado).toBeCloseTo(m2.resultado - 70_000 - c2.costo.sinDocumentar.estimado)
    expect(c2.costo.sinDocumentar.estimado).toBeGreaterThan(0)
  })
  it('el rango del resultado provisional encierra al resultado', () => {
    expect(m.rango.min).toBeLessThanOrEqual(m.resultado)
    expect(m.rango.max).toBeGreaterThanOrEqual(m.resultado)
  })
  it('unificar: el modelo reemplaza al resultado heredado sólo en los meses que calcula', () => {
    const cli: ClienteMes[] = [{ mes: OCT, cliente: 'A', ingresos: 1, horas: 1, precioHora: 1, margenEstimado: 0.9, bajoEquilibrio: false }, { mes: NOV, cliente: 'Z', ingresos: 5, horas: 1, precioHora: 5, margenEstimado: 0, bajoEquilibrio: null }]
    const u = unificarResultado({ resultado: [fila(OCT), fila(NOV)], clientes: cli }, [c])
    const oct = u.resultado[0], nov = u.resultado[1]
    expect(oct.resultado).toBeCloseTo(m.resultado)
    expect(oct.costo).toBeCloseTo(m.costo)
    expect(oct.modelo).toBeDefined()
    expect(nov.resultado).toBe(999_999)
    expect(nov.modelo).toBeUndefined()
    expect(u.clientes.filter((x) => x.mes === OCT).map((x) => x.cliente).sort()).toEqual(['A', 'B'])
    expect(u.clientes.find((x) => x.mes === OCT && x.cliente === 'A')!.margenEstimado).not.toBe(0.9)
    expect(u.clientes.some((x) => x.mes === NOV && x.cliente === 'Z')).toBe(true)
  })
})

describe('aumento acordado por cliente', () => {
  it('toma la tarifa cargada con vigencia posterior al mes; sin tarifa futura no hay aumento', async () => {
    const { aumentoAcordado } = await import('@/lib/finanzas/composicion-hora')
    const t = [
      { cliente: 'A', concepto: 'hora', desde: '2026-08-01', hasta: '2026-11-30', precio_c: 1_000_000 },
      { cliente: 'A', concepto: 'hora', desde: '2026-12-01', hasta: null, precio_c: 1_100_000 },
      { cliente: 'B', concepto: 'abono', desde: '2026-01-01', hasta: null, precio_c: 50_000_000 },
    ]
    const a = aumentoAcordado(t, 'A', '2026-11-01')
    expect(a.vigente).toBe(1_000_000)
    expect(a.proximo?.desde).toBe('2026-12-01')
    expect(a.proximo?.variacion).toBeCloseTo(0.1)
    expect(aumentoAcordado(t, 'B', '2026-11-01').proximo).toBeNull()
    expect(aumentoAcordado(t, 'C', '2026-11-01').concepto).toBeNull()
  })
})

describe('exportación a Excel', () => {
  it('convierte los textos de pantalla en números', async () => {
    const { aCelda } = await import('@/lib/finanzas/excel')
    expect(aCelda('$ 13.723')).toMatchObject({ v: 13723 })
    expect(aCelda('-$ 778')).toMatchObject({ v: -778 })
    expect(aCelda('-2,2 M$')).toMatchObject({ v: -2_200_000 })
    expect(aCelda('15,9 %').v).toBeCloseTo(0.159)
    expect(aCelda('2.692')).toMatchObject({ v: 2692 })
    expect(aCelda('$ 15.848\nincluye 16,2 M$ sin facturar')).toMatchObject({ v: 15848, nota: 'incluye 16,2 M$ sin facturar' })
    expect(aCelda('LAROMET S A')).toMatchObject({ v: 'LAROMET S A' })
    expect(aCelda('+13,0 % desde dic 2026').v).toBe('+13,0 % desde dic 2026')
  })
})

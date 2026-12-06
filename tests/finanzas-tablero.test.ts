// Tablero de Finanzas — datos ficticios.
import { describe, expect, it } from 'vitest'
import { armarTablero, mesesEntre, netoComprobante, type Entrada } from '@/lib/finanzas/tablero'

const vacia = (): Entrada => ({ resumen: [], historico: [], parametros: [], comprobantes: [], remitos: [], horasCliente: [], horasMes: [], liquidaciones: [] })

describe('tablero', () => {
  it('neto de comprobantes: A neto, B total ÷ 1,21, NC resta', () => {
    expect(netoComprobante({ tipo: 1, neto_c: 1000, total_c: 1210 })).toBe(1000)
    expect(netoComprobante({ tipo: 6, neto_c: 0, total_c: 1210 })).toBe(1000)
    expect(netoComprobante({ tipo: 3, neto_c: 500, total_c: 605 })).toBe(-500)
    expect(mesesEntre('2026-11-01', '2027-02-01')).toEqual(['2026-11-01', '2026-12-01', '2027-01-01', '2027-02-01'])
  })

  it('flujo: extractos mandan; traspasos, inversiones, socios, personales y pendientes fuera del operativo', () => {
    const e = vacia()
    e.resumen = [
      { mes: '2026-11-01', banco: 'galicia', categoria: 'COBROS', tratamiento: 'operativo', estado: 'clasificado', cantidad: 2, total_c: 1000 },
      { mes: '2026-11-01', banco: 'galicia', categoria: 'PROVEEDORES', tratamiento: 'operativo', estado: 'clasificado', cantidad: 1, total_c: -300 },
      { mes: '2026-11-01', banco: 'galicia', categoria: 'APORTES / CUENTAS PROPIAS', tratamiento: 'traspaso_propio', estado: 'clasificado', cantidad: 1, total_c: 500 },
      { mes: '2026-11-01', banco: 'galicia', categoria: 'SOCIOS', tratamiento: 'socio', estado: 'clasificado', cantidad: 1, total_c: -50 },
      { mes: '2026-11-01', banco: 'galicia', categoria: 'POSIBLES GASTOS PERSONALES', tratamiento: 'personal', estado: 'clasificado', cantidad: 1, total_c: -20 },
      { mes: '2026-11-01', banco: 'galicia', categoria: null, tratamiento: 'bandeja', estado: 'bandeja', cantidad: 3, total_c: -70 },
    ]
    e.historico = [{ mes: '2026-11-01', ambito: 'flujo', banco: 'consolidado', concepto: 'COBROS', valor_c: 999999, naturaleza: 'real', fuente: 'x' }]
    e.personalDetalle = [{ mes: '2026-11-01', detalle: 'Supermercado', total_c: -15 }, { mes: '2026-11-01', detalle: 'Farmacia', total_c: -5 }, { mes: '2026-10-01', detalle: 'Otro mes', total_c: -9 }]
    const t = armarTablero(e, '2026-11-01', '2026-11-01')
    expect(t.flujo[0].porCategoria.map((c) => c.categoria)).not.toContain('POSIBLES GASTOS PERSONALES')
    expect(t.flujo[0].personalesDetalle).toEqual([{ detalle: 'Supermercado', total: -15 }, { detalle: 'Farmacia', total: -5 }])
    expect(t.flujo[0]).toMatchObject({ fuente: 'extractos', cobros: 1000, pagosOperativos: -300, flujoOperativo: 700, traspasos: 500, socios: -50, personales: -20, pendientes: -70, pendientesCant: 3 })
  })

  it('un mes con sólo el banco secundario no tapa el histórico; sin histórico queda «parcial»', () => {
    const e = vacia()
    e.resumen = [{ mes: '2026-10-01', banco: 'municipal', categoria: 'COBROS', tratamiento: 'operativo', estado: 'clasificado', cantidad: 1, total_c: 7 },
      { mes: '2026-09-01', banco: 'municipal', categoria: 'COBROS', tratamiento: 'operativo', estado: 'clasificado', cantidad: 1, total_c: 5 }]
    e.historico = [{ mes: '2026-10-01', ambito: 'flujo', banco: 'consolidado', concepto: 'COBROS', valor_c: 1000, naturaleza: 'real', fuente: 'análisis' }]
    const t = armarTablero(e, '2026-09-01', '2026-10-01')
    expect(t.flujo[1]).toMatchObject({ fuente: 'historico', cobros: 1000 })
    expect(t.flujo[0]).toMatchObject({ fuente: 'extractos_parcial', cobros: 5 })
  })

  it('flujo histórico cuando no hay extractos del mes', () => {
    const e = vacia()
    e.historico = [
      { mes: '2026-10-01', ambito: 'flujo', banco: 'consolidado', concepto: 'COBROS', valor_c: 1000, naturaleza: 'real', fuente: 'análisis' },
      { mes: '2026-10-01', ambito: 'flujo', banco: 'consolidado', concepto: 'SUELDOS', valor_c: -800, naturaleza: 'real', fuente: 'análisis' },
      { mes: '2026-10-01', ambito: 'flujo', banco: 'consolidado', concepto: 'FLUJO OPERATIVO', valor_c: 200, naturaleza: 'real', fuente: 'análisis' },
    ]
    expect(armarTablero(e, '2026-10-01', '2026-10-01').flujo[0]).toMatchObject({ fuente: 'historico', cobros: 1000, flujoOperativo: 200 })
    // Lo personal del histórico también sale del operativo.
    e.historico.push({ mes: '2026-10-01', ambito: 'flujo', banco: 'consolidado', concepto: 'POSIBLES GASTOS PERSONALES', valor_c: -30, naturaleza: 'real', fuente: 'análisis' })
    expect(armarTablero(e, '2026-10-01', '2026-10-01').flujo[0]).toMatchObject({ fuente: 'historico', pagosOperativos: -800, personales: -30, flujoOperativo: 230 })
  })

  it('resultado: componentes con naturaleza; cargas estimadas con la tasa del último F.931 real; aguinaldo manual', () => {
    const e = vacia()
    e.comprobantes = [
      { mes: '2026-10-01', cliente: 'Cliente A', tipo: 1, neto_c: 100000, total_c: 121000 },
      { mes: '2026-11-01', cliente: 'Cliente A', tipo: 1, neto_c: 110000, total_c: 133100 },
    ]
    e.liquidaciones = [{ mes: '2026-10-01', neto_c: 40000, imponible_c: 40000, no_imponible_c: 10000 }, { mes: '2026-11-01', neto_c: 50000, imponible_c: 50000, no_imponible_c: 0 }]
    e.parametros = [{ mes: '2026-10-01', clave: 'f931', valor: 100, naturaleza: 'real' }, { mes: '2026-11-01', clave: 'aguinaldo', valor: 50, naturaleza: 'provisionado' }]
    e.resumen = [{ mes: '2026-11-01', banco: 'galicia', categoria: 'SERVICIOS', tratamiento: 'operativo', estado: 'clasificado', cantidad: 1, total_c: -5000 }]
    e.horasMes = [{ mes: '2026-11-01', horas: 10 }]
    e.horasCliente = [{ mes: '2026-11-01', cliente: 'Cliente A', horas: 10 }]
    const t = armarTablero(e, '2026-10-01', '2026-11-01')
    const [oct, nov] = t.resultado
    expect(oct.cargas).toMatchObject({ v: 10000, nat: 'real' })
    expect(oct.estructura.nat).toBe('falta')
    expect(oct.completo).toBe(false)
    expect(nov.cargas).toMatchObject({ v: 12500, nat: 'estimado' }) // 25 % (10.000 / 40.000) × 50.000
    expect(nov.aguinaldo).toMatchObject({ v: 5000, nat: 'provisionado' })
    expect(nov.estructura).toMatchObject({ v: 5000, nat: 'real' })
    expect(nov.iibb).toMatchObject({ v: 4950, nat: 'estimado' })
    expect(nov.completo).toBe(true)
    expect(nov.resultado).toBe(110000 - (50000 + 12500 + 5000 + 5000 + 4950))
    expect(t.clientes.find((c) => c.mes === '2026-11-01')!.horas).toBe(10)
    expect(t.baseSimulador?.mes).toBe('2026-11-01')
  })

  it('el análisis histórico manda sobre lo calculado para ese mes', () => {
    const e = vacia()
    e.comprobantes = [{ mes: '2026-10-01', cliente: 'Cliente A', tipo: 1, neto_c: 1, total_c: 1 }]
    e.historico = [{ mes: '2026-10-01', ambito: 'resultado', banco: 'consolidado', concepto: 'INGRESOS', valor_c: 2094000000, naturaleza: 'real', fuente: 'análisis de octubre' }]
    expect(armarTablero(e, '2026-10-01', '2026-10-01').resultado[0].ingresos).toMatchObject({ v: 2094000000, fuente: 'análisis de octubre' })
  })

  it('mes de facturación todavía abierto: ingresos parciales (estimado) y mes incompleto', () => {
    const e = vacia()
    e.comprobantes = [{ mes: '2026-10-01', cliente: 'A', tipo: 1, neto_c: 100, total_c: 121, deducido: true }, { mes: '2026-11-01', cliente: 'A', tipo: 1, neto_c: 50, total_c: 60 }]
    e.liquidaciones = [{ mes: '2026-11-01', neto_c: 10, imponible_c: 10, no_imponible_c: 0 }]
    e.facturacionAbiertaDesde = '2026-11-01'
    const [oct, nov] = armarTablero(e, '2026-10-01', '2026-11-01').resultado
    expect(oct.ingresos).toMatchObject({ v: 100, nat: 'real' })
    expect(oct.ingresos.fuente).toMatch(/sin período/)
    expect(nov.ingresos).toMatchObject({ v: 50, nat: 'estimado' })
    expect(nov.completo).toBe(false)
  })
})

describe('cobertura de extractos', () => {
  it('un mes con Galicia de un solo día no es «extractos»; con el mes cubierto sí', async () => {
    const { mesCubierto } = await import('@/lib/finanzas/tablero')
    const cob = [{ banco: 'galicia', desde: '2026-09-30', hasta: '2026-11-25' }, { banco: 'galicia', desde: '2026-11-02', hasta: '2026-11-30' }]
    expect(mesCubierto('2026-09-01', 'galicia', cob)).toBe(false)
    expect(mesCubierto('2026-10-01', 'galicia', cob)).toBe(true)
    expect(mesCubierto('2026-11-01', 'galicia', cob)).toBe(true)
    expect(mesCubierto('2026-12-01', 'galicia', cob)).toBe(false)
    const e = { resumen: [{ mes: '2026-09-01', banco: 'galicia', categoria: 'COBROS', tratamiento: 'operativo', estado: 'clasificado', cantidad: 1, total_c: 5 }], historico: [], parametros: [], comprobantes: [], remitos: [], horasCliente: [], horasMes: [], liquidaciones: [], cobertura: cob }
    expect(armarTablero(e as any, '2026-09-01', '2026-09-01').flujo[0].fuente).toBe('extractos_parcial')
  })
})

describe('Municipal sin extracto del mes', () => {
  it('usa los cobros del análisis en lugar de los movimientos parciales, sin sumar los dos', () => {
    const cob = [{ banco: 'galicia', desde: '2026-07-31', hasta: '2026-09-02' }, { banco: 'municipal', desde: '2026-08-14', hasta: '2026-09-30' }]
    const e: any = { resumen: [
      { mes: '2026-08-01', banco: 'galicia', categoria: 'COBROS', tratamiento: 'operativo', estado: 'clasificado', cantidad: 1, total_c: 1000 },
      { mes: '2026-08-01', banco: 'municipal', categoria: 'COBROS', tratamiento: 'operativo', estado: 'clasificado', cantidad: 1, total_c: 30 },
      { mes: '2026-08-01', banco: 'municipal', categoria: 'GASTOS BANCARIOS', tratamiento: 'operativo', estado: 'clasificado', cantidad: 1, total_c: -2 }],
      historico: [{ mes: '2026-08-01', ambito: 'flujo', banco: 'municipal', concepto: 'COBROS', valor_c: 100, naturaleza: 'real', fuente: 'x' }],
      parametros: [], comprobantes: [], remitos: [], horasCliente: [], horasMes: [], liquidaciones: [], cobertura: cob }
    const f = armarTablero(e, '2026-08-01', '2026-08-01').flujo[0]
    expect(f.fuente).toBe('extractos')
    expect(f.cobros).toBe(1100)
    expect(f.porCategoria.some((c) => /histórico/.test(c.categoria))).toBe(true)
  })
})

// Gastos: clases, rubros, deduplicación con la tarjeta, conciliación caja ↔ costo del período,
// desglose, recurrentes, variaciones, equilibrio y privacidad. TODOS los datos son ficticios.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import {
  arbol, lineaDeConsumo, lineaDeMovimiento, marcarRecurrentes, personalesPorSocio, posiblesDuplicados, resumenPorMes, rubroDe, variaciones,
  type ConsumoParaGasto, type LineaGasto, type MovimientoBanco,
} from '@/lib/finanzas/gastos'
import { precioEquilibrio, RUBROS } from '@/lib/finanzas/gerente'

const mov = (id: string, fecha: string, importe_c: number, categoria: string | null, tratamiento: string | null, extra: Partial<MovimientoBanco> = {}): MovimientoBanco =>
  ({ id, fecha, importe_c, categoria, detalle: extra.detalle ?? null, tratamiento, estado: tratamiento === 'bandeja' ? 'bandeja' : 'clasificado', quien: extra.quien ?? `Proveedor ${id}`, socio: extra.socio ?? null })
const cons = (id: string, mes: string, pesos_c: number, tratamiento: string, categoria: string | null, extra: Partial<ConsumoParaGasto> = {}): ConsumoParaGasto =>
  ({ id, mes, fecha: mes.slice(0, 8) + '10', comercio: `COMERCIO ${id}`, base: `COMERCIO ${id}`, tarjeta: '1111', cuota: null, cuotas: null, pesos_c, usd_c: 0, tcEstimado: false,
    categoria, detalle: null, tratamiento, socio: null, mesPago: null, ...extra })

const PAGOS = new Set(['pago-visa'])
const banco = [
  mov('s1', '2026-10-05', -1_000_000_00, 'SUELDOS', 'operativo', { detalle: 'Haberes' }),
  mov('p1', '2026-10-07', -50_000_00, 'PROVEEDORES', 'operativo'),
  mov('r1', '2026-10-08', 5_000_00, 'PROVEEDORES', 'operativo', { quien: 'Proveedor p1' }), // reintegro
  mov('pago-visa', '2026-10-13', -300_000_00, 'TARJETA DE CRÉDITO', 'operativo', { detalle: 'Pago Visa Empresa (sin detalle)' }),
  mov('visa-sin', '2026-10-14', -20_000_00, 'TARJETA DE CRÉDITO', 'operativo', { detalle: 'Tarjeta sin resumen' }),
  mov('perc', '2026-10-15', -1_000_00, 'OTROS GASTOS', 'operativo', { detalle: 'Percepción RG 5617/24' }),
  mov('plan', '2026-10-16', -80_000_00, 'IMPUESTOS Y CARGAS', 'deuda_vieja', { detalle: 'Plan de pagos' }),
  mov('fam', '2026-10-17', -40_000_00, 'GASTOS PERSONALES DE LA FAMILIA', 'personal', { socio: 'Socio A' }),
  mov('ret', '2026-10-18', -60_000_00, 'TRANSFERENCIAS', 'socio', { socio: 'Socio B' }),
  mov('band', '2026-10-19', -7_000_00, null, 'bandeja'),
  mov('band-ing', '2026-10-20', 9_000_00, null, 'bandeja'),
  mov('inv', '2026-10-21', -500_000_00, 'FINANCIERO', 'inversion'),
  mov('cobro', '2026-10-22', 900_000_00, 'COBROS', 'operativo'),
]
const tarjeta = [
  cons('c-emp', '2026-10-01', 30_000_00, 'operativo', 'SERVICIOS', { detalle: 'Software', base: 'NUBE' }),
  cons('c-per', '2026-10-01', 250_000_00, 'personal', 'GASTOS PERSONALES DE LA FAMILIA', { socio: 'Socio A' }),
  cons('c-band', '2026-10-01', 15_000_00, 'bandeja', null),
  cons('c-perc', '2026-10-01', 5_000_00, 'operativo', 'IMPUESTOS A CUENTA'),
]
const lineas = marcarRecurrentes([
  ...banco.map((m) => lineaDeMovimiento(m, PAGOS)).filter((x): x is LineaGasto => Boolean(x)),
  ...tarjeta.map(lineaDeConsumo),
])
const MES = '2026-10-01'

describe('clases y rubros', () => {
  it('excluye inversiones, cobros e ingresos sin clasificar', () => {
    const ids = lineas.map((l) => l.id)
    expect(ids).not.toContain('inv'); expect(ids).not.toContain('cobro'); expect(ids).not.toContain('band-ing')
  })
  it('clasifica cada peso', () => {
    const clase = (id: string) => lineas.find((l) => l.id === id)!.clase
    expect(clase('pago-visa')).toBe('pago_tarjeta')
    expect(clase('visa-sin')).toBe('empresa')
    expect(clase('perc')).toBe('a_cuenta')
    expect(clase('c-perc')).toBe('a_cuenta')
    expect(clase('plan')).toBe('otro_periodo')
    expect(clase('fam')).toBe('personal')
    expect(clase('ret')).toBe('socio')
    expect(clase('band')).toBe('pendiente')
    expect(clase('c-band')).toBe('pendiente')
    expect(clase('c-emp')).toBe('empresa')
  })
  it('rubros', () => {
    expect(rubroDe('SUELDOS')).toBe('sueldos')
    expect(rubroDe('SERVICIOS', 'Telefonía: X')).toBe('tecnologia')
    expect(rubroDe('SERVICIOS', 'Luz, agua y gas')).toBe('proveedores')
    expect(rubroDe('SEGUROS')).toBe('seguros')
    expect(rubroDe('OTROS GASTOS', '', 'YPF ESTACION')).toBe('movilidad')
    expect(rubroDe('GASTOS BANCARIOS')).toBe('impuestos')
    expect(rubroDe('TARJETA DE CRÉDITO')).toBe('tarjeta')
    expect(rubroDe('IMPUESTOS Y CARGAS', 'Sindicato')).toBe('sueldos')
  })
})

describe('sin duplicar y conciliado', () => {
  const r = resumenPorMes(lineas, [MES])[0]
  it('el pago de la tarjeta con resumen no es costo: lo reemplazan sus consumos de empresa', () => {
    expect(r.pagoTarjeta).toBe(300_000_00)
    expect(r.tarjetaEmpresa).toBe(30_000_00)
    expect(r.empresa).toBe(1_000_000_00 + 50_000_00 - 5_000_00 + 20_000_00 + 30_000_00)
  })
  it('pendientes, personales, a cuenta y otros períodos fuera del costo', () => {
    expect(r.pendiente).toBe(7_000_00 + 15_000_00)
    expect(r.personal).toBe(40_000_00 + 250_000_00)
    expect(r.socio).toBe(60_000_00)
    expect(r.aCuenta).toBe(1_000_00 + 5_000_00)
    expect(r.otroPeriodo).toBe(80_000_00)
  })
  it('caja → costo del período cierra al centavo', () => {
    expect(r.pagado - r.pagoTarjeta + r.tarjetaEmpresa - r.otroPeriodo - r.aCuentaBanco - r.pendienteBanco).toBe(r.empresa)
  })
  it('habitual + extraordinario = empresa; rubros suman empresa', () => {
    expect(r.habitual + r.extraordinario).toBe(r.empresa)
    expect(Object.values(r.porRubro).reduce((a, x) => a + x, 0)).toBe(r.empresa)
  })
})

describe('desglose y análisis', () => {
  it('cada nivel del árbol suma su padre y termina en las líneas originales', () => {
    const t = arbol(lineas.filter((l) => l.clase === 'empresa'))
    const chequear = (n: ReturnType<typeof arbol>) => {
      if (n.hijos.length) expect(n.hijos.reduce((a, h) => a + h.total, 0)).toBe(n.total)
      expect(n.lineas.reduce((a, l) => a + l.importe_c, 0)).toBe(n.total)
      n.hijos.forEach(chequear)
    }
    chequear(t)
    let n = t; while (n.hijos.length) n = n.hijos[0]
    expect(n.lineas.length).toBeGreaterThan(0)
  })
  it('recurrente: categoría habitual o mismo proveedor en 3 meses', () => {
    const xs = marcarRecurrentes(['2026-07-01', '2026-08-01', '2026-09-01'].map((m, i) => lineaDeMovimiento(mov(`x${i}`, m.slice(0, 8) + '05', -100_00, 'PROVEEDORES', 'operativo', { quien: 'Mismo' }), new Set())!))
    expect(xs.every((l) => l.recurrente)).toBe(true)
    expect(lineas.find((l) => l.id === 's1')!.recurrente).toBe(true)
    expect(lineas.find((l) => l.id === 'p1')!.recurrente).toBe(false)
  })
  it('variaciones explican la diferencia contra la referencia', () => {
    const otro = lineaDeMovimiento(mov('p0', '2026-09-07', -10_000_00, 'PROVEEDORES', 'operativo', { quien: 'Proveedor p1' }), new Set())!
    const vs = variaciones([...lineas, otro], MES, ['2026-09-01'])
    const p = vs.find((v) => v.quien === 'Proveedor p1')!
    expect(p.diferencia).toBe(45_000_00 - 10_000_00)
  })
  it('duplicados: misma fecha, importe y proveedor', () => {
    const a = lineaDeMovimiento(mov('d1', '2026-10-09', -1_000_00, 'PROVEEDORES', 'operativo', { quien: 'Igual' }), new Set())!
    const b = { ...a, id: 'd2' }
    expect(posiblesDuplicados([a, b])).toHaveLength(1)
    expect(posiblesDuplicados(lineas)).toHaveLength(0)
  })
  it('personales por socio (sólo se muestran)', () => {
    const ps = personalesPorSocio(lineas)
    expect(ps.find((x) => x.socio === 'Socio A')!.personal).toBe(290_000_00)
    expect(ps.find((x) => x.socio === 'Socio B')!.retiros).toBe(60_000_00)
  })
})

describe('equilibrio', () => {
  const rubros = Object.fromEntries(RUBROS.map((r) => [r.k, 0])) as any
  it('no es el costo por hora cuando hay IIBB y DReI', () => {
    const k = { costo: 1_045_000, horas: 100, ingresos: 1_000_000, rubros: { ...rubros, iibb: 45_000 } }
    const eq = precioEquilibrio(k)!
    expect(eq).toBeCloseTo(1_000_000 / 0.955 / 100, 6)
    expect(eq).not.toBeCloseTo(k.costo / k.horas, 0)
    // Al precio de equilibrio, el resultado da cero.
    const ing = eq * 100
    expect(ing - (1_000_000 + ing * 0.045)).toBeCloseTo(0, 4)
  })
  it('sin horas o sin ingresos no hay equilibrio', () => {
    expect(precioEquilibrio({ costo: 1, horas: 0, ingresos: 1, rubros })).toBeNull()
    expect(precioEquilibrio({ costo: 1, horas: 1, ingresos: 0, rubros })).toBeNull()
  })
})

describe('privacidad', () => {
  const ruta = readFileSync('app/api/finanzas/gastos/route.ts', 'utf8')
  it('sesión del titular, sin service_role ni logs', () => {
    expect(ruta).toMatch(/clienteTitular\(req, 'ver_gastos'\)/)
    expect(ruta).not.toMatch(/service_role|SERVICE_ROLE|createAdmin|console\./)
    expect(ruta).toMatch(/force-dynamic/)
  })
  it('sin tablas nuevas: reutiliza movimientos, socios y tarjetas', () => {
    expect(ruta).not.toMatch(/\.insert\(|\.update\(|\.delete\(|\.upsert\(/)
  })
  it('sin alertas ni evaluaciones sobre gastos personales', () => {
    const ui = readFileSync('components/finanzas/Gastos.tsx', 'utf8').split('\n').filter((l) => !l.trim().startsWith('//')).join('\n')
    expect(ui).not.toMatch(/alerta|excesiv|recomend|advertencia/i)
  })
  it('el código no trae datos reales (nombres de comercios del titular)', () => {
    const lib = readFileSync('lib/finanzas/gastos.ts', 'utf8')
    expect(lib).not.toMatch(/\b\d{2}-\d{8}-\d\b/) // sin CUIT
  })
})

describe('liquidación anulada (regresión)', () => {
  it('un período anulado no es el resultado del mes aunque conserve un resultado vigente', async () => {
    const { liquidacionesVigentes } = await import('@/lib/finanzas/tablero')
    const r = liquidacionesVigentes([
      { id: 'p1', mes: '2026-08', estado: 'anulado', anulado_at: '2026-09-12', liquidacion_resultado_visual: [{ id: 'anulada', vigente: true, version: 1 }] },
      { id: 'p2', mes: '2026-08', estado: 'liquidada', liquidacion_resultado_visual: [{ id: 'buena', vigente: true, version: 1 }] },
      { id: 'p3', mes: '2026-09', estado: 'liquidada', liquidacion_resultado_visual: [{ id: 'v1', vigente: false, version: 1 }, { id: 'v3', vigente: true, version: 3 }] },
      { id: 'p4', mes: '2026-10', estado: 'anulado', liquidacion_resultado_visual: [{ id: 'sola-anulada', vigente: true, version: 1 }] },
    ])
    expect(r).toEqual([{ id: 'buena', mes: '2026-08' }, { id: 'v3', mes: '2026-09' }])
  })
})

describe('ruta del gerente (regresión)', () => {
  it('cada consulta del Promise.all llega a su variable (mismo orden)', () => {
    const src = readFileSync('app/api/finanzas/gerente/route.ts', 'utf8')
    const ini = src.indexOf('const [turnos,')
    const vars = src.slice(ini + 7, src.indexOf(']', ini)).split(',').map((s) => s.trim())
    const bloque = src.slice(ini, src.indexOf('\n    ])', ini))
    const nombres = Array.from(bloque.matchAll(/opcional\('([^']+)'/g)).map((m) => m[1])
    const esperado: Record<string, string> = {
      'las horas aprobadas': 'aprob', 'los costos por persona': 'costos', 'los gastos de supervisores': 'gastosSup', 'los saldos de facturas': 'saldos', 'los cobros': 'cobros',
      'las retenciones': 'retenciones', 'la facturación': 'facturas', 'las tarifas por hora de remito': 'tarifasRemito', 'los ajustes de ingreso': 'ajustes',
      'los gastos personales': 'personales', 'los pagos a proveedores': 'proveedores', 'el personal': 'personal', 'los socios': 'socios', 'la asignación de socios': 'asignados',
    }
    expect(vars[0]).toBe('turnos')
    expect(nombres.map((n) => esperado[n])).toEqual(vars.slice(1))
  })
  it('normalizarNombre colapsa espacios y no toca letras', async () => {
    const { normalizarNombre } = await import('@/lib/finanzas/gerente')
    expect(normalizarNombre('  Sosa   Gómez ')).toBe('sosa gomez')
  })
})

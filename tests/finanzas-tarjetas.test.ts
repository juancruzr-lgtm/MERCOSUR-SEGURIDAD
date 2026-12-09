// Resúmenes de tarjeta: lectura, controles, conciliación con el pago bancario, costo de la empresa
// sin duplicar y privacidad. TODOS los datos son ficticios.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import {
  bloqueantesTarjeta, comercioBase, conciliar, condicionComercio, cuotasPendientes, enPesos, leerResumenTarjeta, mesDelResumen, proponerPagos,
  REGLAS_BASE_TARJETA, suscripciones, tarjetaPorMes, tcDeResumenes, type ConsumoValuado, type ResumenBase,
} from '@/lib/finanzas/tarjetas'
import { clasificar, type Regla } from '@/lib/finanzas/clasificador'
import { calcularMes, type EntradaGerente } from '@/lib/finanzas/gerente'

const TEXTO = `Resumen N° VI00000000000000001
Tarjeta Crédito VISA BUSINESS
EMPRESA FICTICIA SRL Responsable inscripto CUIT Banco: 30-50000173-5
Resumen de tarjeta de credito VISA BUSINESS
Página 1 / 3
1.402.000,00
30,00
01-Oct-26 13-Oct-26 29-Oct-26 11-Nov-26 26-Nov-26 09-Dic-26
PAGO MINIMO LÍMITES
CONSOLIDADO PESOS DÓLARES
SALDO ANTERIOR 500.000,00 10,00
13-10-26 SU PAGO EN PESOS -500.000,00
13-10-26 SU PAGO EN USD -10,00
DETALLE DEL CONSUMO
FECHA REFERENCIA CUOTA COMPROBANTE PESOS DÓLARES
03-10-26 K NUBE FICTICIA USD 25,00 409005 25,00
05-10-26 * ASEGURADORA EJEMPLO SE0000001-310-000 006836 100.000,00
12-10-26 * TIENDA UNO 01/03 000628 300.000,00
TARJETA 1111 Total Consumos de TITULAR UNO 400.000,00 25,00
Resumen N° VI00000000000000001
Página 2 / 3
DETALLE DEL CONSUMO
15-05-26 * COMERCIO DOS 06/09 595039 450.000,00
16-10-26 K DELIVERY*PARRILLA X 003614 500.000,00
23-10-26 K DELIVERY*PARRILLA X 229626 -50.000,00
20-10-26 STREAM PLUS 87448097 USD 5,00 792738 5,00
TARJETA 2222 Total Consumos de TITULAR DOS 900.000,00 5,00
29-10-26 IMPUESTO DE SELLOS $ 1.000,00
29-10-26 COMISIÓN MANT DE CTA. 50.000,00
29-10-26 DB.RG 5617 30% ( 150000,00 ) 51.000,00
TOTAL A PAGAR 1.402.000,00 30,00
Cuotas a vencer:
Noviembre/26 Diciembre/26 Enero/27
$400.000,00$400.000,00 $50.000,00
A partir de Febrero/27 $50.000,00
Las nuevas comisiones vigentes a partir de noviembre 2026 son: Renovación`

describe('lectura del resumen', () => {
  const l = leerResumenTarjeta(TEXTO)
  it('fechas del ciclo, totales, saldo anterior y pagos', () => {
    expect(l.errores).toEqual([])
    expect(l.resumen).toMatchObject({ emisor: 'galicia_visa_business', cierre_anterior: '2026-10-01', vencimiento_anterior: '2026-10-13', cierre: '2026-10-29', vencimiento: '2026-11-11',
      proximo_cierre: '2026-11-26', proximo_vencimiento: '2026-12-09', saldo_anterior_ars_c: 50_000_000, saldo_anterior_usd_c: 1000, pagos_ars_c: -50_000_000, pagos_usd_c: -1000,
      total_ars_c: 140_200_000, total_usd_c: 3000 })
    expect(l.control).toMatchObject({ cierraTotal: true, cierraUsd: true, cierraTarjetas: true })
  })
  it('consumos por tarjeta, cuotas, moneda, reintegros y cargos del resumen', () => {
    expect(l.titulares.map((t) => t.tarjeta)).toEqual(['1111', '2222'])
    const [nube, aseg, tienda, cuotaVieja, deliv, reint, stream, sellos, comision, perc] = l.consumos
    expect(nube).toMatchObject({ tarjeta: '1111', ars_c: 0, usd_c: 2500, moneda_origen: 'USD', marca: 'K', tipo: 'consumo' })
    expect(aseg).toMatchObject({ tarjeta: '1111', ars_c: 10_000_000, usd_c: 0 })
    expect(tienda).toMatchObject({ cuota: 1, cuotas: 3, comprobante: '000628' })
    expect(cuotaVieja).toMatchObject({ tarjeta: '2222', fecha: '2026-05-15', cuota: 6, cuotas: 9 })
    expect(deliv.ars_c + reint.ars_c).toBe(45_000_000)
    expect(stream).toMatchObject({ usd_c: 500, tarjeta: '2222' })
    expect([sellos.tipo, comision.tipo, perc.tipo]).toEqual(['impuesto', 'comision', 'impuesto'])
    expect([sellos.tarjeta, perc.ars_c]).toEqual([null, 5_100_000])
  })
  it('cuotas a vencer que informa el banco', () => {
    expect(l.resumen!.cuotas_a_vencer).toEqual([
      { mes: '2026-11-01', importe_c: 40_000_000 }, { mes: '2026-12-01', importe_c: 40_000_000 }, { mes: '2027-01-01', importe_c: 5_000_000 }, { mes: '2027-02-01', importe_c: 5_000_000, desde: true }])
  })
  it('si no cierra (total o subtotal de tarjeta), es bloqueante: no se importa nada', () => {
    const malo = leerResumenTarjeta(TEXTO.replace('TOTAL A PAGAR 1.402.000,00', 'TOTAL A PAGAR 1.402.000,01'))
    expect(bloqueantesTarjeta(malo).length).toBeGreaterThan(0)
    const malo2 = leerResumenTarjeta(TEXTO.replace('12-10-26 * TIENDA UNO 01/03 000628 300.000,00', '12-10-26 * TIENDA UNO 01/03 000628 300.000,10'))
    expect(bloqueantesTarjeta(malo2).some((e) => /no suman|no cierra/.test(e))).toBe(true)
  })
  it('un archivo que no es resumen de tarjeta se rechaza', () => {
    expect(bloqueantesTarjeta(leerResumenTarjeta('Resumen de Cuenta Corriente\nMovimientos'))).not.toEqual([])
  })
  it('comercio sin identificadores variables, y regla de comercio que lo reconoce', () => {
    expect(comercioBase('NUBE FICTICIA USD 25,00')).toBe('NUBE FICTICIA')
    expect(comercioBase('ASEGURADORA EJEMPLO SE0000001-310-000')).toBe('ASEGURADORA EJEMPLO')
    expect(comercioBase('REDSOCIAL *886YZ7SHC4 USD 26,57')).toBe('REDSOCIAL')
    const cond = condicionComercio('ASEGURADORA EJEMPLO SE0000001-310-000')
    expect(new RegExp(cond.re, 'i').test('ASEGURADORA EJEMPLO SE0000099-060-000')).toBe(true)
  })
})

describe('clasificación por reglas de tarjeta', () => {
  const reglas: Regla[] = [
    ...REGLAS_BASE_TARJETA.map((r, i) => ({ id: `b${i}`, prioridad: 5, banco: 'tarjeta' as const, condicion: r.condicion, categoria: r.categoria, detalle: r.detalle, tratamiento: r.tratamiento })),
    { id: 'banco', prioridad: 1, banco: 'todos', condicion: { re: 'ASEGURADORA' }, categoria: 'SEGUROS', tratamiento: 'operativo' },
    { id: 't1', prioridad: 15, banco: 'tarjeta', condicion: condicionComercio('ASEGURADORA EJEMPLO SE1'), categoria: 'SEGUROS', detalle: 'Seguros', tratamiento: 'operativo' },
  ]
  it('sólo las reglas «tarjeta» aplican a consumos de tarjeta (y no a movimientos del banco)', () => {
    const k = clasificar({ fecha: '2026-10-05', importe: 1, descripcion: 'ASEGURADORA EJEMPLO SE0000001-310-000' }, reglas, 'tarjeta')
    expect(k.reglaId).toBe('t1')
    expect(clasificar({ fecha: '2026-10-05', importe: -1, descripcion: 'ASEGURADORA EJEMPLO' }, reglas, 'galicia').reglaId).toBe('banco')
  })
  it('comisiones y sellos = gastos bancarios; percepciones = a cuenta; lo demás, a la bandeja sin regla', () => {
    const c = (d: string) => clasificar({ fecha: '2026-10-29', importe: 1, descripcion: d }, reglas, 'tarjeta')
    expect(c('COMISIÓN MANT DE CTA.').categoria).toBe('GASTOS BANCARIOS')
    expect(c('IMPUESTO DE SELLOS $').categoria).toBe('GASTOS BANCARIOS')
    expect(c('DB.RG 5617 30% ( 150000,00 )').categoria).toBe('IMPUESTOS A CUENTA')
    expect(c('IIBB PERCEP-SANT 3,00%( 1,00)').categoria).toBe('IMPUESTOS A CUENTA')
    expect(c('DELIVERY*PARRILLA X')).toMatchObject({ estado: 'bandeja', motivoBandeja: 'sin_regla' })
  })
})

const R1: ResumenBase = { id: 'r1', emisor: 'galicia_visa_business', cierre: '2026-09-30', vencimiento: '2026-10-13', cierre_anterior: '2026-09-01', total_ars_c: 50_000_000, total_usd_c: 1000 }
const R2: ResumenBase = { id: 'r2', emisor: 'galicia_visa_business', cierre: '2026-10-29', vencimiento: '2026-11-11', cierre_anterior: '2026-10-01', total_ars_c: 140_200_000, total_usd_c: 3000 }

describe('conciliación con el pago bancario', () => {
  const movs = [
    { id: 'p1', fecha: '2026-10-13', importe_c: -50_000_000, categoria: 'TARJETA DE CRÉDITO' },
    { id: 'u1', fecha: '2026-10-13', importe_c: -1_500_000, categoria: 'TARJETA DE CRÉDITO' }, // 10 US$ a 1.500
    { id: 'p2', fecha: '2026-11-11', importe_c: -140_200_000, categoria: 'TARJETA DE CRÉDITO' },
    { id: 'u2', fecha: '2026-11-11', importe_c: -4_800_000, categoria: 'TARJETA DE CRÉDITO' }, // 30 US$ a 1.600
    { id: 'otro', fecha: '2026-11-11', importe_c: -999, categoria: 'TARJETA DE CRÉDITO' }, // TC absurdo: no
  ]
  const pagos = proponerPagos([R2, R1], movs)
  it('pesos por importe exacto, dólares por tipo de cambio razonable el mismo día; cada débito una vez', () => {
    expect(pagos.map((p) => `${p.resumen_id}:${p.parte}:${p.movimiento_id}`).sort()).toEqual(['r1:dolares:u1', 'r1:pesos:p1', 'r2:dolares:u2', 'r2:pesos:p2'])
    expect(proponerPagos([R1], movs, new Set(['p1'])).some((p) => p.parte === 'pesos')).toBe(false)
  })
  it('la parte en dólares no toma el débito de otra marca; si hay dos candidatos iguales, queda sin vincular', () => {
    const base = [
      { id: 'p', fecha: '2026-11-11', importe_c: -140_200_000, categoria: 'TARJETA DE CRÉDITO', detalle: 'Pago Visa Empresa' },
      { id: 'mc', fecha: '2026-11-11', importe_c: -1_400_000, categoria: 'TARJETA DE CRÉDITO', detalle: 'Tarjeta Mastercard' },
      { id: 'v', fecha: '2026-11-11', importe_c: -4_700_000, categoria: 'TARJETA DE CRÉDITO', detalle: 'Pago Visa Empresa' },
    ]
    expect(proponerPagos([R2], base).find((p) => p.parte === 'dolares')?.movimiento_id).toBe('v')
    const dos = [...base, { id: 'v2', fecha: '2026-11-11', importe_c: -4_900_000, categoria: 'TARJETA DE CRÉDITO', detalle: 'Pago Visa Empresa' }]
    expect(proponerPagos([R2], dos).some((p) => p.parte === 'dolares')).toBe(false)
  })
  it('conciliado y tipo de cambio efectivo; sin pago = pendiente; el no pagado usa el último TC (estimado)', () => {
    const c1 = conciliar(R1, pagos), c2 = conciliar(R2, pagos)
    expect(c1).toMatchObject({ estado: 'conciliado', tc: 1500, diferenciaPesos: 0, fechaPago: '2026-10-13' })
    expect(c2.tc).toBe(1600)
    const R3 = { ...R2, id: 'r3', cierre: '2026-11-26', vencimiento: '2026-12-09', cierre_anterior: '2026-10-29' }
    const conc = new Map([[R1.id, c1], [R2.id, c2], [R3.id, conciliar(R3, pagos)]])
    expect(conc.get('r3')!.estado).toBe('pendiente')
    expect(tcDeResumenes([R1, R2, R3], conc).get('r3')).toEqual({ tc: 1600, estimado: true })
    expect(enPesos({ ars_c: 100, usd_c: 250 }, 1600)).toBe(400_100)
  })
  it('mes de costo = centro del ciclo (un cierre del 1/10 es de septiembre)', () => {
    expect(mesDelResumen({ cierre: '2026-10-01', cierre_anterior: '2026-08-27' })).toBe('2026-09-01')
    expect(mesDelResumen({ cierre: '2026-10-29', cierre_anterior: '2026-10-01' })).toBe('2026-10-01')
  })
})

const cv = (x: Partial<ConsumoValuado>): ConsumoValuado => ({ id: Math.random().toString(36), resumen_id: 'r2', mes: '2026-10-01', tipo: 'consumo', tarjeta: '1111', fecha: '2026-10-05', comercio: 'X', base: 'X',
  cuota: null, cuotas: null, ars_c: 0, usd_c: 0, moneda_origen: null, pesos_c: 0, tcEstimado: false, categoria: null, detalle: null, tratamiento: 'bandeja', estado: 'bandeja', origen: null, socio_id: null, ...x })

describe('costo de la empresa sin duplicar el pago', () => {
  const consumos = [
    cv({ pesos_c: 4_000_000, tratamiento: 'operativo', categoria: 'SERVICIOS' }),
    cv({ pesos_c: 5_100_000, tratamiento: 'operativo', categoria: 'IMPUESTOS A CUENTA', tipo: 'impuesto' }),
    cv({ pesos_c: 90_000_000, tratamiento: 'personal', categoria: 'GASTOS PERSONALES DE LA FAMILIA' }),
    cv({ pesos_c: 1_000_000, tratamiento: 'bandeja' }),
  ]
  it('por mes: empresa, personal, a cuenta y sin clasificar', () => {
    expect(tarjetaPorMes(consumos)).toEqual([{ mes: '2026-10-01', empresa: 4_000_000, personal: 90_000_000, socio: 0, bandeja: 1_000_000, aCuenta: 5_100_000, total: 100_100_000 }])
  })
  it('el tablero saca el pago bancario de la estructura y suma sólo lo de la empresa y lo sin clasificar', () => {
    const e: EntradaGerente = {
      meses: ['2026-10-01'], mesEnCurso: '2026-12-01', hoy: '2026-12-09', turnos: [{ mes: '2026-10-01', cliente: 'A', usuario_id: 'u', horas: 100 }], horasFacturadas: [],
      ingresos: [{ mes: '2026-10-01', cliente: 'A', ingresos: 1_000_000_000 }], ajustes: [], costos: [{ mes: '2026-10-01', usuario_id: 'u', bloque: 'vigilador', sueldo_c: 100_000_000, extras_c: 0 }],
      resultado: [{ mes: '2026-10-01', estructura: { v: 120_000_000, nat: 'real', fuente: '' }, aguinaldo: { v: 0, nat: 'real', fuente: '' }, otros: { v: 0, nat: 'real', fuente: '' }, drei: { v: 0, nat: 'real', fuente: '' }, iibb: { v: 0, nat: 'real', fuente: '' }, ingresos: { v: 1_000_000_000, nat: 'real', fuente: '' }, cargas: { v: null, nat: 'falta', fuente: '' } } as any],
      flujo: [], gastosSupervisores: [], saldos: [], plazos: {}, cobros: [], facturas: [], personales: [],
      tarjeta: { pagos: [{ mes: '2026-10-01', importe_c: -100_100_000 }], consumos: tarjetaPorMes(consumos) },
    }
    const k = calcularMes('2026-10-01', e)!.costo
    expect(k.estructuraAnterior).toBe(120_000_000)
    expect(k.tarjetaPagada).toBe(100_100_000)
    expect(k.rubros.estructura).toBe(120_000_000 - 100_100_000 + 4_000_000 + 1_000_000)
    expect(k.tarjetaPersonal).toBe(90_000_000)
    // Sin datos de tarjeta, el cálculo queda igual que antes (regresión).
    const sin = calcularMes('2026-10-01', { ...e, tarjeta: undefined })!.costo
    expect(sin.rubros.estructura).toBe(120_000_000)
    expect(sin.tarjetaPagada).toBe(0)
  })
})

describe('suscripciones y cuotas', () => {
  it('mismo comercio sin cuotas en dos resúmenes = suscripción; cuotas restantes del último resumen', () => {
    const cs = [cv({ base: 'STREAM PLUS', pesos_c: 800_000, resumen_id: 'r1' }), cv({ base: 'STREAM PLUS', pesos_c: 800_000, resumen_id: 'r2' }), cv({ base: 'UNA VEZ', pesos_c: 1, resumen_id: 'r2' }),
      cv({ base: 'TIENDA', pesos_c: 10_000_000, cuota: 1, cuotas: 3, resumen_id: 'r2' })]
    expect(suscripciones(cs).map((s) => [s.base, s.resumenes, s.promedio_c])).toEqual([['STREAM PLUS', 2, 800_000]])
    expect(cuotasPendientes(cs, 'r2').map((c) => [c.base, c.restantes, c.pendiente_c])).toEqual([['TIENDA', 2, 20_000_000]])
  })
})

describe('privacidad', () => {
  const ruta = readFileSync('app/api/finanzas/tarjetas/route.ts', 'utf8')
  const mig = readFileSync('supabase/migrations/20270117100000_finanzas_tarjetas.sql', 'utf8')
  it('la ruta usa la sesión del titular, nunca service_role, y no escribe datos en logs', () => {
    expect(ruta).toMatch(/clienteTitular\(req/)
    expect(ruta).not.toMatch(/service_role|SERVICE_ROLE|createAdmin|supabaseAdmin/)
    expect(ruta).not.toMatch(/console\.(log|info|warn|error)/)
  })
  it('comercio y titular se guardan cifrados; la escritura es sólo por RPC con fin_exigir', () => {
    expect(ruta).toMatch(/comercio_cifrado: k\.cifrar\(/)
    expect(ruta).toMatch(/titular_cifrado: k\.cifrar\(/)
    expect(mig).not.toMatch(/grant (insert|update|delete)[^;]*fin_tarjeta/i)
    expect(mig).not.toMatch(/to anon/i)
    const rpcs = Array.from(mig.matchAll(/create or replace function public\.(fin_tarjeta_[a-z_]+)\(/g)).map((m) => m[1]).filter((n) => n !== 'fin_tarjeta_consumo_registrar_cambio')
    expect(rpcs.length).toBeGreaterThanOrEqual(5)
    for (const n of rpcs) expect(mig.slice(mig.indexOf(`function public.${n}(`)).split('$fn$')[1]).toMatch(/perform public\.fin_exigir\(\)/)
  })
  it('las tablas nuevas tienen RLS forzada del titular y la restrictiva de baja', () => {
    expect(mig).toMatch(/force row level security/)
    expect(mig).toMatch(/using \(public\.fin_puede_actual\(\)\)/)
    expect(mig).toMatch(/acceso_habilitado_actual/)
  })
  it('sin alertas ni evaluaciones sobre gastos personales', () => {
    const ui = readFileSync('components/finanzas/Tarjetas.tsx', 'utf8').split('\n').filter((l) => !l.trim().startsWith('//')).join('\n')
    expect(ui).not.toMatch(/alerta|excesiv|recomend|advertencia/i)
  })
})

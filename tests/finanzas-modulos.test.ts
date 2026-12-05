// Finanzas (F1) — lectores, identidad/dedup, clasificador, pareo, cifrado, importación y costos.
// TODOS los datos son ficticios: ningún nombre, CUIT, cuenta ni importe real.
import { describe, expect, it } from 'vitest'
import { randomBytes } from 'node:crypto'
import { aCentavos, leerGaliciaPdfTexto, leerGaliciaCsv, leerMunicipalBee, leerListadoEcheqs, numeroChequeEnDescripcion } from '@/lib/finanzas/lectores'
import { numerar, unir } from '@/lib/finanzas/dedup'
import { clasificar, condicionDesdeMovimiento, contraparte, cuitsEn, proponerPares, type Regla } from '@/lib/finanzas/clasificador'
import { clavesDesde, cifrar, descifrar, cifrarBytes, descifrarBytes, huella, SinClave } from '@/lib/finanzas/cifrado'
import { bloqueantes, metricas, prepararLote } from '@/lib/finanzas/importacion'
import { cargasDelMes, equilibrioBase, equilibrioProyectado, equilibrioReal } from '@/lib/finanzas/costos'

const PDF = `Resumen de Cuenta Corriente en Pesos
Acuerdo de descubierto $ 1.000,00 T.N.A. 50,00 % Vencimiento 31/12/2027
Movimientos
Fecha Descripción Origen Crédito Débito Saldo
01/10/26 TRANSFERENCIA DE TERCEROS
CLIENTE FICTICIO SA
30-11111111-7
1000,00 1.100,00
02/10/26 PAGO A PROVEEDORES
COMERCIO DEMO
-200,00 900,00
02/10/26 IMP. DEB. LEY 25413 -1,20 898,80
Página 1
Total $ 1.000,00 $ 201,20 $ 898,80
`

describe('lectores', () => {
  it('aCentavos entiende formato argentino y signo final', () => {
    expect(aCentavos('1.234,56')).toBe(123456)
    expect(aCentavos('-10,00')).toBe(-1000)
    expect(aCentavos('10,00-')).toBe(-1000)
  })
  it('Galicia PDF: movimientos, saldo línea a línea, totales del banco y acuerdo', () => {
    const l = leerGaliciaPdfTexto(PDF)
    expect(l.errores).toEqual([])
    expect(l.movimientos.map((m) => m.importe)).toEqual([100000, -20000, -120])
    expect(l.movimientos[0].descripcion).toContain('CLIENTE FICTICIO SA')
    expect(l.control.okSaldo).toBe(3)
    expect(l.control.acuerdo?.monto).toBe(100000)
  })
  it('Galicia PDF: un total que no cierra es bloqueante (no se importa nada)', () => {
    const l = leerGaliciaPdfTexto(PDF.replace('$ 1.000,00 $ 201,20', '$ 1.000,00 $ 999,99'))
    expect(bloqueantes(l).length).toBeGreaterThan(0)
  })
  it('Galicia PDF: un archivo que no es resumen se rechaza', () => {
    expect(bloqueantes(leerGaliciaPdfTexto('hola')).length).toBe(1)
  })
  it('Galicia CSV del más nuevo al más viejo queda cronológico y verifica saldo', () => {
    const csv = 'Fecha;Descripción;Débitos;Créditos;Saldo\n02/10/2026;PAGO;200,00;;900,00\n01/10/2026;TRANSFERENCIA;;1000,00;1.100,00\n'
    const l = leerGaliciaCsv(csv)
    expect(l.movimientos.map((m) => m.fecha)).toEqual(['2026-10-01', '2026-10-02'])
    expect(l.errores).toEqual([])
  })
  it('Municipal BEE: código de operación y comprobante', () => {
    const csv = 'Fecha;Monto;Comprobante;Descripcion;Saldo\n01/10/2026;-50,00;123;  4021-TRANSFERENCIA ;950,00\n'
    const l = leerMunicipalBee(csv)
    expect(l.movimientos[0].codigo).toBe('4021')
    expect(l.movimientos[0].comprobante).toBe('123')
  })
  it('listado de eCheqs y número de cheque en la descripción', () => {
    const t = 'Datos del cheque;;;;\nNº de cheque;Recibido de;CUIT;Fecha de pago;Importe;Estado\n00012345;LIBRADOR DEMO;30-22222222-7;15/10/2026;500,00;ACREDITADO\n'
    const r = leerListadoEcheqs(t)
    expect(r.cheques[0]).toMatchObject({ numero: '00012345', cuit: '30222222227', importe: 50000, fechaPago: '2026-10-15' })
    expect(numeroChequeEnDescripcion('G. DE ECHEQ 30 DIAS Q00012345 | X')).toBe('12345')
  })
})

describe('identidad y dedup (PDF/CSV, períodos superpuestos, orden distinto)', () => {
  const m = (fecha: string, importe: number, saldo: number | null, origen: string) => ({ fecha, importe, saldo, origenArchivo: origen })
  it('n cuenta repeticiones del mismo (fecha, importe) en el día', () => {
    expect(numerar([m('2026-10-01', -100, 900, 'a'), m('2026-10-01', -100, 800, 'a')]).map((x) => x.n)).toEqual([1, 2])
  })
  it('dos archivos que se pisan no duplican y el saldo verifica', () => {
    const pdf = [m('2026-10-01', 1000, 1100, 'pdf'), m('2026-10-02', -200, 900, 'pdf')]
    const csv = [m('2026-10-02', -200, 900, 'csv'), m('2026-10-03', -50, 850, 'csv')].reverse()
    const u = unir([pdf, csv])
    expect(u.movimientos.length).toBe(3)
    expect(u.duplicados.length).toBe(1)
    expect(u.conflictos).toEqual([])
    expect(u.cortes).toEqual([])
  })
  it('mismo movimiento con saldo distinto = conflicto', () => {
    const u = unir([[m('2026-10-01', -1, 10, 'a')], [m('2026-10-01', -1, 11, 'b')]])
    expect(u.conflictos.length).toBe(1)
  })
  it('día incompleto en un archivo: se conserva la versión más completa', () => {
    const a = [m('2026-10-01', -1, 9, 'a')]
    const b = [m('2026-10-01', -1, 9, 'b'), m('2026-10-01', -2, 7, 'b')]
    const u = unir([a, b])
    expect(u.movimientos.length).toBe(2)
    expect(u.diasDistintos[0].dia).toBe('2026-10-01')
  })
})

const R = (x: Partial<Regla> & { id: string }): Regla => ({ prioridad: 50, banco: 'todos', condicion: {}, categoria: 'X', tratamiento: 'operativo', ...x })

describe('clasificador', () => {
  const reglas: Regla[] = [
    R({ id: 'cobro', prioridad: 10, condicion: { cuit: '30-11111111-7' }, signo: '+', categoria: 'INGRESOS', detalle: 'COBRO {contraparte}' }),
    R({ id: 'socio', prioridad: 20, condicion: { nombre: 'SOCIO DEMO' }, signo: '-', categoria: 'SOCIOS', tratamiento: 'socio' }),
    R({ id: 'amb', prioridad: 30, condicion: { comercio: '^SUPER' }, categoria: 'GASTOS', aBandeja: true, motivoBandeja: 'comercio_ambiguo' }),
    R({ id: 'vacia', prioridad: 1, condicion: {}, categoria: 'NUNCA' }),
  ]
  it('primera regla por prioridad; {contraparte}; una regla vacía nunca aplica', () => {
    const k = clasificar({ fecha: '2026-10-01', importe: 100, descripcion: 'TRANSFERENCIA | CLIENTE FICTICIO SA | 30-11111111-7' }, reglas, 'galicia')
    expect(k).toMatchObject({ estado: 'clasificado', reglaId: 'cobro', detalle: 'COBRO CLIENTE FICTICIO SA' })
  })
  it('socio: clasificado, sin bandeja ni alerta', () => {
    const k = clasificar({ fecha: '2026-10-01', importe: -100, descripcion: 'TRANSFERENCIA | SOCIO DEMO' }, reglas, 'galicia')
    expect(k).toMatchObject({ estado: 'clasificado', tratamiento: 'socio' })
  })
  it('comercio ambiguo va a la bandeja con sugerencia; sin regla, bandeja sin_regla', () => {
    expect(clasificar({ fecha: '2026-10-01', importe: -5, descripcion: 'COMPRA | SUPER DEMO' }, reglas, 'galicia')).toMatchObject({ estado: 'bandeja', motivoBandeja: 'comercio_ambiguo', sugerencia: 'GASTOS' })
    expect(clasificar({ fecha: '2026-10-01', importe: -5, descripcion: 'OTRA COSA' }, reglas, 'galicia').motivoBandeja).toBe('sin_regla')
  })
  it('el signo de la regla se respeta', () => {
    expect(clasificar({ fecha: '2026-10-01', importe: -100, descripcion: 'X | Y | 30-11111111-7' }, reglas, 'galicia').reglaId).not.toBe('cobro')
  })
  it('regla desde un movimiento confirmado y su reaplicación', () => {
    const mov = { fecha: '2026-10-01', importe: -7, descripcion: 'DEBITO AUTOMATICO | SERVICIO DEMO (X) | 20-33333333-4' }
    expect(condicionDesdeMovimiento(mov, 'cuit')).toEqual({ cuit: '20333333334' })
    const cond = condicionDesdeMovimiento(mov, 'comercio')!
    expect(clasificar(mov, [R({ id: 'n', condicion: cond, categoria: 'SERVICIOS' })], 'galicia').reglaId).toBe('n')
    expect(contraparte(mov.descripcion)).toBe('SERVICIO DEMO (X)')
    expect(cuitsEn('a 20-33333333-4 b')).toEqual(['20333333334'])
  })
})

describe('pareo entre cuentas propias', () => {
  it('débito ↔ crédito de otra cuenta, mismo importe, 0 a 3 días; cada uno se usa una vez; gana el más cercano', () => {
    const p = proponerPares([
      { id: 'd', cuentaId: 'G', fecha: '2026-10-01', importe: -500, tratamiento: 'traspaso_propio' },
      { id: 'c-lejos', cuentaId: 'M', fecha: '2026-10-03', importe: 500, tratamiento: 'bandeja', motivoBandeja: 'credito_sin_ordenante' },
      { id: 'c-cerca', cuentaId: 'M', fecha: '2026-10-01', importe: 500, tratamiento: 'bandeja', motivoBandeja: 'credito_sin_ordenante' },
      { id: 'misma', cuentaId: 'G', fecha: '2026-10-01', importe: 500, tratamiento: 'traspaso_propio' },
      { id: 'otro', cuentaId: 'M', fecha: '2026-10-01', importe: 500, tratamiento: 'operativo' },
    ])
    expect(p).toEqual([['d', 'c-cerca']])
  })
  it('fuera de ventana o crédito anterior al débito: no parea', () => {
    expect(proponerPares([
      { id: 'd', cuentaId: 'G', fecha: '2026-10-05', importe: -1, tratamiento: 'traspaso_propio' },
      { id: 'c', cuentaId: 'M', fecha: '2026-10-04', importe: 1, tratamiento: 'traspaso_propio' },
    ])).toEqual([])
  })
})

describe('cifrado', () => {
  const env = { FIN_CLAVES: JSON.stringify({ v1: randomBytes(32).toString('base64'), v2: randomBytes(32).toString('base64') }), FIN_CLAVE_ACTIVA: 'v1' }
  it('ida y vuelta; IV distinto cada vez; sin clave = SinClave', () => {
    const c = clavesDesde(env)
    const a = cifrar('texto ficticio', c), b = cifrar('texto ficticio', c)
    expect(a).not.toBe(b)
    expect(descifrar(a, c)).toBe('texto ficticio')
    expect(() => clavesDesde({})).toThrow(SinClave)
  })
  it('rotación: lo cifrado con v1 se lee con v2 activa; sin v1 ya no', () => {
    const v1 = cifrar('x', clavesDesde(env))
    expect(descifrar(v1, clavesDesde({ ...env, FIN_CLAVE_ACTIVA: 'v2' }))).toBe('x')
    const soloV2 = { FIN_CLAVES: JSON.stringify({ v2: JSON.parse(env.FIN_CLAVES).v2 }), FIN_CLAVE_ACTIVA: 'v2', FIN_CLAVE_HMAC: 'v2' }
    expect(() => descifrar(v1, clavesDesde(soloV2))).toThrow()
    // La huella no cambia al rotar la clave activa (usa la versión fija FIN_CLAVE_HMAC=v1).
    expect(huella('30111111117', clavesDesde({ ...env, FIN_CLAVE_ACTIVA: 'v2' }))).toBe(huella('30111111117', clavesDesde(env)))
  })
  it('un texto alterado no descifra (GCM)', () => {
    const c = clavesDesde(env), t = cifrar('x', c).split(':')
    t[3] = Buffer.from('y').toString('base64')
    expect(() => descifrar(t.join(':'), c)).toThrow()
  })
  it('bytes y huella normalizada', () => {
    const c = clavesDesde(env), bytes = randomBytes(100)
    expect(descifrarBytes(cifrarBytes(bytes, c), c).equals(bytes)).toBe(true)
    expect(huella('30-11111111-7', c)).toBe(huella('30111111117', c))
    expect(huella('30111111117', c)).not.toContain('3011111111')
  })
  it('clave mal formada se rechaza', () => {
    expect(() => clavesDesde({ FIN_CLAVES: JSON.stringify({ v1: 'corta' }) })).toThrow(/32 bytes/)
  })
})

describe('importación (lote a guardar)', () => {
  const k = { cifrar: (t: string) => 'C(' + t.length + ')', huella: () => 'H' }
  it('el lote no lleva texto en claro; resumen y días incompletos', () => {
    const l = leerGaliciaPdfTexto(PDF)
    const p = prepararLote(l, 'galicia', [R({ id: 'cobro', condicion: { cuit: '30111111117' }, signo: '+', categoria: 'INGRESOS' })], k, [{ fecha: '2026-10-02', cantidad: 3 }])
    expect(JSON.stringify(p.filas)).not.toMatch(/CLIENTE|COMERCIO|30-?11111111/)
    expect(p.filas[0]).toMatchObject({ estado: 'clasificado', origen: 'regla', cuit_hmac: 'H' })
    expect(p.resumen).toMatchObject({ leidos: 3, clasificados: 1, bandeja: 2 })
    expect(p.diasDistintos).toEqual([{ dia: '2026-10-02', enBase: 3, enArchivo: 2 }])
  })
  it('métricas por cantidad y por importe', () => {
    const r = metricas([{ importe_c: 100, estado: 'clasificado', origen: 'regla' }, { importe_c: -300, estado: 'bandeja', origen: null }], 2)
    expect(r.automatizacion).toEqual({ n: 50, importe: 25 })
    expect(r.pendientes).toMatchObject({ n: 1, pct_importe: 75 })
    expect(r.cobertura.n).toBe(100)
  })
})

describe('costos y equilibrio', () => {
  const base = { horas: 1000, sueldoRem: 600, sueldoNr: 100, extras: 50, cargas: 200, aguinaldo: 50, otros: 20, indirecto: 30, estructura: 100, tIibb: 0.03, tDrei: 0.01 }
  it('equilibrio real del mes', () => {
    const r = equilibrioReal({ horas: 100, ingreso: 2000, sueldo: 800, extras: 0, cargas: 200, aguinaldo: 0, otros: 0, indirecto: 0, estructura: 400, drei: 20, iibb: 60 })
    expect(r.equilibrio).toBeCloseTo(14.8)
    expect(r.margen).toBeCloseTo(0.26)
  })
  it('suba 0 = base; la suba no se aplica a la estructura ni al no remunerativo con suba propia', () => {
    expect(equilibrioProyectado(base, { subaRem: 0, subaNr: 0 }).equilibrio).toBeCloseTo(equilibrioBase(base).equilibrio)
    const p = equilibrioProyectado(base, { subaRem: 0.1, subaNr: 0 })
    expect(p.componentes.estructura).toBe(100)
    expect(p.componentes.nr).toBe(100)
    expect(p.componentes.rem).toBeCloseTo(660)
    expect(p.factor).toBeGreaterThan(1)
    expect(p.factor).toBeLessThan(1.1)
  })
  it('cargas: F.931 real; si falta, estimado rotulado; si no hay base, falta', () => {
    expect(cargasDelMes(100, 30, 0.2)).toEqual({ valor: 30, naturaleza: 'real' })
    expect(cargasDelMes(100, null, 0.2)).toEqual({ valor: 20, naturaleza: 'estimado' })
    expect(cargasDelMes(100, null, null).naturaleza).toBe('falta')
  })
})

describe('BEE: formatos de fecha y reportes sin saldo', () => {
  it('reporte con «Fecha Valor» en MM/DD/AAAA: fechas correctas', async () => {
    const { leerMunicipalBee } = await import('@/lib/finanzas/lectores')
    const t = 'Cuenta;CUIT Cuenta;Fecha;Fecha Valor;Monto;Descripción;Saldo\nCC $ 1;30000000007;11/27/2026;11/27/2026;100,00;281-Créd. Demo;200,00\nCC $ 1;30000000007;11/28/2026;11/28/2026;-50,00;796 - H2H-Débito por Compra;150,00\n'
    const r = leerMunicipalBee(t)
    expect(r.movimientos.map((m) => m.fecha)).toEqual(['2026-11-27', '2026-11-28'])
    expect(r.movimientos[1].codigo).toBe('796')
  })
  it('un listado sin saldo no se importa', async () => {
    const { leerMunicipalBee } = await import('@/lib/finanzas/lectores')
    const r = leerMunicipalBee('Cuenta;CUIT Cuenta;Fecha;Fecha Valor;Monto;Descripción\nCC $ 1;30000000007;11/27/2026;11/27/2026;100,00;281-Créd. Demo\n')
    expect(r.movimientos).toHaveLength(0)
    expect(r.errores[0]).toMatch(/saldo/)
  })
})

describe('Galicia CSV: movimientos pendientes', () => {
  it('«Pendiente» no se importa y avisa sin bloquear', async () => {
    const { leerGaliciaCsv } = await import('@/lib/finanzas/lectores')
    const { bloqueantes } = await import('@/lib/finanzas/importacion')
    const t = '"Fecha";"Descripción";"Débitos";"Créditos";"Tipo de Movimiento";"Saldo"\n"24/11/2026";"Demo";"0";"100,00";"Imputado";"200,00"\n"25/11/2026";"Demo cheque";"0";"50,00";"Pendiente";"250,00"\n'
    const r = leerGaliciaCsv(t)
    expect(r.movimientos).toHaveLength(1)
    expect(r.errores[0]).toMatch(/Pendiente/)
    expect(bloqueantes(r)).toEqual([])
  })
})

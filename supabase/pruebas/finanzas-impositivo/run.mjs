// Pruebas de 20270120090000_finanzas_control_impositivo sobre PGlite. Todos los datos son
// ficticios. Comprueban:
//   · permisos;
//   · importación idempotente y control contra el XML;
//   · rectificativas sin pisar las anteriores;
//   · cancelaciones sin débito bancario;
//   · topes de imputación y aplicación única de retenciones y percepciones;
//   · inmutabilidad;
//   · rollback y reaplicación.
// Uso: node supabase/pruebas/finanzas-impositivo/run.mjs [raíz del repo]
import { readFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'

const { PGlite } = await import(process.env.PGLITE ? pathToFileURL(process.env.PGLITE).href : '@electric-sql/pglite')
const REPO = process.argv[2] ?? fileURLToPath(new URL('../../..', import.meta.url))
const MIG = '20270120090000_finanzas_control_impositivo'
const db = new PGlite()
const resultados = []
const ok = (nombre, cond) => resultados.push([cond === true ? 'OK ' : 'FALLA', nombre, cond === true ? '' : String(cond)])
const sql = async (t, p) => (await db.query(t, p)).rows
const uno = async (t, p) => (await sql(t, p))[0]
const AUTH = (n) => `00000000-0000-0000-0000-0000000010${String(n).padStart(2, '0')}`
const TIT = 1, OTRO = 2
async function como(quien, fn) {
  const rol = typeof quien === 'number' ? 'authenticated' : quien
  await db.exec(`select set_config('request.jwt.claim.sub', '${typeof quien === 'number' ? AUTH(quien) : ''}', false); set role ${rol};`)
  try { return await fn() } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`) }
}
async function falla(fn, patron) {
  try { await fn(); return 'NO FALLÓ' } catch (e) { return patron.test(e.message) ? true : `otro error: ${e.message}` }
}

await db.exec(readFileSync(new URL('./prelude.sql', import.meta.url), 'utf8'))
await db.exec(`
insert into usuarios (id, auth_user_id) values ('00000000-0000-0000-0000-000000002001', '${AUTH(TIT)}'), ('00000000-0000-0000-0000-000000002002', '${AUTH(OTRO)}');
insert into fin_titulares (auth_user_id, usuario_id) values ('${AUTH(TIT)}', '00000000-0000-0000-0000-000000002001');
insert into fin_cuentas (id, alias) values ('00000000-0000-0000-0000-00000000c001', 'Banco');
insert into fin_movimientos (id, cuenta_id, fecha, importe_c) values
  ('00000000-0000-0000-0000-00000000e001', '00000000-0000-0000-0000-00000000c001', '2026-08-13', -100000),
  ('00000000-0000-0000-0000-00000000e002', '00000000-0000-0000-0000-00000000c001', '2026-08-14', 50000),
  ('00000000-0000-0000-0000-00000000e003', '00000000-0000-0000-0000-00000000c001', '2026-08-15', -1000);
insert into fact_comprobantes (id, ambiente, tipo, punto_venta, numero, neto_c, iva_c, total_c) values
  ('00000000-0000-0000-0000-00000000f001', 'produccion', 1, 1, 10, 100000, 21000, 121000),
  ('00000000-0000-0000-0000-00000000f002', 'produccion', 6, 1, 20, 50000, 10500, 60500);
insert into fact_retenciones (id, impuesto, fecha, importe_c) values
  ('00000000-0000-0000-0000-00000000a001', 'iva', '2026-07-10', 5000), ('00000000-0000-0000-0000-00000000a002', 'ganancias', '2026-07-10', 3000);
`)
await db.exec(readFileSync(`${REPO}/supabase/migrations/${MIG}.sql`, 'utf8'))
ok('la migración se aplica', true)

// ── Libro IVA ficticio de 2026-07 ───────────────────────────────────────────
// Ventas: factura A 1000 + 210, factura B 400 + 84 (en Facturación figura otro reparto), NC A −100 − 21.
// Compras: factura 500 + 105 (percepción de IVA 10), NC −50 − 10,50.
// Débito  = 210 + 84 + 10,50 (NC de compras)  = 304,50
// Crédito = 105 + 21 (NC de ventas)           = 126,00
const filas = [
  { libro: 'ventas', n: 1, clave: '1|1|10', fecha: '2026-07-01', tipo: 1, punto_venta: 1, numero: 10, neto_c: 100000, iva_c: 21000, total_c: 121000 },
  { libro: 'ventas', n: 2, clave: '6|1|20', fecha: '2026-07-02', tipo: 6, punto_venta: 1, numero: 20, neto_c: 40000, iva_c: 8400, total_c: 48400 },
  { libro: 'ventas', n: 3, clave: '3|1|5', fecha: '2026-07-03', tipo: 3, punto_venta: 1, numero: 5, neto_c: -10000, iva_c: -2100, total_c: -12100 },
  { libro: 'compras', n: 1, clave: '1|2|7|h1', fecha: '2026-07-04', tipo: 1, punto_venta: 2, numero: 7, cuit_hmac: 'h1', neto_c: 50000, iva_c: 10500, credito_computable_c: 10500, perc_iva_c: 1000, total_c: 61500 },
  { libro: 'compras', n: 2, clave: '3|2|8|h1', fecha: '2026-07-05', tipo: 3, punto_venta: 2, numero: 8, cuit_hmac: 'h1', neto_c: -5000, iva_c: -1050, credito_computable_c: -1050, total_c: -6050 },
]
const libro = (sec, deb = 30450, cred = 12600) => ({ periodo: '2026-07-01', secuencia: sec, debito_fiscal_c: deb, credito_fiscal_c: cred, compras_no_fiscal_c: 0, totales: {} })
const nuevaImp = (tipo, sha, formato = 'zip', controles = {}) => como(TIT, () => uno(`insert into fin_importaciones (tipo, formato, sha256, controles) values ($1, $2, $3, $4) returning id`, [tipo, formato, sha, JSON.stringify(controles)])).then((r) => r.id)
const guardar = (imp, l, f = filas) => como(TIT, () => uno(`select fin_iva_libro_guardar($1, $2, $3) r`, [imp, JSON.stringify(l), JSON.stringify(f)])).then((x) => x.r)

const i1 = await nuevaImp('libro_iva', 'sha-1')
ok('totales que no cuadran: rechaza y no guarda nada', await falla(() => guardar(i1, libro(1, 30000)), /no suman lo declarado/))
ok('… sin libro ni comprobantes a medias', (await uno(`select (select count(*) from fin_iva_libros)::int l, (select count(*) from fin_iva_comprobantes)::int c`)).l === 0)
const r1 = await guardar(i1, libro(1))
ok('libro guardado con sus 5 comprobantes', r1.comprobantes === 5)
ok('ventas vinculadas a Facturación (2 de 3: la NC no está cargada)', r1.ventas_vinculadas === 2)
ok('informa la diferencia de la factura B y la NC sin vínculo, sin corregirlas', r1.diferencias_facturacion.length === 2)
ok('Facturación no cambió', (await uno(`select neto_c from fact_comprobantes where numero = 20`)).neto_c === 50000)
const r1b = await guardar(i1, libro(1))
ok('idempotente: el mismo archivo devuelve el mismo libro', r1b.libro_id === r1.libro_id && (await uno(`select count(*)::int n from fin_iva_comprobantes`)).n === 5)
const i2 = await nuevaImp('libro_iva', 'sha-2')
ok('otra presentación con la misma secuencia: rechazada (no pisa)', await falla(() => guardar(i2, libro(1)), /rectificativa lleva otra secuencia/))
const r2 = await guardar(i2, libro(2))
ok('rectificativa (secuencia 2) guardada; la original se conserva', (await uno(`select count(*)::int n from fin_iva_libros`)).n === 2)
ok('la vigente es la rectificativa', (await uno(`select secuencia from fin_iva_libros_vigentes where periodo = '2026-07-01'`)).secuencia === 2)
ok('conceptos preliminares del libro: débito, crédito y percepciones', (await uno(`select string_agg(concepto || '=' || importe_c, ',' order by concepto) s from fin_impuesto_conceptos where libro_id = $1`, [r2.libro_id])).s
  === 'credito_fiscal=12600,debito_fiscal=30450,percepciones=1000')
ok('un libro no se modifica', await falla(() => sql(`update fin_iva_libros set debito_fiscal_c = 1`), /no se modifican/))
ok('un comprobante no se borra', await falla(() => sql(`delete from fin_iva_comprobantes`), /no se modifican/))
const i3 = await nuevaImp('libro_iva', 'sha-3')
await guardar(i3, { ...libro(1), periodo: '2026-08-01' }, filas.map((f) => ({ ...f, fecha: '2026-08-01' })))
ok('el mismo comprobante en dos períodos aparece como posible repetido', (await uno(`select count(*)::int n from fin_iva_comprobantes_repetidos`)).n === 5)

// ── Permisos ────────────────────────────────────────────────────────────────
ok('otro usuario no ve los libros', (await como(OTRO, () => sql(`select * from fin_iva_libros`))).length === 0)
ok('otro usuario no puede importar', await falla(() => como(OTRO, () => sql(`select fin_iva_libro_guardar($1, '{}', '[]')`, [i1])), /no encontrado/))
ok('anon no lee', await falla(() => como('anon', () => sql(`select * from fin_impuesto_cancelaciones`)), /permission denied/))
ok('el titular no escribe directo (sólo por RPC)', await falla(() => como(TIT, () => sql(`insert into fin_impuesto_conceptos (impuesto, periodo, concepto, importe_c, naturaleza, libro_id) values ('iva','2026-07-01','retenciones',1,'preliminar',$1)`, [r1.libro_id])), /permission denied/))

// ── Declaración jurada ──────────────────────────────────────────────────────
const d1 = await nuevaImp('ddjj', 'sha-d1', 'pdf')
const ddjj = (sec) => ({ impuesto: 'iva', formulario: '2002', periodo: '2026-07-01', secuencia: sec, presentada_el: '2026-08-18' })
const conceptos = [{ concepto: 'debito_fiscal', importe_c: 30450 }, { concepto: 'credito_fiscal', importe_c: 12600 }, { concepto: 'saldo_ld_utilizado', importe_c: 2000 }, { concepto: 'saldo_a_pagar', importe_c: 60000 }, { concepto: 'retenciones', importe_c: 5000 }]
const guardarD = (imp, d, c = conceptos) => como(TIT, () => uno(`select fin_impuesto_declaracion_guardar($1, $2, $3) r`, [imp, JSON.stringify(d), JSON.stringify(c)])).then((x) => x.r)
const dj = await guardarD(d1, ddjj(0))
ok('DDJJ original guardada; conceptos reales', (await uno(`select count(*)::int n from fin_impuesto_conceptos where declaracion_id = $1 and naturaleza = 'real'`, [dj.declaracion_id])).n === conceptos.length)
ok('idempotente por archivo', (await guardarD(d1, ddjj(0))).ya_cargada === true)
ok('rectificativa con secuencia no mayor: rechazada', await falla(async () => guardarD(await nuevaImp('ddjj', 'sha-d2', 'pdf'), ddjj(0)), /secuencia mayor/))
ok('un concepto repetido en la misma DDJJ se rechaza', await falla(async () => guardarD(await nuevaImp('ddjj', 'sha-d3', 'pdf'), ddjj(1), [...conceptos, conceptos[0]]), /duplicate key|unique/))
const dj1 = await guardarD(await nuevaImp('ddjj', 'sha-d4', 'pdf'), ddjj(1))
ok('rectificativa guardada; las dos se conservan; vigente la 1',
  (await uno(`select count(*)::int n from fin_impuesto_declaraciones`)).n === 2 && (await uno(`select secuencia from fin_impuesto_declaraciones_vigentes`)).secuencia === 1)

// ── Cancelaciones ───────────────────────────────────────────────────────────
let k = 0
const clave = () => `00000000-0000-0000-0000-0000000090${String(++k).padStart(2, '0')}`
const canc = (p) => como(TIT, () => uno(`select fin_impuesto_cancelacion_registrar($1) id`, [JSON.stringify({ impuesto: 'iva', periodo: '2026-07-01', concepto: 'saldo_declaracion', fecha: '2026-08-13', ...p })])).then((x) => x.id)
const MOV = '00000000-0000-0000-0000-00000000e001', CRED = '00000000-0000-0000-0000-00000000e002'
const kA = clave()
const cA = await canc({ clave: kA, medio: 'dinero', movimiento_id: MOV, importe_c: 60000 })
ok('idempotente por clave', (await canc({ clave: kA, medio: 'dinero', movimiento_id: MOV, importe_c: 60000 })) === cA)
await canc({ clave: clave(), medio: 'dinero', movimiento_id: MOV, importe_c: 40000, impuesto: 'suss' })
ok('un VEP se reparte entre impuestos hasta su importe; ni un centavo más',
  await falla(() => canc({ clave: clave(), medio: 'dinero', movimiento_id: MOV, importe_c: 1 }), /supera el débito/))
ok('un crédito bancario no cancela impuestos', await falla(() => canc({ clave: clave(), medio: 'dinero', movimiento_id: CRED, importe_c: 1 }), /Sólo un débito/))
ok('conciliado sin evidencia del impuesto: rechazado', await falla(() => canc({ clave: clave(), medio: 'dinero', movimiento_id: '00000000-0000-0000-0000-00000000e003', importe_c: 1, estado: 'conciliado' }), /check constraint|se concilia con el VEP/))
ok('saldo de libre disponibilidad sin respaldo: rechazado', await falla(() => canc({ clave: clave(), medio: 'saldo_libre_disponibilidad', importe_c: 2000 }), /check constraint/))
const cSld = await canc({ clave: clave(), medio: 'saldo_libre_disponibilidad', importe_c: 2000, declaracion_id: dj1.declaracion_id, estado: 'conciliado' })
ok('cancelación sin movimiento bancario, respaldada por la DDJJ', !!cSld)
ok('saldo de libre disponibilidad por encima de lo que aplica la DDJJ: rechazado', await falla(() => canc({ clave: clave(), medio: 'saldo_libre_disponibilidad', importe_c: 1, declaracion_id: dj1.declaracion_id, estado: 'conciliado' }), /supera lo que informa la declaración/))
const dAgo = await guardarD(await nuevaImp('ddjj', 'sha-d5', 'pdf'), { ...ddjj(0), periodo: '2026-08-01' })
ok('el respaldo debe ser del mismo período', await falla(() => canc({ clave: clave(), medio: 'saldo_libre_disponibilidad', importe_c: 1, declaracion_id: dAgo.declaracion_id }), /no de iva 07\/2026/))
ok('retención computada antes de sufrirla: rechazada', await falla(() => canc({ clave: clave(), medio: 'retencion', retencion_id: '00000000-0000-0000-0000-00000000a001', importe_c: 1, periodo: '2026-06-01' }), /anterior a la fecha/))
const constancia = await nuevaImp('respaldo_fiscal', 'sha-r1', 'pdf')
ok('compensación respaldada por un documento', !!(await canc({ clave: clave(), medio: 'compensacion', importe_c: 500, importacion_id: constancia })))
const RET = '00000000-0000-0000-0000-00000000a001'
ok('retención de Ganancias no cancela IVA', await falla(() => canc({ clave: clave(), medio: 'retencion', retencion_id: '00000000-0000-0000-0000-00000000a002', importe_c: 100 }), /retención es de ganancias/))
ok('no se aplica más de lo retenido', await falla(() => canc({ clave: clave(), medio: 'retencion', retencion_id: RET, importe_c: 5001 }), /más de lo retenido/))
const cRet = await canc({ clave: clave(), medio: 'retencion', retencion_id: RET, importe_c: 5000, estado: 'conciliado' })
ok('una retención no se aplica dos veces', await falla(() => canc({ clave: clave(), medio: 'retencion', retencion_id: RET, importe_c: 1 }), /duplicate key|unique/))
const perc = (await uno(`select id from fin_iva_comprobantes where libro_id = $1 and perc_iva_c > 0`, [r2.libro_id])).id
ok('percepción computada antes de su período: rechazada', await falla(() => canc({ clave: clave(), medio: 'percepcion', percepcion_id: perc, importe_c: 1, periodo: '2026-06-01' }), /anterior al de su comprobante/))
ok('no se aplica más de lo percibido', await falla(() => canc({ clave: clave(), medio: 'percepcion', percepcion_id: perc, importe_c: 1001 }), /más de lo percibido/))
await canc({ clave: clave(), medio: 'percepcion', percepcion_id: perc, importe_c: 1000 })
ok('una percepción no se aplica dos veces', await falla(() => canc({ clave: clave(), medio: 'percepcion', percepcion_id: perc, importe_c: 1 }), /duplicate key|unique/))
ok('una cancelación no se edita', await falla(() => sql(`update fin_impuesto_cancelaciones set importe_c = 1 where id = $1`, [cA]), /no se edita/))
ok('una cancelación no se borra', await falla(() => sql(`delete from fin_impuesto_cancelaciones where id = $1`, [cA]), /no se borran/))
ok('anular exige motivo', await falla(() => como(TIT, () => sql(`select fin_impuesto_cancelacion_anular($1, '')`, [cRet])), /motivo/))
await como(TIT, () => sql(`select fin_impuesto_cancelacion_anular($1, 'aplicada al período equivocado')`, [cRet]))
ok('anulada: se conserva con su motivo', (await uno(`select anulado_motivo from fin_impuesto_cancelaciones where id = $1`, [cRet])).anulado_motivo === 'aplicada al período equivocado')
ok('anulada, la retención queda libre para aplicarse bien', !!(await canc({ clave: clave(), medio: 'retencion', retencion_id: RET, importe_c: 5000, periodo: '2026-08-01' })))
ok('una anulada no vuelve', await falla(() => como(TIT, () => sql(`select fin_impuesto_cancelacion_conciliar($1, null, $2, null)`, [cRet, dj1.declaracion_id])), /no encontrado/))
const vep = await nuevaImp('respaldo_fiscal', 'sha-r2', 'pdf', { items: [{ impuesto: 'iva', periodo: '2026-07-01', importe_c: 60000 }, { impuesto: 'suss', periodo: '2026-07-01', importe_c: 40000 }] })
const vepSuss = await nuevaImp('respaldo_fiscal', 'sha-r3', 'pdf', { items: [{ impuesto: 'suss', periodo: '2026-07-01', importe_c: 40000 }] })
ok('un VEP que no detalla IVA del período no concilia un pago de IVA', await falla(() => como(TIT, () => sql(`select fin_impuesto_cancelacion_conciliar($1, $2, null, null)`, [cA, vepSuss])), /no detalla un pago de iva/))
ok('un pago en dinero no se concilia sólo con la declaración', await falla(() => como(TIT, () => sql(`select fin_impuesto_cancelacion_conciliar($1, null, $2, null)`, [cA, dj1.declaracion_id])), /se concilia con el VEP/))
await como(TIT, () => sql(`select fin_impuesto_cancelacion_conciliar($1, $2, null, 'VEP del período')`, [cA, vep]))
ok('conciliar con el VEP pasa a conciliado', (await uno(`select estado from fin_impuesto_cancelaciones where id = $1`, [cA])).estado === 'conciliado')
ok('lo conciliado contra un VEP no supera lo que detalla para ese impuesto y período', await falla(() => canc({ clave: clave(), medio: 'dinero', movimiento_id: '00000000-0000-0000-0000-00000000e003', importe_c: 1, importacion_id: vep, estado: 'conciliado' }), /supera lo que el documento detalla/))
ok('una conciliada no vuelve a pendiente', await falla(() => sql(`update fin_impuesto_cancelaciones set estado = 'pendiente' where id = $1`, [cA]), /no vuelve a pendiente/))
ok('otro usuario no registra cancelaciones', await falla(() => como(OTRO, () => sql(`select fin_impuesto_cancelacion_registrar('{}')`)), /no encontrado/))

// ── Rollback y reaplicación ─────────────────────────────────────────────────
const huellas = async () => (await sql(`select (select count(*) from fin_iva_comprobantes)::int c, (select count(*) from fin_impuesto_cancelaciones)::int k, (select count(*) from fin_impuesto_cancelaciones where anulado_at is not null)::int a, (select count(*) from fin_impuesto_conceptos)::int q`))[0]
const antes = await huellas()
ok('rollback con datos y sin respaldo: se niega', await falla(() => db.exec(readFileSync(`${REPO}/supabase/rollback/${MIG}_rollback.sql`, 'utf8')), /no hay respaldo/))
await db.exec('rollback')
ok('… y no borró nada', (await huellas()).c === antes.c)
await db.exec(readFileSync(`${REPO}/supabase/rollback/${MIG}_respaldo.sql`, 'utf8'))
ok('respaldo hecho, sin permisos para la API', await falla(() => como(TIT, () => sql(`select * from fin_respaldo.impositivo_cancelaciones`)), /permission denied/))
ok('un segundo respaldo no pisa el anterior', await falla(() => db.exec(readFileSync(`${REPO}/supabase/rollback/${MIG}_respaldo.sql`, 'utf8')), /Ya hay un respaldo/))
await db.exec('rollback')
await db.exec(readFileSync(`${REPO}/supabase/rollback/${MIG}_rollback.sql`, 'utf8'))
const quedan = await sql(`select table_name from information_schema.tables where table_schema = 'public' and (table_name like 'fin_iva%' or table_name like 'fin_impuesto%')`)
ok('rollback: no quedan tablas ni vistas nuevas', quedan.length === 0 || quedan.map((x) => x.table_name).join(','))
ok('rollback: el check de tipos vuelve atrás', await falla(() => sql(`insert into fin_importaciones (tipo, formato, sha256) values ('libro_iva', 'zip', 'x')`), /check constraint/))
ok('rollback: movimientos, facturación y retenciones intactos',
  (await uno(`select (select count(*) from fin_movimientos)::int m, (select count(*) from fact_comprobantes)::int f, (select count(*) from fact_retenciones)::int r`)).m === 3)
await db.exec(readFileSync(`${REPO}/supabase/migrations/${MIG}.sql`, 'utf8'))
ok('la migración se puede volver a aplicar después del rollback', true)
await db.exec(readFileSync(`${REPO}/supabase/rollback/${MIG}_restaurar.sql`, 'utf8'))
const despues = await huellas()
ok('restauración: mismas filas y huellas que el respaldo (incluidas las anuladas)', JSON.stringify(despues) === JSON.stringify(antes) || JSON.stringify({ antes, despues }))

for (const [e, nombre, extra] of resultados) console.log(`${e} ${nombre}${extra ? ' → ' + extra : ''}`)
const fallas = resultados.filter((r) => r[0] === 'FALLA').length
console.log(`\n${resultados.length - fallas}/${resultados.length} OK`)
process.exit(fallas ? 1 : 0)

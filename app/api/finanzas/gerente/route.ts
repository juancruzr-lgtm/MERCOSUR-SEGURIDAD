// Tablero del gerente: los datos que el tablero general no trae (horas por cliente y persona,
// costo por persona, deuda, cobros, gastos de supervisores, socios y ajustes de ingreso).
// Siempre con la SESIÓN DEL TITULAR (RLS). El CUIL nunca sale del servidor (se compara por huella).
// Las personas viajan como usuario_id; el nombre sólo en las listas de conciliación (eventuales y
// pagos a personal) que el titular necesita para resolver casos.
import type { NextRequest } from 'next/server'
import { clienteTitular, errorBase, responder } from '../_comun'
import { fetchPaginado } from '@/lib/fetch-paginado'
import { huella, SinClave } from '@/lib/finanzas/cifrado'
import { CAT_EVENTUALES, GASTOS_ANUALES, horasTurno, hoyArgentina, esPagoAPersonal, leerDetalleEventual, conciliarLaborales, clienteDeObjetivoSinContrato, type PagoBancoPersona } from '@/lib/finanzas/gerente'
import { ESTRUCTURA } from '@/lib/finanzas/tablero'
import { esExtraordinario, grupoDe, type LineaGrupo } from '@/lib/finanzas/estructura-economica'
import { NO_COSTO } from '@/lib/finanzas/tarjetas'
import { cargarTarjetas, cifrador } from '@/lib/finanzas/servidor'
import { tarjetaPorMes } from '@/lib/finanzas/tarjetas'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

const NO_CUENTAN = ['reemplazado', 'anulado', 'cancelado']
const mesDe = (d: string) => `${d.slice(0, 7)}-01`
const mesAnterior = (m: string) => { const [a, mm] = m.slice(0, 7).split('-').map(Number); return mm === 1 ? `${a - 1}-12-01` : `${a}-${String(mm - 1).padStart(2, '0')}-01` }
export async function GET(req: NextRequest) {
  const c = await clienteTitular(req, 'ver_tablero_gerente')
  if ('respuesta' in c) return c.respuesta
  const p = req.nextUrl.searchParams
  const desde = `${(p.get('desde') ?? '2026-07').slice(0, 7)}-01`
  const hasta = `${(p.get('hasta') ?? hoyArgentina().slice(0, 7)).slice(0, 7)}-01`
  const finHasta = new Date(Date.parse(hasta) + 32 * 864e5).toISOString().slice(0, 8) + '01'
  // Los pagos de un período pueden llegar hasta ~2 meses después (eventuales).
  // Historia para detectar gastos extraordinarios (sin pagos al mismo beneficiario en 180 días).
  const historia = new Date(Date.parse(desde) - 200 * 864e5).toISOString().slice(0, 10)
  const finPagos = new Date(Date.parse(finHasta) + 75 * 864e5).toISOString().slice(0, 10)
  const db = c.db
  const avisos: string[] = []
  const opcional = async <T,>(nombre: string, f: () => Promise<T[]>): Promise<T[]> => {
    try { return await f() } catch { avisos.push(`No se pudo leer ${nombre}`); return [] }
  }
  try {
    // Objetivo → cliente: contrato vigente del objetivo (el último); si no tiene, el texto del objetivo.
    const [objetivos, vinculos, clientes, contratos, receptores, alias] = await Promise.all([
      fetchPaginado<any>((a, b) => db.from('objetivos').select('id, cliente, es_prueba').order('id').range(a, b)),
      fetchPaginado<any>((a, b) => db.from('fact_contrato_objetivos').select('objetivo_id, desde, contrato_id').is('anulado_at', null).order('id').range(a, b)),
      fetchPaginado<any>((a, b) => db.from('fact_clientes').select('id, razon_social').order('id').range(a, b)),
      fetchPaginado<any>((a, b) => db.from('fact_contratos').select('id, cliente_id, dias_vencimiento, estado').order('id').range(a, b)),
      opcional('los receptores de facturas sin cliente', () => fetchPaginado<any>((a, b) => db.from('fact_comprobantes').select('receptor_nombre').is('cliente_id', null).eq('ambiente', 'produccion').not('receptor_nombre', 'is', null).order('id').range(a, b))),
      opcional('los alias de clientes', () => fetchPaginado<any>((a, b) => db.from('fact_cliente_alias').select('cliente_id, alias').is('anulado_at', null).order('id').range(a, b))),
    ])
    const nombreCli = new Map(clientes.map((x: any) => [x.id, x.razon_social as string]))
    const cliDeContrato = new Map(contratos.map((k: any) => [k.id, nombreCli.get(k.cliente_id) ?? 'Sin cliente']))
    const ultimo = new Map<string, { desde: string; cliente: string }>()
    for (const v of vinculos) {
      const prev = ultimo.get(v.objetivo_id)
      if (!prev || (v.desde ?? '') > prev.desde) ultimo.set(v.objetivo_id, { desde: v.desde ?? '', cliente: cliDeContrato.get(v.contrato_id) ?? 'Sin cliente' })
    }
    const prueba = new Set(objetivos.filter((o: any) => o.es_prueba).map((o: any) => o.id))
    // Objetivo sin vínculo a un contrato: se asigna al cliente por alias o por el primer nombre de la
    // razón social cuando coincide con un único cliente (sólo para el análisis; no toca los vínculos).
    // Candidatos: nombre con que figuran los ingresos (razón social o receptor de facturas sin cliente).
    const nombresIngreso = Array.from(new Set([...clientes.map((x: any) => x.razon_social as string), ...(receptores as any[]).map((x) => String(x.receptor_nombre))]))
    const asignarPorNombre = clienteDeObjetivoSinContrato(nombresIngreso.map((n) => ({ id: n, razon_social: n })), (alias as any[]).map((x) => ({ cliente_id: nombreCli.get(x.cliente_id) ?? '', alias: x.alias })).filter((x) => x.cliente_id))
    const objPorNombre: string[] = []
    const cliDeObj = new Map(objetivos.map((o: any) => {
      const v = ultimo.get(o.id)?.cliente
      if (v) return [o.id, v]
      const id = asignarPorNombre(o.cliente ?? '')
      if (id) { objPorNombre.push(o.id); return [o.id, id] }
      return [o.id, `${o.cliente ?? 'Sin cliente'} (sin contrato)`]
    }))
    const plazos: Record<string, number> = {}
    for (const k of contratos) if (k.dias_vencimiento != null && k.estado !== 'finalizado') {
      const n = nombreCli.get(k.cliente_id); if (n) plazos[n] = Math.max(plazos[n] ?? 0, Number(k.dias_vencimiento))
    }

    // Demora de carga: estas lecturas no dependen de las de arriba ni entre sí. Antes se hacían una por
    // vez después del bloque paralelo; ahora se lanzan juntas y se esperan donde se usan. Mismas consultas.
    // Gastos anuales (decisión del titular): pagos de 12 meses antes a 12 meses después, para normalizar.
    const anualDesde = new Date(Date.parse(desde) - 366 * 864e5).toISOString().slice(0, 10)
    const anualHasta = new Date(Date.parse(finHasta) + 366 * 864e5).toISOString().slice(0, 10)
    const pAnuales = opcional('los gastos anuales', () => fetchPaginado<any>((a, b) => db.from('fin_movimientos').select('fecha, categoria, detalle, importe_c')
      .eq('tratamiento', 'operativo').neq('estado', 'bandeja').in('detalle', GASTOS_ANUALES.map((g) => g.detalle)).gte('fecha', anualDesde).lt('fecha', anualHasta).order('id').range(a, b)))
    // Pagos confirmados a eventuales (categoría EVENTUALES).
    const pPagosEv = opcional('los pagos a eventuales', () => fetchPaginado<any>((a, b) => db.from('fin_movimientos').select('id, fecha, detalle, importe_c')
      .eq('categoria', CAT_EVENTUALES).eq('tratamiento', 'operativo').neq('estado', 'bandeja').gte('fecha', desde).lt('fecha', finPagos).order('id').range(a, b)))
    // Recibos del estudio (liquidación vigente de cada período), para detectar costo laboral fuera de la planilla.
    const pRecibos = (async () => {
      const periodos = await opcional('los períodos de liquidación', () => fetchPaginado<any>((a, b) => db.from('liquidacion_periodo').select('id, mes').gte('mes', desde.slice(0, 7)).lt('mes', finHasta.slice(0, 7)).is('anulado_at', null).order('id').range(a, b)))
      const resultados = periodos.length ? await opcional('los recibos del estudio', () => fetchPaginado<any>((a, b) => db.from('liquidacion_resultado_visual').select('id, periodo_id, version, importado_at').eq('vigente', true).in('periodo_id', periodos.map((p: any) => p.id)).order('id').range(a, b))) : []
      const filasRecibo = resultados.length ? await opcional('las filas de los recibos', () => fetchPaginado<any>((a, b) => db.from('liquidacion_resultado_fila').select('resultado_id, cuil, imponible, neto').in('resultado_id', resultados.map((r: any) => r.id)).order('id').range(a, b))) : []
      return { periodos, resultados, filasRecibo }
    })()
    // Todos los egresos de ambos bancos que pueden ser pagos a personas (para la conciliación laboral).
    const pEgresos = opcional('los pagos a personas', () => fetchPaginado<any>((a, b) => db.from('fin_movimientos').select('id, fecha, importe_c, categoria, detalle, estado, tratamiento, cuit_hmac, contraparte_cifrada')
      .lt('importe_c', 0).gte('fecha', historia).lt('fecha', finPagos).order('id').range(a, b)))
    const pTarjetas = cargarTarjetas(db, null)
    pTarjetas.catch(() => {}) // el error se informa donde se usa
    const pCheques = opcional('los eCheqs emitidos', () => fetchPaginado<any>((a, b) => db.from('fin_cheques').select('id, fecha_pago, importe_c, contraparte_cifrada')
      .eq('sentido', 'emitido').order('id').range(a, b)))
    const pEfectivo = Promise.all([
      opcional('el efectivo bajo custodia', () => fetchPaginado<any>((a, b) => db.from('fin_efectivo').select('fecha, tipo, destino, importe_c, movimiento_id, categoria').is('anulado_at', null).order('id').range(a, b))),
      opcional('la antigüedad del personal', () => fetchPaginado<any>((a, b) => db.from('legajo_datos_personales').select('empleado_id, fecha_ingreso').not('fecha_ingreso', 'is', null).order('empleado_id').range(a, b))),
    ])

    const [turnos, aprob, costos, gastosSup, saldos, cobros, retenciones, facturas, tarifasRemito, ajustes, personales, proveedores, personal, socios, asignados] = await Promise.all([
      fetchPaginado<any>((a, b) => db.from('turnos').select('objetivo_id, fecha, hora_inicio, hora_fin, estado, guardia_id, guardia_real_id')
        .gte('fecha', desde).lt('fecha', finHasta).order('id').range(a, b)),
      opcional('las horas aprobadas', () => fetchPaginado<any>((a, b) => db.from('fact_horas_aprobaciones').select('periodo_desde, minutos_aprobados, minutos_facturar, contrato_id')
        .is('anulado_at', null).gte('periodo_desde', desde).lt('periodo_desde', finHasta).order('id').range(a, b))),
      opcional('los costos por persona', () => fetchPaginado<any>((a, b) => db.from('fin_costo_persona_mes').select('mes, usuario_id, bloque, sueldo_c, extras_c, origen')
        .gte('mes', desde).lt('mes', finHasta).order('id').range(a, b))),
      opcional('los gastos de supervisores', () => fetchPaginado<any>((a, b) => db.from('gastos_supervisores').select('fecha, monto')
        .eq('estado', 'registrado').gte('fecha', desde).lt('fecha', finHasta).order('id').range(a, b))),
      opcional('los saldos de facturas', () => fetchPaginado<any>((a, b) => db.from('fact_v_saldos').select('comprobante_id, cliente_id, fecha_emision, vto_pago, total_c, saldo_c')
        .gt('saldo_c', 0).order('comprobante_id').range(a, b))),
      opcional('los cobros', () => fetchPaginado<any>((a, b) => db.from('fact_cobros').select('cliente_id, fecha, importe_c')
        .is('anulado_at', null).gte('fecha', desde).lt('fecha', finHasta).order('id').range(a, b))),
      opcional('las retenciones', () => fetchPaginado<any>((a, b) => db.from('fact_retenciones').select('cliente_id, fecha, importe_c')
        .is('anulado_at', null).gte('fecha', desde).lt('fecha', finHasta).order('id').range(a, b))),
      opcional('la facturación', () => fetchPaginado<any>((a, b) => db.from('fact_comprobantes').select('cliente_id, receptor_nombre, tipo, fecha_emision, total_c')
        .eq('ambiente', 'produccion').gte('fecha_emision', desde).lt('fecha_emision', finHasta).order('id').range(a, b))),
      opcional('las tarifas por hora de remito', () => fetchPaginado<any>((a, b) => db.from('fact_tarifas').select('contrato_id, objetivo_id, concepto, precio, tratamiento_iva, alicuota_iva, vigencia_desde, vigencia_hasta')
        .in('concepto', ['hora_remito', 'hora', 'hora_diurna', 'hora_nocturna', 'abono']).order('id').range(a, b))),
      opcional('los ajustes de ingreso', () => fetchPaginado<any>((a, b) => db.from('fin_ingreso_ajuste').select('id, mes, cliente_id, importe_c, motivo')
        .gte('mes', desde).lt('mes', finHasta).order('id').range(a, b))),
      opcional('los gastos personales', () => fetchPaginado<any>((a, b) => db.from('fin_movimientos').select('id, fecha, detalle, importe_c, tratamiento')
        .in('tratamiento', ['personal', 'socio']).neq('estado', 'bandeja').gte('fecha', desde).lt('fecha', finHasta).order('id').range(a, b))),
      opcional('los pagos a proveedores', () => fetchPaginado<any>((a, b) => db.from('fin_movimientos').select('id, fecha, detalle, importe_c')
        .eq('tratamiento', 'operativo').eq('categoria', 'PROVEEDORES').neq('estado', 'bandeja').gte('fecha', desde).lt('fecha', finPagos).order('id').range(a, b))),
      opcional('el personal', () => fetchPaginado<any>((a, b) => db.from('usuarios').select('id, nombre, apellido, cuil').order('id').range(a, b))),
      opcional('los socios', () => fetchPaginado<any>((a, b) => db.from('fin_socios').select('id, nombre, orden, activo').order('orden').range(a, b))),
      opcional('la asignación de socios', () => fetchPaginado<any>((a, b) => db.from('fin_movimiento_socio').select('movimiento_id, socio_id').order('movimiento_id').range(a, b))),
    ])
    const [anuales, pagosEv, { periodos, resultados, filasRecibo }, egresos] = await Promise.all([pAnuales, pPagosEv, pRecibos, pEgresos])

    // Tarjetas: pagos vinculados (mes del débito) y consumos del ciclo, sin descifrar comercios.
    let tarjeta: { pagos: { mes: string; importe_c: number }[]; consumos: ReturnType<typeof tarjetaPorMes> } | undefined
    const personalesTarjeta: any[] = []
    const consumosGrupo: LineaGrupo[] = []
    try {
      const tj = await pTarjetas
      tarjeta = { pagos: tj.pv.filter((x) => x.fecha).map((x) => ({ id: x.movimiento_id, mes: mesDe(x.fecha), importe_c: x.importe_c })), consumos: tarjetaPorMes(tj.valuados) }
      // Consumos de la empresa por grupo económico (sin comercios en la respuesta).
      const cg = new Map<string, LineaGrupo>()
      for (const x of tj.valuados) {
        if (x.mes < desde || x.mes >= finHasta || x.tratamiento === 'personal' || x.tratamiento === 'socio') continue
        if (x.tratamiento === 'operativo' && NO_COSTO.includes(x.categoria ?? '')) continue
        const gr = x.tratamiento === 'bandeja' ? { grupo: 'sin_asignar' as const, sub: 'Consumos de tarjeta sin clasificar' } : grupoDe({ categoria: x.categoria, detalle: x.detalle, comercio: x.comercio, tratamiento: x.tratamiento })
        const kk = `${x.mes}|${gr.grupo}|${gr.sub}`
        const y = cg.get(kk) ?? { mes: x.mes, origen: 'tarjeta' as const, grupo: gr.grupo, sub: gr.sub, importe_c: 0 }
        y.importe_c += x.pesos_c; cg.set(kk, y)
      }
      consumosGrupo.push(...Array.from(cg.values()))
      const nombreSoc = new Map(socios.map((s: any) => [s.id, s.nombre]))
      const g = new Map<string, any>()
      for (const x of tj.valuados) {
        if ((x.tratamiento !== 'personal' && x.tratamiento !== 'socio') || x.mes < desde || x.mes >= finHasta) continue
        const k = `${x.mes}|${x.socio_id ?? ''}|${x.tratamiento}`
        const y = g.get(k) ?? { id: 'tarjeta:' + k, mes: x.mes, detalle: 'Consumos de tarjeta', importe_c: 0, tratamiento: x.tratamiento, socio: x.socio_id ? nombreSoc.get(x.socio_id) ?? null : null, fuente: 'tarjeta' }
        y.importe_c -= x.pesos_c; g.set(k, y)
      }
      personalesTarjeta.push(...Array.from(g.values()))
    } catch { avisos.push('No se pudieron leer los resúmenes de tarjeta') }

    // Horas por (mes, cliente, persona). Se agregan acá: no viajan turnos sueltos.
    const h = new Map<string, { mes: string; cliente: string; usuario_id: string | null; horas: number }>()
    for (const t of turnos) {
      if (NO_CUENTAN.includes(t.estado) || prueba.has(t.objetivo_id)) continue
      const mes = mesDe(t.fecha), cliente = cliDeObj.get(t.objetivo_id) ?? 'Sin cliente', uid = t.guardia_real_id ?? t.guardia_id ?? null
      const k = `${mes}|${cliente}|${uid}`
      const x = h.get(k) ?? { mes, cliente, usuario_id: uid, horas: 0 }
      x.horas += horasTurno(t.hora_inicio, t.hora_fin); h.set(k, x)
    }
    // Eventuales: personas con turnos que no figuran en la liquidación del mes.
    const liquidados = new Set(costos.map((c: any) => `${mesDe(c.mes)}|${c.usuario_id}`))
    const persona = new Map(personal.map((p: any) => [p.id, { nombre: p.nombre ?? '', apellido: p.apellido ?? '' }]))
    const evMap = new Map<string, { mes: string; usuario_id: string; nombre: string; horas: number }>()
    for (const x of Array.from(h.values())) {
      if (!x.usuario_id || liquidados.has(`${x.mes}|${x.usuario_id}`)) continue
      const p = persona.get(x.usuario_id); const k = `${x.mes}|${x.usuario_id}`
      const y = evMap.get(k) ?? { mes: x.mes, usuario_id: x.usuario_id, nombre: p ? `${p.apellido} ${p.nombre}`.trim() : '(sin nombre)', horas: 0 }
      y.horas += x.horas; evMap.set(k, y)
    }
    const eventualesPersonas = Array.from(evMap.values())
    const esDe = (texto: string | null, uid: string) => { const p = persona.get(uid); return p ? esPagoAPersonal(texto, [p]) : false }
    const mesMas = (mes: string, d: number) => new Date(Date.parse(mes) + d * 864e5).toISOString().slice(0, 10)
    // Confirmados: el período sale del detalle; la persona, del nombre (entre los eventuales de ese período).
    const eventuales = pagosEv.map((x: any) => {
      const d = leerDetalleEventual(x.detalle)
      const periodo = d?.periodo ?? mesDe(x.fecha)
      const cands = eventualesPersonas.filter((p) => p.mes === periodo && esDe(d?.nombre ?? x.detalle, p.usuario_id))
      return { id: x.id, fecha: x.fecha, mesPago: mesDe(x.fecha), periodo, usuario_id: cands.length === 1 ? cands[0].usuario_id : null, importe_c: -Number(x.importe_c), parcial: Boolean(d?.parcial), detalle: x.detalle }
    })
    // Conciliación laboral: CUIL (huella) o nombre (detalle o contraparte) contra el padrón completo.
    let k: ReturnType<typeof cifrador> | null = null
    try { k = cifrador() } catch (e) { if (!(e instanceof SinClave)) throw e; avisos.push('Sin clave de cifrado: la conciliación de pagos a personal usa sólo el detalle') }
    // Beneficiarios de cheques: los eCheqs importados se cruzan con el débito bancario por importe y fecha
    // (±10 días, uno a uno). Los cheques en papel no tienen listado: quedan sin beneficiario.
    const chequesEmitidos = await pCheques
    const debitosCheque = (egresos as any[]).filter((m) => /^Cheques y eCheqs/.test(m.detalle ?? '') && m.fecha >= desde)
    const usados = new Set<string>()
    const beneficiariosCheque: { mes: string; beneficiario: string; importe_c: number }[] = []
    for (const ch of (chequesEmitidos as any[]).sort((a, b) => String(a.fecha_pago).localeCompare(String(b.fecha_pago)))) {
      const dias = (m: any) => Math.abs(new Date(m.fecha).getTime() - new Date(ch.fecha_pago).getTime()) / 86_400_000
      const m = debitosCheque.filter((x) => !usados.has(x.id) && -Number(x.importe_c) === Number(ch.importe_c) && dias(x) <= 10).sort((a, b) => dias(a) - dias(b))[0]
      if (!m) continue
      usados.add(m.id)
      let nombre = 'eCheq (beneficiario cifrado)'
      if (k && ch.contraparte_cifrada) { try { const t = k.descifrar(ch.contraparte_cifrada); try { nombre = JSON.parse(t)?.nombre ?? t } catch { nombre = t } } catch { /* ilegible */ } }
      beneficiariosCheque.push({ mes: mesDe(m.fecha), beneficiario: nombre, importe_c: Number(ch.importe_c) })
    }
    const porHuella = new Map<string, string>()
    if (k) for (const p of personal as any[]) { const cuil = String(p.cuil ?? '').replace(/\D/g, ''); if (cuil.length === 11) porHuella.set(huella(cuil), p.id) }
    const padron = (personal as any[]).map((p) => ({ id: p.id, nombre: p.nombre ?? '', apellido: p.apellido ?? '' }))
    const EXCLUIR = new Set(['SUELDOS', 'COBROS', CAT_EVENTUALES])
    const NO_GASTO = new Set(['inversion', 'traspaso_propio', 'reverso', 'personal', 'socio'])
    const pagosPersona: PagoBancoPersona[] = []
    for (const m of egresos as any[]) {
      if (m.fecha < desde) continue
      if (EXCLUIR.has(m.categoria ?? '') || NO_GASTO.has(m.tratamiento ?? '')) continue
      let uid: string | null = m.cuit_hmac ? porHuella.get(m.cuit_hmac) ?? null : null
      let por: 'cuil' | 'nombre' = 'cuil'
      if (!uid) {
        let cp = ''
        if (k && m.contraparte_cifrada) { try { const t = k.descifrar(m.contraparte_cifrada); try { cp = JSON.parse(t)?.nombre ?? '' } catch { cp = t } } catch { /* sin contraparte legible */ } }
        const hits = padron.filter((p) => esPagoAPersonal(m.detalle, [p]) || (cp && esPagoAPersonal(cp, [p])))
        if (hits.length === 1) { uid = hits[0].id; por = 'nombre' }
      }
      if (uid) pagosPersona.push({ detalle: m.detalle ?? null, id: m.id, fecha: m.fecha, importe_c: -Number(m.importe_c), categoria: m.categoria ?? null, bandeja: m.estado === 'bandeja', usuario_id: uid, por })
    }
    // Estructura por grupo económico: egresos de las categorías de estructura (sin nombres en la respuesta).
    const previos = new Map<string, string[]>()
    for (const m of egresos as any[]) if (m.cuit_hmac) { const l = previos.get(m.cuit_hmac) ?? []; l.push(m.fecha); previos.set(m.cuit_hmac, l) }
    const lineasEstructura: LineaGrupo[] = []
    for (const m of egresos as any[]) {
      if (m.fecha < desde || m.fecha >= finHasta || m.estado === 'bandeja' || m.tratamiento !== 'operativo' || !ESTRUCTURA.includes(m.categoria ?? '')) continue
      let gr = grupoDe({ categoria: m.categoria, detalle: m.detalle, tratamiento: m.tratamiento })
      const imp = -Number(m.importe_c)
      if (m.cuit_hmac) {
        const desde180 = new Date(Date.parse(m.fecha) - 180 * 864e5).toISOString().slice(0, 10)
        const ant = (previos.get(m.cuit_hmac) ?? []).filter((f) => f < m.fecha && f >= desde180).length
        if (esExtraordinario(imp, ant, gr.grupo)) gr = { grupo: 'extraordinario', sub: `${gr.sub === 'Proveedores sin grupo asignado' ? 'Compra' : gr.sub} sin antecedentes de pago (extraordinario)` }
      }
      lineasEstructura.push({ id: m.id, mes: mesDe(m.fecha), origen: 'banco', grupo: gr.grupo, sub: gr.sub, importe_c: imp })
    }
    const planilla = new Map<string, { monto: number; bloque: string }>()
    for (const c of costos as any[]) { const kk = `${mesDe(c.mes)}|${c.usuario_id}`; const x = planilla.get(kk) ?? { monto: 0, bloque: c.bloque }; x.monto += Number(c.sueldo_c ?? 0) + Number(c.extras_c ?? 0); planilla.set(kk, x) }
    // Efectivo bajo custodia y antigüedad (sólo fechas e importes; sin nombres).
    const [libroEf, legajos] = await pEfectivo
    const movPorId = new Map((egresos as any[]).map((m) => [m.id, m]))
    const efectivo = {
      origenes: (libroEf as any[]).filter((x) => x.tipo === 'ingreso' && x.movimiento_id).map((x) => {
        const m = movPorId.get(x.movimiento_id)
        return { id: x.movimiento_id as string, mes: mesDe(m?.fecha ?? x.fecha)!, importe_c: Number(x.importe_c), enEstructura: Boolean(m && m.tratamiento === 'operativo' && m.estado !== 'bandeja' && ESTRUCTURA.includes(m.categoria ?? '')) }
      }),
      // Sueldos pagados en efectivo ya están en la planilla: no suman otra vez.
      gastos: (libroEf as any[]).filter((x) => x.tipo === 'aplicacion' && x.destino === 'gasto_empresa' && x.categoria !== 'SUELDOS').map((x) => ({ mes: mesDe(x.fecha)!, categoria: x.categoria as string, importe_c: Number(x.importe_c) })),
    }
    const antiguedad = Object.fromEntries((legajos as any[]).map((x) => [x.empleado_id, x.fecha_ingreso]))
    const pagosLaborales = conciliarLaborales(pagosPersona, liquidados, new Set(eventualesPersonas.map((p) => `${p.mes}|${p.usuario_id}`)), planilla)
    // Candidatos a pago de eventual: pagos a la persona imputables a un período en que fue eventual.
    const detalleDe = new Map((egresos as any[]).map((m) => [m.id, m.detalle ?? m.categoria ?? '']))
    const candidatosEventuales = pagosLaborales.filter((x) => x.tipo === 'eventual')
      .map((x) => ({ movimiento_id: x.id, fecha: x.fecha, importe_c: x.importe_c, detalle: detalleDe.get(x.id) ?? '', usuario_id: x.usuario_id, periodo: x.periodo }))
    // Recibos fuera de la planilla: una fila por (mes, CUIL), de la versión vigente más nueva.
    const mesPeriodo = new Map(periodos.map((p: any) => [p.id, `${p.mes}-01`]))
    const resInfo = new Map(resultados.map((r: any) => [r.id, { mes: mesPeriodo.get(r.periodo_id) as string, orden: `${String(r.version).padStart(4, '0')}|${r.importado_at}` }]))
    const porCuilUid = new Map((personal as any[]).map((p) => [String(p.cuil ?? '').replace(/\D/g, ''), p.id as string]))
    const recibo = new Map<string, { mes: string; cuil: string; orden: string; neto: number; imponible: number }>()
    for (const f of filasRecibo as any[]) {
      const ri = resInfo.get(f.resultado_id); const cuil = String(f.cuil ?? '').replace(/\D/g, '')
      if (!ri || cuil.length !== 11) continue
      const kk = `${ri.mes}|${cuil}`, prev = recibo.get(kk)
      if (!prev || ri.orden > prev.orden) recibo.set(kk, { mes: ri.mes, cuil, orden: ri.orden, neto: Number(f.neto) || 0, imponible: Number(f.imponible) || 0 })
    }
    const horasDe = new Map<string, number>()
    for (const x of Array.from(h.values())) if (x.usuario_id) horasDe.set(`${x.mes}|${x.usuario_id}`, (horasDe.get(`${x.mes}|${x.usuario_id}`) ?? 0) + x.horas)
    const recibosFuera = Array.from(recibo.values()).map((r) => ({ r, uid: porCuilUid.get(r.cuil) ?? null }))
      .filter(({ r, uid }) => !uid || !liquidados.has(`${r.mes}|${uid}`))
      .map(({ r, uid }) => ({ mes: r.mes, usuario_id: uid, neto_c: Math.round(r.neto * 100), imponible_c: Math.round(r.imponible * 100), horas: uid ? horasDe.get(`${r.mes}|${uid}`) ?? 0 : 0 }))
    // Nombres sólo de quienes aparecen en la conciliación.
    const nombresConciliacion: Record<string, string> = {}
    for (const uid of [...pagosLaborales.map((p) => p.usuario_id), ...recibosFuera.map((r) => r.usuario_id), ...costos.map((c: any) => c.usuario_id)]) { const x = uid ? persona.get(uid) : null; if (uid && x) nombresConciliacion[uid] = `${x.apellido} ${x.nombre}`.trim() }
    const socioDe = new Map(asignados.map((a: any) => [a.movimiento_id, a.socio_id]))
    const nombreSocio = new Map(socios.map((s: any) => [s.id, s.nombre]))
    const NC = new Set([3, 8, 203, 13, 53, 113])
    const cli = (id: string | null, alt?: string | null) => (id ? nombreCli.get(id) : null) ?? alt ?? 'Sin cliente'
    const origenes = Array.from(new Set(costos.map((x: any) => `${x.mes.slice(0, 7)}: ${x.origen}`))).sort()

    return responder({
      desde, hasta, hoy: hoyArgentina(), avisos, origenes, plazos,
      socios: socios.filter((s: any) => s.activo).map((s: any) => ({ id: s.id, nombre: s.nombre })),
      clientes: clientes.map((x: any) => ({ id: x.id, nombre: x.razon_social })),
      turnos: Array.from(h.values()),
      horasFacturadas: aprob.map((x: any) => ({ mes: mesDe(x.periodo_desde), cliente: cliDeContrato.get(x.contrato_id) ?? 'Sin cliente', horas: Number(x.minutos_facturar ?? x.minutos_aprobados ?? 0) / 60 })),
      costos: costos.map((x: any) => ({ mes: mesDe(x.mes), usuario_id: x.usuario_id, bloque: x.bloque, sueldo_c: Number(x.sueldo_c), extras_c: Number(x.extras_c) })),
      gastosSupervisores: gastosSup.map((x: any) => ({ mes: mesDe(x.fecha), total_c: Math.round(Number(x.monto) * 100) })),
      saldos: saldos.map((x: any) => ({ cliente: cli(x.cliente_id), fecha_emision: x.fecha_emision, vto: x.vto_pago, total_c: Number(x.total_c), saldo_c: Number(x.saldo_c) })),
      cobros: [
        ...cobros.map((x: any) => ({ mes: mesDe(x.fecha), cliente: cli(x.cliente_id), importe_c: Number(x.importe_c), tipo: 'cobro' })),
        ...retenciones.map((x: any) => ({ mes: mesDe(x.fecha), cliente: cli(x.cliente_id), importe_c: Number(x.importe_c), tipo: 'retencion' })),
      ],
      facturas: facturas.map((x: any) => ({ mes: mesDe(x.fecha_emision), cliente: cli(x.cliente_id, x.receptor_nombre), total_c: (NC.has(x.tipo) ? -1 : 1) * Math.abs(Number(x.total_c ?? 0)) })),
      // Clientes que se cobran por horas × precio del remito (la factura es una parte; el resto va en remito).
      // Tarifas normales vigentes (sin feriados ni adicionales): para estimar lo que falta facturar.
      tarifas: tarifasRemito.filter((x: any) => x.concepto !== 'hora_remito').map((x: any) => ({ cliente: cliDeContrato.get(x.contrato_id) ?? 'Sin cliente', concepto: x.concepto, objetivo: x.objetivo_id ?? null, desde: x.vigencia_desde, hasta: x.vigencia_hasta ?? null,
        precio_c: Math.round(Number(x.precio) * 100 / (x.tratamiento_iva === 'incluido' ? 1 + Number(x.alicuota_iva ?? 0) / 100 : 1)) })),
      preciosRemito: tarifasRemito.filter((x: any) => x.concepto === 'hora_remito').map((x: any) => ({ cliente: cliDeContrato.get(x.contrato_id) ?? 'Sin cliente', desde: x.vigencia_desde, hasta: x.vigencia_hasta ?? null,
        precio_c: Math.round(Number(x.precio) * 100 / (x.tratamiento_iva === 'incluido' ? 1 + Number(x.alicuota_iva ?? 0) / 100 : 1)) })),
      // Sólo id, mes e importe: los nombres se comparan acá y no viajan.
      anuales: anuales.filter((x: any) => GASTOS_ANUALES.some((g) => g.categoria === x.categoria && g.detalle === x.detalle)).map((x: any) => ({ mes: mesDe(x.fecha), detalle: x.detalle, importe_c: Number(x.importe_c) })),
      eventuales, eventualesPersonas, candidatosEventuales,
      // Se restan de la estructura sólo los pagos con costo laboral ya contado (liquidación o estimado de eventual).
      pagosPersonal: pagosLaborales.filter((x) => x.tipo !== 'sin_costo_laboral' && !x.bandeja && x.categoria && ESTRUCTURA.includes(x.categoria))
        .map((x) => ({ id: x.id, mes: x.mesPago, importe_c: -(x.importe_c - (x.excedente_c ?? 0)) })),
      objetivosPorNombre: objPorNombre.length,
      pagosLaborales, nombresConciliacion, recibosFuera, lineasEstructura, consumosGrupo, efectivo, antiguedad, beneficiariosCheque,
      // Reembolsos individuales pagados por haberes (control contra la planilla de gastos de supervisores).
      // Se excluye el pago masivo mensual (extras fuera de recibo, ya contados como extras).
      reembolsos: egresos.filter((x: any) => x.categoria === 'SUELDOS' && /reembolso de gastos/i.test(x.detalle ?? '') && -Number(x.importe_c) < 5_000_000_00).map((x: any) => ({ mes: mesDe(x.fecha), importe_c: -Number(x.importe_c) })),
      // Embargos judiciales: se descuentan del recibo (el sueldo de la planilla es el neto, sin el embargo) y se
      // depositan a mediados del mes siguiente: corresponden a los sueldos del mes anterior al depósito.
      embargos: egresos.filter((x: any) => x.categoria === 'SUELDOS' && /embargo|orden(es)? judicial/i.test(x.detalle ?? '')).map((x: any) => ({ mes: mesAnterior(mesDe(x.fecha)), importe_c: -Number(x.importe_c) })),
      ajustes: ajustes.map((x: any) => ({ id: x.id, mes: mesDe(x.mes), cliente: cli(x.cliente_id), cliente_id: x.cliente_id, importe_c: Number(x.importe_c), motivo: x.motivo })),
      personales: [...personales.map((x: any) => ({ id: x.id, mes: mesDe(x.fecha), detalle: x.detalle ?? '', importe_c: Number(x.importe_c), tratamiento: x.tratamiento,
        socio: socioDe.has(x.id) ? nombreSocio.get(socioDe.get(x.id)) ?? null : null, fuente: 'banco' })), ...personalesTarjeta],
      tarjeta,
    })
  } catch (e: any) { return errorBase(e) }
}

type FilaCosto = { usuario_id?: string | null; cuil?: string | null; bloque: string; sueldo_c: number; extras_c: number; horas_liq?: number | null }
const BLOQUES = new Set(['vigilador', 'supervisor', 'administrativo', 'baja'])

/**
 * Acciones del titular:
 *  - costos: reemplaza el costo por persona de un mes. Las filas sin usuario se cruzan por CUIL con
 *    los usuarios de la app; si no aparece, se guarda sólo la huella (HMAC) del CUIL, nunca el CUIL.
 *  - socio: asigna o quita el socio de un gasto personal o retiro.
 *  - ajuste / ajuste_borrar: ingreso devengado y no facturado de un cliente en un mes.
 */
export async function POST(req: NextRequest) {
  const b = await req.json().catch(() => null) as any
  const c = await clienteTitular(req, `gerente_${String(b?.accion ?? 'x').slice(0, 20)}`)
  if ('respuesta' in c) return c.respuesta
  const db = c.db
  try {
    if (b?.accion === 'costos') {
      const filas = (b.filas ?? []) as FilaCosto[]
      if (!/^\d{4}-\d{2}-01$/.test(b.mes ?? '') || !b.origen || !Array.isArray(filas) || !filas.length) return responder({ error: 'Datos inválidos' }, 400)
      if (filas.some((f) => !BLOQUES.has(f.bloque) || !Number.isFinite(f.sueldo_c) || !Number.isFinite(f.extras_c))) return responder({ error: 'Filas inválidas' }, 400)
      const cuiles = Array.from(new Set(filas.filter((f) => !f.usuario_id && f.cuil).map((f) => String(f.cuil).replace(/\D/g, ''))))
      const porCuil = new Map<string, string>()
      if (cuiles.length) {
        const { data, error } = await db.from('usuarios').select('id, cuil').in('cuil', cuiles)
        if (error) return errorBase(error)
        for (const u of data ?? []) porCuil.set(String(u.cuil).replace(/\D/g, ''), u.id)
      }
      let sinUsuario = 0
      const lote = filas.map((f) => {
        const cuil = f.cuil ? String(f.cuil).replace(/\D/g, '') : ''
        const usuario_id = f.usuario_id || porCuil.get(cuil) || null
        if (!usuario_id) sinUsuario++
        return { usuario_id, cuil_hmac: usuario_id ? null : (cuil ? huella(cuil) : null), bloque: f.bloque, sueldo_c: Math.round(f.sueldo_c), extras_c: Math.round(f.extras_c), horas_liq: f.horas_liq ?? null }
      })
      if (lote.some((f) => !f.usuario_id && !f.cuil_hmac)) return responder({ error: 'Hay filas sin usuario ni CUIL' }, 400)
      const { data, error } = await db.rpc('fin_costos_persona_guardar', { p_mes: b.mes, p_origen: String(b.origen).slice(0, 200), p_filas: lote })
      if (error) return errorBase(error)
      return responder({ ...(data as object), sinUsuario })
    }
    if (b?.accion === 'socio') {
      const { error } = await db.rpc('fin_movimiento_socio_asignar', { p_movimiento_id: b.movimiento_id, p_socio_id: b.socio_id ?? null })
      if (error) return errorBase(error)
      return responder({ ok: true })
    }
    if (b?.accion === 'ajuste') {
      if (!/^\d{4}-\d{2}-01$/.test(b.mes ?? '') || !b.cliente_id || !Number.isFinite(b.importe_c) || !b.importe_c || !String(b.motivo ?? '').trim()) return responder({ error: 'Datos inválidos' }, 400)
      const { error } = await db.from('fin_ingreso_ajuste').upsert({ mes: b.mes, cliente_id: b.cliente_id, importe_c: Math.round(b.importe_c), motivo: String(b.motivo).slice(0, 300) }, { onConflict: 'mes,cliente_id' })
      if (error) return errorBase(error)
      return responder({ ok: true })
    }
    if (b?.accion === 'ajuste_borrar') {
      const { error } = await db.rpc('fin_ingreso_ajuste_borrar', { p_id: b.id })
      if (error) return errorBase(error)
      return responder({ ok: true })
    }
    return responder({ error: 'Acción desconocida' }, 400)
  } catch (e: any) { return errorBase(e) }
}

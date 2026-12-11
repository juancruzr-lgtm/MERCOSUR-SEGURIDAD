// Tablero del titular: flujo, resultado devengado, clientes, base del simulador.
// Lee las tablas privadas (fin_*) y, sólo para calcular ingresos, horas y sueldos, las de
// Facturación y Liquidación CON LA SESIÓN DEL TITULAR (sus permisos de siempre; no se tocan).
import type { NextRequest } from 'next/server'
import { clienteTitular, errorBase, responder } from '../_comun'
import { fetchPaginado } from '@/lib/fetch-paginado'
import { liquidacionesVigentes, armarTablero, centroPeriodo, type Entrada } from '@/lib/finanzas/tablero'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

const mesDe = (d: string | null | undefined) => (d ? `${d.slice(0, 7)}-01` : null)
// Se factura a mes vencido: sin período informado, el servicio es del mes anterior a la emisión.
const mesAnterior = (m: string) => { const [a, b] = m.split('-').map(Number); return b === 1 ? `${a - 1}-12-01` : `${a}-${String(b - 1).padStart(2, '0')}-01` }

export async function GET(req: NextRequest) {
  const c = await clienteTitular(req, 'ver_tablero')
  if ('respuesta' in c) return c.respuesta
  const p = req.nextUrl.searchParams
  const hoy = new Date().toISOString().slice(0, 7)
  const desde = `${(p.get('desde') ?? `${Number(hoy.slice(0, 4)) - 1}-${hoy.slice(5, 7)}`).slice(0, 7)}-01`
  const hasta = `${(p.get('hasta') ?? hoy).slice(0, 7)}-01`
  const finHasta = new Date(Date.parse(hasta) + 32 * 864e5).toISOString().slice(0, 8) + '01'
  const db = c.db
  const avisos: string[] = []
  // Las fuentes de otras secciones son opcionales: si alguna no se puede leer, el tablero sigue y lo avisa.
  const opcional = async <T,>(nombre: string, f: () => Promise<T[]>): Promise<T[]> => {
    try { return await f() } catch { avisos.push(`No se pudo leer ${nombre}`); return [] }
  }
  try {
    const { data: cuentas, error } = await db.from('fin_cuentas').select('id, banco')
    if (error) return errorBase(error)
    const banco = new Map((cuentas ?? []).map((x: any) => [x.id, x.banco]))
    const [resumen, historico, parametros] = await Promise.all([
      fetchPaginado<any>((a, b) => db.from('fin_resumen_mes').select('*').gte('mes', desde).lt('mes', finHasta).order('mes').range(a, b)),
      fetchPaginado<any>((a, b) => db.from('fin_historico').select('mes, ambito, banco, concepto, valor_c, naturaleza, fuente').gte('mes', desde).lt('mes', finHasta).order('mes').range(a, b)),
      fetchPaginado<any>((a, b) => db.from('fin_parametros_mes').select('mes, clave, valor, naturaleza').gte('mes', desde).lt('mes', finHasta).order('mes').range(a, b)),
    ])
    const emisionDesde = new Date(Date.parse(desde) - 62 * 864e5).toISOString().slice(0, 10)
    const emisionHasta = new Date(Date.parse(finHasta) + 62 * 864e5).toISOString().slice(0, 10)
    // Demora de carga: estas lecturas no dependen entre sí; antes la cobertura de extractos y los gastos
    // personales se pedían después, una por vez. Mismas consultas y mismos datos, en paralelo.
    const [comps, cargos, aprob, horasHist, periodos, imps, pers] = await Promise.all([
      // Los comprobantes archivados (fuera del seguimiento de cobranzas) siguen siendo ingresos del período.
      opcional('la facturación', () => fetchPaginado<any>((a, b) => db.from('fact_comprobantes')
        .select('tipo, neto_c, total_c, servicio_desde, servicio_hasta, fecha_emision, prefactura_id, fact_clientes(razon_social), receptor_nombre')
        .eq('ambiente', 'produccion').gte('fecha_emision', emisionDesde).lt('fecha_emision', emisionHasta).order('id').range(a, b))),
      opcional('los remitos', () => fetchPaginado<any>((a, b) => db.from('fact_cargos').select('fecha, periodo, importe_c, fact_clientes(razon_social)')
        .is('anulado_at', null).gte('fecha', emisionDesde).lt('fecha', emisionHasta).order('id').range(a, b))),
      opcional('las horas aprobadas', () => fetchPaginado<any>((a, b) => db.from('fact_horas_aprobaciones')
        .select('periodo_desde, minutos_aprobados, minutos_facturar, fact_contratos(fact_clientes(razon_social))')
        .is('anulado_at', null).gte('periodo_desde', desde).lt('periodo_desde', finHasta).order('id').range(a, b))),
      opcional('las horas facturadas', () => fetchPaginado<any>((a, b) => db.from('fact_horas_historicas').select('mes, horas_total')
        .gte('mes', desde.slice(0, 7)).lte('mes', hasta.slice(0, 7)).order('mes').range(a, b))),
      opcional('la liquidación', () => fetchPaginado<any>((a, b) => db.from('liquidacion_periodo').select('id, mes, estado, anulado_at, updated_at, liquidacion_resultado_visual(id, vigente, version)')
        .gte('mes', desde.slice(0, 7)).lte('mes', hasta.slice(0, 10)).order('mes').range(a, b))),
      // Cobertura de los extractos (fechas que abarca cada archivo importado, por banco).
      fetchPaginado<any>((a, b) => db.from('fin_importaciones').select('cuenta_id, desde, hasta').eq('tipo', 'extracto').not('desde', 'is', null).order('id').range(a, b)),
      // Gastos personales de la familia: detalle por mes (van fuera del operativo, a la vista).
      opcional('el detalle de gastos personales', () => fetchPaginado<any>((a, b) => db.from('fin_movimientos').select('fecha, detalle, importe_c')
        .eq('tratamiento', 'personal').neq('estado', 'bandeja').gte('fecha', desde).lt('fecha', finHasta).order('id').range(a, b))),
    ])
    // Una sola liquidación por mes: la del período no anulado (un período anulado conserva su
    // resultado «vigente» como historial, pero no es el resultado del mes).
    const vigentes = liquidacionesVigentes(periodos).map((v) => ({ id: v.id, mes: mesDe(v.mes)! }))
    const liquidaciones = await opcional('el resultado de la liquidación', async () => Promise.all(vigentes.map(async (v) => {
      const filas = await fetchPaginado<any>((a, b) => db.from('liquidacion_resultado_fila').select('neto, imponible, no_imponible').eq('resultado_id', v.id).order('id').range(a, b))
      const s = (k: string) => Math.round(filas.reduce((x, f) => x + Number(f[k] ?? 0), 0) * 100)
      return { mes: v.mes, neto_c: s('neto'), imponible_c: s('imponible'), no_imponible_c: s('no_imponible') }
    })))
    const cli = (x: any) => x?.razon_social ?? 'Sin cliente'
    const cobertura = imps.map((x: any) => ({ banco: String(banco.get(x.cuenta_id) ?? ''), desde: x.desde, hasta: x.hasta })).filter((x) => x.banco)
    // Período documentado en la prefactura (facturas emitidas desde la app o vinculadas): mes del
    // anticipo si la factura es anticipada; si no, el mes de la prefactura. Sólo si no hay período
    // de servicio en el comprobante; la última opción sigue siendo «mes anterior a la emisión».
    const idsPref = Array.from(new Set(comps.map((x: any) => x.prefactura_id).filter(Boolean)))
    const prefs = idsPref.length ? await opcional('los períodos de las prefacturas', () => fetchPaginado<any>((a, b) => db.from('fact_prefacturas').select('id, periodo_mes, lineas').in('id', idsPref).order('id').range(a, b))) : []
    const mesPref = new Map<string, string>()
    for (const p of prefs as any[]) {
      const ant = Array.isArray(p.lineas) ? p.lineas.map((l: any) => l?.anticipoMes).find((x: any) => /^\d{4}-\d{2}/.test(String(x ?? ''))) : null
      const m = ant ?? p.periodo_mes
      if (/^\d{4}-\d{2}/.test(String(m ?? ''))) mesPref.set(p.id, `${String(m).slice(0, 7)}-01`)
    }
    const cliDe = (x: any) => (x.fact_clientes ? cli(x.fact_clientes) : (x.receptor_nombre ?? 'Sin cliente'))
    const dia = (x: any) => Number(String(x.fecha_emision).slice(8, 10))
    const nFin = new Map<string, number>()
    for (const x of comps as any[]) if (!x.servicio_desde && !x.prefactura_id && [1, 6, 11, 51, 201, 206, 211].includes(Number(x.tipo)) && dia(x) >= 20) nFin.set(cliDe(x), (nFin.get(cliDe(x)) ?? 0) + 1)
    const finDeMes = new Set(Array.from(nFin).filter(([, n]) => n >= 2).map(([c]) => c))
    const mesComprobante = (x: any): { mes: string; fuente: 'servicio' | 'prefactura' | 'deducido' } =>
      x.servicio_desde ? { mes: mesDe(centroPeriodo(x.servicio_desde, x.servicio_hasta))!, fuente: 'servicio' }
        : x.prefactura_id && mesPref.has(x.prefactura_id) ? { mes: mesPref.get(x.prefactura_id)!, fuente: 'prefactura' }
          // Sin documentación: mes vencido, salvo los clientes que facturan el mes en curso a fin de mes
          // (dos o más facturas sin período emitidas del 20 en adelante). El control de tarifa avisa si no condice.
          : { mes: finDeMes.has(cliDe(x)) && dia(x) >= 20 ? mesDe(x.fecha_emision)! : mesAnterior(mesDe(x.fecha_emision)!), fuente: 'deducido' }
    const entrada: Entrada = {
      cobertura,
      personalDetalle: pers.map((x: any) => ({ mes: mesDe(x.fecha)!, detalle: x.detalle ?? '', total_c: Number(x.importe_c) })),
      resumen: resumen.map((r: any) => ({ mes: mesDe(r.mes)!, banco: banco.get(r.cuenta_id) ?? 'otro', categoria: r.categoria, tratamiento: r.tratamiento, estado: r.estado, cantidad: r.cantidad, total_c: Number(r.total_c) })),
      historico: historico.map((h: any) => ({ ...h, mes: mesDe(h.mes)!, valor_c: Number(h.valor_c) })),
      parametros: parametros.map((x: any) => ({ mes: mesDe(x.mes)!, clave: x.clave, valor: Number(x.valor), naturaleza: x.naturaleza })),
      facturacionAbiertaDesde: mesDe(new Date(Date.now() - 10 * 864e5).toISOString())!,
      comprobantes: comps.map((x: any) => { const mc = mesComprobante(x); return { mes: mc.mes, deducido: mc.fuente === 'deducido', cliente: x.fact_clientes ? cli(x.fact_clientes) : (x.receptor_nombre ?? 'Sin cliente'), tipo: x.tipo, neto_c: Number(x.neto_c ?? 0), total_c: Number(x.total_c ?? 0) } }),
      remitos: cargos.map((x: any) => ({ mes: mesDe(/^\d{4}-\d{2}/.test(x.periodo ?? '') ? x.periodo : x.fecha)!, cliente: cli(x.fact_clientes), importe_c: Number(x.importe_c) })),
      horasCliente: aprob.map((x: any) => ({ mes: mesDe(x.periodo_desde)!, cliente: cli(x.fact_contratos?.fact_clientes), horas: Number(x.minutos_facturar ?? x.minutos_aprobados ?? 0) / 60 })),
      horasMes: horasHist.map((x: any) => ({ mes: mesDe(x.mes)!, horas: Number(x.horas_total) })),
      liquidaciones,
    }
    return responder({ desde, hasta, avisos, ...armarTablero(entrada, desde, hasta) })
  } catch (e: any) { return errorBase(e) }
}

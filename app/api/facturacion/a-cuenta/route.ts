// POST { contrato_id, tipo: 'a_cuenta' | 'cierre', horas, desde?, hasta? } → arma la prefactura de un servicio
// eventual (contrato con factura_a_cuenta), cuando Facturación lo decide:
//  · a_cuenta: las horas elegidas, a la tarifa por hora del contrato, en el mes en curso.
//  · cierre: las horas hechas del período (desde–hasta), menos las facturas a cuenta emitidas y no descontadas.
// Queda en revisión: se aprueba y emite como cualquier prefactura. Escribe con la identidad de quien llama
// (fact_prefactura_guardar con gate; el seguro de períodos de la base lo vuelve a controlar).
import type { NextRequest } from 'next/server'
import { clientesDelPedido } from '@/app/api/documentacion/_clientes'
import { fechaArgentina, mesSiguiente, sumarDias } from '@/lib/periodo-argentina'
import { plazoPagoDias } from '@/lib/facturacion/vto-arca'
import { numeroVisible } from '@/lib/facturacion/comprobantes'
import { tarifasParaObjetivo } from '@/lib/facturacion/prefacturacion'
import {
  PREFIJO_A_CUENTA, PREFIJO_CIERRE, aCuentaPendientes, armarACuenta, armarCierre, minutosDeHoras, textoEventual,
} from '@/lib/facturacion/a-cuenta'
import { errorRpc, rechazoPorPeriodo, responder } from '../_comun'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const FECHA = /^\d{4}-\d{2}-\d{2}$/

export async function POST(req: NextRequest) {
  const c = await clientesDelPedido(req)
  if ('error' in c) return responder({ error: c.error }, c.status)
  const db = c.usuario
  const { data: puede } = await db.rpc('facturacion_puede_actual')
  if (!puede) return responder({ error: 'Sólo Gerencia o Administración' }, 403)
  const b = await req.json().catch(() => ({}))
  const tipo = b?.tipo === 'cierre' ? 'cierre' : b?.tipo === 'a_cuenta' ? 'a_cuenta' : null
  if (!tipo || typeof b?.contrato_id !== 'string') return responder({ error: 'Faltan el contrato y el tipo (a_cuenta o cierre)' }, 400)

  let minutos: number
  try { minutos = minutosDeHoras(b.horas) } catch (e: any) { return responder({ error: e.message }, 400) }

  const { data: k, error: ek } = await db.from('fact_contratos').select('*, cliente:fact_clientes(id, cuit, razon_social, tipo_comprobante)').eq('id', b.contrato_id).maybeSingle()
  if (ek) return errorRpc(ek)
  if (!k) return responder({ error: 'Contrato inexistente o sin acceso' }, 404)
  if (!k.factura_a_cuenta) return responder({ error: 'El contrato no está marcado como servicio eventual (factura a cuenta y cierre)' }, 400)
  if (k.estado !== 'vigente' || k.modalidad !== 'por_hora') return responder({ error: 'Sólo para contratos vigentes por hora' }, 400)

  const hoy = fechaArgentina()
  const mesActual = hoy.slice(0, 7)
  let desde: string, hastaExcl: string, mes: string
  if (tipo === 'a_cuenta') {
    mes = mesActual
    desde = k.vigencia_desde && k.vigencia_desde > `${mes}-01` ? k.vigencia_desde : `${mes}-01`
    hastaExcl = `${mesSiguiente(mes)}-01`
  } else {
    const d = typeof b.desde === 'string' && FECHA.test(b.desde) ? b.desde : k.vigencia_desde
    const h = typeof b.hasta === 'string' && FECHA.test(b.hasta) ? b.hasta : hoy
    if (!d) return responder({ error: 'Poné desde qué fecha se cierra el servicio' }, 400)
    if (h < d) return responder({ error: 'La fecha de fin es anterior a la de inicio' }, 400)
    if (h > hoy) return responder({ error: 'El cierre no puede terminar después de hoy' }, 400)
    desde = d; hastaExcl = sumarDias(h, 1); mes = h.slice(0, 7)
  }
  if (hastaExcl <= desde) return responder({ error: 'El servicio empieza después de este mes: la factura a cuenta va desde el mes en que empieza' }, 400)

  const rechazo = await rechazoPorPeriodo(db, mes, k.id)
  if (rechazo) return rechazo

  const [{ data: tars, error: et }, { data: vincs }, { data: previas, error: ep }, { data: cfg }] = await Promise.all([
    db.from('fact_tarifas').select('*').eq('contrato_id', k.id).lte('vigencia_desde', tipo === 'cierre' ? sumarDias(hastaExcl, -1) : hoy)
      .or(`vigencia_hasta.is.null,vigencia_hasta.gte.${tipo === 'cierre' ? sumarDias(hastaExcl, -1) : hoy}`),
    db.from('fact_contrato_objetivos').select('objetivo_id, objetivo:objetivos(nombre)').eq('contrato_id', k.id).is('anulado_at', null),
    db.from('fact_prefacturas').select('id, estado, lineas, agrupacion_clave').eq('contrato_id', k.id)
      .or(`agrupacion_clave.like.${PREFIJO_A_CUENTA}*,agrupacion_clave.like.${PREFIJO_CIERRE}*`),
    db.from('fact_config').select('valor').eq('clave', 'emision').maybeSingle(),
  ])
  if (et || ep) return errorRpc(et ?? ep)
  const tarifa = tarifasParaObjetivo((tars ?? []) as any[], null).find(t => t.concepto === 'hora') ?? null
  const objetivos = (vincs ?? []).map((v: any) => v.objetivo_id as string)
  const lugar = (vincs ?? []).map((v: any) => v.objetivo?.nombre).filter(Boolean).join(', ') || k.nombre
  const todas = (previas ?? []) as Array<{ id: string; estado: string; lineas: unknown; agrupacion_clave: string }>
  const aCuenta = todas.filter(p => p.agrupacion_clave.startsWith(PREFIJO_A_CUENTA))
  const cierres = todas.filter(p => p.agrupacion_clave.startsWith(PREFIJO_CIERRE))
  const n = (tipo === 'a_cuenta' ? aCuenta : cierres).length + 1

  let armado: { lineas: unknown[]; importes: { neto: number; iva: number; total: number }; minutosACuenta?: number }
  try {
    if (tipo === 'a_cuenta') armado = armarACuenta({ minutos, tarifa, nombre: lugar })
    else {
      const pend = aCuentaPendientes(aCuenta, cierres)
      const { data: comps } = pend.length
        ? await db.from('fact_comprobantes').select('prefactura_id, tipo, punto_venta, numero').in('prefactura_id', pend.map(p => p.id))
        : { data: [] as any[] }
      const conNumero = pend.map(p => {
        const cp = (comps ?? []).find((x: any) => x.prefactura_id === p.id)
        return { ...p, numero: cp ? numeroVisible({ tipo: Number(cp.tipo), puntoVenta: Number(cp.punto_venta), numero: Number(cp.numero) }) : null }
      })
      armado = armarCierre({ minutos, tarifa, nombre: lugar, desde, hasta: sumarDias(hastaExcl, -1), pendientes: conNumero })
    }
  } catch (e: any) { return responder({ error: e.message }, 400) }

  const datos = {
    cliente_id: k.cliente_id, contrato_id: k.id, agrupacion_clave: `${tipo === 'a_cuenta' ? PREFIJO_A_CUENTA : PREFIJO_CIERRE}${k.id}:${n}`,
    periodo_mes: mes, periodo_desde: desde, periodo_hasta_excl: hastaExcl, estado: 'lista_revision',
    minutos_aprobados: tipo === 'cierre' ? minutos : null,
    lineas: armado.lineas, neto_c: armado.importes.neto, iva_c: armado.importes.iva, total_c: armado.importes.total, requisitos: [],
    avisos: [tipo === 'a_cuenta'
      ? 'Factura a cuenta de un servicio eventual: se descuenta en la factura de cierre.'
      : 'Factura de cierre: horas hechas menos lo ya facturado a cuenta. Revisá las horas antes de aprobar.'],
    texto_factura: textoEventual({ tipo, lugar, minutos, minutosACuenta: armado.minutosACuenta, desde, hasta: sumarDias(hastaExcl, -1) }),
    cuit_receptor: k.cliente?.cuit ?? null, tipo_comprobante: k.tipo_comprobante ?? k.cliente?.tipo_comprobante ?? null,
    punto_venta: cfg?.valor?.punto_venta_prod ?? cfg?.valor?.punto_venta ?? null,
    fecha_vencimiento: sumarDias(hoy, plazoPagoDias(k.dias_vencimiento)),
    // Sin objetivo vinculado no se manda la clave: un null de JSON hace fallar a fact_prefactura_guardar.
    ...(objetivos.length ? { objetivos_incluidos: objetivos } : {}),
    proxima_accion: 'Revisar y aprobar',
  }
  const { data: id, error } = await db.rpc('fact_prefactura_guardar', { p_id: null, p_datos: datos, p_version: null })
  if (error) return errorRpc(error)
  return responder({ id, total_c: armado.importes.total })
}

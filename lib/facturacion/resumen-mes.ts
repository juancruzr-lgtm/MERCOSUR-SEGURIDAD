/**
 * Resumen del mes de prestación para la cabecera de Facturación: horas trabajadas, horas facturadas,
 * lo que falta facturar (por objetivo y con su motivo) e importes sin IVA y con IVA.
 *
 * Sólo lee. Criterios:
 * - Período: mes calendario, salvo los objetivos de contratos con corte (regla_periodo = 'corte'), que
 *   usan el período de su prefactura (por ejemplo, del 26 del mes anterior al 25). Ver recortarAlPeriodo.
 * - Horas trabajadas = turnos del período sin reemplazados, anulados ni cancelados.
 * - Horas facturadas = horas aprobadas incluidas en una prefactura emitida. En los objetivos que se
 *   facturan sin aprobación de horas (abono), cuentan las horas trabajadas si hay una prefactura
 *   emitida del objetivo, o del cliente sin objetivo ni horas.
 * - Sin facturar = trabajadas − facturadas por objetivo (nunca negativo), con el motivo.
 * - Importes = prefacturas del mes: emitidas (facturado) y no emitidas (pendiente), sin descartadas.
 */
export interface TurnoRes { objetivo_id: string | null; horas: number }
export interface AprobacionRes { id: string; objetivo_id: string | null; horas: number }
export interface PrefacturaRes { id: string; estado: string; cliente_id: string | null; objetivo_id: string | null; neto_c: number | null; total_c: number | null; horas_aprobacion_ids: string[] | null }
export interface ObjetivoRes { id: string; nombre: string; cliente_id: string | null; cliente: string }

export interface PendienteRes { objetivo_id: string | null; objetivo: string; cliente: string; horas: number; motivo: string; destino: 'bandeja' | 'horas' }
export interface ResumenMes {
  trabajadas: number; facturadas: number; sinFacturar: number
  pendientes: PendienteRes[]
  netoEmitido: number; totalEmitido: number; emitidas: number
  netoPendiente: number; totalPendiente: number; noEmitidas: number
}

const ESTADO: Record<string, string> = {
  en_preparacion: 'prefactura en borrador', esperando_requisitos: 'prefactura bloqueada por información faltante', lista_revision: 'prefactura para revisar y aprobar',
  aprobada_emitir: 'prefactura aprobada, falta emitir', requiere_revision: 'prefactura que requiere revisión',
}

export function resumenMes(turnos: TurnoRes[], aprob: AprobacionRes[], prefs: PrefacturaRes[], objetivos: ObjetivoRes[]): ResumenMes {
  const vivas = prefs.filter((p) => p.estado !== 'descartada')
  const emitidas = vivas.filter((p) => p.estado === 'emitida'), noEmitidas = vivas.filter((p) => p.estado !== 'emitida')
  const idsEmitidos = new Set(emitidas.flatMap((p) => p.horas_aprobacion_ids ?? []))
  const prefDeAprob = new Map<string, PrefacturaRes>()
  for (const p of vivas) for (const id of p.horas_aprobacion_ids ?? []) prefDeAprob.set(id, p)
  const obj = new Map(objetivos.map((o) => [o.id, o]))
  const porObj = new Map<string | null, number>()
  for (const t of turnos) porObj.set(t.objetivo_id, (porObj.get(t.objetivo_id) ?? 0) + t.horas)
  const aprobDe = new Map<string | null, AprobacionRes[]>()
  for (const a of aprob) { const xs = aprobDe.get(a.objetivo_id) ?? []; xs.push(a); aprobDe.set(a.objetivo_id, xs) }
  const sinHoras = (p: PrefacturaRes) => !(p.horas_aprobacion_ids ?? []).length

  let facturadas = 0
  const pendientes: PendienteRes[] = []
  const claves = new Set<string | null>([...Array.from(porObj.keys()), ...Array.from(aprobDe.keys())])
  for (const k of Array.from(claves)) {
    const trab = porObj.get(k) ?? 0
    const o = k ? obj.get(k) : undefined
    const as = aprobDe.get(k) ?? []
    let fact = 0, motivo = '', destino: PendienteRes['destino'] = 'bandeja'
    if (as.length) {
      fact = as.filter((a) => idsEmitidos.has(a.id)).reduce((s, a) => s + a.horas, 0)
      const aprobadas = as.reduce((s, a) => s + a.horas, 0)
      const enPref = as.filter((a) => !idsEmitidos.has(a.id) && prefDeAprob.has(a.id))
      if (enPref.length) motivo = ESTADO[prefDeAprob.get(enPref[0].id)!.estado] ?? 'prefactura sin emitir'
      else if (as.some((a) => !idsEmitidos.has(a.id))) motivo = 'horas aprobadas sin prefactura'
      else if (trab > aprobadas) { motivo = 'horas trabajadas sin aprobar'; destino = 'horas' }
    } else {
      const delObj = vivas.filter((p) => p.objetivo_id === k && k != null)
      const delCli = vivas.filter((p) => !p.objetivo_id && sinHoras(p) && o?.cliente_id && p.cliente_id === o.cliente_id)
      const emit = [...delObj, ...delCli].find((p) => p.estado === 'emitida' && sinHoras(p))
      if (emit) fact = trab
      else {
        const pend = [...delObj, ...delCli].find((p) => p.estado !== 'emitida')
        motivo = pend ? ESTADO[pend.estado] ?? 'prefactura sin emitir' : 'sin horas aprobadas ni prefactura'
        destino = pend ? 'bandeja' : 'horas'
      }
    }
    facturadas += fact
    const falta = trab - fact
    if (falta >= 0.5) pendientes.push({ objetivo_id: k, objetivo: o?.nombre ?? 'Sin objetivo', cliente: o?.cliente ?? 'Sin cliente', horas: falta, motivo: motivo || 'horas trabajadas sin aprobar', destino: motivo ? destino : 'horas' })
  }
  const trabajadas = turnos.reduce((s, t) => s + t.horas, 0)
  const suma = (xs: PrefacturaRes[], f: (p: PrefacturaRes) => number | null) => xs.reduce((s, p) => s + Number(f(p) ?? 0), 0)
  pendientes.sort((a, b) => b.horas - a.horas)
  return {
    trabajadas, facturadas, sinFacturar: pendientes.reduce((s, p) => s + p.horas, 0), pendientes,
    netoEmitido: suma(emitidas, (p) => p.neto_c), totalEmitido: suma(emitidas, (p) => p.total_c), emitidas: emitidas.length,
    netoPendiente: suma(noEmitidas, (p) => p.neto_c), totalPendiente: suma(noEmitidas, (p) => p.total_c), noEmitidas: noEmitidas.length,
  }
}

/** Período de facturación de un objetivo: [desde, hastaExcl), fechas AAAA-MM-DD. */
export interface PeriodoObj { desde: string; hastaExcl: string }

/**
 * Deja sólo lo que cae en el período de cada objetivo: el de su contrato con corte si lo tiene,
 * si no el mes calendario. `fecha` es la del turno o el inicio de la aprobación de horas.
 */
export function recortarAlPeriodo<T extends { objetivo_id: string | null }>(xs: T[], fecha: (x: T) => string, mes: string, periodos: Map<string, PeriodoObj>): T[] {
  const desdeMes = `${mes}-01`
  const d = new Date(Date.UTC(Number(mes.slice(0, 4)), Number(mes.slice(5, 7)), 1))
  const hastaMes = d.toISOString().slice(0, 10)
  return xs.filter((x) => {
    const p = x.objetivo_id ? periodos.get(x.objetivo_id) : undefined
    const f = fecha(x).slice(0, 10)
    return p ? f >= p.desde && f < p.hastaExcl : f >= desdeMes && f < hastaMes
  })
}

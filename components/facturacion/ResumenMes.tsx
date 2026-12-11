'use client'
// Cabecera de Facturación: horas trabajadas, facturadas y sin facturar del mes de prestación, e
// importes sin IVA y con IVA. Sólo lee; cada tarjeta lleva a la pestaña donde se resuelve.
import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { leer } from '@/lib/facturacion/datos'
import { resumenMes, recortarAlPeriodo, type PeriodoObj, type ResumenMes as Res } from '@/lib/facturacion/resumen-mes'
import { periodoFacturacion } from '@/lib/facturacion/periodos'
import { horasTurno } from '@/lib/finanzas/gerente'
import { S, pesos } from './comun'

export type DestinoResumen = 'bandeja' | 'horas' | 'comprobantes' | 'bandeja_sin_emitir'

const h = (x: number) => `${Math.round(x).toLocaleString('es-AR')} h`
const finMes = (m: string) => { const d = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 1)); return d.toISOString().slice(0, 10) }

// Desde `desde` hasta fin de mes: los objetivos con corte empiezan en el mes anterior; después se recorta por objetivo.
async function turnosDelMes(mes: string, desde: string) {
  const out: { objetivo_id: string | null; fecha: string; horas: number }[] = []
  for (let a = 0; ; a += 1000) {
    const { data, error } = await supabase.from('turnos').select('objetivo_id, fecha, hora_inicio, hora_fin, estado')
      .gte('fecha', desde).lt('fecha', finMes(mes)).not('estado', 'in', '(reemplazado,anulado,cancelado)').order('id').range(a, a + 999)
    if (error) throw new Error(error.message)
    for (const t of data ?? []) out.push({ objetivo_id: (t as any).objetivo_id, fecha: (t as any).fecha, horas: horasTurno((t as any).hora_inicio, (t as any).hora_fin) })
    if (!data || data.length < 1000) break
  }
  return out
}

function Tarjeta({ t, v, sub, color, onClick, activo }: { t: string; v: string; sub?: string; color?: string; onClick?: () => void; activo?: boolean }) {
  return (
    <button onClick={onClick} title={onClick ? 'Ver el detalle' : undefined}
      style={{ textAlign: 'left', background: activo ? '#172554' : '#0a0e1a', border: `1px solid ${activo ? '#3b82f6' : '#1e293b'}`, borderRadius: 8, padding: 12, minWidth: 170, flex: '1 1 170px', cursor: onClick ? 'pointer' : 'default', color: '#e2e8f0' }}>
      <div style={S.sub}>{t}</div>
      <div style={{ fontSize: 20, fontWeight: 700, color: color ?? '#e2e8f0' }}>{v}</div>
      {sub && <div style={S.sub}>{sub}</div>}
    </button>
  )
}

export default function ResumenMes({ mes, ir }: { mes: string; ir: (d: DestinoResumen) => void }) {
  const [r, setR] = useState<Res | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [ver, setVer] = useState(false)
  useEffect(() => {
    let vivo = true
    setR(null); setErr(null)
    ;(async () => {
      const objs = await leer('fact_contrato_objetivos', (q) => q.is('anulado_at', null), 'objetivo_id, objetivo:objetivos(nombre), contrato:fact_contratos(cliente_id, regla_periodo, dia_corte, cliente:fact_clientes(razon_social))')
      // Objetivos con contrato por corte: se cuentan en el período de su prefactura, no en el mes calendario.
      const periodos = new Map<string, PeriodoObj>()
      for (const o of objs as any[]) {
        if (o.contrato?.regla_periodo !== 'corte' || periodos.has(o.objetivo_id)) continue
        const p = periodoFacturacion({ tipo: 'corte', diaInicio: Number(o.contrato.dia_corte) }, mes)
        periodos.set(o.objetivo_id, { desde: p.desde, hastaExcl: p.hastaExclusivo })
      }
      const desde = Array.from(periodos.values()).reduce((m, p) => (p.desde < m ? p.desde : m), `${mes}-01`)
      const [turnosTodos, aprobTodas, prefs] = await Promise.all([
        turnosDelMes(mes, desde),
        leer('fact_horas_aprobaciones', (q) => q.eq('estado', 'aprobada').is('anulado_at', null).gte('periodo_desde', desde).lt('periodo_desde', finMes(mes)), 'id, objetivo_id, periodo_desde, minutos_aprobados, minutos_facturar'),
        leer('fact_prefacturas', (q) => q.eq('periodo_mes', mes), 'id, estado, cliente_id, objetivo_id, neto_c, total_c, horas_aprobacion_ids'),
      ])
      const turnos = recortarAlPeriodo(turnosTodos, (t) => t.fecha, mes, periodos)
      const aprob = recortarAlPeriodo(aprobTodas as any[], (a) => String(a.periodo_desde), mes, periodos)
      const objetivos = Array.from(new Map((objs as any[]).map((o) => [o.objetivo_id, { id: o.objetivo_id, nombre: o.objetivo?.nombre ?? '—', cliente_id: o.contrato?.cliente_id ?? null, cliente: o.contrato?.cliente?.razon_social ?? 'Sin cliente' }])).values())
      const res = resumenMes(turnos, (aprob as any[]).map((a) => ({ id: a.id, objetivo_id: a.objetivo_id, horas: Number(a.minutos_facturar ?? a.minutos_aprobados ?? 0) / 60 })), prefs as any[], objetivos)
      if (vivo) setR(res)
    })().catch((e) => { if (vivo) setErr(e.message) })
    return () => { vivo = false }
  }, [mes])

  if (err) return <div style={{ ...S.card, ...S.err }}>No se pudo armar el resumen del mes: {err}</div>
  if (!r) return <div style={{ ...S.card, ...S.sub }}>Calculando el resumen del mes…</div>
  return (
    <div style={S.card}>
      <div style={S.fila}>
        <Tarjeta t="Horas trabajadas" v={h(r.trabajadas)} sub="turnos del mes · ver horas" onClick={() => ir('horas')} />
        <Tarjeta t="Horas facturadas" v={h(r.facturadas)} sub="en prefacturas emitidas · ver comprobantes" onClick={() => ir('comprobantes')} />
        <Tarjeta t="Horas sin facturar" v={h(r.sinFacturar)} color={r.sinFacturar >= 1 ? '#fbbf24' : '#4ade80'} sub={r.pendientes.length ? `${r.pendientes.length} objetivo${r.pendientes.length > 1 ? 's' : ''} · ver cuáles` : 'todo facturado'} onClick={() => setVer(!ver)} activo={ver} />
        <Tarjeta t="Facturado sin IVA" v={pesos(r.netoEmitido)} sub={`${r.emitidas} prefacturas emitidas`} onClick={() => ir('comprobantes')} />
        <Tarjeta t="Facturado con IVA" v={pesos(r.totalEmitido)} sub={`IVA ${pesos(r.totalEmitido - r.netoEmitido)}`} onClick={() => ir('comprobantes')} />
        <Tarjeta t="Falta emitir" v={pesos(r.netoPendiente)} color={r.noEmitidas ? '#fbbf24' : undefined} sub={`${r.noEmitidas} prefacturas · con IVA ${pesos(r.totalPendiente)}`} onClick={() => ir('bandeja_sin_emitir')} />
      </div>
      {ver && r.pendientes.length > 0 && (
        <div style={{ marginTop: 12, overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr>{['Cliente', 'Objetivo', 'Horas sin facturar', 'Motivo', ''].map((x) => <th key={x} style={S.th}>{x}</th>)}</tr></thead>
            <tbody>{r.pendientes.map((p) => (
              <tr key={`${p.objetivo_id}`}>
                <td style={S.td}>{p.cliente}</td><td style={S.td}>{p.objetivo}</td><td style={S.num}>{h(p.horas)}</td><td style={S.td}>{p.motivo}</td>
                <td style={S.td}><button style={S.btn2} onClick={() => ir(p.destino === 'horas' ? 'horas' : 'bandeja_sin_emitir')}>{p.destino === 'horas' ? 'Ir a Horas' : 'Ir a Prefacturas'}</button></td>
              </tr>))}</tbody>
          </table>
          <div style={{ ...S.sub, marginTop: 6 }}>Horas trabajadas = turnos sin reemplazados, anulados ni cancelados. Facturadas = horas aprobadas en prefacturas emitidas; en los abonos, las horas trabajadas del objetivo si su prefactura está emitida.</div>
        </div>
      )}
    </div>
  )
}

'use client'
// Cabecera de Facturación: horas trabajadas, facturadas y sin facturar del mes de prestación, e
// importes sin IVA y con IVA. Sólo lee; cada tarjeta lleva a la pestaña donde se resuelve.
import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { leer } from '@/lib/facturacion/datos'
import { resumenMes, type ResumenMes as Res } from '@/lib/facturacion/resumen-mes'
import { horasTurno } from '@/lib/finanzas/gerente'
import { S, pesos } from './comun'

export type DestinoResumen = 'bandeja' | 'horas' | 'comprobantes' | 'bandeja_sin_emitir'

const h = (x: number) => `${Math.round(x).toLocaleString('es-AR')} h`
const finMes = (m: string) => { const d = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 1)); return d.toISOString().slice(0, 10) }

async function turnosDelMes(mes: string) {
  const out: { objetivo_id: string | null; horas: number }[] = []
  for (let a = 0; ; a += 1000) {
    const { data, error } = await supabase.from('turnos').select('objetivo_id, hora_inicio, hora_fin, estado')
      .gte('fecha', `${mes}-01`).lt('fecha', finMes(mes)).not('estado', 'in', '(reemplazado,anulado,cancelado)').order('id').range(a, a + 999)
    if (error) throw new Error(error.message)
    for (const t of data ?? []) out.push({ objetivo_id: (t as any).objetivo_id, horas: horasTurno((t as any).hora_inicio, (t as any).hora_fin) })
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
      const [turnos, aprob, prefs, objs] = await Promise.all([
        turnosDelMes(mes),
        leer('fact_horas_aprobaciones', (q) => q.eq('estado', 'aprobada').is('anulado_at', null).gte('periodo_desde', `${mes}-01`).lt('periodo_desde', finMes(mes)), 'id, objetivo_id, minutos_aprobados, minutos_facturar'),
        leer('fact_prefacturas', (q) => q.eq('periodo_mes', mes), 'id, estado, cliente_id, objetivo_id, neto_c, total_c, horas_aprobacion_ids'),
        leer('fact_contrato_objetivos', (q) => q.is('anulado_at', null), 'objetivo_id, objetivo:objetivos(nombre), contrato:fact_contratos(cliente_id, cliente:fact_clientes(razon_social))'),
      ])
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

'use client'
// Tablero → horas facturadas mes a mes (gráfico de líneas). Historia desde la planilla de facturas
// correlativas (fact_horas_historicas) y, después, las prefacturas emitidas en la app.
import { useEffect, useMemo, useState } from 'react'
import { leer } from '@/lib/facturacion/datos'
import { serieHorasFacturadas, type PuntoHoras } from '@/lib/facturacion/horas-facturadas'
import { S, useAccion } from './comun'

const RANGOS = [['12', 'Últimos 12 meses'], ['24', '24 meses'], ['60', '5 años'], ['todo', 'Desde el inicio']] as const
const MESES_CORTOS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']
const etiquetaMes = (m: string) => `${MESES_CORTOS[Number(m.slice(5, 7)) - 1]} ${m.slice(2, 4)}`
const horasTxt = (h: number) => h.toLocaleString('es-AR', { maximumFractionDigits: 1 })

export default function HorasFacturadas({ mes }: { mes: string }) {
  const [hist, setHist] = useState<any[]>([])
  const [pfs, setPfs] = useState<any[]>([])
  const [rango, setRango] = useState<(typeof RANGOS)[number][0]>('12')
  const [sobre, setSobre] = useState<PuntoHoras | null>(null)
  const { correr, Mensaje } = useAccion()
  useEffect(() => { correr(async () => {
    const [h, p] = await Promise.all([
      leer('fact_horas_historicas', q => q.order('mes').limit(2000), 'mes, horas_total').catch(() => []),
      leer('fact_prefacturas', q => q.neq('estado', 'descartada').limit(10000), 'periodo_mes, estado, minutos_aprobados, lineas'),
    ])
    setHist(h); setPfs(p)
  }) }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const todo = useMemo(() => serieHorasFacturadas(hist, pfs, mes), [hist, pfs, mes])
  const serie = rango === 'todo' ? todo : todo.slice(-Number(rango))
  const con = serie.filter(p => p.horas != null) as Array<PuntoHoras & { horas: number }>

  const W = 900, H = 260, L = 56, R = 12, T = 12, B = 34
  const max = Math.max(1, ...con.map(p => p.horas))
  const paso = Math.pow(10, Math.floor(Math.log10(max))) * (max / Math.pow(10, Math.floor(Math.log10(max))) > 5 ? 2 : 1)
  const tope = Math.ceil(max / paso) * paso
  const x = (i: number) => L + (serie.length <= 1 ? (W - L - R) / 2 : (i * (W - L - R)) / (serie.length - 1))
  const y = (h: number) => T + (H - T - B) * (1 - h / tope)
  // Tramos continuos (un mes sin dato corta la línea).
  const tramos: string[] = []
  let actual: string[] = []
  serie.forEach((p, i) => { if (p.horas == null) { if (actual.length) tramos.push(actual.join(' ')); actual = [] } else actual.push(`${x(i).toFixed(1)},${y(p.horas).toFixed(1)}`) })
  if (actual.length) tramos.push(actual.join(' '))
  const cadaEtiqueta = Math.max(1, Math.ceil(serie.length / 14))
  const ultimo = con[con.length - 1]
  const anioAntes = ultimo ? todo.find(p => p.mes === `${Number(ultimo.mes.slice(0, 4)) - 1}${ultimo.mes.slice(4)}`) : undefined

  return (
    <div>
      <div style={{ ...S.fila, marginTop: 14 }}>
        <h4 style={{ ...S.sub, margin: 0 }}>HORAS FACTURADAS POR MES (toda la empresa)</h4>
        {RANGOS.map(([k, t]) => <button key={k} style={{ ...(rango === k ? S.btn : S.btn2), padding: '3px 10px', fontSize: 12 }} onClick={() => setRango(k)}>{t}</button>)}
        <Mensaje />
      </div>
      {ultimo && <div style={{ ...S.sub, marginTop: 4 }}>
        Último mes facturado: <b style={{ color: '#e2e8f0' }}>{etiquetaMes(ultimo.mes)} · {horasTxt(ultimo.horas)} h</b>{ultimo.parcial ? ' (parcial: quedan prefacturas sin emitir)' : ''}
        {anioAntes?.horas != null ? ` · un año antes ${horasTxt(anioAntes.horas)} h (${ultimo.horas >= anioAntes.horas ? '+' : ''}${Math.round((ultimo.horas / anioAntes.horas - 1) * 100)} %)` : ''}
      </div>}
      {serie.length === 0 ? <div style={S.sub}>Todavía no hay horas facturadas para mostrar.</div> :
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto', marginTop: 6, background: '#0a0e1a', border: '1px solid #1e293b', borderRadius: 8 }}
        onMouseLeave={() => setSobre(null)}>
        {[0, 0.25, 0.5, 0.75, 1].map(f => <g key={f}>
          <line x1={L} x2={W - R} y1={y(tope * f)} y2={y(tope * f)} stroke="#1e293b" />
          <text x={L - 6} y={y(tope * f) + 4} fill="#64748b" fontSize="11" textAnchor="end">{horasTxt(tope * f)}</text>
        </g>)}
        {serie.map((p, i) => i % cadaEtiqueta === 0 || i === serie.length - 1
          ? <text key={p.mes} x={x(i)} y={H - 12} fill="#64748b" fontSize="11" textAnchor="middle">{etiquetaMes(p.mes)}</text> : null)}
        {tramos.map((pts, i) => <polyline key={i} points={pts} fill="none" stroke="#3b82f6" strokeWidth="2.2" strokeLinejoin="round" />)}
        {serie.map((p, i) => p.horas == null ? null : <circle key={p.mes} cx={x(i)} cy={y(p.horas)} r={serie.length > 40 ? 2.5 : 4}
          fill={p.parcial ? '#0a0e1a' : p.fuente === 'app' ? '#22c55e' : '#3b82f6'} stroke={p.fuente === 'app' ? '#22c55e' : '#3b82f6'} strokeWidth="2"
          onMouseEnter={() => setSobre(p)}><title>{`${etiquetaMes(p.mes)}: ${horasTxt(p.horas)} h`}</title></circle>)}
        {sobre?.horas != null && (() => { const i = serie.indexOf(sobre); const tx = Math.min(Math.max(x(i), L + 70), W - R - 70)
          return <g pointerEvents="none"><rect x={tx - 70} y={T} width={140} height={34} rx={6} fill="#111c35" stroke="#334155" />
            <text x={tx} y={T + 14} fill="#e2e8f0" fontSize="12" textAnchor="middle">{etiquetaMes(sobre.mes)} · {horasTxt(sobre.horas)} h</text>
            <text x={tx} y={T + 28} fill="#94a3b8" fontSize="10" textAnchor="middle">{sobre.fuente === 'app' ? `app${sobre.parcial ? ', parcial' : ''}` : 'planilla de facturas'}</text></g> })()}
      </svg>}
      <div style={{ ...S.sub, marginTop: 4 }}>
        <span style={{ color: '#3b82f6' }}>●</span> planilla de facturas correlativas · <span style={{ color: '#22c55e' }}>●</span> prefacturas emitidas en la app · ○ mes parcial.
        Mes de servicio (no de emisión). Las horas son las facturadas, abonos incluidos como figuran en la planilla.
      </div>
    </div>
  )
}

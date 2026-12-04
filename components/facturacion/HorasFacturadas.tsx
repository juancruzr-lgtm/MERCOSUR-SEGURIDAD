'use client'
// Tablero → horas trabajadas mes a mes (gráfico de líneas). Historia desde la planilla de facturas
// correlativas (fact_horas_historicas) y, en los meses cerrados posteriores, las horas de Reportes.
import { useEffect, useMemo, useState } from 'react'
import { leer } from '@/lib/facturacion/datos'
import { supabase } from '@/lib/supabase'
import { fetchPaginado } from '@/lib/fetch-paginado'
import { fechaArgentina } from '@/lib/periodo-argentina'
import { horasProgramadasDelMes, horasReportesDelMes, mesPrevio, mesSiguiente, mesesDeReportes, serieHorasTrabajadas, type PuntoHoras } from '@/lib/facturacion/horas-facturadas'
import { S, useAccion } from './comun'

const RANGOS = [['12', 'Últimos 12 meses'], ['24', '24 meses'], ['60', '5 años'], ['todo', 'Desde el inicio']] as const
const MESES_CORTOS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']
const etiquetaMes = (m: string) => `${MESES_CORTOS[Number(m.slice(5, 7)) - 1]} ${m.slice(2, 4)}`
const horasTxt = (h: number) => h.toLocaleString('es-AR', { maximumFractionDigits: 1 })

export default function HorasFacturadas(_props: { mes?: string }) {
  // Siempre hasta el mes en curso (con sus programadas), sin importar el mes elegido en el Tablero.
  const [hist, setHist] = useState<any[]>([])
  const [reportes, setReportes] = useState<Record<string, number>>({})
  const [calculando, setCalculando] = useState<string | null>(null)
  const [enCurso, setEnCurso] = useState<{ mes: string; horas: number } | null>(null)
  const mesActual = fechaArgentina().slice(0, 7)
  const [rango, setRango] = useState<(typeof RANGOS)[number][0]>('12')
  const [sobre, setSobre] = useState<PuntoHoras | null>(null)
  const { correr, Mensaje } = useAccion()
  useEffect(() => { correr(async () => {
    const [h] = await Promise.all([
      leer('fact_horas_historicas', q => q.order('mes').limit(2000), 'mes, horas_total').catch(() => []),
    ])
    setHist(h)
    // Meses cerrados posteriores a la planilla: horas de Reportes (turnos y fichajes), un mes a la vez.
    const ultimo = h.map((x: any) => x.mes).sort().pop() ?? null
    for (const m of mesesDeReportes(ultimo, fechaArgentina().slice(0, 7))) {
      setCalculando(m)
      const desde = `${m}-01`, hasta = `${mesSiguiente(m)}-01`
      const [turnos, registros] = await Promise.all([
        fetchPaginado<any>((a, b) => supabase.from('turnos').select('*').gte('fecha', desde).lt('fecha', hasta).order('fecha').order('id').range(a, b)),
        fetchPaginado<any>((a, b) => supabase.from('registros_asistencia').select('*,turno:turnos!inner(fecha)').gte('turno.fecha', desde).lt('turno.fecha', hasta).order('id').range(a, b)),
      ])
      const horas = horasReportesDelMes(turnos, registros)
      setReportes(prev => ({ ...prev, [m]: horas }))
    }
    // Mes en curso: horas programadas (todavía no hay horas trabajadas completas).
    setCalculando(mesActual)
    const tsActual = await fetchPaginado<any>((a, b) => supabase.from('turnos').select('id, fecha, hora_inicio, hora_fin, estado, tipo_evento, objetivo_id')
      .gte('fecha', `${mesActual}-01`).lt('fecha', `${mesSiguiente(mesActual)}-01`).order('fecha').order('id').range(a, b))
    setEnCurso({ mes: mesActual, horas: horasProgramadasDelMes(tsActual) })
    setCalculando(null)
  }) }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const todo = useMemo(() => serieHorasTrabajadas(hist, reportes, mesActual, enCurso), [hist, reportes, mesActual, enCurso])
  const serie = rango === 'todo' ? todo : todo.slice(-Number(rango))
  const con = serie.filter(p => p.horas != null) as Array<PuntoHoras & { horas: number }>

  const W = 900, H = 260, L = 56, R = 12, T = 12, B = 34
  const max = Math.max(1, ...con.map(p => p.horas))
  // Escala redonda (1, 2, 2,5 o 5 × 10ⁿ) con unas 4 divisiones.
  const p10 = Math.pow(10, Math.floor(Math.log10(max / 4)))
  const paso = ([1, 2, 2.5, 5, 10].find(k => k * p10 * 4 >= max) ?? 10) * p10
  const tope = Math.ceil(max / paso) * paso
  const marcas = Array.from({ length: Math.round(tope / paso) + 1 }, (_, i) => i * paso)
  const x = (i: number) => L + (serie.length <= 1 ? (W - L - R) / 2 : (i * (W - L - R)) / (serie.length - 1))
  const y = (h: number) => T + (H - T - B) * (1 - h / tope)
  // Tramos continuos (un mes sin dato corta la línea).
  const tramos: string[] = []
  let actual: string[] = []
  serie.forEach((p, i) => { if (p.horas == null) { if (actual.length) tramos.push(actual.join(' ')); actual = [] } else actual.push(`${x(i).toFixed(1)},${y(p.horas).toFixed(1)}`) })
  if (actual.length) tramos.push(actual.join(' '))
  const cadaEtiqueta = Math.max(1, Math.ceil(serie.length / 14))
  // Último mes CERRADO (el mes en curso, con programadas, va aparte).
  const ultimo = con.filter(p => p.fuente !== 'programadas').pop()
  const curso = con.find(p => p.fuente === 'programadas')
  const anioAntes = ultimo ? todo.find(p => p.mes === `${Number(ultimo.mes.slice(0, 4)) - 1}${ultimo.mes.slice(4)}`) : undefined

  return (
    <div>
      <div style={{ ...S.fila, marginTop: 14 }}>
        <h4 style={{ ...S.sub, margin: 0 }}>HORAS TRABAJADAS POR MES (toda la empresa)</h4>
        {RANGOS.map(([k, t]) => <button key={k} style={{ ...(rango === k ? S.btn : S.btn2), padding: '3px 10px', fontSize: 12 }} onClick={() => setRango(k)}>{t}</button>)}
        {calculando && <span style={S.sub}>Calculando {etiquetaMes(calculando)} con Reportes…</span>}
        <Mensaje />
      </div>
      {ultimo && <div style={{ ...S.sub, marginTop: 4 }}>
        Último mes: <b style={{ color: '#e2e8f0' }}>{etiquetaMes(ultimo.mes)} · {horasTxt(ultimo.horas)} h</b>{ultimo.fuente === 'reportes' ? ' (Reportes)' : ''}
        {anioAntes?.horas != null ? ` · un año antes ${horasTxt(anioAntes.horas)} h (${ultimo.horas >= anioAntes.horas ? '+' : ''}${Math.round((ultimo.horas / anioAntes.horas - 1) * 100)} %)` : ''}
        {curso ? <> · <span style={{ color: '#fbbf24' }}>{etiquetaMes(curso.mes)} en curso: {horasTxt(curso.horas)} h programadas</span></> : ''}
      </div>}
      {serie.length === 0 ? <div style={S.sub}>Todavía no hay horas facturadas para mostrar.</div> :
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto', marginTop: 6, background: '#0a0e1a', border: '1px solid #1e293b', borderRadius: 8 }}
        onMouseLeave={() => setSobre(null)}>
        {marcas.map(v => <g key={v}>
          <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="#1e293b" />
          <text x={L - 6} y={y(v) + 4} fill="#64748b" fontSize="11" textAnchor="end">{horasTxt(v)}</text>
        </g>)}
        {serie.map((p, i) => i % cadaEtiqueta === 0 || i === serie.length - 1
          ? <text key={p.mes} x={x(i)} y={H - 12} fill="#64748b" fontSize="11" textAnchor="middle">{etiquetaMes(p.mes)}</text> : null)}
        {tramos.map((pts, i) => <polyline key={i} points={pts} fill="none" stroke="#3b82f6" strokeWidth="2.2" strokeLinejoin="round" />)}
        {serie.map((p, i) => p.horas == null ? null : <circle key={p.mes} cx={x(i)} cy={y(p.horas)} r={serie.length > 40 ? 2.5 : 4}
          fill={p.fuente === 'programadas' ? '#0a0e1a' : p.fuente === 'reportes' ? '#22c55e' : '#3b82f6'} stroke={p.fuente === 'programadas' ? '#fbbf24' : p.fuente === 'reportes' ? '#22c55e' : '#3b82f6'} strokeWidth="2"
          onMouseEnter={() => setSobre(p)}><title>{`${etiquetaMes(p.mes)}: ${horasTxt(p.horas)} h`}</title></circle>)}
        {sobre?.horas != null && (() => { const i = serie.indexOf(sobre); const tx = Math.min(Math.max(x(i), L + 70), W - R - 70)
          return <g pointerEvents="none"><rect x={tx - 70} y={T} width={140} height={34} rx={6} fill="#111c35" stroke="#334155" />
            <text x={tx} y={T + 14} fill="#e2e8f0" fontSize="12" textAnchor="middle">{etiquetaMes(sobre.mes)} · {horasTxt(sobre.horas)} h</text>
            <text x={tx} y={T + 28} fill="#94a3b8" fontSize="10" textAnchor="middle">{sobre.fuente === 'reportes' ? 'Reportes (turnos y fichajes)' : sobre.fuente === 'programadas' ? 'programadas, mes en curso' : 'planilla de facturas'}</text></g> })()}
      </svg>}
      <div style={{ ...S.sub, marginTop: 4 }}>
        <span style={{ color: '#3b82f6' }}>●</span> hasta sep 2026, horas de la planilla de facturas correlativas · <span style={{ color: '#22c55e' }}>●</span> después, horas liquidables de Reportes de cada mes cerrado, aceptadas o no · <span style={{ color: '#fbbf24' }}>○</span> mes en curso: horas programadas.
      </div>
    </div>
  )
}

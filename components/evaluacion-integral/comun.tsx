'use client'

/**
 * Piezas visuales compartidas de la evaluación integral: estilos, chips de
 * categoría y riesgo, gráfico radar (SVG propio, sin dependencias) y matriz.
 */

import type { CSSProperties, ReactNode } from 'react'
import { COMPETENCIAS, ETIQUETA_RIESGO, type Categoria, type Competencia, type NivelRiesgo } from '@/lib/evaluacion-integral/config'

export const C = {
  fondo: '#0f172a', panel: '#1e293b', borde: '#334155', texto: '#e2e8f0', suave: '#94a3b8',
  azul: '#38bdf8', verde: '#10b981', ambar: '#f59e0b', rojo: '#f87171', violeta: '#a78bfa',
}

export const caja: CSSProperties = { background: C.panel, border: `1px solid ${C.borde}`, borderRadius: 12, padding: 14, marginBottom: 12, color: C.texto }
export const btn: CSSProperties = { background: '#0b1220', border: `1px solid ${C.borde}`, color: C.texto, borderRadius: 8, padding: '7px 12px', fontSize: 13, cursor: 'pointer', fontWeight: 600 }
export const btnPrim: CSSProperties = { ...btn, background: '#0369a1', borderColor: '#0369a1', color: '#fff' }
export const input: CSSProperties = { background: '#0b1220', border: `1px solid ${C.borde}`, color: C.texto, borderRadius: 8, padding: '6px 8px', fontSize: 13 }
export const h3: CSSProperties = { fontSize: 15, fontWeight: 800, margin: '0 0 8px' }
export const sub: CSSProperties = { fontSize: 12.5, color: C.suave }

export const COLOR_CATEGORIA: Record<Categoria, string> = { A: C.verde, B: C.ambar, C: C.rojo, sin_evaluar: C.suave }
export const COLOR_RIESGO: Record<NivelRiesgo, string> = { normal: C.verde, seguimiento: C.azul, reforzado: C.ambar, excepcional: '#fb923c', critico: C.rojo }

export function Chip({ color, children, titulo }: { color: string; children: ReactNode; titulo?: string }) {
  return (
    <span title={titulo} style={{ display: 'inline-block', padding: '2px 8px', borderRadius: 999, fontSize: 11.5, fontWeight: 800, color, border: `1px solid ${color}66`, background: `${color}18`, whiteSpace: 'nowrap' }}>
      {children}
    </span>
  )
}

export function ChipCategoria({ c, provisional }: { c: Categoria; provisional?: boolean }) {
  return <Chip color={COLOR_CATEGORIA[c]} titulo={provisional ? 'Resultado provisional: faltan fuentes' : undefined}>{c === 'sin_evaluar' ? 'Sin evaluar' : c}{provisional ? ' · prov.' : ''}</Chip>
}

export function ChipRiesgo({ n }: { n: NivelRiesgo }) {
  return <Chip color={COLOR_RIESGO[n]}>{ETIQUETA_RIESGO[n]}</Chip>
}

export function numero(x: number | null | undefined, dec = 1): string {
  if (x === null || x === undefined || !Number.isFinite(x)) return '—'
  return String(Math.round(x * 10 ** dec) / 10 ** dec).replace('.', ',')
}

export function nombrePersona(u: { nombre?: string | null; apellido?: string | null } | null | undefined): string {
  if (!u) return '—'
  return `${u.apellido || ''}, ${u.nombre || ''}`.replace(/^, |, $/g, '').trim() || '—'
}

/**
 * Radar de las siete competencias. Series: perfil del vigilador y, si se pasa,
 * lo requerido por el objetivo (línea punteada). «Sin evaluar» queda en 0 con
 * el vértice marcado en gris: no se dibuja como una nota baja.
 */
export function Radar({ series, tam = 260 }: { series: Array<{ nombre: string; color: string; valores: Partial<Record<Competencia, number | null>>; punteada?: boolean }>; tam?: number }) {
  const n = COMPETENCIAS.length
  const cx = tam / 2, cy = tam / 2, r = tam / 2 - 46
  const punto = (i: number, v: number) => {
    const ang = -Math.PI / 2 + (2 * Math.PI * i) / n
    return [cx + Math.cos(ang) * r * (v / 10), cy + Math.sin(ang) * r * (v / 10)]
  }
  return (
    <svg viewBox={`0 0 ${tam} ${tam}`} width={tam} height={tam} role="img" aria-label="Gráfico radar de competencias">
      {[2, 4, 6, 8, 10].map(k => (
        <polygon key={k} points={COMPETENCIAS.map((_, i) => punto(i, k).join(',')).join(' ')} fill="none" stroke={C.borde} strokeWidth={k === 10 ? 1.2 : 0.6} />
      ))}
      {COMPETENCIAS.map((c, i) => {
        const [x, y] = punto(i, 10)
        const [lx, ly] = punto(i, 12.2)
        const sinDato = series.length > 0 && series[0].valores[c.clave] == null
        return (
          <g key={c.clave}>
            <line x1={cx} y1={cy} x2={x} y2={y} stroke={C.borde} strokeWidth={0.6} />
            <text x={lx} y={ly} fontSize={9} fill={sinDato ? '#64748b' : C.suave} textAnchor="middle" dominantBaseline="middle">
              {c.etiqueta.split(' ')[0]}{sinDato ? ' (s/d)' : ''}
            </text>
          </g>
        )
      })}
      {series.map(s => (
        <polygon key={s.nombre} points={COMPETENCIAS.map((c, i) => punto(i, s.valores[c.clave] ?? 0).join(',')).join(' ')}
          fill={s.punteada ? 'none' : `${s.color}33`} stroke={s.color} strokeWidth={1.6} strokeDasharray={s.punteada ? '4 3' : undefined} />
      ))}
    </svg>
  )
}

export function Leyenda({ items }: { items: Array<{ nombre: string; color: string; punteada?: boolean }> }) {
  return (
    <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', fontSize: 12, color: C.suave }}>
      {items.map(i => (
        <span key={i.nombre} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <span style={{ width: 16, height: 0, borderTop: `2px ${i.punteada ? 'dashed' : 'solid'} ${i.color}` }} />{i.nombre}
        </span>
      ))}
    </div>
  )
}

/** Matriz vigilador × objetivo (§14), con la celda actual resaltada. */
export function Matriz({ matriz, actual }: { matriz: Record<'A' | 'B' | 'C', Record<'A' | 'B' | 'C', NivelRiesgo>>; actual?: { v: Categoria; o: Categoria } }) {
  const cats: Array<'A' | 'B' | 'C'> = ['A', 'B', 'C']
  return (
    <table style={{ borderCollapse: 'collapse', fontSize: 12.5 }}>
      <thead>
        <tr>
          <th style={{ padding: 6, color: C.suave, textAlign: 'left' }}>Vigilador \ Objetivo</th>
          {cats.map(o => <th key={o} style={{ padding: 6, color: C.suave }}>{o}</th>)}
        </tr>
      </thead>
      <tbody>
        {cats.map(v => (
          <tr key={v}>
            <td style={{ padding: 6, fontWeight: 800 }}>{v}</td>
            {cats.map(o => {
              const sel = actual?.v === v && actual?.o === o
              return (
                <td key={o} style={{ padding: 6, border: `1px solid ${sel ? C.azul : C.borde}`, background: sel ? '#38bdf822' : 'transparent', textAlign: 'center' }}>
                  <ChipRiesgo n={matriz[v][o]} />
                </td>
              )
            })}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export function Indicador({ titulo, valor, detalle, color = C.texto, onClick }: { titulo: string; valor: ReactNode; detalle?: ReactNode; color?: string; onClick?: () => void }) {
  return (
    <button type="button" onClick={onClick} disabled={!onClick}
      style={{ ...caja, marginBottom: 0, textAlign: 'left', cursor: onClick ? 'pointer' : 'default', minWidth: 150, flex: '1 1 150px' }}>
      <div style={{ fontSize: 11.5, color: C.suave, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.3 }}>{titulo}</div>
      <div style={{ fontSize: 24, fontWeight: 900, color, marginTop: 4 }}>{valor}</div>
      {detalle && <div style={{ fontSize: 12, color: C.suave, marginTop: 2 }}>{detalle}</div>}
      {onClick && <div style={{ fontSize: 11.5, color: C.azul, marginTop: 6 }}>Ver detalle →</div>}
    </button>
  )
}

/** Escala 1-10 + «Sin evaluar». */
export function Escala({ valor, onChange, disabled }: { valor: number | null; onChange: (v: number | null) => void; disabled?: boolean }) {
  return (
    <div style={{ display: 'flex', gap: 3, flexWrap: 'wrap' }}>
      {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(n => (
        <button key={n} type="button" disabled={disabled} onClick={() => onChange(n)}
          style={{ ...btn, padding: '4px 0', width: 28, fontSize: 12, background: valor === n ? '#0369a1' : '#0b1220', color: valor === n ? '#fff' : C.texto }}>{n}</button>
      ))}
      <button type="button" disabled={disabled} onClick={() => onChange(null)}
        style={{ ...btn, padding: '4px 8px', fontSize: 11.5, background: valor === null ? '#334155' : '#0b1220' }}>Sin evaluar</button>
    </div>
  )
}

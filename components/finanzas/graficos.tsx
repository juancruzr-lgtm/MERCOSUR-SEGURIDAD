'use client'
/**
 * Gráficos SVG hechos a mano (sin librería) para Mis finanzas.
 *
 * Reglas: cada gráfico lleva título-pregunta, tooltip (valor, naturaleza y fuente) y botón
 * «Ver tabla». La NATURALEZA se ve en la marca: real = sólido; estimado = trama diagonal y
 * borde punteado; provisionado = trama de puntos; proyectado = contorno discontinuo sin
 * relleno; falta = gris. Un solo eje por gráfico; barras de 24 px como máximo.
 */
import { useEffect, useId, useRef, useState, type ReactNode, type SVGProps } from 'react'
import { C, NAT_TXT, Sello, TablaScroll, mpesos, type Naturaleza, type Valor } from './comun'

export type Tip = { titulo: string; filas: { etiqueta: string; valor: string; nat?: Naturaleza; fuente?: string; color?: string }[]
  /** Si está, la parte del gráfico se puede tocar (o Enter) para abrir su detalle. */
  alTocar?: () => void }
type Mostrar = (t: Tip) => Partial<SVGProps<SVGElement>>
export type Tabla = { columnas: string[]; filas: ReactNode[][] }

const F = 13 // tamaño de letra de ejes y rótulos

// ---------- escala ----------
export function ticksLindos(min: number, max: number, n = 4): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [0]
  if (min === max) { if (min === 0) return [0, 1]; min = Math.min(0, min); max = Math.max(0, max) }
  const paso0 = (max - min) / n
  const p = Math.pow(10, Math.floor(Math.log10(paso0)))
  const paso = [1, 2, 2.5, 5, 10].map((k) => k * p).find((k) => k >= paso0) ?? 10 * p
  const out: number[] = []
  for (let v = Math.floor(min / paso) * paso; v <= max + paso * 1e-9; v += paso) out.push(Math.round(v / paso) * paso)
  if (out[out.length - 1] < max) out.push(out[out.length - 1] + paso)
  return out
}
const escala = (d0: number, d1: number, r0: number, r1: number) => (v: number) => d1 === d0 ? r0 : r0 + ((v - d0) / (d1 - d0)) * (r1 - r0)
const finito = (v: number | null | undefined): v is number => v != null && Number.isFinite(v)

// ---------- naturaleza en SVG ----------
function NatDefs({ id, colores }: { id: string; colores: string[] }) {
  return (
    <defs>
      {colores.map((col, i) => (
        <g key={i}>
          <pattern id={`${id}e${i}`} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="6" height="6" style={{ fill: col, opacity: 0.18 }} /><line x1="1" y1="0" x2="1" y2="6" style={{ stroke: col, strokeWidth: 2.2 }} />
          </pattern>
          <pattern id={`${id}p${i}`} width="5" height="5" patternUnits="userSpaceOnUse">
            <rect width="5" height="5" style={{ fill: col, opacity: 0.18 }} /><circle cx="2.5" cy="2.5" r="1.2" style={{ fill: col }} />
          </pattern>
        </g>
      ))}
    </defs>
  )
}
/** Estilo de una marca de área según su naturaleza (color = índice en la lista de NatDefs). */
function marca(nat: Naturaleza, id: string, colores: string[], i: number): SVGProps<SVGPathElement> {
  const col = colores[i]
  if (nat === 'falta') return { style: { fill: C.gris, opacity: 0.55 } }
  if (nat === 'estimado') return { style: { fill: `url(#${id}e${i})`, stroke: col, strokeWidth: 1, strokeDasharray: '3 2' } }
  if (nat === 'provisionado') return { style: { fill: `url(#${id}p${i})`, stroke: col, strokeWidth: 1, strokeDasharray: '1 2' } }
  if (nat === 'proyectado') return { style: { fill: 'transparent', stroke: col, strokeWidth: 1.5, strokeDasharray: '4 3' } }
  return { style: { fill: col } }
}
/** Barra con extremo redondeado (4 px) y base recta. Vertical si `vertical`. */
function barra(x: number, y0: number, y1: number, w: number, vertical = true): string {
  if (vertical) {
    const top = Math.min(y0, y1), h = Math.abs(y1 - y0), r = Math.min(4, h, w / 2), arriba = y1 < y0
    if (h < 0.5) return `M${x},${y0}h${w}`
    return arriba
      ? `M${x},${y0}V${top + r}Q${x},${top} ${x + r},${top}H${x + w - r}Q${x + w},${top} ${x + w},${top + r}V${y0}Z`
      : `M${x},${y0}V${y1 - r}Q${x},${y1} ${x + r},${y1}H${x + w - r}Q${x + w},${y1} ${x + w},${y1 - r}V${y0}Z`
  }
  // horizontal: y0/y1 son x desde/hasta, x es la y superior, w el alto
  const izq = Math.min(y0, y1), lw = Math.abs(y1 - y0), r = Math.min(4, lw, w / 2), derecha = y1 > y0
  if (lw < 0.5) return `M${y0},${x}v${w}`
  return derecha
    ? `M${y0},${x}H${y1 - r}Q${y1},${x} ${y1},${x + r}V${x + w - r}Q${y1},${x + w} ${y1 - r},${x + w}H${y0}Z`
    : `M${y0},${x}H${izq + r}Q${izq},${x} ${izq},${x + r}V${x + w - r}Q${izq},${x + w} ${izq + r},${x + w}H${y0}Z`
}

// ---------- marco común ----------
function useAncho(def = 640) {
  const ref = useRef<HTMLDivElement>(null)
  const [ancho, setAncho] = useState(def)
  useEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(([e]) => { const w = Math.floor(e.contentRect.width); if (w > 0) setAncho(w) })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return { ref, ancho: Math.max(280, ancho) }
}

export function Grafico({ pregunta, subtitulo, tabla, leyenda, alto = 240, minAncho, children }: {
  pregunta: string; subtitulo?: ReactNode; tabla: Tabla; leyenda?: { nombre: string; color: string; tipo?: 'barra' | 'linea' | 'punto' }[]; alto?: number; minAncho?: number
  children: (ancho: number, alto: number, mostrar: Mostrar, id: string) => ReactNode
}) {
  const { ref, ancho } = useAncho()
  const id = 'g' + useId().replace(/[^a-zA-Z0-9]/g, '')
  const [verTabla, setVerTabla] = useState(false)
  const [tip, setTip] = useState<(Tip & { x: number; y: number }) | null>(null)
  const w = Math.max(ancho, minAncho ?? 0)
  const mostrar: Mostrar = (t) => {
    const pos = (cx: number, cy: number) => { const r = ref.current?.getBoundingClientRect(); setTip({ ...t, x: cx - (r?.left ?? 0), y: cy - (r?.top ?? 0) }) }
    return {
      tabIndex: 0, role: 'img', 'aria-label': `${t.titulo}: ${t.filas.map((f) => `${f.etiqueta} ${f.valor}${f.nat ? ` (${NAT_TXT[f.nat]})` : ''}`).join('; ')}`,
      onMouseMove: (e) => pos(e.clientX, e.clientY), onMouseLeave: () => setTip(null), onBlur: () => setTip(null),
      onFocus: (e) => { const b = (e.target as Element).getBoundingClientRect(); pos(b.left + b.width / 2, b.top) },
      style: { cursor: t.alTocar ? 'pointer' : 'default', outline: 'none' },
      ...(t.alTocar ? { role: 'button', onClick: () => { setTip(null); t.alTocar!() }, onKeyDown: (e: any) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setTip(null); t.alTocar!() } } } : {}),
    }
  }
  // Ancho máximo: en pantallas anchas el gráfico no se estira (la letra de las tablas no crece con él).
  return (
    <div style={{ display: 'grid', gap: 6, minWidth: 0, maxWidth: 1000 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'baseline', justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <div><div style={{ fontWeight: 600 }}>{pregunta}</div>{subtitulo && <div style={{ fontSize: 12, opacity: 0.7 }}>{subtitulo}</div>}</div>
        <button className="btn" style={{ fontSize: 12 }} aria-pressed={verTabla} onClick={() => setVerTabla(!verTabla)}>{verTabla ? 'Ver gráfico' : 'Ver tabla'}</button>
      </div>
      {leyenda && leyenda.length > 1 && (
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', fontSize: 12 }}>
          {leyenda.map((l) => (
            <span key={l.nombre} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <svg width="14" height="10" aria-hidden>{l.tipo === 'linea' ? <line x1="0" y1="5" x2="14" y2="5" style={{ stroke: l.color, strokeWidth: 2 }} /> : l.tipo === 'punto' ? <circle cx="7" cy="5" r="4" style={{ fill: l.color }} /> : <rect width="14" height="10" rx="2" style={{ fill: l.color }} />}</svg>
              {l.nombre}
            </span>
          ))}
        </div>
      )}
      {verTabla ? (
        <TablaScroll>
          <table className="table" style={{ fontSize: 12 }}>
            <caption style={{ textAlign: 'left', fontSize: 12, opacity: 0.7 }}>{pregunta}</caption>
            <thead><tr>{tabla.columnas.map((c, i) => <th key={i} style={i ? { textAlign: 'right' } : undefined}>{c}</th>)}</tr></thead>
            <tbody>{tabla.filas.map((f, i) => <tr key={i}>{f.map((c, j) => <td key={j} style={j ? { textAlign: 'right' } : undefined}>{c}</td>)}</tr>)}</tbody>
          </table>
        </TablaScroll>
      ) : (
        <div ref={ref} style={{ position: 'relative', overflowX: minAncho && minAncho > ancho ? 'auto' : 'visible' }}>
          <svg width={w} height={alto} viewBox={`0 0 ${w} ${alto}`} role="group" aria-label={pregunta} style={{ display: 'block', fontSize: F, fontFamily: 'inherit' }}>
            {children(w, alto, mostrar, id)}
          </svg>
          {tip && (
            <div role="tooltip" style={{ position: 'absolute', left: Math.min(Math.max(tip.x + 12, 0), Math.max(0, ancho - 230)), top: Math.max(0, tip.y - 10), pointerEvents: 'none', zIndex: 5, maxWidth: 240,
              background: C.fondo2, color: C.texto, border: `1px solid ${C.grilla}`, borderRadius: 8, padding: '6px 8px', fontSize: 12, boxShadow: '0 4px 14px rgba(0,0,0,.35)' }}>
              <div style={{ opacity: 0.75, marginBottom: 2 }}>{tip.titulo}</div>
              {tip.filas.map((f, i) => (
                <div key={i} style={{ display: 'grid', gap: 1, marginTop: i ? 4 : 0 }}>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    {f.color && <svg width="10" height="4" aria-hidden><line x1="0" y1="2" x2="10" y2="2" style={{ stroke: f.color, strokeWidth: 2 }} /></svg>}
                    <b>{f.valor}</b><span style={{ opacity: 0.75 }}>{f.etiqueta}</span>{f.nat && <Sello nat={f.nat} />}
                  </div>
                  {f.fuente && <div style={{ opacity: 0.65, fontSize: 11 }}>Fuente: {f.fuente}</div>}
                </div>
              ))}
              {tip.alTocar && <div style={{ marginTop: 4, color: '#93c5fd' }}>Tocá para ver el detalle</div>}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

/**
 * Margen izquierdo del eje vertical según el importe más largo de sus marcas (antes era fijo: 62 px cortaba
 * importes como «$ 12.345.678»). Con tope en el 30 % del ancho para que el gráfico no pierda lugar.
 */
export function margenEje(ticks: number[], fmt: (v: number) => string, ancho: number): number {
  const largo = Math.max(...ticks.map((t) => fmt(t).length), 1)
  return Math.round(Math.min(Math.max(44, largo * F * 0.6 + 12), Math.max(44, ancho * 0.3)))
}

function EjeY({ ticks, y, x0, x1, fmt }: { ticks: number[]; y: (v: number) => number; x0: number; x1: number; fmt: (v: number) => string }) {
  return (
    <g aria-hidden>
      {ticks.map((t) => (
        <g key={t}>
          <line x1={x0} x2={x1} y1={y(t)} y2={y(t)} style={{ stroke: C.grilla, strokeWidth: t === 0 ? 1.5 : 1 }} />
          <text x={x0 - 6} y={y(t) + 4} textAnchor="end" style={{ fill: C.tenue }}>{fmt(t)}</text>
        </g>
      ))}
    </g>
  )
}

// ---------- 1. columnas (positivas/negativas) + línea acumulada ----------
export type PuntoColumna = { etiqueta: string; sub?: string; valor: Valor | null; linea?: number | null; parcial?: boolean; tip: Tip }
export function ColumnasConLinea({ pregunta, subtitulo, puntos, nombreColumna, nombreLinea, tabla, fmt = mpesos }: {
  pregunta: string; subtitulo?: ReactNode; puntos: PuntoColumna[]; nombreColumna: string; nombreLinea?: string; tabla: Tabla; fmt?: (v: number) => string
}) {
  const colores = [C.azul, C.rojo]
  const vals = puntos.flatMap((p) => [p.valor?.v, p.linea]).filter(finito)
  const ticks = ticksLindos(Math.min(0, ...vals), Math.max(0, ...vals))
  // Sólo se distingue positivo/negativo si algún valor es negativo (horas, por ejemplo, nunca lo son).
  const hayNegativos = puntos.some((p) => (p.valor?.v ?? 0) < 0)
  const columnas = hayNegativos
    ? [{ nombre: `${nombreColumna} (positivo)`, color: C.azul }, { nombre: `${nombreColumna} (negativo)`, color: C.rojo }]
    : [{ nombre: nombreColumna, color: C.azul }]
  const leyenda = [...columnas, ...(puntos.some((p) => p.parcial) ? [{ nombre: 'mes parcial (incompleto)', color: C.gris }] : []), ...(nombreLinea ? [{ nombre: nombreLinea, color: C.aqua, tipo: 'linea' as const }] : [])]
  return (
    <Grafico pregunta={pregunta} subtitulo={subtitulo} tabla={tabla} leyenda={leyenda} alto={250} minAncho={puntos.length * 34 + 70}>
      {(w, h, mostrar, id) => {
        const m = { l: margenEje(ticks, fmt, w), r: 10, t: 12, b: 38 }
        const y = escala(ticks[0], ticks[ticks.length - 1], h - m.b, m.t)
        const banda = (w - m.l - m.r) / Math.max(1, puntos.length)
        const bw = Math.min(24, banda * 0.6)
        const cx = (i: number) => m.l + banda * i + banda / 2
        const linea = puntos.map((p, i) => (finito(p.linea) ? [cx(i), y(p.linea)] : null))
        let d = '', abierto = false
        for (const pt of linea) { if (!pt) { abierto = false; continue } d += `${abierto ? 'L' : 'M'}${pt[0]},${pt[1]}`; abierto = true }
        return <>
          <NatDefs id={id} colores={colores} />
          <EjeY ticks={ticks} y={y} x0={m.l} x1={w - m.r} fmt={fmt} />
          {puntos.map((p, i) => {
            const v = p.valor
            const sinDato = !v || v.v == null || v.nat === 'falta'
            const ci = v && finito(v.v) && v.v < 0 ? 1 : 0
            return (
              <g key={i} {...(mostrar(p.tip) as any)}>
                <rect x={cx(i) - banda / 2} y={m.t} width={banda} height={h - m.b - m.t} style={{ fill: 'transparent' }} />
                {sinDato
                  ? <path d={barra(cx(i) - bw / 2, y(0), y(0) - 6, bw)} {...marca('falta', id, colores, 0)} />
                  : p.parcial
                    ? <path d={barra(cx(i) - bw / 2, y(0), y(v!.v!), bw)} style={{ fill: 'transparent', stroke: C.gris, strokeWidth: 1.5, strokeDasharray: '2 3' }} />
                    : <path d={barra(cx(i) - bw / 2, y(0), y(v!.v!), bw)} {...marca(v!.nat, id, colores, ci)} />}
                <text x={cx(i)} y={h - m.b + 14} textAnchor="middle" style={{ fill: C.tenue }}>{p.etiqueta}</text>
                {p.sub && <text x={cx(i)} y={h - m.b + 27} textAnchor="middle" style={{ fill: C.tenue, fontSize: 9 }}>{p.sub}</text>}
              </g>
            )
          })}
          {d && <path d={d} style={{ fill: 'none', stroke: C.aqua, strokeWidth: 2, strokeLinejoin: 'round', strokeLinecap: 'round', pointerEvents: 'none' }} />}
          {linea.map((pt, i) => pt && <circle key={i} cx={pt[0]} cy={pt[1]} r={4} style={{ fill: C.aqua, stroke: C.fondo, strokeWidth: 2, pointerEvents: 'none' }} />)}
          {(() => { const u = [...linea].reverse().find(Boolean); const p = [...puntos].reverse().find((q) => finito(q.linea)); return u && p ? <text x={Math.min(u[0], w - m.r - 4)} y={u[1] - 8} textAnchor="end" style={{ fill: C.texto, fontWeight: 600 }}>{fmt(p.linea!)}</text> : null })()}
        </>
      }}
    </Grafico>
  )
}

// ---------- 2. columnas agrupadas + punto (p. ej. ingresos vs costo, con el resultado) ----------
export type Grupo = { etiqueta: string; barras: (Valor | null)[]; punto?: (Valor & { informado?: boolean }) | null; tip: Tip }
export function ColumnasAgrupadas({ pregunta, subtitulo, series, nombrePunto, grupos, tabla, fmt = mpesos }: {
  pregunta: string; subtitulo?: ReactNode; series: { nombre: string; color: string }[]; nombrePunto?: string; grupos: Grupo[]; tabla: Tabla; fmt?: (v: number) => string
}) {
  const colores = series.map((s) => s.color)
  const vals = grupos.flatMap((g) => [...g.barras.map((b) => b?.v), g.punto?.v]).filter(finito)
  const ticks = ticksLindos(Math.min(0, ...vals), Math.max(0, ...vals))
  return (
    <Grafico pregunta={pregunta} subtitulo={subtitulo} tabla={tabla} alto={250} minAncho={grupos.length * (series.length * 16 + 14) + 70}
      leyenda={[...series, ...(nombrePunto ? [{ nombre: nombrePunto, color: C.aqua, tipo: 'punto' as const }] : [])]}>
      {(w, h, mostrar, id) => {
        const m = { l: margenEje(ticks, fmt, w), r: 10, t: 12, b: 24 }
        const y = escala(ticks[0], ticks[ticks.length - 1], h - m.b, m.t)
        const banda = (w - m.l - m.r) / Math.max(1, grupos.length)
        const bw = Math.min(24, (banda * 0.75) / series.length - 2)
        return <>
          <NatDefs id={id} colores={colores} />
          <EjeY ticks={ticks} y={y} x0={m.l} x1={w - m.r} fmt={fmt} />
          {grupos.map((g, i) => {
            const x0 = m.l + banda * i + (banda - (bw + 2) * series.length + 2) / 2
            const cx = m.l + banda * i + banda / 2
            return (
              <g key={i} {...(mostrar(g.tip) as any)}>
                <rect x={m.l + banda * i} y={m.t} width={banda} height={h - m.b - m.t} style={{ fill: 'transparent' }} />
                {g.barras.map((b, j) => {
                  const x = x0 + j * (bw + 2)
                  return !b || b.v == null || b.nat === 'falta'
                    ? <path key={j} d={barra(x, y(0), y(0) - 6, bw)} {...marca('falta', id, colores, j)} />
                    : <path key={j} d={barra(x, y(0), y(b.v), bw)} {...marca(b.nat, id, colores, j)} />
                })}
                {g.punto && finito(g.punto.v) && (
                  <circle cx={cx} cy={y(g.punto.v)} r={4.5} style={g.punto.informado || g.punto.nat !== 'real'
                    ? { fill: C.fondo, stroke: C.aqua, strokeWidth: 2, strokeDasharray: g.punto.informado ? undefined : '2 1.5' }
                    : { fill: C.aqua, stroke: C.fondo, strokeWidth: 2 }} />
                )}
                <text x={cx} y={h - m.b + 14} textAnchor="middle" style={{ fill: C.tenue }}>{g.etiqueta}</text>
              </g>
            )
          })}
        </>
      }}
    </Grafico>
  )
}

// ---------- 3. barras horizontales (ordenadas, divergentes o de participación) ----------
export type FilaH = { etiqueta: string; valor: Valor; color?: string; marcaTexto?: string; tip: Tip }
// Parte una etiqueta en hasta dos líneas que entren en el ancho (≈6,2 px por carácter); sólo corta si ni así entra.
function partirEtiqueta(s: string, ancho: number): string[] {
  // ~7,6 px por letra con la letra de 15 px del panel (con 6,2 los nombres largos se cortaban por la izquierda).
  const max = Math.max(4, Math.floor(ancho / 7.6))
  if (s.length <= max) return [s]
  const ps = s.split(' ')
  let a = ''
  while (ps.length && (a ? a.length + 1 : 0) + ps[0].length <= max) a = a ? `${a} ${ps.shift()}` : ps.shift()!
  if (!a) { a = s.slice(0, max); ps.splice(0, ps.length, s.slice(max)) }
  const b = ps.join(' ')
  return [a, b.length > max ? b.slice(0, max - 1) + '…' : b]
}

export function BarrasH({ pregunta, subtitulo, filas, tabla, fmt = mpesos, referencias, alturaFila: alturaPedida = 26, anchoEtiqueta = 210 }: {
  pregunta: string; subtitulo?: ReactNode; filas: FilaH[]; tabla: Tabla; fmt?: (v: number) => string
  referencias?: { valor: number; etiqueta: string; proyectado?: boolean }[]; alturaFila?: number; anchoEtiqueta?: number
}) {
  const colores = Array.from(new Set(filas.map((f) => f.color ?? C.azul)))
  // Si algún nombre necesita dos líneas, las filas se agrandan para que ningún cliente quede cortado.
  const alturaFila = filas.some((f) => f.etiqueta.length * 7.6 > anchoEtiqueta) ? Math.max(alturaPedida, 34) : alturaPedida
  const vals = [...filas.map((f) => f.valor.v), ...(referencias ?? []).map((r) => r.valor)].filter(finito)
  const ticks = ticksLindos(Math.min(0, ...vals), Math.max(0, ...vals), 3)
  const alto = filas.length * alturaFila + 30 + (referencias?.length ? 14 : 0)
  return (
    <Grafico pregunta={pregunta} subtitulo={subtitulo} tabla={tabla} alto={Math.max(60, alto)}>
      {(w, h, mostrar, id) => {
        const et = Math.min(anchoEtiqueta, w * 0.38)
        // Lugar a la derecha para el importe escrito al final de cada barra (antes fijo: cortaba importes largos).
        const largo = Math.max(...filas.map((f) => (f.valor.v == null ? 5 : fmt(f.valor.v).length + (f.marcaTexto ? f.marcaTexto.length + 1 : 0))), 4)
        const m = { l: et + 8, r: Math.round(Math.min(Math.max(64, largo * F * 0.6 + 10), w * 0.3)), t: referencias?.length ? 16 : 4, b: 22 }
        const x = escala(ticks[0], ticks[ticks.length - 1], m.l, w - m.r)
        const bh = Math.min(18, alturaFila - 6)
        return <>
          <NatDefs id={id} colores={colores} />
          {ticks.map((t) => (
            <g key={t} aria-hidden>
              <line x1={x(t)} x2={x(t)} y1={m.t} y2={h - m.b} style={{ stroke: C.grilla, strokeWidth: t === 0 ? 1.5 : 1 }} />
              <text x={x(t)} y={h - 6} textAnchor="middle" style={{ fill: C.tenue }}>{fmt(t)}</text>
            </g>
          ))}
          {filas.map((f, i) => {
            const yy = m.t + i * alturaFila + (alturaFila - bh) / 2
            const ci = colores.indexOf(f.color ?? C.azul)
            const v = f.valor.v
            const falta = v == null || f.valor.nat === 'falta'
            const fin = falta ? x(0) + 6 : x(v!)
            return (
              <g key={i} {...(mostrar(f.tip) as any)}>
                <rect x={0} y={m.t + i * alturaFila} width={w} height={alturaFila} style={{ fill: 'transparent' }} />
                {(() => { const ls = partirEtiqueta(f.etiqueta, et); return <text x={et} y={yy + bh / 2 + 4 - (ls.length - 1) * 6} textAnchor="end" style={{ fill: C.texto }}><title>{f.etiqueta}</title>{ls.map((l, j) => <tspan key={j} x={et} dy={j ? 12 : 0}>{l}</tspan>)}</text> })()}
                <path d={barra(yy, x(0), fin, bh, false)} {...marca(falta ? 'falta' : f.valor.nat, id, colores, Math.max(0, ci))} />
                <text x={falta || v! >= 0 ? fin + 4 : x(0) + 4} y={yy + bh / 2 + 4} style={{ fill: C.texto }}>{falta ? 'falta' : fmt(v!)}{f.marcaTexto ? ` ${f.marcaTexto}` : ''}</text>
              </g>
            )
          })}
          {(referencias ?? []).map((r, i) => (
            <g key={'r' + i} aria-hidden>
              <line x1={x(r.valor)} x2={x(r.valor)} y1={m.t - 4} y2={h - m.b} style={{ stroke: r.proyectado ? C.azul : C.texto, strokeWidth: 1.5, strokeDasharray: r.proyectado ? '4 3' : undefined }} />
              <text x={x(r.valor)} y={10 + (i % 2) * 0} textAnchor={i % 2 ? 'start' : 'end'} dx={i % 2 ? 3 : -3} style={{ fill: C.texto, fontSize: 10 }}>{r.etiqueta}</text>
            </g>
          ))}
        </>
      }}
    </Grafico>
  )
}

// ---------- 4. cascada del resultado ----------
export type Paso = { etiqueta: string; valor: Valor; tipo: 'sube' | 'baja' | 'total'; tip: Tip }
export function Cascada({ pregunta, subtitulo, pasos, tabla, fmt = mpesos }: { pregunta: string; subtitulo?: ReactNode; pasos: Paso[]; tabla: Tabla; fmt?: (v: number) => string }) {
  const colores = [C.azul, C.naranja, C.aqua]
  let acum = 0
  const tramos = pasos.map((p) => {
    const v = p.valor.v ?? 0
    if (p.tipo === 'total') { const t = { a: 0, b: v }; acum = v; return t }
    const a = acum; acum = p.tipo === 'sube' ? acum + v : acum - v
    return { a, b: acum }
  })
  const vals = tramos.flatMap((t) => [t.a, t.b]).filter(finito)
  const ticks = ticksLindos(Math.min(0, ...vals), Math.max(0, ...vals))
  return (
    <Grafico pregunta={pregunta} subtitulo={subtitulo} tabla={tabla} alto={270} minAncho={pasos.length * 52 + 70}
      leyenda={[{ nombre: 'Ingresos', color: C.azul }, { nombre: 'Costo', color: C.naranja }, { nombre: 'Resultado', color: C.aqua }]}>
      {(w, h, mostrar, id) => {
        const m = { l: margenEje(ticks, fmt, w), r: 10, t: 16, b: 40 }
        const y = escala(ticks[0], ticks[ticks.length - 1], h - m.b, m.t)
        const banda = (w - m.l - m.r) / Math.max(1, pasos.length)
        const bw = Math.min(24, banda * 0.6)
        return <>
          <NatDefs id={id} colores={colores} />
          <EjeY ticks={ticks} y={y} x0={m.l} x1={w - m.r} fmt={fmt} />
          {pasos.map((p, i) => {
            const cx = m.l + banda * i + banda / 2
            const t = tramos[i]
            const falta = p.valor.v == null || p.valor.nat === 'falta'
            const ci = p.tipo === 'total' ? 2 : p.tipo === 'sube' ? 0 : 1
            const y0 = y(t.a), y1 = y(t.b)
            const top = Math.min(y0, y1), alto = Math.max(1, Math.abs(y1 - y0))
            const palabras = p.etiqueta.split(' ')
            return (
              <g key={i} {...(mostrar(p.tip) as any)}>
                <rect x={m.l + banda * i} y={m.t} width={banda} height={h - m.b - m.t} style={{ fill: 'transparent' }} />
                {falta
                  ? <><rect x={cx - bw / 2} y={y0 - 6} width={bw} height={6} rx={2} style={{ fill: C.gris, opacity: 0.55 }} /><text x={cx} y={y0 - 10} textAnchor="middle" style={{ fill: C.tenue, fontSize: 10 }}>falta</text></>
                  : <rect x={cx - bw / 2} y={top} width={bw} height={alto} rx={2} {...(marca(p.valor.nat, id, colores, ci) as any)} />}
                {i < pasos.length - 1 && <line x1={cx + bw / 2} x2={cx + banda - bw / 2} y1={y1} y2={y1} style={{ stroke: C.tenue, strokeWidth: 1, strokeDasharray: '2 2' }} aria-hidden />}
                <text x={cx} y={h - m.b + 13} textAnchor="middle" style={{ fill: C.tenue, fontSize: 10 }}>{palabras.slice(0, 2).join(' ')}</text>
                {palabras.length > 2 && <text x={cx} y={h - m.b + 25} textAnchor="middle" style={{ fill: C.tenue, fontSize: 10 }}>{palabras.slice(2).join(' ')}</text>}
              </g>
            )
          })}
          {(() => { const u = pasos[pasos.length - 1]; const t = tramos[tramos.length - 1]; return u && finito(u.valor.v) ? <text x={m.l + banda * (pasos.length - 0.5)} y={Math.min(y(t.a), y(t.b)) - 5} textAnchor="middle" style={{ fill: C.texto, fontWeight: 600 }}>{fmt(u.valor.v)}</text> : null })()}
        </>
      }}
    </Grafico>
  )
}

// ---------- 5. líneas con cruz (p. ej. precio por hora vs costo por hora) ----------
export type Serie = { nombre: string; color: string; valores: (Valor | null)[] }
export function Lineas({ pregunta, subtitulo, x, series, tabla, fmt }: { pregunta: string; subtitulo?: ReactNode; x: string[]; series: Serie[]; tabla: Tabla; fmt: (v: number) => string }) {
  const vals = series.flatMap((s) => s.valores.map((v) => v?.v)).filter(finito)
  const ticks = ticksLindos(Math.min(0, ...vals), Math.max(1, ...vals))
  return (
    <Grafico pregunta={pregunta} subtitulo={subtitulo} tabla={tabla} alto={240} minAncho={x.length * 30 + 70} leyenda={series.map((s) => ({ nombre: s.nombre, color: s.color, tipo: 'linea' as const }))}>
      {(w, h, mostrar) => {
        const m = { l: margenEje(ticks, fmt, w), r: 14, t: 12, b: 24 }
        const y = escala(ticks[0], ticks[ticks.length - 1], h - m.b, m.t)
        const banda = (w - m.l - m.r) / Math.max(1, x.length)
        const cx = (i: number) => m.l + banda * i + banda / 2
        return <>
          <EjeY ticks={ticks} y={y} x0={m.l} x1={w - m.r} fmt={fmt} />
          {series.map((s) => {
            // un tramo por par de puntos consecutivos: real sólido; si alguno no es real, discontinuo
            const segs: ReactNode[] = []
            for (let i = 1; i < x.length; i++) {
              const a = s.valores[i - 1], b = s.valores[i]
              if (!a || !b || !finito(a.v) || !finito(b.v)) continue
              const real = a.nat === 'real' && b.nat === 'real'
              segs.push(<line key={i} x1={cx(i - 1)} y1={y(a.v)} x2={cx(i)} y2={y(b.v)} style={{ stroke: s.color, strokeWidth: 2, strokeLinecap: 'round', strokeDasharray: real ? undefined : '5 4' }} />)
            }
            return <g key={s.nombre} aria-hidden>{segs}{s.valores.map((v, i) => v && finito(v.v) ? (
              <circle key={i} cx={cx(i)} cy={y(v.v)} r={4} style={v.nat === 'real' ? { fill: s.color, stroke: C.fondo, strokeWidth: 2 } : { fill: C.fondo, stroke: s.color, strokeWidth: 2 }} />) : null)}</g>
          })}
          {x.map((et, i) => (
            <g key={i} {...(mostrar({ titulo: et, filas: series.map((s) => ({ etiqueta: s.nombre, color: s.color, valor: s.valores[i]?.v != null ? fmt(s.valores[i]!.v!) : 'falta', nat: s.valores[i]?.nat ?? 'falta', fuente: s.valores[i]?.fuente })) }) as any)}>
              <rect x={cx(i) - banda / 2} y={m.t} width={banda} height={h - m.b - m.t} style={{ fill: 'transparent' }} />
              <text x={cx(i)} y={h - m.b + 14} textAnchor="middle" style={{ fill: C.tenue }}>{et}</text>
            </g>
          ))}
        </>
      }}
    </Grafico>
  )
}

// ---------- torta: participación de cada parte en un total ----------
export type Porcion = { etiqueta: string; valor: number; tip: Tip }
const PALETA_TORTA = ['#338ced', '#e76624', '#00a888', '#eb6263', '#a78bfa', '#f2b134', '#4fc3f7', '#8bc34a', '#f06292', '#90a4ae']
export function Torta({ pregunta, subtitulo, porciones, tabla, maxPorciones = 9 }: { pregunta: string; subtitulo?: ReactNode; porciones: Porcion[]; tabla: Tabla; maxPorciones?: number }) {
  const ord = porciones.filter((p) => p.valor > 0).sort((a, b) => b.valor - a.valor)
  const total = ord.reduce((a, p) => a + p.valor, 0)
  const resto = ord.slice(maxPorciones)
  const lista = resto.length > 1
    ? [...ord.slice(0, maxPorciones), { etiqueta: `Otros (${resto.length})`, valor: resto.reduce((a, p) => a + p.valor, 0), tip: { titulo: 'Otros', filas: resto.map((p) => ({ etiqueta: p.etiqueta, valor: `${((p.valor / total) * 100).toLocaleString('es-AR', { maximumFractionDigits: 1 })} %` })) } }]
    : ord
  const color = (i: number) => PALETA_TORTA[i % PALETA_TORTA.length]
  const leyenda = lista.map((p, i) => ({ nombre: `${p.etiqueta} · ${total ? ((p.valor / total) * 100).toLocaleString('es-AR', { maximumFractionDigits: 1 }) : 0} %`, color: color(i) }))
  return (
    <Grafico pregunta={pregunta} subtitulo={subtitulo} tabla={tabla} leyenda={leyenda} alto={280}>
      {(w, h, mostrar) => {
        const r = Math.min(h / 2 - 10, w / 2 - 10), cx = w / 2, cy = h / 2
        let ang = -Math.PI / 2
        return <>{lista.map((p, i) => {
          const a = total ? (p.valor / total) * Math.PI * 2 : 0
          const a0 = ang, a1 = ang + a; ang = a1
          const pt = (t: number) => `${cx + r * Math.cos(t)} ${cy + r * Math.sin(t)}`
          const d = a >= Math.PI * 2 - 1e-6
            ? `M ${cx - r} ${cy} a ${r} ${r} 0 1 0 ${2 * r} 0 a ${r} ${r} 0 1 0 ${-2 * r} 0`
            : `M ${cx} ${cy} L ${pt(a0)} A ${r} ${r} 0 ${a > Math.PI ? 1 : 0} 1 ${pt(a1)} Z`
          const mid = (a0 + a1) / 2, pc = total ? p.valor / total : 0
          return <g key={p.etiqueta} {...(mostrar(p.tip) as any)}>
            <path d={d} style={{ fill: color(i), stroke: C.fondo, strokeWidth: 1.5 }} />
            {pc >= 0.05 && <text x={cx + r * 0.65 * Math.cos(mid)} y={cy + r * 0.65 * Math.sin(mid) + 4} textAnchor="middle" style={{ fill: '#0b1220', fontWeight: 600, pointerEvents: 'none' }}>{(pc * 100).toLocaleString('es-AR', { maximumFractionDigits: 0 })} %</text>}
          </g>
        })}</>
      }}
    </Grafico>
  )
}

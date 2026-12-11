'use client'
// Mis finanzas — los seis indicadores de arriba (horas vendidas, facturación, precio por hora, costos,
// resultado y margen) con su variación contra el período elegido. Cada uno lleva a su análisis.
import { useContext, type ReactNode } from 'react'
import { usePanel } from './PanelLateral'
import { C, MesCtx, Sello, horasTxt, mesLargo, mpesos, pct, pesos0, type Destino, type Tablero } from './comun'
import type { ModeloMes } from '@/lib/finanzas/modelo'
import { COMPARACIONES, mesesBase, seisIndicadores, type ClaveKpi, type Comparacion, type Kpi } from '@/lib/finanzas/indicadores'

const TITULO: Record<ClaveKpi, string> = {
  horas: 'Horas vendidas', facturacion: 'Facturación (sin IVA)', precio: 'Precio promedio por hora', costos: 'Costos totales', resultado: 'Resultado económico', margen: 'Margen empresarial',
}
const DESTINO: Record<ClaveKpi, Destino['seccion']> = { horas: 'horas', facturacion: 'rentabilidad', precio: 'horas', costos: 'gastos', resultado: 'resultado', margen: 'rentabilidad' }
const AYUDA: Record<ClaveKpi, string> = {
  horas: 'Horas de servicio de los turnos del mes (las que se cobran a los clientes).',
  facturacion: 'Ingresos del mes: facturado más el servicio prestado pendiente de facturar a la tarifa vigente.',
  precio: 'Facturación ÷ horas vendidas.',
  costos: 'Costo total del mes: vigilancia, supervisión, administración, estructura, impuestos y lo pendiente de clasificar.',
  resultado: 'Facturación − costos totales (resultado provisional del modelo económico).',
  margen: 'Resultado ÷ facturación.',
}

function fmt(k: ClaveKpi, v: number | null) {
  if (v == null) return '—'
  if (k === 'horas') return horasTxt(v)
  if (k === 'precio') return `$ ${pesos0(v)}`
  if (k === 'margen') return pct(v)
  return mpesos(v)
}
function variacionTxt(k: Kpi) {
  if (k.variacion == null) return null
  const v = k.variacion
  const txt = k.clave === 'margen' ? `${v >= 0 ? '+' : ''}${(v * 100).toLocaleString('es-AR', { maximumFractionDigits: 1 })} pts` : `${v >= 0 ? '+' : ''}${(v * 100).toLocaleString('es-AR', { maximumFractionDigits: 1 })} %`
  const bueno = Math.abs(v) < 0.0005 ? null : (v > 0) === k.subirEsBueno
  return { txt: `${v > 0 ? '▲' : v < 0 ? '▼' : '='} ${txt}`, color: bueno == null ? C.tenue : bueno ? '#4ade80' : '#f87171' }
}

export default function Indicadores({ t, ir, detalle }: { t: Tablero; ir?: (d: Destino) => void
  /** Composición de cada indicador para el panel lateral (si no hay, el indicador lleva directo a su análisis). */
  detalle?: (k: ClaveKpi, mes: string) => ReactNode }) {
  const ctx = useContext(MesCtx)
  const panel = usePanel()
  const comp: Comparacion = (ctx?.comp as Comparacion) ?? 'anterior'
  const modelos = t.resultado.map((r) => r.modelo).filter((m): m is ModeloMes => !!m)
  if (!modelos.length) return null
  // Mes analizado: el elegido arriba si tiene modelo; si no, el último terminado con modelo.
  const mes = modelos.find((m) => m.mes === ctx?.mes)?.mes ?? modelos[modelos.length - 1].mes
  const kpis = seisIndicadores(modelos, mes, comp)
  if (!kpis) return null
  const base = mesesBase(modelos, mes, comp)
  const contra = comp === 'promedio' ? `el promedio de ${base.length} mes(es)` : base[0] ? mesLargo(base[0].mes) : null
  const tocar = (k: ClaveKpi) => {
    const cuerpo = detalle?.(k, mes)
    if (panel && cuerpo) {
      panel.abrir(`${TITULO[k]} · ${mesLargo(mes)}`, <>{cuerpo}{ir && <div><button className="btn" onClick={() => ir({ seccion: DESTINO[k] } as Destino)}>Ver el análisis completo ›</button></div>}</>)
    } else ir?.({ seccion: DESTINO[k] } as Destino)
  }
  const puede = !!ir || !!(panel && detalle)
  return (
    <div className="card" style={{ padding: 12, display: 'grid', gap: 8 }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'baseline', flexWrap: 'wrap' }}>
        <b style={{ fontSize: 17 }}>{mesLargo(mes)}</b>
        <span style={{ fontSize: 13, opacity: 0.8 }}>{contra ? `comparado con ${contra}` : `sin información comparable para «${COMPARACIONES.find(([k]) => k === comp)?.[1]}»`}</span>
      </div>
      <div style={{ display: 'grid', gap: 8, gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))' }}>
        {kpis.map((k) => {
          const vr = variacionTxt(k)
          return (
            <div key={k.clave} className="card" role={puede ? 'button' : undefined} tabIndex={puede ? 0 : undefined} title={`${AYUDA[k.clave]} Tocá para ver de qué se compone.`}
              onClick={puede ? () => tocar(k.clave) : undefined}
              onKeyDown={puede ? (e) => { if (e.key === 'Enter') tocar(k.clave) } : undefined}
              style={{ padding: 10, display: 'grid', gap: 2, cursor: puede ? 'pointer' : undefined, minWidth: 0 }}>
              <div style={{ fontSize: 13, opacity: 0.8 }}>{TITULO[k.clave]}</div>
              <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                <span style={{ fontSize: 28, fontWeight: 700, lineHeight: 1.15 }}>{fmt(k.clave, k.valor)}</span>
                <Sello nat={k.noReal > 0 ? 'estimado' : 'real'} />
              </div>
              <div style={{ fontSize: 13 }}>
                {vr ? <span style={{ color: vr.color, fontWeight: 600 }}>{vr.txt}</span> : <span style={{ opacity: 0.6 }}>sin comparación</span>}
                {vr && k.base != null && <span style={{ opacity: 0.7 }}> · antes {fmt(k.clave, k.base)}</span>}
              </div>
              {k.noReal > 0 && <div style={{ fontSize: 12, opacity: 0.75 }}>incluye {mpesos(k.noReal)} estimado o pendiente</div>}
            </div>
          )
        })}
      </div>
    </div>
  )
}

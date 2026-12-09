'use client'
// Mis finanzas — Auditoría del costo por hora: se abre al tocar el costo directo, el indirecto o el
// total. Descompone lo que ya calculó el tablero del gerente (mismas cifras), con fuente, fórmula,
// naturaleza, posible duplicación, comparación con el mes anterior y controles de coherencia.
import { C, Nota, Sello, TablaScroll, mesLargo, mpesos, pesos0 } from './comun'
import type { Auditoria, FilaAuditoria } from '@/lib/finanzas/gerente'

export type FocoAuditoria = 'directo' | 'indirecto' | 'total'
const R = { textAlign: 'right' as const }
const h0 = (v: number | null) => (v == null ? '—' : pesos0(v))
const TITULO: Record<FocoAuditoria, string> = { directo: 'costo directo', indirecto: 'costo indirecto', total: 'costo total' }

export default function AuditoriaCosto({ a, foco, onCerrar }: { a: Auditoria; foco: FocoAuditoria; onCerrar: () => void }) {
  const filas = a.filas.filter((f) => foco === 'total' || f.grupo === foco)
  const total = foco === 'directo' ? a.directo : foco === 'indirecto' ? a.indirecto : a.costo
  const totalAnt = a.horasAnterior ? a.filas.filter((f) => !f.detalle && (foco === 'total' || f.grupo === foco)).reduce((s, f) => s + (f.horaAnterior ?? 0), 0) : null
  const dif = (f: FilaAuditoria) => (f.hora != null && f.horaAnterior != null ? f.hora - f.horaAnterior : null)
  const causas = filas.filter((f) => !f.detalle && dif(f) != null && Math.abs(dif(f)!) >= 1).sort((x, y) => Math.abs(dif(y)!) - Math.abs(dif(x)!)).slice(0, 6)
  const fmtDif = (v: number | null) => (v == null ? '—' : `${v > 0 ? '+' : ''}${pesos0(v)}`)
  return (
    <div role="region" aria-label={`Auditoría del ${TITULO[foco]}`} style={{ display: 'grid', gap: 8, border: `1px solid ${C.azul}`, borderRadius: 8, padding: 10 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <b>¿Cómo se compone el {TITULO[foco]} de {mesLargo(a.mes)}? {mpesos(total)} · {a.horas ? pesos0(total / a.horas) : '—'} por hora sobre {Math.round(a.horas).toLocaleString('es-AR')} h</b>
        <button className="btn" onClick={onCerrar}>Cerrar</button>
      </div>
      <TablaScroll>
        <table className="table" style={{ fontSize: 12 }}>
          <thead><tr>
            <th>Concepto</th><th style={R}>Importe mensual</th><th style={R}>Costo por hora</th>
            <th style={R}>{a.mesAnterior ? `Por hora ${mesLargo(a.mesAnterior)}` : 'Mes anterior'}</th><th style={R}>Diferencia por hora</th>
            <th>Fuente exacta del dato</th><th>Fórmula</th><th>Real o estimado</th><th>Posible duplicación</th>
          </tr></thead>
          <tbody>
            {filas.map((f) => (
              <tr key={f.concepto} style={f.detalle ? { opacity: 0.85 } : undefined}>
                <td style={f.detalle ? { paddingLeft: 18 } : { fontWeight: 600 }}>{f.concepto}</td>
                <td style={R}>{mpesos(f.importe)}</td><td style={R}>{h0(f.hora)}</td><td style={R}>{h0(f.horaAnterior)}</td>
                <td style={{ ...R, color: (dif(f) ?? 0) > 0 ? C.rojo : undefined }}>{fmtDif(dif(f))}</td>
                <td style={{ fontSize: 11 }}>{f.fuente}</td><td style={{ fontSize: 11 }}>{f.formula}</td><td><Sello nat={f.nat} /></td><td style={{ fontSize: 11 }}>{f.duplicacion}</td>
              </tr>))}
            <tr style={{ fontWeight: 700 }}><td>Total {TITULO[foco]}</td><td style={R}>{mpesos(total)}</td><td style={R}>{a.horas ? pesos0(total / a.horas) : '—'}</td><td style={R}>{h0(totalAnt)}</td>
              <td style={R}>{totalAnt != null && a.horas ? fmtDif(total / a.horas - totalAnt) : '—'}</td><td colSpan={4} style={{ fontSize: 11 }}>Las filas sangradas detallan la estructura y no suman aparte.</td></tr>
          </tbody>
        </table>
      </TablaScroll>
      {a.mesAnterior && causas.length > 0 && (
        <Nota>
          Contra {mesLargo(a.mesAnterior)} (horas {Math.round(a.horasAnterior ?? 0).toLocaleString('es-AR')} → {Math.round(a.horas).toLocaleString('es-AR')}): lo que más movió el costo por hora fue{' '}
          {causas.map((f) => `${f.concepto.toLowerCase()} (${fmtDif(dif(f))})`).join(', ')}. Un costo fijo del mes repartido en menos horas sube por hora aunque el importe no cambie.
        </Nota>)}
      <b style={{ fontSize: 13 }}>Controles</b>
      <table className="table" style={{ fontSize: 12 }}><tbody>
        {a.controles.map((c) => <tr key={c.control}><td style={{ width: 28 }}>{c.ok === true ? '✔' : c.ok === false ? '✖' : '⚠'}</td><td>{c.control}</td><td style={{ fontSize: 11 }}>{c.detalle}</td></tr>)}
      </tbody></table>
    </div>
  )
}

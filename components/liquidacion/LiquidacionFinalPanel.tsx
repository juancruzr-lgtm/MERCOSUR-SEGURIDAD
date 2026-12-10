'use client'
// Liquidación → Liquidaciones finales (migración 20261110120000).
// Cada baja CONFIRMADA (Guardias / Legajo → Registrar baja) trae UN borrador. La
// pantalla lo calcula al abrirlo; NO paga, no exporta y no cierra sola: revisar,
// marcar lista, exportar a Visual, reimportar el resultado y conciliar son pasos
// humanos. Las bajas se registran en el legajo, no acá.
import { useEffect, useMemo, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { CAUSAS_BAJA, type AjusteManual, type EntradasFinal, type EvaluacionConcepto } from '@/lib/liquidacion-final'
import {
  calcularYGuardar, conciliacionFinal, excelDeFinal, exportarFinal, historialDeFinal, importarResultadoFinal,
  leerFinal, lineasDeFinal, listarFinales, mesDeLaFinal, ordenarConceptos, PREFIJO_A_REVISAR, type FinalFila, type ModoExportFinal,
} from '@/lib/liquidacion-final-datos'
import LoteLiquidacionesFinales from '@/components/liquidacion/LoteLiquidacionesFinales'

const S: Record<string, React.CSSProperties> = {
  card: { background: '#0f1629', border: '1px solid #1e293b', borderRadius: 10, padding: 16, marginBottom: 16 },
  input: { padding: '8px 10px', background: '#0a0e1a', border: '1px solid #334155', borderRadius: 6, color: '#e2e8f0', fontSize: 14 },
  btn: { padding: '8px 14px', background: '#2563eb', color: '#fff', border: 0, borderRadius: 6, cursor: 'pointer', fontSize: 13, fontWeight: 600 },
  btn2: { padding: '8px 14px', background: 'transparent', color: '#cbd5e1', border: '1px solid #334155', borderRadius: 6, cursor: 'pointer', fontSize: 13 },
  th: { textAlign: 'left', fontSize: 11, color: '#64748b', padding: '6px 8px', borderBottom: '1px solid #1e293b' },
  td: { fontSize: 13, padding: '6px 8px', borderBottom: '1px solid #131c2e', verticalAlign: 'top' },
  err: { color: '#f87171', fontSize: 13 }, ok: { color: '#4ade80', fontSize: 13 }, sub: { color: '#64748b', fontSize: 12 },
}
const ESTADO_TXT: Record<string, string> = {
  pendiente_calculo: 'Pendiente de cálculo', borrador: 'Borrador', lista: 'Lista para exportar',
  exportada: 'Exportada a Visual', conciliada: 'Conciliada', anulada: 'Anulada',
}
const MESES = ['ENERO', 'FEBRERO', 'MARZO', 'ABRIL', 'MAYO', 'JUNIO', 'JULIO', 'AGOSTO', 'SEPTIEMBRE', 'OCTUBRE', 'NOVIEMBRE', 'DICIEMBRE']
const fecha = (iso?: string | null) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '—')
const pesos = (n: unknown) => (typeof n === 'number' || (typeof n === 'string' && n !== '') ? Number(n).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—')
const causaTxt = (c?: string | null) => CAUSAS_BAJA.find(x => x.valor === c)?.texto ?? c ?? 'sin dato'
const numOrNull = (s: string) => (s.trim() === '' ? null : Number(s.replace(',', '.')))
const periodoSugerido = (mes?: string | null) => (mes ? `Liq. Especial ${MESES[Number(mes.slice(5, 7)) - 1]} ${mes.slice(0, 4)}` : '')

function descargar(bytes: BlobPart, nombre: string, mime: string) {
  const url = URL.createObjectURL(new Blob([bytes], { type: mime }))
  const a = document.createElement('a'); a.href = url; a.download = nombre
  document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url)
}

export default function LiquidacionFinalPanel() {
  const [finales, setFinales] = useState<FinalFila[]>([])
  const [verAnuladas, setVerAnuladas] = useState(false)
  const [sel, setSel] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null)
  const [ocupado, setOcupado] = useState('')

  async function cargar() {
    const r = await listarFinales(supabase, verAnuladas)
    if (r.error) { setMsg({ ok: false, t: r.error }); return }
    setFinales(r.data)
  }
  useEffect(() => { void cargar() }, [verAnuladas])

  // Sólo las liquidaciones del mes elegido (JC 10/12/2026). Por defecto, el más reciente.
  const meses = useMemo(() => Array.from(new Set(finales.map(mesDeLaFinal).filter(Boolean))).sort().reverse(), [finales])
  const [mesSel, setMesSel] = useState('')
  const mesVista = mesSel && meses.includes(mesSel) ? mesSel : (meses[0] ?? '')
  const delMes = useMemo(() => finales.filter(f => mesDeLaFinal(f) === mesVista), [finales, mesVista])

  // Los borradores nuevos o con cambios se calculan solos al abrir la pantalla.
  useEffect(() => {
    const pendientes = finales.filter(f => (f.estado === 'pendiente_calculo' || (f.requiere_recalculo && ['borrador', 'lista'].includes(f.estado))))
    if (!pendientes.length || ocupado) return
    let vivo = true
    ;(async () => {
      setOcupado('calculo')
      for (const f of pendientes) {
        if (!vivo) break
        const r = await calcularYGuardar(supabase, f)
        if (r.error) setMsg({ ok: false, t: `${f.baja.nombre ?? f.baja.cuil}: ${r.error}` })
      }
      setOcupado('')
      if (vivo) void cargar()
    })()
    return () => { vivo = false }
  }, [finales.map(f => `${f.id}:${f.version}:${f.requiere_recalculo}`).join('|')])

  return (
    <div>
      <div style={S.card}>
        <strong>Liquidaciones finales por baja</strong>
        <div style={{ ...S.sub, marginTop: 4 }}>
          Cada baja confirmada en Guardias o en el Legajo (Registrar baja) prepara UN borrador con los datos de la app.
          Revisalo, resolvé los pendientes, marcalo como listo y generá el archivo de Visual. Nada se paga, exporta ni cierra solo.
        </div>
      </div>

      <LoteLiquidacionesFinales finales={delMes} onCambio={() => void cargar()} />

      {msg && <div style={{ ...(msg.ok ? S.ok : S.err), marginBottom: 10 }}>{msg.t}</div>}
      {ocupado === 'calculo' && <div style={{ ...S.sub, marginBottom: 10 }}>Calculando borradores nuevos…</div>}

      <div style={S.card}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <strong>Borradores</strong>
          <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
            <label style={S.sub}>Mes de la baja{' '}
              <select style={{ ...S.input, padding: '4px 8px', fontSize: 13 }} value={mesVista} onChange={e => { setMesSel(e.target.value); setSel(null) }}>
                {meses.map(m => <option key={m} value={m}>{MESES[Number(m.slice(5, 7)) - 1]} {m.slice(0, 4)}</option>)}
              </select>
            </label>
            <label style={S.sub}><input type="checkbox" checked={verAnuladas} onChange={e => setVerAnuladas(e.target.checked)} /> ver anuladas</label>
          </div>
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: 8 }}>
            <thead><tr><th style={S.th}>Persona</th><th style={S.th}>Baja</th><th style={S.th}>Estado</th><th style={S.th}>Total</th><th style={S.th}>Pendientes</th><th style={S.th}></th></tr></thead>
            <tbody>
              {delMes.map(f => (
                <tr key={f.id} style={{ background: sel === f.id ? '#131c2e' : undefined }}>
                  <td style={S.td}>{f.baja.nombre ?? '—'}<div style={S.sub}>{f.baja.cuil ?? 'sin CUIL'}</div></td>
                  <td style={S.td}>{fecha(f.baja.fecha_baja)}<div style={S.sub}>{causaTxt(f.baja.causa)}</div></td>
                  <td style={S.td}>{ESTADO_TXT[f.estado] ?? f.estado}</td>
                  <td style={S.td}>{f.calculo ? pesos(f.calculo.total) : '—'}</td>
                  <td style={S.td}>{f.faltantes?.length ? <span style={S.err}>{f.faltantes.length}</span> : '0'}</td>
                  <td style={S.td}><button style={S.btn2} onClick={() => setSel(sel === f.id ? null : f.id)}>{sel === f.id ? 'Cerrar' : 'Abrir'}</button></td>
                </tr>
              ))}
              {delMes.length === 0 && <tr><td style={S.td} colSpan={6}>No hay liquidaciones finales{meses.length ? ' en este mes' : ''}. Se generan al confirmar una baja.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      {sel && <DetalleFinal key={sel} finalId={sel} onCambio={() => void cargar()} />}
    </div>
  )
}

function DetalleFinal({ finalId, onCambio }: { finalId: string; onCambio: () => void }) {
  const [f, setF] = useState<FinalFila | null>(null)
  const [lineas, setLineas] = useState<any[]>([])
  const [hist, setHist] = useState<any[]>([])
  const [conc, setConc] = useState<any[] | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [ajustes, setAjustes] = useState<AjusteManual[]>([])
  const [evaluaciones, setEvaluaciones] = useState<EvaluacionConcepto[]>([])
  const [visualPeriodo, setVisualPeriodo] = useState('')
  const [nuevoAj, setNuevoAj] = useState({ codigo: '', cantidad: '', importe: '', motivo: '' })
  // Edición del importe directo en el renglón (sin bajar el Excel): guarda un ajuste.
  const [edit, setEdit] = useState<{ codigo: string; importe: string; motivo: string } | null>(null)
  // Vacaciones editables en pantalla (JC 10/11). Saldo vacío = se calcula por antigüedad (14/365).
  const [vacSaldo, setVacSaldo] = useState('')
  const [vacTomadas, setVacTomadas] = useState('')
  const [modoExport, setModoExport] = useState<ModoExportFinal>('liquidacion')

  async function cargar() {
    const r = await leerFinal(supabase, finalId)
    if (r.error || !r.data) { setMsg({ ok: false, t: r.error ?? 'No encontrado' }); return }
    setF(r.data)
    const e: EntradasFinal = r.data.entradas ?? {}
    setAjustes(e.ajustes ?? [])
    setEvaluaciones(e.evaluaciones ?? [])
    setVisualPeriodo(e.visualPeriodo ?? periodoSugerido(r.data.mes))
    // Se muestran las que usa el cálculo; el saldo sólo queda fijo si se cargó a mano.
    setVacSaldo(e.vacaciones?.saldoDias != null ? String(e.vacaciones.saldoDias) : '')
    setVacTomadas(String(e.vacaciones?.tomadasDias ?? r.data.calculo?.vacaciones.tomadas ?? 0))
    setLineas((await lineasDeFinal(supabase, finalId)).data)
    setHist((await historialDeFinal(supabase, finalId)).data)
    if (['exportada', 'conciliada'].includes(r.data.estado)) setConc((await conciliacionFinal(supabase, finalId)).data)
  }
  useEffect(() => { void cargar() }, [finalId])

  if (!f) return <div style={S.card}>{msg ? <span style={S.err}>{msg.t}</span> : 'Cargando…'}</div>
  const editable = ['pendiente_calculo', 'borrador', 'lista'].includes(f.estado)
  const c = f.calculo
  const aRevisar = (f.advertencias ?? []).filter(a => a.startsWith(PREFIJO_A_REVISAR))
  const otrasAdvertencias = (f.advertencias ?? []).filter(a => !a.startsWith(PREFIJO_A_REVISAR))

  async function correr(fn: () => Promise<string | null>, ok: string) {
    setOcupado(true); setMsg(null)
    try { const err = await fn(); setMsg(err ? { ok: false, t: err } : { ok: true, t: ok }) }
    catch (e: any) { setMsg({ ok: false, t: e?.message ?? String(e) }) }
    setOcupado(false)
    await cargar(); onCambio()
  }

  const guardarEntradas = (cambios?: Partial<EntradasFinal>) => correr(async () => {
    // Se parte de lo guardado: el RPC reemplaza las entradas y si no se perdían las
    // vacaciones, días/horas y parámetros cargados desde el Excel de trabajo.
    const saldo = numOrNull(vacSaldo), tomadas = numOrNull(vacTomadas) ?? 0
    const prevVac = f.entradas?.vacaciones
    const vacCambio = saldo !== (prevVac?.saldoDias ?? null) || tomadas !== (prevVac?.tomadasDias ?? f.calculo?.vacaciones.tomadas ?? 0)
    const entradas: EntradasFinal = {
      ...(f.entradas ?? {}), ajustes, evaluaciones, visualPeriodo: visualPeriodo.trim() || null,
      ...(vacCambio ? { vacaciones: { saldoDias: saldo, tomadasDias: tomadas, nota: 'cargadas en la pantalla del borrador' } } : {}),
      ...(cambios ?? {}),
    }
    const { error } = await supabase.rpc('liquidacion_final_guardar_entradas', { p_final_id: f.id, p_entradas: entradas, p_version: f.version })
    if (error) return error.message
    const r = await leerFinal(supabase, f.id)
    if (!r.data) return 'No se pudo releer el borrador'
    return (await calcularYGuardar(supabase, r.data)).error
  }, 'Datos guardados y borrador recalculado.')

  const recalcular = () => correr(async () => (await calcularYGuardar(supabase, f)).error, 'Borrador recalculado.')
  const marcarLista = () => correr(async () => (await supabase.rpc('liquidacion_final_marcar_lista', { p_final_id: f.id, p_version: f.version })).error?.message ?? null, 'Aprobada para exportar. Todavía no se exportó.')
  const bajarExcel = () => correr(async () => {
    const r = await excelDeFinal(supabase, f)
    if (r.error || !r.buf) return r.error ?? 'sin archivo'
    descargar(r.buf, r.nombre, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); return null
  }, 'Excel de trabajo descargado.')
  const exportar = () => {
    if (!window.confirm('Exportar registra la liquidación final como enviada a Visual: después no se puede recalcular. ¿Seguir?')) return
    void correr(async () => {
      const r = await exportarFinal(supabase, f, modoExport)
      if (r.error || !r.bytes) return r.error ?? 'sin archivo'
      descargar(r.bytes as BlobPart, r.nombre, 'application/vnd.ms-excel'); return null
    }, 'Archivo de Visual generado. Importalo en Visual y después reimportá la Planilla de Sueldos para conciliar.')
  }
  const importar = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]; e.target.value = ''
    if (!file) return
    void correr(async () => {
      const r = await importarResultadoFinal(supabase, f, file.name, await file.arrayBuffer())
      if (r.error) return r.error
      return r.repetido ? 'Ese archivo ya estaba importado (no se duplicó).' : null
    }, 'Resultado de Visual importado. Revisá la conciliación.')
  }
  const conciliar = () => correr(async () => {
    const { data, error } = await supabase.rpc('liquidacion_final_conciliar', { p_final_id: f.id })
    if (error) return error.message
    return (data as any).conciliada ? null : `Hay ${(data as any).diferencias} diferencias: no se concilió.`
  }, 'Conciliada al centavo.')
  const setEvaluacion = (clave: string, cambio: Partial<EvaluacionConcepto>) => {
    const prev = evaluaciones.find(e => e.clave === clave) ?? { clave, resolucion: 'no_corresponde' as const, motivo: '' }
    setEvaluaciones([...evaluaciones.filter(e => e.clave !== clave), { ...prev, ...cambio }])
  }

  return (
    <div style={{ ...S.card, position: 'relative' }}>
      {ocupado && (
        <div style={{ position: 'absolute', inset: 0, background: 'rgba(10,14,26,0.6)', zIndex: 10, borderRadius: 10, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', paddingTop: 18 }}>
          <style>{'@keyframes lf-spin{to{transform:rotate(360deg)}}'}</style>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, background: '#1e293b', color: '#e2e8f0', padding: '10px 18px', borderRadius: 8, border: '1px solid #3b82f6', fontSize: 14, fontWeight: 600, boxShadow: '0 6px 20px rgba(0,0,0,0.45)' }}>
            <span style={{ width: 16, height: 16, border: '2px solid #475569', borderTopColor: '#60a5fa', borderRadius: '50%', display: 'inline-block', animation: 'lf-spin 0.7s linear infinite' }} />
            Procesando… esperá, no cierres ni vuelvas a tocar
          </div>
        </div>
      )}
      <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
        <div>
          <strong>{f.baja.nombre ?? f.baja.cuil}</strong> <span style={S.sub}>CUIL {f.baja.cuil ?? '—'} · v{f.version} · {ESTADO_TXT[f.estado]}</span>
          <div style={S.sub}>Baja {fecha(f.baja.fecha_baja)} · {c?.causal?.nombre ?? causaTxt(f.baja.causa)} · ingreso {fecha(c?.fechas.ingreso ?? f.baja.fecha_ingreso)} · registrada desde {f.baja.origen}</div>
          {f.baja.empleado_id && <a href={`/guardias/${f.baja.empleado_id}?seccion=situacion&baja=1`} style={{ fontSize: 12, color: '#93c5fd' }}>Ver la baja en el legajo</a>}
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'flex-start' }}>
          {editable && <button style={S.btn2} disabled={ocupado} onClick={() => void recalcular()}>Recalcular</button>}
          {c && <button style={S.btn2} disabled={ocupado} onClick={() => void bajarExcel()}>Excel de trabajo</button>}
          {f.estado === 'borrador' && <button style={S.btn} disabled={ocupado || f.faltantes.length > 0 || f.requiere_recalculo} onClick={() => void marcarLista()}>Aprobar para exportar</button>}
          {f.estado === 'lista' && (
            <select style={S.input} value={modoExport} disabled={ocupado} onChange={e => setModoExport(e.target.value as ModoExportFinal)}
              title="Mes completo: lo ya enviado del mes + la liquidación final, en un solo recibo">
              <option value="liquidacion">Sólo liquidación final</option>
              <option value="mes_completo">Mes completo + liquidación</option>
            </select>
          )}
          {f.estado === 'lista' && <button style={{ ...S.btn, background: '#16a34a' }} disabled={ocupado} onClick={exportar}>Exportar a Visual (.xls)</button>}
        </div>
      </div>
      {msg && <div style={{ ...(msg.ok ? S.ok : S.err), marginTop: 8 }}>{msg.t}</div>}

      {f.faltantes.length > 0 && (
        <div style={{ marginTop: 12, padding: 10, border: '1px solid #7f1d1d', borderRadius: 8 }}>
          <strong style={{ color: '#fca5a5' }}>Pendientes ({f.faltantes.length})</strong>
          <ul style={{ margin: '6px 0 0 18px', fontSize: 13 }}>{f.faltantes.map(x => <li key={x.clave}>{x.detalle}</li>)}</ul>
        </div>
      )}
      {aRevisar.length > 0 && (
        <div style={{ marginTop: 12, padding: 10, border: '1px solid #854d0e', borderRadius: 8 }}>
          <strong style={{ color: '#fbbf24' }}>A revisar ({aRevisar.length}) — no frena la exportación</strong>
          <ul style={{ margin: '6px 0 0 18px', fontSize: 13 }}>{aRevisar.map((a, i) => <li key={i}>{a.slice(PREFIJO_A_REVISAR.length)}</li>)}</ul>
        </div>
      )}

      {c && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10, marginTop: 12, fontSize: 13 }}>
          <div><div style={S.sub}>Bases</div>Básico {pesos(c.bases.basico)} · día {pesos(c.bases.valorDia)} · hora extra {pesos(c.bases.horaExtra)}</div>
          <div><div style={S.sub}>SAC proporcional</div>{c.fechas.diasSAC != null ? `${c.fechas.diasSAC} días desde ${fecha(c.fechas.inicioComputo)}` : '—'}<div style={S.sub}>{c.fechas.regla}</div></div>
          {c.controlSAC && <div><div style={S.sub}>Control SAC (base legal según Visual)</div>{pesos(c.controlSAC.totalLegal)} ({c.controlSAC.mes}) · diferencia {pesos(c.controlSAC.diferencia)}</div>}
          <div><div style={S.sub}>Vacaciones</div>devengadas {c.vacaciones.saldo ?? '—'} − tomadas {c.vacaciones.tomadas ?? '—'} = {c.vacaciones.noGozadas ?? '—'}</div>
          <div><div style={S.sub}>Extras</div>{c.extras.horas} h × {pesos(c.extras.valorHora)} − pagado {pesos(c.extras.pagado)} = {pesos(c.extras.pendiente)}</div>
          {c.presentismo.motivo && <div><div style={S.sub}>Presentismo</div>{pesos(c.presentismo.calculado)} → {pesos(c.presentismo.aplicado)}<div style={S.sub}>{c.presentismo.motivo}</div></div>}
          {c.ya_liquidado.length > 0 && <div><div style={S.sub}>Ya liquidado en el mes</div>{c.ya_liquidado.map(y => `${y.codigo}: ${pesos(y.importe)}`).join(' · ')}</div>}
        </div>
      )}

      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: 12 }}>
          <thead><tr><th style={S.th}>Código</th><th style={S.th}>Concepto</th><th style={S.th}>Tipo</th><th style={S.th}>Cantidad</th><th style={S.th}>Importe a Visual</th><th style={S.th}>Total</th><th style={S.th}>Base</th></tr></thead>
          <tbody>
            {ordenarConceptos(lineas).map(l => (
              <tr key={l.codigo}>
                <td style={S.td}>{l.codigo}</td><td style={S.td}>{l.concepto}</td><td style={{ ...S.td, ...S.sub }}>{l.detalle?.tipo ?? '—'}</td>
                <td style={S.td}>{l.cantidad ?? '—'}</td>
                <td style={S.td}>
                  {edit?.codigo === l.codigo ? (
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                      <input style={{ ...S.input, width: 110, padding: '4px 8px' }} inputMode="decimal" autoFocus value={edit.importe} onChange={e => setEdit({ ...edit, importe: e.target.value })} />
                      <input style={{ ...S.input, width: 170, padding: '4px 8px' }} placeholder="Motivo (opcional)" value={edit.motivo} onChange={e => setEdit({ ...edit, motivo: e.target.value })} />
                      <button style={{ ...S.btn2, padding: '2px 8px' }} disabled={ocupado || numOrNull(edit.importe) == null} onClick={() => {
                        const nuevos = [...ajustes.filter(a => a.codigo !== l.codigo), { codigo: l.codigo, cantidad: l.cantidad ?? null, importe: numOrNull(edit.importe), motivo: edit.motivo.trim() || 'corregido a mano en la pantalla' }]
                        setAjustes(nuevos); setEdit(null); void guardarEntradas({ ajustes: nuevos })
                      }}>Aplicar</button>
                      <button style={{ ...S.btn2, padding: '2px 8px' }} onClick={() => setEdit(null)}>Cancelar</button>
                    </div>
                  ) : (
                    <>{pesos(l.importe)}{editable && <button title="Cambiar el importe" style={{ ...S.btn2, padding: '1px 6px', marginLeft: 6 }} onClick={() => setEdit({ codigo: l.codigo, importe: String(l.importe ?? ''), motivo: '' })}>✏️</button>}</>
                  )}
                </td>
                <td style={S.td}>{pesos(l.total)}</td>
                <td style={{ ...S.td, ...S.sub }}>{l.detalle?.formula}{l.detalle?.ajuste ? <div style={{ color: '#fbbf24' }}>Ajuste: {l.detalle.ajuste.motivo}</div> : null}</td>
              </tr>
            ))}
            {lineas.length === 0 && <tr><td style={S.td} colSpan={7}>{c ? 'Sin conceptos.' : 'Todavía no se calculó.'}</td></tr>}
            {c && <tr><td style={S.td} colSpan={5}><strong>Total</strong></td><td style={S.td}><strong>{pesos(c.total)}</strong></td><td style={S.td}></td></tr>}
          </tbody>
        </table>
      </div>
      {otrasAdvertencias.length > 0 && <ul style={{ margin: '8px 0 0 18px', fontSize: 12, color: '#fbbf24' }}>{otrasAdvertencias.map((a, i) => <li key={i}>{a}</li>)}</ul>}

      {c && c.sugerencias?.length > 0 && (
        <div style={{ marginTop: 12, fontSize: 13 }}>
          <strong>Sugerencias (no incluidas)</strong>
          {c.sugerencias.map(s => (
            <div key={s.codigo} style={{ marginTop: 4 }}>
              {s.codigo} {s.concepto}: {pesos(s.total)} — {s.formula}. <span style={S.sub}>{s.motivo}</span>{' '}
              {editable && <button style={{ ...S.btn2, padding: '2px 8px' }} onClick={() => {
                const motivo = window.prompt(`Motivo para incorporar ${s.codigo}`)
                if (motivo && motivo.trim().length >= 3) void guardarEntradas({ ajustes: [...ajustes.filter(a => a.codigo !== s.codigo), { codigo: s.codigo, cantidad: 1, importe: s.total, motivo: motivo.trim() }] })
              }}>Incorporar</button>}
            </div>
          ))}
        </div>
      )}

      {editable && (
        <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid #1e293b' }}>
          <strong>Revisión</strong>
          <div style={{ marginTop: 8, fontSize: 13 }}>Período / tipo con que se importa en Visual</div>
          <input style={{ ...S.input, width: '100%', maxWidth: 360, marginTop: 4 }} value={visualPeriodo} onChange={e => setVisualPeriodo(e.target.value)} />

          <div style={{ marginTop: 12, fontSize: 13 }}>Vacaciones (días)</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 4, alignItems: 'center' }}>
            <label style={{ fontSize: 13 }}>Devengadas{' '}
              <input style={{ ...S.input, width: 100 }} inputMode="decimal" value={vacSaldo} onChange={e => setVacSaldo(e.target.value)}
                placeholder={c?.vacaciones.saldo != null ? `${c.vacaciones.saldo} (calc.)` : 'calcular'} />
            </label>
            <label style={{ fontSize: 13 }}>Tomadas{' '}
              <input style={{ ...S.input, width: 100 }} inputMode="decimal" value={vacTomadas} onChange={e => setVacTomadas(e.target.value)} placeholder="0" />
            </label>
          </div>
          <div style={{ ...S.sub, marginTop: 2 }}>Devengadas vacío = se calculan solas: días del año de la baja × 14/365 (21, 28 o 35 por año según antigüedad). Tomadas vacío = 0. «Guardar y recalcular» aplica.</div>

          {(c?.causal?.evaluar ?? []).length > 0 && (
            <div style={{ marginTop: 12 }}>
              <div style={{ fontSize: 13 }}>Conceptos a evaluar por la causal (no se calculan solos)</div>
              {(c?.causal?.evaluar ?? []).map(ev => {
                const actual = evaluaciones.find(e => e.clave === ev.clave)
                return (
                  <div key={ev.clave} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 6, alignItems: 'center' }}>
                    <span style={{ fontSize: 13, minWidth: 260 }}>{ev.texto}</span>
                    <select style={S.input} value={actual?.resolucion ?? ''} onChange={e => setEvaluacion(ev.clave, { resolucion: e.target.value as any })}>
                      <option value="">— Sin resolver —</option><option value="incluido">Incluido (con un ajuste)</option><option value="no_corresponde">No corresponde</option>
                    </select>
                    <input style={{ ...S.input, flex: '1 1 200px' }} placeholder="Motivo (obligatorio)" value={actual?.motivo ?? ''} onChange={e => setEvaluacion(ev.clave, { motivo: e.target.value })} />
                  </div>
                )
              })}
            </div>
          )}

          <div style={{ marginTop: 12, fontSize: 13 }}>Ajustes manuales (pisan el cálculo; cantidad e importe vacíos = mantener; importe 0 = quitar)</div>
          {ajustes.map((a, i) => (
            <div key={i} style={{ fontSize: 13, marginTop: 4 }}>
              {a.codigo} · cant {a.cantidad ?? '='} · importe {a.importe ?? '='} · {a.motivo}{' '}
              <button style={{ ...S.btn2, padding: '2px 8px' }} onClick={() => setAjustes(ajustes.filter((_, j) => j !== i))}>Quitar</button>
            </div>
          ))}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 6 }}>
            <input style={{ ...S.input, width: 90 }} placeholder="Código" value={nuevoAj.codigo} onChange={e => setNuevoAj({ ...nuevoAj, codigo: e.target.value })} />
            <input style={{ ...S.input, width: 90 }} placeholder="Cantidad" value={nuevoAj.cantidad} onChange={e => setNuevoAj({ ...nuevoAj, cantidad: e.target.value })} />
            <input style={{ ...S.input, width: 120 }} placeholder="Importe" value={nuevoAj.importe} onChange={e => setNuevoAj({ ...nuevoAj, importe: e.target.value })} />
            <input style={{ ...S.input, flex: '1 1 200px' }} placeholder="Motivo (obligatorio)" value={nuevoAj.motivo} onChange={e => setNuevoAj({ ...nuevoAj, motivo: e.target.value })} />
            <button style={S.btn2} disabled={!/^\d{3,9}$/.test(nuevoAj.codigo) || nuevoAj.motivo.trim().length < 3} onClick={() => {
              setAjustes([...ajustes, { codigo: nuevoAj.codigo, cantidad: numOrNull(nuevoAj.cantidad), importe: numOrNull(nuevoAj.importe), motivo: nuevoAj.motivo.trim() }])
              setNuevoAj({ codigo: '', cantidad: '', importe: '', motivo: '' })
            }}>Agregar ajuste</button>
          </div>
          <button style={{ ...S.btn, marginTop: 10 }} disabled={ocupado} onClick={() => void guardarEntradas()}>Guardar y recalcular</button>
        </div>
      )}

      {['exportada', 'conciliada'].includes(f.estado) && (
        <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid #1e293b' }}>
          <strong>Resultado de Visual y conciliación</strong>
          <div style={{ ...S.sub, marginTop: 2 }}>Reimportá la Planilla de Sueldos de Visual. Cada archivo queda como versión; el mismo archivo no se duplica.</div>
          {f.estado === 'exportada' && <input type="file" accept=".xls,.xlsx" style={{ marginTop: 8 }} disabled={ocupado} onChange={importar} />}
          {conc && conc.length > 0 && (
            <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: 8 }}>
              <thead><tr><th style={S.th}>Código</th><th style={S.th}>Cant. enviada</th><th style={S.th}>Total enviado</th><th style={S.th}>Cant. Visual</th><th style={S.th}>Importe Visual</th><th style={S.th}>Estado</th></tr></thead>
              <tbody>{conc.map(x => (
                <tr key={x.codigo}><td style={S.td}>{x.codigo}</td><td style={S.td}>{x.cantidad_enviada ?? '—'}</td><td style={S.td}>{pesos(x.total_enviado)}</td>
                  <td style={S.td}>{x.cantidad_visual ?? '—'}</td><td style={S.td}>{pesos(x.importe_visual)}</td>
                  <td style={{ ...S.td, color: ['SIN_DIFERENCIA', 'CALCULADO_POR_VISUAL'].includes(x.estado) ? '#4ade80' : '#f87171' }}>{x.estado}</td></tr>
              ))}</tbody>
            </table>
          )}
          {f.estado === 'exportada' && conc && conc.length > 0 && <button style={{ ...S.btn, marginTop: 8 }} disabled={ocupado} onClick={() => void conciliar()}>Conciliar</button>}
        </div>
      )}

      <details style={{ marginTop: 14 }}>
        <summary style={{ cursor: 'pointer', fontSize: 13 }}>Historial ({hist.length})</summary>
        <ul style={{ margin: '6px 0 0 18px', fontSize: 12, color: '#94a3b8' }}>
          {hist.map(h => <li key={h.id}>{new Date(h.at).toLocaleString('es-AR')} · v{h.version} · {h.accion}{h.datos?.motivo ? ` · ${h.datos.motivo}` : ''}{h.datos?.archivo ? ` · ${h.datos.archivo}` : ''}</li>)}
        </ul>
      </details>
    </div>
  )
}

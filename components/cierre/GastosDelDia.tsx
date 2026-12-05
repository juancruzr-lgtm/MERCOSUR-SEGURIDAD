'use client'

/**
 * components/cierre/GastosDelDia.tsx
 *
 * Gastos del supervisor, dentro de Cierre. Se cargan cuando el supervisor
 * quiera durante el día (no hace falta que sea en el momento del gasto):
 * foto del ticket → la IA propone los datos → el supervisor revisa y confirma.
 * Queda registrado cuándo se cargó y, si el celular la da, la ubicación GPS
 * de la carga. El ticket físico queda "pendiente" hasta que la oficina lo
 * recibe.
 *
 * No suma pendientes al cierre ni toca turnos, liquidación ni evaluación.
 * La base valida identidad (auth.uid()), montos, fechas y la foto.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { comprimirImagen } from '@/lib/comprimir-imagen'
import { fechaArgentina } from '@/lib/periodo-argentina'
import {
  CATEGORIAS_GASTO, ETIQUETA_CATEGORIA_GASTO, errorFormularioGasto, fechaMinimaGasto, parsearMonto,
} from '@/lib/gastos-ticket-lectura'
import {
  anularGasto, cargarMisGastos, registrarGasto, subirTicket, ubicacionActual, urlTicket, type GastoSupervisor,
} from '@/lib/gastos-supervisor-datos'

const S = {
  caja: { background: '#0f172a', border: '1px solid #1e2d42', borderRadius: 10, padding: 16 } as React.CSSProperties,
  btn: { background: '#1e293b', border: '1px solid #334155', color: '#e2e8f0', borderRadius: 8, padding: '8px 12px', fontSize: 13, cursor: 'pointer' } as React.CSSProperties,
  btnPrincipal: { background: '#0ea5e922', border: '1px solid #0ea5e9', color: '#7dd3fc', borderRadius: 8, padding: '10px 14px', fontSize: 14, fontWeight: 600, cursor: 'pointer' } as React.CSSProperties,
  campo: { background: '#0b1220', border: '1px solid #334155', color: '#e2e8f0', borderRadius: 8, padding: '9px 10px', fontSize: 14, width: '100%', boxSizing: 'border-box' } as React.CSSProperties,
  tenue: { fontSize: 12, color: '#94a3b8' } as React.CSSProperties,
  etiqueta: { fontSize: 12, color: '#94a3b8', marginBottom: 4, display: 'block' } as React.CSSProperties,
}

const pesos = (n: number) => '$ ' + n.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const hora = (iso: string) => new Date(iso).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Argentina/Buenos_Aires' })

type Form = { fecha: string, monto: string, categoria: string, litros: string, comercio: string, descripcion: string }
type Carga = {
  clientId: string
  fase: 'foto' | 'leyendo' | 'datos' | 'guardando'
  comprobantePath: string | null
  previa: string | null
  aviso: string | null
  form: Form
}

const nuevoId = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto
  ? crypto.randomUUID()
  : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, ch => {
      const r = Math.random() * 16 | 0
      return (ch === 'x' ? r : (r & 0x3) | 0x8).toString(16)
    }))

export default function GastosDelDia({ usuarioId }: { usuarioId: string | null }) {
  const hoy = fechaArgentina()
  const [gastos, setGastos] = useState<GastoSupervisor[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [mensaje, setMensaje] = useState<string | null>(null)
  const [carga, setCarga] = useState<Carga | null>(null)
  const [anulando, setAnulando] = useState<{ id: string, motivo: string } | null>(null)
  const [verTodos, setVerTodos] = useState(false)
  const inputFoto = useRef<HTMLInputElement>(null)

  const cargar = useCallback(async () => {
    if (!usuarioId) return
    const r = await cargarMisGastos(usuarioId, fechaMinimaGasto(hoy))
    if (r.error) setError(r.error); else { setError(null); setGastos(r.data) }
  }, [usuarioId, hoy])

  useEffect(() => { void cargar() }, [cargar])

  if (!usuarioId) return null

  const vacio = (): Form => ({ fecha: hoy, monto: '', categoria: '', litros: '', comercio: '', descripcion: '' })

  const empezar = () => {
    setMensaje(null)
    setCarga({ clientId: nuevoId(), fase: 'foto', comprobantePath: null, previa: null, aviso: null, form: vacio() })
  }

  const elegirFoto = async (archivo: File | undefined) => {
    if (!archivo || !carga) return
    const previa = URL.createObjectURL(archivo)
    setCarga(c => c && { ...c, fase: 'leyendo', previa, aviso: null })
    let foto: Blob = archivo
    try { foto = await comprimirImagen(archivo, { ladoMayor: 1800, quality: 0.85, timeoutMs: 15_000 }) } catch { /* se manda la original */ }
    const r = await subirTicket(carga.clientId, foto)
    if (r.error) {
      setCarga(c => c && { ...c, fase: 'foto', aviso: r.error })
      return
    }
    const l = r.lectura
    setCarga(c => c && {
      ...c, fase: 'datos', comprobantePath: r.comprobante_path, aviso: r.aviso,
      form: {
        ...c.form,
        fecha: l?.fecha && l.fecha >= fechaMinimaGasto(hoy) ? l.fecha : c.form.fecha,
        monto: l?.monto != null ? String(l.monto).replace('.', ',') : c.form.monto,
        categoria: l?.categoria ?? c.form.categoria,
        litros: l?.litros != null ? String(l.litros).replace('.', ',') : c.form.litros,
        comercio: l?.comercio ?? c.form.comercio,
      },
    })
  }

  const guardar = async () => {
    if (!carga) return
    const err = errorFormularioGasto(carga.form, hoy)
    if (err) { setCarga({ ...carga, aviso: err }); return }
    setCarga({ ...carga, fase: 'guardando', aviso: null })
    const ubicacion = await ubicacionActual()
    const f = carga.form
    const r = await registrarGasto({
      clientId: carga.clientId, fecha: f.fecha, monto: parsearMonto(f.monto)!, categoria: f.categoria,
      litros: f.litros.trim() ? parsearMonto(f.litros) : null,
      comercio: f.comercio.trim() || null, descripcion: f.descripcion.trim() || null,
      comprobantePath: carga.comprobantePath, ubicacion,
    })
    if (r.error) { setCarga(c => c && { ...c, fase: 'datos', aviso: r.error }); return }
    if (carga.previa) URL.revokeObjectURL(carga.previa)
    setCarga(null)
    setMensaje(`Gasto cargado${ubicacion ? '' : ' (sin ubicación: el celular no la dio)'}. Acordate de entregar el ticket en la oficina.`)
    void cargar()
  }

  const confirmarAnulacion = async () => {
    if (!anulando) return
    const r = await anularGasto(anulando.id, anulando.motivo)
    if (r.error) { setError(r.error); return }
    setAnulando(null)
    setMensaje('Gasto anulado. Queda en el historial con el motivo.')
    void cargar()
  }

  const verFoto = async (id: string) => {
    const r = await urlTicket(id)
    if (r.url) window.open(r.url, '_blank', 'noopener')
    else setError(r.error)
  }

  const vigentes = (gastos ?? []).filter(g => g.estado === 'registrado')
  const deHoy = vigentes.filter(g => g.fecha === hoy)
  const pendientesTicket = vigentes.filter(g => g.ticket_fisico === 'pendiente')
  const lista = verTodos ? (gastos ?? []) : (gastos ?? []).filter(g => g.fecha === hoy || g.created_at.slice(0, 10) >= hoy)
  const set = (k: keyof Form, v: string) => setCarga(c => c && { ...c, form: { ...c.form, [k]: v } })

  return (
    <div style={{ ...S.caja, marginTop: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <div>
          <div style={{ fontSize: 15, fontWeight: 700, color: '#e2e8f0' }}>⛽ Mis gastos</div>
          <div style={S.tenue}>
            Hoy: {deHoy.length} · {pesos(deHoy.reduce((a, g) => a + g.monto, 0))}
            {pendientesTicket.length > 0 && <> · <span style={{ color: '#fcd34d' }}>{pendientesTicket.length} ticket{pendientesTicket.length === 1 ? '' : 's'} por entregar</span></>}
          </div>
        </div>
        {!carga && <button style={S.btnPrincipal} onClick={empezar}>📷 Cargar gasto</button>}
      </div>

      {mensaje && <div style={{ ...S.tenue, color: '#6ee7b7', marginTop: 10 }}>{mensaje}</div>}
      {error && <div style={{ ...S.tenue, color: '#fca5a5', marginTop: 10 }}>{error}</div>}

      {carga && (
        <div style={{ marginTop: 12, display: 'grid', gap: 10 }}>
          {carga.previa && <img src={carga.previa} alt="Ticket" style={{ maxWidth: '100%', maxHeight: 220, objectFit: 'contain', borderRadius: 8, border: '1px solid #334155' }} />}

          {carga.fase === 'foto' && (
            <>
              <input ref={inputFoto} type="file" accept="image/*" capture="environment" style={{ display: 'none' }}
                onChange={e => void elegirFoto(e.target.files?.[0])} />
              <button style={S.btnPrincipal} onClick={() => inputFoto.current?.click()}>📷 Sacar foto del ticket</button>
              <button style={S.btn} onClick={() => setCarga({ ...carga, fase: 'datos', aviso: 'Sin foto: completá los datos a mano y entregá el ticket en la oficina.' })}>
                No tengo el ticket a mano: cargar sin foto
              </button>
            </>
          )}
          {carga.fase === 'leyendo' && <div style={S.tenue}>Subiendo y leyendo el ticket…</div>}

          {(carga.fase === 'datos' || carga.fase === 'guardando') && (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <label><span style={S.etiqueta}>Fecha del gasto</span>
                  <input type="date" value={carga.form.fecha} min={fechaMinimaGasto(hoy)} max={hoy} onChange={e => set('fecha', e.target.value)} style={S.campo} /></label>
                <label><span style={S.etiqueta}>Monto total ($)</span>
                  <input inputMode="decimal" value={carga.form.monto} placeholder="12.345,67" onChange={e => set('monto', e.target.value)} style={S.campo} /></label>
              </div>
              <label><span style={S.etiqueta}>Tipo</span>
                <select value={carga.form.categoria} onChange={e => set('categoria', e.target.value)} style={S.campo}>
                  <option value="">Elegí…</option>
                  {CATEGORIAS_GASTO.map(c => <option key={c} value={c}>{ETIQUETA_CATEGORIA_GASTO[c]}</option>)}
                </select></label>
              {carga.form.categoria === 'combustible' && (
                <label><span style={S.etiqueta}>Litros (si figuran)</span>
                  <input inputMode="decimal" value={carga.form.litros} onChange={e => set('litros', e.target.value)} style={S.campo} /></label>
              )}
              <label><span style={S.etiqueta}>Comercio / estación</span>
                <input value={carga.form.comercio} onChange={e => set('comercio', e.target.value)} style={S.campo} /></label>
              <label><span style={S.etiqueta}>Detalle (opcional)</span>
                <input value={carga.form.descripcion} placeholder="Ej.: recorrida zona norte" onChange={e => set('descripcion', e.target.value)} style={S.campo} /></label>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button style={S.btnPrincipal} disabled={carga.fase === 'guardando'} onClick={() => void guardar()}>
                  {carga.fase === 'guardando' ? 'Guardando…' : 'Confirmar gasto'}
                </button>
                <button style={S.btn} disabled={carga.fase === 'guardando'} onClick={() => { if (carga.previa) URL.revokeObjectURL(carga.previa); setCarga(null) }}>Cancelar</button>
              </div>
              <div style={S.tenue}>Revisá que los datos coincidan con el ticket. Se guarda la hora y, si el celular la da, la ubicación de esta carga.</div>
            </>
          )}
          {carga.aviso && <div style={{ ...S.tenue, color: '#fcd34d' }}>{carga.aviso}</div>}
        </div>
      )}

      {lista.length > 0 && (
        <div style={{ marginTop: 12, display: 'grid', gap: 6 }}>
          {lista.map(g => (
            <div key={g.id} style={{ border: '1px solid #1e2d42', borderRadius: 8, padding: '8px 10px', opacity: g.estado === 'anulado' ? 0.55 : 1 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                <span style={{ color: '#e2e8f0', fontSize: 13 }}>
                  {ETIQUETA_CATEGORIA_GASTO[g.categoria] ?? g.categoria}{g.comercio ? ` · ${g.comercio}` : ''}
                </span>
                <span style={{ color: '#e2e8f0', fontWeight: 600, fontSize: 13, textDecoration: g.estado === 'anulado' ? 'line-through' : undefined }}>{pesos(g.monto)}</span>
              </div>
              <div style={S.tenue}>
                {g.fecha.slice(8, 10)}/{g.fecha.slice(5, 7)}
                {g.origen === 'app' ? ` · cargado ${hora(g.created_at)}` : ' · planilla'}
                {g.estado === 'anulado' ? ` · anulado: ${g.anulado_motivo ?? ''}`
                  : g.ticket_fisico === 'pendiente' ? ' · ticket por entregar' : g.ticket_fisico === 'recibido' ? ' · ticket recibido' : ''}
              </div>
              {g.estado === 'registrado' && g.origen === 'app' && (
                <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
                  {g.comprobante_path && <button style={{ ...S.btn, padding: '4px 8px', fontSize: 12 }} onClick={() => void verFoto(g.id)}>Ver foto</button>}
                  {g.ticket_fisico !== 'recibido' && (
                    <button style={{ ...S.btn, padding: '4px 8px', fontSize: 12 }} onClick={() => setAnulando({ id: g.id, motivo: '' })}>Anular</button>
                  )}
                </div>
              )}
              {anulando?.id === g.id && (
                <div style={{ display: 'grid', gap: 6, marginTop: 8 }}>
                  <input value={anulando.motivo} placeholder="Motivo (ej.: cargado dos veces)" onChange={e => setAnulando({ id: g.id, motivo: e.target.value })} style={S.campo} />
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button style={S.btn} disabled={anulando.motivo.trim().length < 5} onClick={() => void confirmarAnulacion()}>Confirmar anulación</button>
                    <button style={S.btn} onClick={() => setAnulando(null)}>Volver</button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      {(gastos ?? []).length > lista.length || verTodos ? (
        <button style={{ ...S.btn, marginTop: 10, fontSize: 12 }} onClick={() => setVerTodos(v => !v)}>
          {verTodos ? 'Ver sólo hoy' : 'Ver los últimos 35 días'}
        </button>
      ) : null}
    </div>
  )
}

'use client'

/**
 * Ficha integral de un vigilador: resultado por fuente y competencia, radar,
 * diferencias entre evaluadores, antecedentes, novedades vinculadas (con el
 * registro original), disponibilidad, restricciones y los formularios de
 * Administración y Operaciones. Nada de esto lo ve el vigilador.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { COMPETENCIAS, etiquetaFuente, type Competencia } from '@/lib/evaluacion-integral/config'
import { CRITERIOS_ADMINISTRACION, CRITERIOS_OPERACIONES, MAPEO_SUPERVISION_MENSUAL } from '@/lib/evaluacion-integral/fuentes'
import { describirDiferencia, ETIQUETA_CATEGORIA, type ResultadoIntegral } from '@/lib/evaluacion-integral/puntaje'
import { ETIQUETA_ATRIBUCION } from '@/lib/evaluacion-integral/novedades'
import { ETIQUETA_PROBLEMA, type Problema } from '@/lib/evaluacion-integral/compatibilidad'
import { evaluaComo, veTodo, type RolEvaluacion } from '@/lib/evaluacion-integral/acceso'
import {
  anularCategoria, anularRestriccion, asignarCategoria, cargarFichaVigilador, cargarObjetivosActivos, cargarPuestosObjetivo, guardarDisponibilidad, guardarFuente, guardarRestriccion, registrarAntecedente, revisarAntecedente,
} from '@/lib/evaluacion-integral/cliente'
import type { ResultadoDocumental } from '@/lib/evaluacion-integral/documental'
import { C, Chip, ChipCategoria, Escala, Leyenda, Radar, btn, btnPrim, caja, h3, input, numero, sub } from './comun'

const COLOR_FUENTE: Record<string, string> = { administracion: '#38bdf8', supervision: '#10b981', operaciones: '#a78bfa', aplicacion: '#f59e0b' }

export default function FichaVigilador({ vigilador, integral, documental, rol, usuarioId, onVolver, onCambio }: {
  vigilador: { id: string; nombre: string }
  integral: ResultadoIntegral | null
  documental?: ResultadoDocumental | null
  rol: RolEvaluacion | null
  usuarioId: string | null
  onVolver: () => void
  onCambio: () => void
}) {
  const [ficha, setFicha] = useState<Awaited<ReturnType<typeof cargarFichaVigilador>> | null>(null)
  const [formulario, setFormulario] = useState<'administracion' | 'operaciones' | null>(null)
  const [msj, setMsj] = useState<string | null>(null)

  const cargar = useCallback(async () => { setFicha(await cargarFichaVigilador(vigilador.id)) }, [vigilador.id])
  useEffect(() => { void cargar() }, [cargar])

  const refrescar = async (texto: string) => { setMsj(texto); await cargar(); onCambio() }

  const series = useMemo(() => {
    if (!integral) return []
    const porFuente = integral.fuentes.filter(f => f.nota !== null)
    return [{ nombre: 'Integral', color: C.azul, valores: integral.perfil }, ...porFuente.map(f => ({ nombre: etiquetaFuente(f.fuente), color: COLOR_FUENTE[f.fuente], valores: {} as Partial<Record<Competencia, number | null>>, punteada: true }))].slice(0, 1)
  }, [integral])

  return (
    <div>
      <button type="button" style={{ ...btn, marginBottom: 12 }} onClick={onVolver}>← Volver</button>
      <div style={caja}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
          <div>
            <div style={{ fontSize: 18, fontWeight: 900 }}>{vigilador.nombre}</div>
            {integral && (
              <div style={{ ...sub, marginTop: 4 }}>
                Puntaje {integral.puntaje === null ? '—' : numero(integral.puntaje)} / 100 · cobertura {Math.round(integral.cobertura * 100)} %
                {integral.provisional ? ' · PROVISIONAL' : integral.puntaje !== null ? ' · completa' : ''} · configuración v{integral.configVersion}
              </div>
            )}
          </div>
          {integral && (
            <div style={{ textAlign: 'right' }}>
              <ChipCategoria c={integral.categoria} provisional={integral.provisional} />
              <div style={{ ...sub, marginTop: 4 }}>{ETIQUETA_CATEGORIA[integral.categoria]}</div>
              {integral.categoria !== integral.categoriaCalculada && (
                <div style={{ fontSize: 12, color: C.ambar, marginTop: 4 }}>Calculada {integral.categoriaCalculada} → ajustada {integral.categoria}</div>
              )}
            </div>
          )}
        </div>
        {integral?.motivosAjuste.map(m => <div key={m} style={{ fontSize: 12.5, color: C.ambar, marginTop: 6 }}>⚠ {m}</div>)}
      </div>

      {msj && <div style={{ ...caja, color: C.verde }}>{msj}</div>}
      {ficha?.migracionPendiente && (
        <div style={{ ...caja, color: C.ambar }}>La base todavía no tiene la migración de la evaluación integral: se muestran sólo la evaluación mensual de supervisores y Mi Desempeño. Los formularios se habilitan cuando Gerencia autorice aplicarla.</div>
      )}

      {integral && (
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          <div style={{ ...caja, flex: '0 0 auto' }}>
            <div style={h3}>Perfil de competencias</div>
            <Radar series={series} />
            <Leyenda items={[{ nombre: 'Integral (ponderado por fuente)', color: C.azul }]} />
          </div>
          <div style={{ ...caja, flex: '1 1 380px', overflowX: 'auto' }}>
            <div style={h3}>Por fuente y competencia</div>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
              <thead>
                <tr style={{ color: C.suave }}>
                  <th style={{ textAlign: 'left', padding: 4 }}>Fuente</th><th>Nota</th><th>Cubre</th>
                </tr>
              </thead>
              <tbody>
                {integral.fuentes.map(f => (
                  <tr key={f.fuente} style={{ borderTop: `1px solid ${C.borde}` }}>
                    <td style={{ padding: 4 }}><span style={{ color: COLOR_FUENTE[f.fuente] }}>●</span> {etiquetaFuente(f.fuente)}</td>
                    <td style={{ textAlign: 'center', fontWeight: 800 }}>{f.nota === null ? 'Sin datos' : numero(f.nota, 2)}</td>
                    <td style={{ textAlign: 'center', color: C.suave }}>{Math.round(f.coberturaCompetencias * 100)} % de competencias</td>
                  </tr>
                ))}
                {(['administracion', 'supervision', 'operaciones', 'aplicacion'] as const).filter(f => !integral.fuentes.some(x => x.fuente === f)).map(f => (
                  <tr key={f} style={{ borderTop: `1px solid ${C.borde}`, color: C.suave }}>
                    <td style={{ padding: 4 }}>{etiquetaFuente(f)}</td><td style={{ textAlign: 'center' }}>Sin datos (no cuenta como cero)</td><td />
                  </tr>
                ))}
              </tbody>
            </table>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5, marginTop: 10 }}>
              <tbody>
                {COMPETENCIAS.map(c => (
                  <tr key={c.clave} style={{ borderTop: `1px solid ${C.borde}` }}>
                    <td style={{ padding: 4 }} title={c.aspectos}>{c.etiqueta}</td>
                    <td style={{ textAlign: 'right', fontWeight: 800, color: integral.perfil[c.clave] === null ? C.suave : C.texto }}>{integral.perfil[c.clave] === null ? 'Sin evaluar' : numero(integral.perfil[c.clave], 2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {integral.diferencias.length > 0 && (
              <div style={{ marginTop: 10 }}>
                <div style={{ fontWeight: 800, fontSize: 13, color: C.ambar }}>Diferencias relevantes entre evaluadores</div>
                {integral.diferencias.map((d, i) => <div key={i} style={{ fontSize: 12.5 }}>· {describirDiferencia(d)}</div>)}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Evaluaciones por fuente con responsable, fecha y observaciones */}
      <div style={caja}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <div style={h3}>Evaluaciones registradas</div>
          <div style={{ display: 'flex', gap: 6 }}>
            {evaluaComo(rol).map(f => (
              <button key={f} type="button" style={btnPrim} onClick={() => setFormulario(f)}>Evaluar como {etiquetaFuente(f)}</button>
            ))}
          </div>
        </div>
        {!ficha && <div style={sub}>Cargando…</div>}
        {ficha && ficha.fuentes.length === 0 && ficha.supervisorMensual.length === 0 && <div style={sub}>Sin evaluaciones de Administración, Operaciones ni supervisores.</div>}
        {ficha?.fuentes.map(f => (
          <div key={f.id} style={{ borderTop: `1px solid ${C.borde}`, padding: '6px 0', fontSize: 12.5 }}>
            <b style={{ color: COLOR_FUENTE[f.fuente] }}>{etiquetaFuente(f.fuente)}</b> · {f.periodo} · {f.estado === 'borrador' ? 'Borrador' : 'Completa'}{f.ratifica_id ? ' · ratificó la anterior' : ''}
            <div style={{ color: C.suave }}>{Object.entries(f.competencias || {}).map(([k, v]) => `${COMPETENCIAS.find(c => c.clave === k)?.etiqueta}: ${numero(v as number, 2)}`).join(' · ') || 'Sin criterios'}</div>
            {f.observaciones && <div>“{f.observaciones}”</div>}
            {f.necesidades_capacitacion && <div style={{ color: C.violeta }}>Capacitación: {f.necesidades_capacitacion}</div>}
          </div>
        ))}
        {ficha?.supervisorMensual.map(s => (
          <div key={s.id} style={{ borderTop: `1px solid ${C.borde}`, padding: '6px 0', fontSize: 12.5 }}>
            <b style={{ color: COLOR_FUENTE.supervision }}>Supervisión (mensual)</b> · {s.periodo} · puntaje {numero(Number(s.puntaje), 2)}
            <div style={{ color: C.suave }}>{Object.keys(MAPEO_SUPERVISION_MENSUAL).map(k => `${k.replace(/_/g, ' ')} ${s[k]}`).join(' · ')}</div>
            {s.observaciones && <div>“{s.observaciones}”</div>}
          </div>
        ))}
        {ficha?.desempeno.map(d => (
          <div key={d.periodo} style={{ borderTop: `1px solid ${C.borde}`, padding: '6px 0', fontSize: 12.5 }}>
            <b style={{ color: COLOR_FUENTE.aplicacion }}>Aplicación (Mi Desempeño)</b> · {d.periodo} · {d.datos_insuficientes ? 'datos insuficientes (no aporta)' : `nota ${numero(Number(d.nota_final), 2)} · ${d.concepto || ''}`}
          </div>
        ))}
      </div>

      {formulario && ficha && (
        <FormularioFuente
          fuente={formulario}
          vigiladorId={vigilador.id}
          anterior={ficha.fuentes.find(f => f.fuente === formulario && f.evaluador_id === usuarioId) || ficha.fuentes.find(f => f.fuente === formulario) || null}
          onCerrar={() => setFormulario(null)}
          onGuardado={async () => { setFormulario(null); await refrescar('Evaluación guardada.') }}
          listaRestricciones={ficha.restricciones}
          onRestriccion={t => refrescar(t)}
          categoria={formulario === 'administracion'
            ? ref => <CategoriaAsignadaBloque vigiladorId={vigilador.id} lista={ficha.categorias || []} integral={integral} editable={rol === 'administracion' || rol === 'gerencia'} onCambio={t => refrescar(t)} enFormulario pendienteRef={ref} />
            : null}
        />
      )}

      {veTodo(rol) && <Documental r={documental ?? null} />}
      {veTodo(rol) && ficha && <Disponibilidad vigiladorId={vigilador.id} actual={ficha.disponibilidad} onGuardado={() => refrescar('Disponibilidad guardada.')} />}
      {veTodo(rol) && ficha && formulario !== 'administracion' && <CategoriaAsignadaBloque vigiladorId={vigilador.id} lista={ficha.categorias || []} integral={integral} editable={rol === 'administracion' || rol === 'gerencia'} onCambio={t => refrescar(t)} />}
      {veTodo(rol) && ficha && !formulario && <Restricciones vigiladorId={vigilador.id} lista={ficha.restricciones} onCambio={t => refrescar(t)} />}
      {ficha && <Antecedentes vigiladorId={vigilador.id} lista={ficha.antecedentes} rol={rol} onCambio={t => refrescar(t)} />}
      {ficha && <NovedadesVinculadas lista={ficha.novedades} />}
    </div>
  )
}

function FormularioFuente({ fuente, vigiladorId, anterior, onCerrar, onGuardado, listaRestricciones, onRestriccion, categoria }: {
  fuente: 'administracion' | 'operaciones'; vigiladorId: string; anterior: any | null; onCerrar: () => void; onGuardado: () => void
  listaRestricciones: any[]; onRestriccion: (t: string) => void
  categoria?: null | ((pendienteRef: { current: null | (() => Promise<boolean>) }) => React.ReactNode)
}) {
  // Restricción completada pero sin «Agregar»: se guarda junto con la evaluación (no se pierde).
  const restriccionPendiente = useRef<null | (() => Promise<boolean>)>(null)
  const categoriaPendiente = useRef<null | (() => Promise<boolean>)>(null)
  const criterios = fuente === 'administracion' ? CRITERIOS_ADMINISTRACION : CRITERIOS_OPERACIONES
  const [valores, setValores] = useState<Record<string, number | null>>(() => ({ ...Object.fromEntries(criterios.map(c => [c.clave, null])), ...(anterior?.criterios || {}) }))
  const [obs, setObs] = useState<string>(anterior?.observaciones || '')
  const [capac, setCapac] = useState<string>(anterior?.necesidades_capacitacion || '')
  const [error, setError] = useState<string | null>(null)
  const [guardando, setGuardando] = useState(false)

  const guardar = async (estado: 'borrador' | 'completa', ratificar = false) => {
    setGuardando(true); setError(null)
    try {
      if (categoriaPendiente.current && !(await categoriaPendiente.current())) return
      if (restriccionPendiente.current && !(await restriccionPendiente.current())) return
      await guardarFuente({ fuente, vigiladorId, criterios: valores, observaciones: obs, necesidadesCapacitacion: fuente === 'operaciones' ? capac : undefined, estado, ratificaId: ratificar ? anterior?.id : null })
      onGuardado()
    } catch (e: any) { setError(e.message) } finally { setGuardando(false) }
  }

  return (
    <div style={{ ...caja, borderColor: C.azul }}>
      <div style={h3}>Evaluación de {etiquetaFuente(fuente)}</div>
      <div style={{ ...sub, marginBottom: 8 }}>
        Escala 1 a 10. «Sin evaluar» cuando no lo conocés: no cuenta como cero. {anterior ? `Precargada con la evaluación de ${anterior.periodo}: ratificala o cambiá sólo lo que cambió.` : ''}
      </div>
      {criterios.map(c => (
        <div key={c.clave} style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '6px 0', borderTop: `1px solid ${C.borde}`, flexWrap: 'wrap' }}>
          <div style={{ flex: '1 1 220px' }}>
            <div style={{ fontWeight: 700, fontSize: 13 }}>{c.etiqueta}</div>
            {c.ayuda && <div style={sub}>{c.ayuda}</div>}
          </div>
          <Escala valor={valores[c.clave] ?? null} onChange={v => setValores(x => ({ ...x, [c.clave]: v }))} />
        </div>
      ))}
      <textarea placeholder="Observaciones y evidencias (qué viste, cuándo)" value={obs} onChange={e => setObs(e.target.value)} rows={3} style={{ ...input, width: '100%', marginTop: 8 }} />
      {fuente === 'operaciones' && (
        <textarea placeholder="Necesidades de capacitación y seguimiento" value={capac} onChange={e => setCapac(e.target.value)} rows={2} style={{ ...input, width: '100%', marginTop: 8 }} />
      )}
      {categoria ? categoria(categoriaPendiente) : null}
      <Restricciones vigiladorId={vigiladorId} lista={listaRestricciones} onCambio={onRestriccion} enFormulario pendienteRef={restriccionPendiente} />
      {error && <div style={{ color: C.rojo, fontSize: 12.5, marginTop: 6 }}>{error}</div>}
      <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
        <button type="button" style={btnPrim} disabled={guardando} onClick={() => guardar('completa')}>Guardar evaluación</button>
        {anterior && <button type="button" style={btn} disabled={guardando} onClick={() => guardar('completa', true)}>Ratificar sin cambios</button>}
        <button type="button" style={btn} disabled={guardando} onClick={() => guardar('borrador')}>Guardar borrador</button>
        <button type="button" style={btn} onClick={onCerrar}>Cancelar</button>
      </div>
    </div>
  )
}

function Disponibilidad({ vigiladorId, actual, onGuardado }: { vigiladorId: string; actual: any | null; onGuardado: () => void }) {
  const campos: Array<[string, string]> = [['diurna', 'Diurna'], ['nocturna', 'Nocturna'], ['fines_de_semana', 'Fines de semana'], ['coberturas_urgentes', 'Coberturas urgentes'], ['cambio_objetivo', 'Cambiar de objetivo']]
  const [d, setD] = useState<Record<string, boolean | null>>(() => Object.fromEntries(campos.map(([k]) => [k, actual?.[k] ?? null])))
  const [obs, setObs] = useState<string>(actual?.observaciones || '')
  const [error, setError] = useState<string | null>(null)
  return (
    <div style={caja}>
      <div style={h3}>Disponibilidad declarada</div>
      <div style={{ ...sub, marginBottom: 6 }}>No penaliza la evaluación: sólo advierte al programar fuera de lo declarado.</div>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        {campos.map(([k, et]) => (
          <label key={k} style={{ fontSize: 12.5 }}>{et}{' '}
            <select style={input} value={d[k] === null ? '' : d[k] ? 'si' : 'no'} onChange={e => setD(x => ({ ...x, [k]: e.target.value === '' ? null : e.target.value === 'si' }))}>
              <option value="">Sin dato</option><option value="si">Sí</option><option value="no">No</option>
            </select>
          </label>
        ))}
      </div>
      <input placeholder="Observaciones (motivo, vigencia)" value={obs} onChange={e => setObs(e.target.value)} style={{ ...input, width: '100%', marginTop: 8 }} />
      {error && <div style={{ color: C.rojo, fontSize: 12.5 }}>{error}</div>}
      <button type="button" style={{ ...btn, marginTop: 8 }} onClick={async () => { try { await guardarDisponibilidad(vigiladorId, d, obs || null); onGuardado() } catch (e: any) { setError(e.message) } }}>Guardar disponibilidad</button>
    </div>
  )
}

function Restricciones({ vigiladorId, lista, onCambio, enFormulario = false, pendienteRef }: {
  vigiladorId: string; lista: any[]; onCambio: (t: string) => void; enFormulario?: boolean
  pendienteRef?: { current: null | (() => Promise<boolean>) }
}) {
  const [nueva, setNueva] = useState({ objetivoId: '', puestoId: '', categoria: '', franja: '', motivo: '', desde: '', hasta: '', expresa: false })
  const [error, setError] = useState<string | null>(null)
  const [objetivos, setObjetivos] = useState<Array<{ id: string; nombre: string; cliente: string | null }>>([])
  const [puestos, setPuestos] = useState<Array<{ id: string; nombre: string }>>([])
  useEffect(() => { void cargarObjetivosActivos().then(setObjetivos) }, [])
  const completada = Boolean(nueva.objetivoId || nueva.categoria || nueva.motivo.trim() || nueva.expresa)
  const agregar = async (): Promise<boolean> => {
    setError(null)
    if (nueva.motivo.trim().length < 5) { setError('Escribí el motivo de la restricción (por ejemplo: «el cliente pidió que no vuelva»).'); return false }
    if (!nueva.objetivoId && !nueva.categoria && !nueva.franja) { setError('Elegí un objetivo, un tipo de objetivo (A, B o C) o una franja.'); return false }
    try {
      await guardarRestriccion({ vigiladorId, objetivoId: nueva.objetivoId || null, puestoId: nueva.puestoId || null, franja: nueva.franja || null, motivo: nueva.motivo, desde: nueva.desde || null, hasta: nueva.hasta || null, expresa: nueva.expresa, categoriaObjetivo: (nueva.categoria || null) as 'A' | 'B' | 'C' | null })
      setNueva({ objetivoId: '', puestoId: '', categoria: '', franja: '', motivo: '', desde: '', hasta: '', expresa: false })
      onCambio('Restricción registrada.')
      return true
    } catch (e: any) { setError(e.message); return false }
  }
  if (pendienteRef) pendienteRef.current = completada ? agregar : null
  useEffect(() => {
    setPuestos([])
    if (nueva.objetivoId) void cargarPuestosObjetivo(nueva.objetivoId).then(setPuestos)
  }, [nueva.objetivoId])
  return (
    <div style={enFormulario ? { marginTop: 12, paddingTop: 10, borderTop: `1px solid ${C.borde}` } : caja}>
      <div style={h3}>{enFormulario ? '¿Hay algún objetivo, puesto o turno al que no debería ir?' : 'Restricciones de objetivos, puestos o turnos'}</div>
      <div style={{ ...sub, marginBottom: 6 }}>{enFormulario ? 'Si la completás, se guarda también al guardar la evaluación. ' : ''}Las restricciones NO impiden asignar: la EXPRESA es una alerta crítica (eleva al nivel máximo y genera controles); las demás advierten y elevan el riesgo.</div>
      {lista.length === 0 && <div style={sub}>Sin restricciones.</div>}
      {lista.map(r => (
        <div key={r.id} style={{ borderTop: `1px solid ${C.borde}`, padding: '6px 0', fontSize: 12.5, opacity: r.anulada_at ? 0.5 : 1 }}>
          {r.expresa ? <Chip color={C.rojo}>Expresa</Chip> : <Chip color={C.ambar}>Advierte</Chip>} {r.objetivos?.nombre || (r.categoria_objetivo ? `Objetivos ${r.categoria_objetivo}` : 'Cualquier objetivo')}{r.franja ? ` · ${r.franja}` : ''}
          {' · '}{r.motivo}{r.desde || r.hasta ? ` · ${r.desde || '…'} a ${r.hasta || '…'}` : ''}{r.anulada_at ? ` · anulada (${r.motivo_anulacion})` : ''}
          {!r.anulada_at && (
            <button type="button" style={{ ...btn, marginLeft: 8, padding: '2px 8px', fontSize: 11.5 }} onClick={async () => {
              const m = window.prompt('Motivo de la anulación')
              if (!m) return
              try { await anularRestriccion(r.id, m); onCambio('Restricción anulada.') } catch (e: any) { setError(e.message) }
            }}>Anular</button>
          )}
        </div>
      ))}
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
        <select style={input} value={nueva.categoria} disabled={!!nueva.objetivoId} title="Restringir un tipo de objetivo según su evaluación" onChange={e => setNueva({ ...nueva, categoria: e.target.value })}>
          <option value="">Cualquier tipo de objetivo</option>
          <option value="A">Objetivos A</option><option value="B">Objetivos B</option><option value="C">Objetivos C</option>
        </select>
        <select style={{ ...input, minWidth: 220 }} value={nueva.objetivoId} disabled={!!nueva.categoria} onChange={e => setNueva({ ...nueva, objetivoId: e.target.value, puestoId: '' })}>
          <option value="">{nueva.categoria ? 'Todos los de ese tipo' : 'O un objetivo puntual…'}</option>
          {objetivos.map(o => <option key={o.id} value={o.id}>{o.nombre}{o.cliente ? ` · ${o.cliente}` : ''}</option>)}
        </select>
        {puestos.length > 0 && (
          <select style={input} value={nueva.puestoId} onChange={e => setNueva({ ...nueva, puestoId: e.target.value })}>
            <option value="">Todos los puestos</option>
            {puestos.map(p => <option key={p.id} value={p.id}>{p.nombre}</option>)}
          </select>
        )}
        <select style={input} value={nueva.franja} onChange={e => setNueva({ ...nueva, franja: e.target.value })}>
          <option value="">Cualquier franja</option><option value="diurno">Diurno</option><option value="nocturno">Nocturno</option>
        </select>
        <input placeholder="Motivo de la restricción" value={nueva.motivo} onChange={e => setNueva({ ...nueva, motivo: e.target.value })} style={{ ...input, flex: '1 1 200px' }} />
        <label style={{ fontSize: 12.5 }}>Desde <input type="date" value={nueva.desde} onChange={e => setNueva({ ...nueva, desde: e.target.value })} style={input} /></label>
        <label style={{ fontSize: 12.5 }}>Hasta <input type="date" value={nueva.hasta} onChange={e => setNueva({ ...nueva, hasta: e.target.value })} style={input} /></label>
        <label style={{ fontSize: 12.5 }} title="Expresa: no debe ir (alerta crítica). Sin marcar: conviene evitarlo (alerta).">
          <input type="checkbox" checked={nueva.expresa} onChange={e => setNueva({ ...nueva, expresa: e.target.checked })} /> No debe ir (expresa)
        </label>
        <button type="button" style={btn} onClick={() => void agregar()}>Agregar restricción</button>
      </div>
      {error && <div style={{ color: C.rojo, fontSize: 12.5 }}>{error}</div>}
    </div>
  )
}

function Antecedentes({ vigiladorId, lista, rol, onCambio }: { vigiladorId: string; lista: any[]; rol: RolEvaluacion | null; onCambio: (t: string) => void }) {
  const [nuevo, setNuevo] = useState({ tipo: 'dormir', gravedad: 'grave', fecha: '', descripcion: '', supervisionId: '', vigenteHasta: '', revisarEl: '' })
  const [error, setError] = useState<string | null>(null)
  const ETQ_ESTADO: Record<string, string> = { a_verificar: 'A verificar', confirmado: 'Confirmado', descartado: 'Descartado' }
  return (
    <div style={caja}>
      <div style={h3}>Antecedentes</div>
      <div style={{ ...sub, marginBottom: 6 }}>Entran «a verificar». Sólo Administración, Operaciones o Gerencia los confirman, con evidencia y responsable. No generan sanciones: un grave confirmado y vigente limita la categoría y genera controles.</div>
      {lista.length === 0 && <div style={sub}>Sin antecedentes.</div>}
      {lista.map(a => (
        <div key={a.id} style={{ borderTop: `1px solid ${C.borde}`, padding: '6px 0', fontSize: 12.5 }}>
          <Chip color={a.gravedad === 'grave' ? C.rojo : C.ambar}>{a.gravedad}</Chip>{' '}
          <Chip color={a.estado === 'confirmado' ? C.rojo : a.estado === 'descartado' ? C.suave : C.azul}>{ETQ_ESTADO[a.estado]}</Chip>{' '}
          <b>{ETIQUETA_PROBLEMA[a.tipo as Problema] || a.tipo}</b> · {a.fecha_hecho}{a.vigente_hasta ? ` · vigente hasta ${a.vigente_hasta}` : ' · sin vencimiento'}
          {a.revisar_el ? ` · revisar el ${a.revisar_el}` : ''}
          <div>{a.descripcion}</div>
          <div style={sub}>Evidencia: {(a.evidencia || []).map((x: any) => `${x.tipo} ${String(x.id || x.path || '').slice(0, 8)}`).join(', ') || 'sin evidencia'}{a.motivo_revision ? ` · revisión: ${a.motivo_revision}` : ''}</div>
          {veTodo(rol) && a.estado !== 'descartado' && (
            <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
              {a.estado !== 'confirmado' && <button type="button" style={{ ...btn, padding: '2px 8px', fontSize: 11.5 }} onClick={async () => {
                const m = window.prompt('Motivo de la confirmación (qué registro original se revisó)')
                if (!m) return
                try { await revisarAntecedente(a.id, 'confirmado', m); onCambio('Antecedente confirmado.') } catch (e: any) { setError(e.message) }
              }}>Confirmar</button>}
              <button type="button" style={{ ...btn, padding: '2px 8px', fontSize: 11.5 }} onClick={async () => {
                const m = window.prompt('Motivo del descarte')
                if (!m) return
                try { await revisarAntecedente(a.id, 'descartado', m); onCambio('Antecedente descartado.') } catch (e: any) { setError(e.message) }
              }}>Descartar</button>
            </div>
          )}
        </div>
      ))}
      {rol && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
          <select style={input} value={nuevo.tipo} onChange={e => setNuevo({ ...nuevo, tipo: e.target.value })}>
            {Object.entries(ETIQUETA_PROBLEMA).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <select style={input} value={nuevo.gravedad} onChange={e => setNuevo({ ...nuevo, gravedad: e.target.value })}>
            <option value="grave">Grave</option><option value="leve">Leve</option>
          </select>
          <input type="date" value={nuevo.fecha} onChange={e => setNuevo({ ...nuevo, fecha: e.target.value })} style={input} title="Fecha del hecho" />
          <input placeholder="ID de la supervisión (evidencia)" value={nuevo.supervisionId} onChange={e => setNuevo({ ...nuevo, supervisionId: e.target.value.trim() })} style={{ ...input, width: 230 }} />
          <input type="date" value={nuevo.vigenteHasta} onChange={e => setNuevo({ ...nuevo, vigenteHasta: e.target.value })} style={input} title="Vigente hasta" />
          <input placeholder="Descripción del hecho" value={nuevo.descripcion} onChange={e => setNuevo({ ...nuevo, descripcion: e.target.value })} style={{ ...input, flex: '1 1 240px' }} />
          <button type="button" style={btn} onClick={async () => {
            setError(null)
            try {
              await registrarAntecedente({
                vigiladorId, tipo: nuevo.tipo, gravedad: nuevo.gravedad as 'leve' | 'grave', fecha: nuevo.fecha, objetivoId: null, descripcion: nuevo.descripcion,
                evidencia: nuevo.supervisionId ? [{ tipo: 'supervision', id: nuevo.supervisionId }] : [], vigenteHasta: nuevo.vigenteHasta || null, revisarEl: null,
              })
              onCambio('Antecedente registrado (a verificar).')
            } catch (e: any) { setError(e.message) }
          }}>Registrar</button>
        </div>
      )}
      {error && <div style={{ color: C.rojo, fontSize: 12.5 }}>{error}</div>}
    </div>
  )
}

function NovedadesVinculadas({ lista }: { lista: any[] }) {
  return (
    <div style={caja}>
      <div style={h3}>Novedades de supervisión vinculadas</div>
      <div style={{ ...sub, marginBottom: 6 }}>Asociar por presencia NO es una falta confirmada. Se conserva el texto original y el acceso al registro.</div>
      {lista.length === 0 && <div style={sub}>Sin novedades vinculadas (o la vinculación todavía no se corrió).</div>}
      {lista.map(n => (
        <div key={n.id} style={{ borderTop: `1px solid ${C.borde}`, padding: '6px 0', fontSize: 12.5 }}>
          <Chip color={n.falta_confirmada ? C.rojo : n.tipo.startsWith('identificado') ? C.ambar : C.suave}>{n.falta_confirmada ? 'Falta confirmada' : ETIQUETA_ATRIBUCION[n.tipo as keyof typeof ETIQUETA_ATRIBUCION]}</Chip>
          {n.sugiere_antecedente && <> <Chip color={C.rojo}>Revisar: {n.sugiere_antecedente}</Chip></>}
          {' '}{n.supervisiones?.objetivos?.nombre} · {n.supervisiones?.created_at ? new Date(n.supervisiones.created_at).toLocaleString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires' }) : ''}
          <div>“{n.supervisiones?.observaciones}”</div>
          <a href={`/dashboard?page=supervisiones&id=${n.supervision_id}`} style={{ color: C.azul, fontSize: 12 }}>Ver registro original →</a>
        </div>
      ))}
    </div>
  )
}

const COLOR_EFECTO: Record<string, string> = { cumple: C.verde, incumple: C.rojo, neutral: C.ambar, no_cuenta: C.suave }
const ETIQUETA_EFECTO: Record<string, string> = { cumple: 'En regla', incumple: 'Cuenta en contra', neutral: 'No cuenta en contra', no_cuenta: 'No corresponde' }
const ETIQUETA_RESPONSABLE: Record<string, string> = { vigilador: 'Vigilador', administracion: 'Administración', organismo: 'Organismo externo' }

/**
 * Cumplimiento documental (8ª dimensión). Se lee de Documentación y
 * Habilitaciones: nadie lo carga acá. Muestra el ESTADO de cada documento y
 * QUIÉN tiene que moverse; sólo «cuenta en contra» lo que es del vigilador y
 * pasó su plazo.
 */
function Documental({ r }: { r: ResultadoDocumental | null }) {
  return (
    <div style={caja}>
      <h3 style={h3}>Cumplimiento documental</h3>
      {!r ? <div style={sub}>Sin documentación registrada en el legajo.</div> : (
        <>
          <div style={{ ...sub, marginBottom: 8 }}>
            Nota {r.nota === null ? 'sin evaluar (nada atribuible todavía)' : `${numero(r.nota, 1)} / 10`} · en regla {r.cumple} · en contra {r.incumple} · no cuentan {r.neutrales}
            {' · '}credencial {r.credencialVigente ? `vigente hasta ${r.credencialVence}` : <b style={{ color: C.rojo }}>sin credencial vigente registrada</b>}
          </div>
          {r.alertas.length > 0 && <div style={{ fontSize: 12.5, color: C.ambar, marginBottom: 8 }}>{r.alertas.join(' · ')}</div>}
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
            <tbody>
              {r.items.map(i => (
                <tr key={i.tipo} style={{ borderTop: `1px solid ${C.borde}` }}>
                  <td style={{ padding: '5px 4px' }}>{i.nombre}</td>
                  <td style={{ padding: '5px 4px' }}><Chip color={COLOR_EFECTO[i.efecto]}>{ETIQUETA_EFECTO[i.efecto]}</Chip></td>
                  <td style={{ padding: '5px 4px', color: C.suave }}>{i.responsable ? ETIQUETA_RESPONSABLE[i.responsable] : '—'}</td>
                  <td style={{ padding: '5px 4px', color: C.suave }}>{i.motivo}{i.dias !== null ? ` (${i.dias} d)` : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div style={{ ...sub, marginTop: 6 }}>Lo que espera a Administración o a un organismo no le resta al vigilador. El detalle y las acciones están en Documentación del legajo.</div>
        </>
      )}
    </div>
  )
}

function CategoriaAsignadaBloque({ vigiladorId, lista, integral, editable, onCambio, enFormulario = false, pendienteRef }: {
  vigiladorId: string; lista: any[]; integral: ResultadoIntegral | null; editable: boolean; onCambio: (t: string) => void; enFormulario?: boolean
  pendienteRef?: { current: null | (() => Promise<boolean>) }
}) {
  const vigente = lista.find(x => !x.anulada_at) || null
  const [cat, setCat] = useState<'' | 'A' | 'B' | 'C'>('')
  const [motivo, setMotivo] = useState('')
  const [hasta, setHasta] = useState('')
  const [error, setError] = useState<string | null>(null)
  const asignar = async (): Promise<boolean> => {
    setError(null)
    if (!cat) { setError('Elegí la categoría.'); return false }
    if (motivo.trim().length < 10) { setError('Explicá el motivo de la categoría (mínimo 10 caracteres).'); return false }
    try { await asignarCategoria(vigiladorId, cat, motivo.trim(), hasta || null); setCat(''); setMotivo(''); setHasta(''); onCambio('Categoría asignada.'); return true } catch (e: any) { setError(e.message); return false }
  }
  if (pendienteRef) pendienteRef.current = cat || motivo.trim() ? asignar : null
  return (
    <div style={enFormulario ? { marginTop: 12, paddingTop: 10, borderTop: `1px solid ${C.borde}` } : caja}>
      <div style={h3}>Categoría asignada por Administración</div>
      <div style={{ ...sub, marginBottom: 6 }}>
        Aunque las evaluaciones den otra cosa, Administración puede fijar la categoría (por ejemplo, C aunque la calculada sea B). Prevalece la peor: sirve para limitar, nunca para subir.
      </div>
      <div style={{ fontSize: 13, marginBottom: 6 }}>
        Calculada: <ChipCategoria c={integral?.categoriaCalculada ?? 'sin_evaluar'} /> · vigente: <ChipCategoria c={integral?.categoria ?? 'sin_evaluar'} />
        {vigente && <> · asignada <b>{vigente.categoria}</b>{vigente.hasta ? ` hasta ${vigente.hasta}` : ''} — «{vigente.motivo}»</>}
      </div>
      {vigente && editable && (
        <button type="button" style={{ ...btn, padding: '2px 8px', fontSize: 11.5, marginBottom: 6 }} onClick={async () => {
          const m = window.prompt('Motivo para quitar la categoría asignada')
          if (!m) return
          try { await anularCategoria(vigente.id, m); onCambio('Categoría asignada quitada.') } catch (e: any) { setError(e.message) }
        }}>Quitar asignación</button>
      )}
      {editable && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          <select style={input} value={cat} onChange={e => setCat(e.target.value as '' | 'A' | 'B' | 'C')}>
            <option value="">Asignar categoría…</option><option value="A">A</option><option value="B">B</option><option value="C">C</option>
          </select>
          <input placeholder="Por qué se asigna esta categoría (obligatorio)" value={motivo} onChange={e => setMotivo(e.target.value)} style={{ ...input, flex: '1 1 240px' }} />
          <label style={{ fontSize: 12.5 }}>Hasta (opcional) <input type="date" value={hasta} onChange={e => setHasta(e.target.value)} style={input} /></label>
          <button type="button" style={btn} onClick={() => void asignar()}>Asignar categoría</button>
        </div>
      )}
      {lista.filter(x => x.anulada_at).length > 0 && (
        <div style={{ ...sub, marginTop: 6 }}>Historial: {lista.filter(x => x.anulada_at).map(x => `${x.categoria} (${String(x.asignado_at).slice(0, 10)}, ${x.motivo})`).join(' · ')}</div>
      )}
      {error && <div style={{ color: C.rojo, fontSize: 12.5 }}>{error}</div>}
    </div>
  )
}

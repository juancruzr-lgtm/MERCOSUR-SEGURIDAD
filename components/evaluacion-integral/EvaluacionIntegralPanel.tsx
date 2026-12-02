'use client'

/**
 * Evaluación integral, compatibilidad y prevención de incumplimientos.
 * Vive en Guardias / Empleados (conmutador «Evaluación integral»).
 *
 * Pestañas:
 *   Resumen         indicadores de Gerencia (clicables), faltantes, asignaciones
 *                   con alerta, carga por supervisor, cumplimiento documental.
 *   Vigiladores     ABC con cobertura y fuentes → ficha integral.
 *   Objetivos       ABC de objetivos y formulario de evaluación (por puesto/franja).
 *   Compatibilidad  ranking vigilador × objetivo, radar comparativo y matriz.
 *   Configuración   versión vigente; Gerencia guarda versiones nuevas y activa
 *                   las reglas (con motivo). Vinculación de novedades.
 *
 * Todo se calcula en el servidor con datos reales (/api/evaluacion-integral/
 * simulacion). Nada de esto lo ve el vigilador.
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  COMPETENCIAS, CONFIG_INICIAL, FACTORES_OBJETIVO, normalizarConfig, validarConfig,
  type Categoria, type Competencia, type ConfigEvaluacionIntegral, type FactorObjetivo,
} from '@/lib/evaluacion-integral/config'
import { compararCompetencias } from '@/lib/evaluacion-integral/compatibilidad'
import { necesidadesSugeridas } from '@/lib/evaluacion-integral/objetivos'
import { avisosDeEtapas, etapaEvaluacionIntegral, puedeConfigurar, simulacionVisible, type RolEvaluacion } from '@/lib/evaluacion-integral/acceso'
import { atribuirNovedades, cargarConfigVigente, cargarEvalObjetivos, guardarConfig, guardarObjetivo, mensajeError, simulacion as cargarSimulacion } from '@/lib/evaluacion-integral/cliente'
import type { ResultadoSimulacion } from '@/lib/evaluacion-integral/simulacion'
import { supabase } from '@/lib/supabase'
import FichaVigilador from './FichaVigilador'
import { C, Chip, ChipCategoria, ChipRiesgo, Escala, Indicador, Leyenda, Matriz, Radar, btn, btnPrim, caja, h3, input, numero, sub } from './comun'

export type Pestana = 'resumen' | 'vigiladores' | 'objetivos' | 'compatibilidad' | 'configuracion'
type Sim = ResultadoSimulacion & { desde: string; dias: number }

type FiltroVig = Categoria | 'todas' | 'diferencias' | 'documental' | 'pendientes_administracion' | 'pendientes_operaciones'

export default function EvaluacionIntegralPanel({ rol, usuarioId, pestanaInicial, filtroInicial }: {
  rol: RolEvaluacion | null
  usuarioId: string | null
  pestanaInicial?: Pestana
  filtroInicial?: string
}) {
  const [pestana, setPestana] = useState<Pestana>(pestanaInicial ?? 'resumen')
  const [sim, setSim] = useState<Sim | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [cargando, setCargando] = useState(true)
  const [filtroCat, setFiltroCat] = useState<FiltroVig>((filtroInicial as FiltroVig) ?? 'todas')
  useEffect(() => { if (pestanaInicial) { setFichaId(null); setPestana(pestanaInicial); setFiltroCat((filtroInicial as FiltroVig) ?? 'todas') } }, [pestanaInicial, filtroInicial])
  const [fichaId, setFichaId] = useState<string | null>(null)

  const cargar = useCallback(async () => {
    setCargando(true)
    try { setSim(await cargarSimulacion(14)); setError(null) } catch (e) { setError(mensajeError(e)) }
    setCargando(false)
  }, [])
  useEffect(() => { void cargar() }, [cargar])

  const ir = (p: Pestana, f: typeof filtroCat = 'todas') => { setFichaId(null); setFiltroCat(f); setPestana(p) }

  const pestanas: Array<[Pestana, string]> = [['resumen', 'Resumen'], ['vigiladores', 'Vigiladores'], ['objetivos', 'Objetivos'],
    ...(simulacionVisible() ? [['compatibilidad', 'Compatibilidad'] as [Pestana, string]] : []), ['configuracion', 'Configuración']]

  const fila = fichaId && sim ? sim.filas.find(f => f.id === fichaId) : null

  return (
    <div style={{ color: C.texto }}>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
        {pestanas.map(([id, t]) => (
          <button key={id} type="button" onClick={() => ir(id)} style={{ ...btn, borderColor: pestana === id ? C.azul : C.borde, color: pestana === id ? C.azul : C.texto }}>{t}</button>
        ))}
        <button type="button" style={{ ...btn, marginLeft: 'auto' }} onClick={() => void cargar()}>{cargando ? 'Calculando…' : 'Recalcular'}</button>
      </div>
      {error && <div style={{ ...caja, color: C.rojo }}>{error}</div>}
      {sim?.migracionPendiente && <div style={{ ...caja, borderColor: C.ambar, color: C.ambar }}>Modo simulación sobre datos existentes: la migración de la evaluación integral todavía no está aplicada. Se calcula con la evaluación mensual de supervisores, Mi Desempeño y Documentación.</div>}

      {fila && (
        <FichaVigilador vigilador={{ id: fila.id, nombre: fila.nombre }} integral={fila.integral} documental={fila.documental} rol={rol} usuarioId={usuarioId}
          onVolver={() => setFichaId(null)} onCambio={() => void cargar()} />
      )}

      {!fila && sim && pestana === 'resumen' && <Resumen sim={sim} ir={ir} />}
      {!fila && sim && pestana === 'vigiladores' && <Vigiladores sim={sim} filtro={filtroCat} setFiltro={setFiltroCat} abrir={setFichaId} />}
      {!fila && sim && pestana === 'objetivos' && <Objetivos sim={sim} rol={rol} onGuardado={() => void cargar()} />}
      {!fila && sim && pestana === 'compatibilidad' && <Compatibilidad sim={sim} />}
      {!fila && pestana === 'configuracion' && <Configuracion rol={rol} onGuardado={() => void cargar()} />}
    </div>
  )
}

// ── Resumen (informes de Gerencia §21) ──────────────────────────────────────

function Resumen({ sim, ir }: { sim: Sim; ir: (p: Pestana, f?: any) => void }) {
  const v = sim.vigiladores
  const a = sim.asignaciones
  const d = sim.documental
  const conAlerta = a.porNivel.reforzado + a.porNivel.excepcional + a.porNivel.critico
  return (
    <>
      <div style={{ ...sub, marginBottom: 8 }}>Datos reales al {sim.desde} · próximos {sim.dias} días · configuración v{sim.configVersion}</div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
        <Indicador titulo="Vigiladores A" valor={v.distribucion.A} color={C.verde} onClick={() => ir('vigiladores', 'A')} />
        <Indicador titulo="Vigiladores B" valor={v.distribucion.B} color={C.ambar} onClick={() => ir('vigiladores', 'B')} />
        <Indicador titulo="Vigiladores C" valor={v.distribucion.C} color={C.rojo} onClick={() => ir('vigiladores', 'C')} />
        <Indicador titulo="Sin evaluar" valor={v.distribucion.sin_evaluar} onClick={() => ir('vigiladores', 'sin_evaluar')} />
        <Indicador titulo="Provisionales" valor={v.provisionales} detalle={`cobertura promedio ${Math.round(v.coberturaPromedio * 100)} %`} onClick={() => ir('vigiladores')} />
        <Indicador titulo="Diferencias entre fuentes" valor={v.conDiferencias} onClick={() => ir('vigiladores', 'diferencias')} />
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
        <Indicador titulo="Objetivos evaluados" valor={`${sim.objetivos.total - sim.objetivos.distribucion.sin_evaluar} / ${sim.objetivos.total}`} detalle={`A ${sim.objetivos.distribucion.A} · B ${sim.objetivos.distribucion.B} · C ${sim.objetivos.distribucion.C}`} onClick={() => ir('objetivos')} />
        <Indicador titulo="Asignaciones con alerta" valor={conAlerta} detalle={`de ${a.analizadas} turnos · ${a.requierenExcepcion} requieren excepción`} color={conAlerta ? C.ambar : C.texto} />
        <Indicador titulo="Bloqueadas por requisito" valor={a.bloqueadas} color={a.bloqueadas ? C.rojo : C.texto} detalle="restricción expresa o habilitación" />
        <Indicador titulo="Controles estimados" valor={sim.controles.estimados} detalle={Object.entries(sim.controles.porTipo).map(([k, n]) => `${k.replace(/_/g, ' ')} ${n}`).join(' · ') || 'ninguno'} />
      </div>

      <div style={caja}>
        <h3 style={h3}>Cumplimiento documental</h3>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Indicador titulo="Legajos completos" valor={`${d.completos} / ${d.personas}`} onClick={() => ir('vigiladores', 'documental')} />
          <Indicador titulo="Sin credencial vigente" valor={d.sinCredencialVigente} color={d.sinCredencialVigente ? C.rojo : C.texto} detalle="registrada en Habilitaciones" />
          <Indicador titulo="Con vencidos" valor={d.conVencidos} color={d.conVencidos ? C.ambar : C.texto} detalle={`${d.conPorVencer} por vencer`} />
          <Indicador titulo="Incumplimientos propios" valor={d.incumplimientosPersonales} detalle="cuentan en la nota del vigilador" />
        </div>
        <div style={{ ...sub, margin: '10px 0 6px', fontWeight: 700 }}>Gestión administrativa</div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Indicador titulo="Esperando revisión" valor={d.esperandoRevision} />
          <Indicador titulo="Demoras de Administración" valor={d.demorasAdministracion} detalle={d.diasPromedioAdministracion === null ? undefined : `promedio ${numero(d.diasPromedioAdministracion, 0)} días`} color={d.demorasAdministracion ? C.ambar : C.texto} />
          <Indicador titulo="Faltantes no solicitados" valor={d.faltantesNoSolicitados} detalle="no cuentan contra nadie hasta pedirlos" />
          <Indicador titulo="Solicitados sin respuesta" valor={d.solicitadosSinRespuesta} />
          <Indicador titulo="Esperando organismo" valor={d.esperandoOrganismo} />
        </div>
      </div>

      {sim.faltantes.length > 0 && (
        <div style={caja}>
          <h3 style={h3}>Qué falta para que el resultado sea definitivo</h3>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13 }}>{sim.faltantes.map(f => <li key={f}>{f}</li>)}</ul>
        </div>
      )}

      {a.top.length > 0 && (
        <div style={caja}>
          <h3 style={h3}>Asignaciones próximas con alerta</h3>
          {a.top.map(x => (
            <div key={x.turno_id} style={{ borderTop: `1px solid ${C.borde}`, padding: '6px 0', fontSize: 12.5 }}>
              {x.fecha} · <b>{x.vigilador}</b> <ChipCategoria c={x.categoriaVigilador} /> en {x.objetivo} <ChipCategoria c={x.categoriaObjetivo} /> → {x.riesgo.bloqueada ? <Chip color={C.rojo}>Bloqueada</Chip> : <ChipRiesgo n={x.riesgo.nivel} />}
              <div style={{ color: C.suave }}>{x.riesgo.motivosBloqueo.concat(x.riesgo.motivos).join(' ')}</div>
            </div>
          ))}
        </div>
      )}

      {sim.controles.porSupervisor.length > 0 && (
        <div style={caja}>
          <h3 style={h3}>Carga estimada por supervisor</h3>
          {sim.controles.porSupervisor.map(s => <div key={s.nombre} style={{ fontSize: 13 }}>{s.nombre}: {s.controles} controles · ~{s.minutos} min</div>)}
        </div>
      )}
    </>
  )
}

// ── Vigiladores ─────────────────────────────────────────────────────────────

const ETIQUETA_FILTRO: Record<string, string> = {
  todas: 'Todas', sin_evaluar: 'Sin evaluar', diferencias: 'Con diferencias', documental: 'Alertas documentales',
  pendientes_administracion: 'Pendientes de Administración', pendientes_operaciones: 'Pendientes de Operaciones',
}

function Vigiladores({ sim, filtro, setFiltro, abrir }: { sim: Sim; filtro: string; setFiltro: (f: any) => void; abrir: (id: string) => void }) {
  const [q, setQ] = useState('')
  const filas = sim.filas.filter(f => {
    if (q && !f.nombre.toLowerCase().includes(q.toLowerCase())) return false
    if (filtro === 'todas') return true
    if (filtro === 'diferencias') return f.integral.diferencias.length > 0
    if (filtro === 'documental') return !!f.documental && (f.documental.incumple > 0 || !f.documental.credencialVigente || f.documental.alertas.length > 0)
    if (filtro === 'pendientes_administracion') return !f.fuentes.includes('administracion')
    if (filtro === 'pendientes_operaciones') return !f.fuentes.includes('operaciones')
    return f.integral.categoria === filtro
  })
  return (
    <div style={caja}>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar" style={{ ...input, minWidth: 180 }} />
        {['todas', 'A', 'B', 'C', 'sin_evaluar', 'diferencias', 'documental', 'pendientes_administracion', 'pendientes_operaciones'].map(k => (
          <button key={k} type="button" onClick={() => setFiltro(k)} style={{ ...btn, borderColor: filtro === k ? C.azul : C.borde }}>{ETIQUETA_FILTRO[k] ?? k}</button>
        ))}
      </div>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
        <thead><tr>{['Vigilador', 'Categoría', 'Puntaje', 'Cobertura', 'Fuentes', 'Documental', 'Ajustes'].map(h => <th key={h} style={{ textAlign: 'left', padding: '6px 4px', color: C.suave }}>{h}</th>)}</tr></thead>
        <tbody>
          {filas.map(f => (
            <tr key={f.id} onClick={() => abrir(f.id)} style={{ borderTop: `1px solid ${C.borde}`, cursor: 'pointer' }}>
              <td style={{ padding: '6px 4px', fontWeight: 700 }}>{f.nombre}</td>
              <td style={{ padding: '6px 4px' }}><ChipCategoria c={f.integral.categoria} provisional={f.integral.provisional} /></td>
              <td style={{ padding: '6px 4px' }}>{numero(f.integral.puntaje)}</td>
              <td style={{ padding: '6px 4px' }}>{Math.round(f.integral.cobertura * 100)} %</td>
              <td style={{ padding: '6px 4px', color: C.suave }}>{f.fuentes.join(', ') || '—'}</td>
              <td style={{ padding: '6px 4px' }}>
                {f.documental ? <>{numero(f.documental.nota)}{!f.documental.credencialVigente && <Chip color={C.rojo}>sin credencial</Chip>}</> : '—'}
              </td>
              <td style={{ padding: '6px 4px', color: C.ambar }}>{f.integral.motivosAjuste.join(' ')}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {filas.length === 0 && <div style={sub}>Sin resultados.</div>}
    </div>
  )
}

// ── Objetivos ───────────────────────────────────────────────────────────────

const FRANJAS = [['', 'Todo el objetivo'], ['diurno', 'Diurno'], ['nocturno', 'Nocturno']] as const

function Objetivos({ sim, rol, onGuardado }: { sim: Sim; rol: RolEvaluacion | null; onGuardado: () => void }) {
  const [sel, setSel] = useState<string | null>(null)
  const o = sim.objetivos.detalle.find(x => x.id === sel) || null
  return (
    <>
      {!o && (
        <div style={caja}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
            <thead><tr>{['Objetivo', 'Categoría', 'Puntaje', 'Cobertura', 'Habilitaciones', ''].map(h => <th key={h} style={{ textAlign: 'left', padding: '6px 4px', color: C.suave }}>{h}</th>)}</tr></thead>
            <tbody>
              {sim.objetivos.detalle.map(x => (
                <tr key={x.id} style={{ borderTop: `1px solid ${C.borde}` }}>
                  <td style={{ padding: '6px 4px', fontWeight: 700 }}>{x.nombre}</td>
                  <td style={{ padding: '6px 4px' }}><ChipCategoria c={x.categoria} provisional={x.provisional} /></td>
                  <td style={{ padding: '6px 4px' }}>{numero(x.puntaje)}</td>
                  <td style={{ padding: '6px 4px' }}>{Math.round(x.cobertura * 100)} %</td>
                  <td style={{ padding: '6px 4px', color: C.suave }}>{x.habilitaciones.join(', ') || '—'}</td>
                  <td style={{ padding: '6px 4px' }}><button type="button" style={btn} onClick={() => setSel(x.id)}>Evaluar</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {o && <FormularioObjetivo objetivo={o} rol={rol} onVolver={() => setSel(null)} onGuardado={() => { setSel(null); onGuardado() }} />}
    </>
  )
}

function FormularioObjetivo({ objetivo, rol, onVolver, onGuardado }: { objetivo: Sim['objetivos']['detalle'][number]; rol: RolEvaluacion | null; onVolver: () => void; onGuardado: () => void }) {
  const [puestos, setPuestos] = useState<Array<{ id: string; nombre: string }>>([])
  const [puestoId, setPuestoId] = useState('')
  const [franja, setFranja] = useState('')
  const [factores, setFactores] = useState<Record<string, number | null>>(() => Object.fromEntries(FACTORES_OBJETIVO.map(f => [f.clave, null])))
  const [nec, setNec] = useState<Record<string, number | null>>(() => Object.fromEntries(COMPETENCIAS.map(c => [c.clave, null])))
  const [critico, setCritico] = useState(false)
  const [credencial, setCredencial] = useState(objetivo.habilitaciones.includes('credencial_vigente'))
  const [dotacion, setDotacion] = useState('')
  const [acomp, setAcomp] = useState<'' | 'si' | 'no'>('')
  const [obs, setObs] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [previas, setPrevias] = useState<any[]>([])

  useEffect(() => {
    void supabase.from('puestos').select('id, nombre').eq('objetivo_id', objetivo.id).then(r => setPuestos((r.data as any[]) || []))
    void cargarEvalObjetivos(objetivo.id).then(r => setPrevias(r.filas))
  }, [objetivo.id])

  const guardar = async () => {
    setError(null)
    if (!Object.values(factores).some(v => v !== null)) { setError('Evaluá al menos un factor.'); return }
    try {
      await guardarObjetivo({
        objetivoId: objetivo.id, puestoId: puestoId || null, franja: franja || null, factores, necesidades: nec, detalle: {},
        riesgoCritico: critico, habilitaciones: credencial ? ['credencial_vigente'] : [], dotacion: dotacion ? Number(dotacion) : null,
        acompanamiento: acomp === '' ? null : acomp === 'si', observaciones: obs.trim() || null,
      })
      onGuardado()
    } catch (e) { setError(mensajeError(e)) }
  }

  const puedeCritico = rol === 'gerencia' || rol === 'operaciones'
  const competenciasNecesidad = COMPETENCIAS.filter(c => c.clave !== 'cumplimiento_documental')

  return (
    <div style={caja}>
      <button type="button" style={{ ...btn, marginBottom: 10 }} onClick={onVolver}>← Volver</button>
      <h3 style={h3}>{objetivo.nombre} <ChipCategoria c={objetivo.categoria} provisional={objetivo.provisional} /></h3>
      <div style={{ ...sub, marginBottom: 10 }}>Cada fuente guarda su propia evaluación (no pisa la de otro). Lo más específico (puesto y franja) gana sobre lo general, factor por factor.{previas.length ? ` Evaluaciones existentes: ${previas.length}.` : ''}</div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
        <select value={puestoId} onChange={e => setPuestoId(e.target.value)} style={input}>
          <option value="">Todos los puestos</option>
          {puestos.map(p => <option key={p.id} value={p.id}>{p.nombre}</option>)}
        </select>
        <select value={franja} onChange={e => setFranja(e.target.value)} style={input}>{FRANJAS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>
      </div>
      <b style={{ fontSize: 13 }}>Factores (1 a 10)</b>
      {FACTORES_OBJETIVO.map(f => (
        <div key={f.clave} style={{ margin: '6px 0' }}>
          <div style={{ fontSize: 12.5 }} title={f.ayuda}>{f.etiqueta} <span style={{ color: C.suave }}>· {f.ayuda}</span></div>
          <Escala valor={factores[f.clave] ?? null} onChange={v => setFactores(x => ({ ...x, [f.clave]: v }))} />
        </div>
      ))}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 12 }}>
        <b style={{ fontSize: 13 }}>Nivel requerido por competencia</b>
        <button type="button" style={btn} onClick={() => setNec(n => ({ ...n, ...Object.fromEntries(Object.entries(necesidadesSugeridas(factores as Partial<Record<FactorObjetivo, number | null>>)).filter(([k]) => k !== 'cumplimiento_documental')) }))}>Sugerir desde los factores</button>
      </div>
      {competenciasNecesidad.map(c => (
        <div key={c.clave} style={{ margin: '6px 0' }}>
          <div style={{ fontSize: 12.5 }}>{c.etiqueta}</div>
          <Escala valor={nec[c.clave] ?? null} onChange={v => setNec(x => ({ ...x, [c.clave]: v }))} />
        </div>
      ))}
      <div style={{ display: 'grid', gap: 8, marginTop: 12, fontSize: 13 }}>
        <label><input type="checkbox" checked={credencial} onChange={e => setCredencial(e.target.checked)} /> Exige credencial de vigilador vigente registrada (requisito legal: bloquea sin excepción posible)</label>
        <label style={{ opacity: puedeCritico ? 1 : 0.5 }}><input type="checkbox" disabled={!puedeCritico} checked={critico} onChange={e => setCritico(e.target.checked)} /> Riesgo crítico confirmado (eleva el objetivo a A; sólo Operaciones o Gerencia)</label>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <input value={dotacion} onChange={e => setDotacion(e.target.value.replace(/\D/g, ''))} placeholder="Dotación simultánea" style={{ ...input, width: 160 }} />
          <select value={acomp} onChange={e => setAcomp(e.target.value as any)} style={input}>
            <option value="">¿Acompañamiento posible?</option><option value="si">Sí</option><option value="no">No</option>
          </select>
        </div>
        <textarea value={obs} onChange={e => setObs(e.target.value)} rows={2} placeholder="Observaciones" style={{ ...input, resize: 'vertical' }} />
      </div>
      {error && <div style={{ color: C.rojo, fontSize: 13, marginTop: 8 }}>{error}</div>}
      <button type="button" style={{ ...btnPrim, marginTop: 10 }} onClick={() => void guardar()}>Guardar evaluación del objetivo</button>
    </div>
  )
}

// ── Compatibilidad (§13) ────────────────────────────────────────────────────

function Compatibilidad({ sim }: { sim: Sim }) {
  const [objId, setObjId] = useState(sim.objetivos.detalle.find(o => o.categoria !== 'sin_evaluar')?.id || sim.objetivos.detalle[0]?.id || '')
  const [vigId, setVigId] = useState<string | null>(null)
  const o = sim.objetivos.detalle.find(x => x.id === objId) || null
  const ranking = useMemo(() => {
    if (!o) return []
    return sim.filas
      .map(f => ({ f, c: compararCompetencias(f.integral.perfil, o.necesidades as Record<Competencia, number | null>, CONFIG_INICIAL) }))
      .sort((a, b) => (b.c.porcentaje ?? -1) - (a.c.porcentaje ?? -1) || (b.f.integral.puntaje ?? -1) - (a.f.integral.puntaje ?? -1))
  }, [sim, o])
  const elegido = ranking.find(r => r.f.id === vigId) || ranking[0] || null
  const requiere = o && Object.values(o.necesidades).some(v => v !== null)

  return (
    <>
      <div style={caja}>
        <select value={objId} onChange={e => { setObjId(e.target.value); setVigId(null) }} style={{ ...input, minWidth: 260 }}>
          {sim.objetivos.detalle.map(x => <option key={x.id} value={x.id}>{x.nombre} · {x.categoria === 'sin_evaluar' ? 'sin evaluar' : x.categoria}</option>)}
        </select>
        {!requiere && <div style={{ ...sub, marginTop: 8 }}>Este objetivo no tiene niveles requeridos cargados: la compatibilidad no se puede medir todavía (no se inventa).</div>}
      </div>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-start' }}>
        <div style={{ ...caja, flex: '1 1 340px' }}>
          <h3 style={h3}>Ranking de compatibilidad</h3>
          {ranking.slice(0, 40).map(r => (
            <div key={r.f.id} onClick={() => setVigId(r.f.id)} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, padding: '5px 0', borderTop: `1px solid ${C.borde}`, cursor: 'pointer', fontSize: 12.5, color: elegido?.f.id === r.f.id ? C.azul : C.texto }}>
              <span>{r.f.nombre} <ChipCategoria c={r.f.integral.categoria} provisional={r.f.integral.provisional} /></span>
              <span>{r.c.porcentaje === null ? '—' : `${numero(r.c.porcentaje, 0)} %`}{r.c.definitivo ? '' : ' *'}</span>
            </div>
          ))}
          <div style={{ ...sub, marginTop: 6 }}>* no definitiva: faltan competencias evaluadas.</div>
        </div>
        <div style={{ ...caja, flex: '0 0 auto' }}>
          <h3 style={h3}>Radar comparativo</h3>
          {elegido && o && (
            <>
              <Radar series={[{ nombre: elegido.f.nombre, color: C.azul, valores: elegido.f.integral.perfil }, { nombre: 'Requerido', color: C.ambar, valores: o.necesidades as any, punteada: true }]} tam={300} />
              <Leyenda items={[{ nombre: elegido.f.nombre, color: C.azul }, { nombre: `Requerido por ${o.nombre}`, color: C.ambar, punteada: true }]} />
              <div style={{ fontSize: 12.5, marginTop: 6 }}>
                {elegido.c.insuficientes.length > 0 && <div style={{ color: C.rojo }}>Por debajo: {elegido.c.insuficientes.map(k => COMPETENCIAS.find(c => c.clave === k)?.etiqueta).join(', ')}</div>}
                {elegido.c.sinInformacion.length > 0 && <div style={{ color: C.suave }}>Sin información: {elegido.c.sinInformacion.map(k => COMPETENCIAS.find(c => c.clave === k)?.etiqueta).join(', ')}</div>}
              </div>
            </>
          )}
        </div>
        <div style={{ ...caja, flex: '0 0 auto' }}>
          <h3 style={h3}>Matriz de asignación</h3>
          <Matriz matriz={CONFIG_INICIAL.matriz} actual={elegido && o ? { v: elegido.f.integral.categoria, o: o.categoria } : undefined} />
          <div style={{ ...sub, marginTop: 6, maxWidth: 300 }}>La matriz advierte; no bloquea por sí sola. Sólo bloquean una restricción expresa o una habilitación legal faltante.</div>
        </div>
      </div>
    </>
  )
}

// ── Configuración (§22) ─────────────────────────────────────────────────────

function Configuracion({ rol, onGuardado }: { rol: RolEvaluacion | null; onGuardado: () => void }) {
  const [cfg, setCfg] = useState<ConfigEvaluacionIntegral>(CONFIG_INICIAL)
  const [aviso, setAviso] = useState<string | null>(null)
  const [motivo, setMotivo] = useState('')
  const [periodo, setPeriodo] = useState(() => new Date().toISOString().slice(0, 7))
  const editable = puedeConfigurar(rol)
  const etapa = etapaEvaluacionIntegral()

  useEffect(() => {
    void cargarConfigVigente().then(r => {
      if (r.error) setAviso(r.error)
      else if (r.config) setCfg(normalizarConfig(r.config.config ?? r.config))
    })
  }, [])

  const errores = validarConfig(cfg)
  const peso = (grupo: 'pesosCompetencias' | 'pesosFuentes' | 'pesosObjetivo', k: string, v: string) =>
    setCfg(c => ({ ...c, [grupo]: { ...(c[grupo] as Record<string, number>), [k]: Math.max(0, Number(v) || 0) / 100 } }))

  const guardar = async () => {
    if (motivo.trim().length < 10) { setAviso('Indicá el motivo del cambio (mínimo 10 caracteres).'); return }
    if (errores.length) { setAviso(errores.join(' ')); return }
    if (cfg.reglasActivas && !window.confirm('Con las reglas activas se exigen excepciones, se bloquean asignaciones por requisitos y se generan controles obligatorios. ¿Confirmás?')) return
    try {
      const v = await guardarConfig(cfg, motivo.trim())
      setAviso(`Guardada la versión ${v}.`)
      setMotivo('')
      onGuardado()
    } catch (e) { setAviso(mensajeError(e)) }
  }

  const vincular = async () => {
    const [a, m] = periodo.split('-').map(Number)
    const desde = `${periodo}-01`
    const hasta = new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10)
    try {
      const r = await atribuirNovedades(desde, hasta)
      setAviso(`Novedades vinculadas (${desde} a ${hasta}): ${JSON.stringify(r)}`)
    } catch (e) { setAviso(mensajeError(e)) }
  }

  const tabla = (titulo: string, grupo: 'pesosCompetencias' | 'pesosFuentes' | 'pesosObjetivo', etiquetas: Array<{ clave: string; etiqueta: string }>) => (
    <div style={{ ...caja, flex: '1 1 260px' }}>
      <h3 style={h3}>{titulo}</h3>
      {etiquetas.map(e => (
        <div key={e.clave} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 12.5, margin: '4px 0' }}>
          <span>{e.etiqueta}</span>
          <input disabled={!editable} value={Math.round(((cfg[grupo] as Record<string, number>)[e.clave] || 0) * 1000) / 10} onChange={ev => peso(grupo, e.clave, ev.target.value)} style={{ ...input, width: 64, textAlign: 'right' }} />
        </div>
      ))}
    </div>
  )

  return (
    <>
      <div style={caja}>
        <div style={{ fontSize: 13 }}>Versión vigente: <b>v{cfg.version}</b> · reglas {cfg.reglasActivas ? <Chip color={C.verde}>ACTIVAS</Chip> : <Chip color={C.ambar}>EN SIMULACIÓN</Chip>} · avisos {cfg.notificacionesActivas ? 'activos' : 'apagados'}</div>
        <div style={{ ...sub, marginTop: 6 }}>Etapa de la interfaz: <b>{etapa}</b> de 3 (NEXT_PUBLIC_EVAL_INTEGRAL). 1 evaluaciones · 2 simulación y advertencias · 3 controles obligatorios. Las reglas del servidor dependen sólo de esta configuración.</div>
        {avisosDeEtapas(etapa, cfg).map(a => <div key={a} style={{ color: C.ambar, fontSize: 12.5, marginTop: 4 }}>{a}</div>)}
        <div style={{ ...sub, marginTop: 6 }}>Cada cambio crea una versión nueva; nada se pisa y cada cálculo informa con qué versión se hizo. {editable ? '' : 'Sólo Gerencia puede guardar cambios.'}</div>
      </div>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        {tabla('Competencias (%)', 'pesosCompetencias', COMPETENCIAS)}
        {tabla('Fuentes (%)', 'pesosFuentes', [{ clave: 'administracion', etiqueta: 'Administración' }, { clave: 'supervision', etiqueta: 'Supervisión' }, { clave: 'operaciones', etiqueta: 'Operaciones' }, { clave: 'aplicacion', etiqueta: 'Aplicación' }])}
        {tabla('Factores del objetivo (%)', 'pesosObjetivo', FACTORES_OBJETIVO)}
      </div>
      <div style={caja}>
        <div style={{ display: 'grid', gap: 8, fontSize: 13 }}>
          <label>Umbral A <input disabled={!editable} value={cfg.umbrales.A} onChange={e => setCfg(c => ({ ...c, umbrales: { ...c.umbrales, A: Number(e.target.value) || 0 } }))} style={{ ...input, width: 60 }} /> · umbral B <input disabled={!editable} value={cfg.umbrales.B} onChange={e => setCfg(c => ({ ...c, umbrales: { ...c.umbrales, B: Number(e.target.value) || 0 } }))} style={{ ...input, width: 60 }} /></label>
          <label>Días de gracia documental <input disabled={!editable} value={cfg.graciaDocumentalDias} onChange={e => setCfg(c => ({ ...c, graciaDocumentalDias: Number(e.target.value) || 0 }))} style={{ ...input, width: 60 }} /></label>
          <label><input type="checkbox" disabled={!editable} checked={cfg.documentalEfectosDefinitivos} onChange={e => setCfg(c => ({ ...c, documentalEfectosDefinitivos: e.target.checked }))} /> La gracia documental vencida resta en la nota (dejar apagado hasta verificar que el vigilador fue informado y puede aceptar)</label>
          <label><input type="checkbox" disabled={!editable} checked={cfg.reglasActivas} onChange={e => setCfg(c => ({ ...c, reglasActivas: e.target.checked }))} /> Reglas activas (excepciones obligatorias, bloqueos por requisito y controles obligatorios)</label>
          <label><input type="checkbox" disabled={!editable} checked={cfg.notificacionesActivas} onChange={e => setCfg(c => ({ ...c, notificacionesActivas: e.target.checked }))} /> Avisos de controles vencidos (además requiere EVAL_INTEGRAL_AVISOS=1 en el servidor)</label>
          {editable && <input value={motivo} onChange={e => setMotivo(e.target.value)} placeholder="Motivo del cambio" style={input} />}
          {errores.length > 0 && <div style={{ color: C.rojo }}>{errores.join(' ')}</div>}
          {editable && <button type="button" style={btnPrim} onClick={() => void guardar()}>Guardar nueva versión</button>}
        </div>
      </div>
      {(rol === 'gerencia' || rol === 'operaciones') && (
        <div style={caja}>
          <h3 style={h3}>Vincular novedades de supervisión con vigiladores</h3>
          <div style={sub}>Por cobertura efectiva (turnos con ingreso/egreso). Idempotente: conserva las confirmaciones hechas a mano.</div>
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <input type="month" value={periodo} onChange={e => setPeriodo(e.target.value)} style={input} />
            <button type="button" style={btn} onClick={() => void vincular()}>Vincular período</button>
          </div>
        </div>
      )}
      {aviso && <div style={{ ...caja, color: C.azul }}>{aviso}</div>}
    </>
  )
}

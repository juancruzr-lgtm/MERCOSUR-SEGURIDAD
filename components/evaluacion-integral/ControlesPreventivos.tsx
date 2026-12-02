'use client'

/**
 * Controles preventivos OBLIGATORIOS (§16-§17).
 *
 *  · modo "revision": Revisión Operativa (pantalla oficial para intervenir).
 *    Pendientes, vencidos, a verificar, excepciones vigentes y asignaciones
 *    futuras con riesgo. Operaciones/Gerencia reconocen, intervienen y dan el
 *    riesgo por resuelto; también pueden simular la sincronización.
 *  · modo "supervisor": «Mis controles» del supervisor responsable, con la
 *    acción de reconocer y de adjuntar la supervisión como evidencia.
 *
 * Reconocida ≠ intervenida ≠ cumplida ≠ resuelta: son cuatro hitos aparte.
 * Mientras la migración no esté aplicada muestra el aviso y nada más.
 */

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { ETIQUETA_CONTROL, REQUIERE_VISITA, ETIQUETA_ESTADO_OBLIGACION, ETIQUETA_ETAPA, etapaAlerta, type TipoControl, type EstadoObligacion } from '@/lib/evaluacion-integral/controles'
import { puedeIntervenirControl, type RolEvaluacion } from '@/lib/evaluacion-integral/acceso'
import { accionControl, type AccionControl, cargarControles, cargarExcepciones, cargarRiesgoFuturo, MSJ_MIGRACION, mensajeError, sincronizar } from '@/lib/evaluacion-integral/cliente'
import { ETIQUETA_MOTIVO_EXCEPCION, type MotivoExcepcion } from '@/lib/evaluacion-integral/compatibilidad'
import { C, Chip, ChipRiesgo, Indicador, btn, btnPrim, caja, h3, nombrePersona, sub } from './comun'
import type { NivelRiesgo } from '@/lib/evaluacion-integral/config'

const COLOR_ESTADO: Record<EstadoObligacion, string> = { pendiente: C.azul, cumplido: C.verde, vencido: C.rojo, no_aplica: C.suave, a_verificar: C.ambar }

function fechaHora(iso: string | null | undefined): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
}

export default function ControlesPreventivos({ modo, rol, usuarioId }: { modo: 'revision' | 'supervisor'; rol: RolEvaluacion | null; usuarioId: string | null }) {
  const [controles, setControles] = useState<any[]>([])
  const [excepciones, setExcepciones] = useState<any[]>([])
  const [riesgo, setRiesgo] = useState<any[]>([])
  const [error, setError] = useState<string | null>(null)
  const [msj, setMsj] = useState<string | null>(null)
  const [filtro, setFiltro] = useState<'abiertos' | 'vencido' | 'a_verificar' | 'excepciones' | 'riesgo' | 'todos'>('abiertos')
  const [cargando, setCargando] = useState(true)

  const cargar = useCallback(async () => {
    setCargando(true)
    const c = await cargarControles(modo === 'supervisor' ? { soloMios: true, usuarioId } : {})
    setControles(c.filas)
    setError(c.error)
    if (modo === 'revision' && !c.error) {
      const [e, r] = await Promise.all([cargarExcepciones(), cargarRiesgoFuturo()])
      setExcepciones(e.filas)
      setRiesgo(r.filas)
    }
    setCargando(false)
  }, [modo, usuarioId])
  useEffect(() => { void cargar() }, [cargar])

  const cuenta = useMemo(() => ({
    pendientes: controles.filter(c => c.estado === 'pendiente').length,
    vencidos: controles.filter(c => c.estado === 'vencido' && !c.riesgo_resuelto_at).length,
    aVerificar: controles.filter(c => c.estado === 'a_verificar').length,
    sinReconocer: controles.filter(c => c.estado === 'vencido' && !c.reconocida_at).length,
  }), [controles])

  const visibles = useMemo(() => {
    if (filtro === 'abiertos') return controles.filter(c => c.estado === 'pendiente' || c.estado === 'a_verificar' || (c.estado === 'vencido' && !c.riesgo_resuelto_at))
    if (filtro === 'vencido' || filtro === 'a_verificar') return controles.filter(c => c.estado === filtro)
    return controles
  }, [controles, filtro])

  const accion = async (id: string, a: AccionControl, pedir?: string, presencial = true) => {
    let comentario: string | undefined
    let supervisionId: string | null = null
    if (a === 'evidencia' && presencial) {
      const s = window.prompt('ID de la supervisión realizada en el objetivo (con la valoración del vigilador):')
      if (!s) return
      supervisionId = s.trim()
    } else if (a === 'evidencia') {
      const t = window.prompt('Describí el control remoto realizado (rondas o ingresos):')
      if (t === null) return
      comentario = t
    } else if (pedir) {
      const t = window.prompt(pedir)
      if (t === null) return
      comentario = t
    }
    try {
      await accionControl(id, a, comentario, supervisionId)
      setMsj('Registrado.')
      await cargar()
    } catch (e) { setMsj(mensajeError(e)) }
  }

  const simular = async () => {
    setMsj('Calculando…')
    try {
      const r = await sincronizar(false)
      setMsj(`Simulación: ${r.turnos} turnos en 14 días · ${r.conRiesgo} con riesgo · ${r.controlesPropuestos} controles que se generarían${r.simulacion ? ' (reglas en simulación: no se crea nada)' : ''}.`)
    } catch (e) { setMsj(mensajeError(e)) }
  }

  if (error === MSJ_MIGRACION) {
    return <div style={caja}><h3 style={h3}>Controles preventivos obligatorios</h3><div style={sub}>{MSJ_MIGRACION}</div></div>
  }

  return (
    <div style={caja}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <h3 style={{ ...h3, margin: 0 }}>{modo === 'supervisor' ? 'Mis controles obligatorios' : 'Controles preventivos obligatorios'}</h3>
        <div style={{ display: 'flex', gap: 6 }}>
          <button type="button" style={btn} onClick={() => void cargar()}>Actualizar</button>
          {modo === 'revision' && puedeIntervenirControl(rol) && <button type="button" style={btn} onClick={() => void simular()}>Simular sincronización</button>}
        </div>
      </div>
      {msj && <div style={{ ...sub, margin: '8px 0', color: C.azul }}>{msj}</div>}
      {error && <div style={{ color: C.rojo, fontSize: 13, margin: '8px 0' }}>{error}</div>}

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '10px 0' }}>
        <Indicador titulo="Pendientes" valor={cuenta.pendientes} onClick={() => setFiltro('abiertos')} />
        <Indicador titulo="Vencidos sin resolver" valor={cuenta.vencidos} color={cuenta.vencidos ? C.rojo : C.texto} detalle={`${cuenta.sinReconocer} sin reconocer`} onClick={() => setFiltro('vencido')} />
        <Indicador titulo="A verificar" valor={cuenta.aVerificar} color={cuenta.aVerificar ? C.ambar : C.texto} onClick={() => setFiltro('a_verificar')} />
        {modo === 'revision' && <Indicador titulo="Excepciones vigentes" valor={excepciones.length} onClick={() => setFiltro('excepciones')} />}
        {modo === 'revision' && <Indicador titulo="Asignaciones futuras con riesgo" valor={riesgo.length} onClick={() => setFiltro('riesgo')} />}
      </div>

      {cargando && <div style={sub}>Cargando…</div>}

      {!cargando && filtro === 'excepciones' && (
        <Tabla cabeza={['Turno', 'Vigilador', 'Objetivo', 'Nivel', 'Motivo', 'Justificación', 'Autorizada']}
          filas={excepciones.map(x => [x.turno_id.slice(0, 8), nombrePersona(x.vigilador), x.objetivos?.nombre || '—', <ChipRiesgo key="n" n={x.nivel_riesgo as NivelRiesgo} />,
            ETIQUETA_MOTIVO_EXCEPCION[x.motivo as MotivoExcepcion] || x.motivo, x.justificacion, fechaHora(x.autorizado_at)])} />
      )}

      {!cargando && filtro === 'riesgo' && (
        <Tabla cabeza={['Fecha', 'Vigilador', 'Objetivo', 'Nivel', 'Motivos']}
          filas={riesgo.map(x => [x.fecha, nombrePersona(x.vigilador), x.objetivos?.nombre || '—',
            <ChipRiesgo key="n" n={x.nivel as NivelRiesgo} />,
            (x.motivos || []).join(' ')])} />
      )}

      {!cargando && filtro !== 'excepciones' && filtro !== 'riesgo' && (
        visibles.length === 0 ? <div style={sub}>No hay controles en este filtro.</div> : (
          <Tabla cabeza={['Plazo', 'Vigilador', 'Objetivo', 'Control', 'Nivel', 'Estado', 'Etapa', 'Responsable', '']}
            filas={visibles.map(c => {
              const etapa = etapaAlerta({ reconocida_at: c.reconocida_at, intervenida_at: c.intervenida_at, cumplida_at: c.cumplida_at, riesgo_resuelto_at: c.riesgo_resuelto_at })
              return [
                `${fechaHora(c.plazo_desde)} → ${fechaHora(c.plazo_hasta)}`,
                nombrePersona(c.vigilador),
                c.objetivos?.nombre || '—',
                <span key="t" title={c.motivo}>{ETIQUETA_CONTROL[c.tipo_control as TipoControl] || c.tipo_control}</span>,
                c.nivel,
                <Chip key="e" color={COLOR_ESTADO[c.estado as EstadoObligacion] || C.suave} titulo={c.estado_motivo || undefined}>{ETIQUETA_ESTADO_OBLIGACION[c.estado as EstadoObligacion] || c.estado}</Chip>,
                ETIQUETA_ETAPA[etapa],
                c.supervisor ? nombrePersona(c.supervisor) : <span key="s" style={{ color: C.rojo }}>Sin responsable</span>,
                <span key="a" style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                  {!c.reconocida_at && (modo === 'supervisor' || puedeIntervenirControl(rol)) && <button type="button" style={btn} onClick={() => void accion(c.id, 'reconocer')}>Reconocer</button>}
                  {modo === 'supervisor' && (c.estado === 'pendiente' || c.estado === 'a_verificar') && <button type="button" style={btnPrim} onClick={() => void accion(c.id, 'evidencia', undefined, REQUIERE_VISITA[c.tipo_control as TipoControl] !== false)}>{REQUIERE_VISITA[c.tipo_control as TipoControl] !== false ? 'Adjuntar supervisión' : 'Registrar control remoto'}</button>}
                  {c.estado !== 'cumplido' && c.estado !== 'no_aplica' && !c.evidencia?.excepcion_solicitada && (modo === 'supervisor' || puedeIntervenirControl(rol)) && <button type="button" style={btn} onClick={() => void accion(c.id, 'solicitar_excepcion', 'Vía excepcional: por qué no hubo supervisión presencial (mín. 30 caracteres). La autoriza otra persona de Operaciones o Gerencia:')}>Pedir excepción</button>}
                  {modo === 'revision' && puedeIntervenirControl(rol) && c.estado === 'a_verificar' && c.supervision_id && <button type="button" style={btn} onClick={() => void accion(c.id, 'confirmar_ubicacion', 'Supervisión sin ubicación verificable. Cómo se verificó la presencia en el objetivo (mín. 20 caracteres):')}>Confirmar ubicación</button>}
                  {modo === 'revision' && puedeIntervenirControl(rol) && c.estado !== 'cumplido' && c.evidencia?.excepcion_solicitada && !c.evidencia?.excepcional && <button type="button" style={btn} title={c.evidencia.excepcion_solicitada.motivo} onClick={() => void accion(c.id, 'autorizar_excepcion', `Motivo pedido: «${c.evidencia.excepcion_solicitada.motivo}». Fundamento de la autorización (mín. 20 caracteres):`)}>Autorizar excepción</button>}
                  {modo === 'revision' && puedeIntervenirControl(rol) && c.estado === 'vencido' && !c.intervenida_at && <button type="button" style={btn} onClick={() => void accion(c.id, 'intervenir', 'Qué se hizo (intervenir no es resolver):')}>Intervenir</button>}
                  {modo === 'revision' && puedeIntervenirControl(rol) && (c.estado === 'vencido' || c.estado === 'a_verificar') && !c.riesgo_resuelto_at && <button type="button" style={btn} onClick={() => void accion(c.id, 'resolver_riesgo', 'Por qué el riesgo quedó resuelto:')}>Riesgo resuelto</button>}
                </span>,
              ]
            })} />
        )
      )}
      <div style={{ ...sub, marginTop: 8 }}>Reconocer no es intervenir, intervenir no es cumplir y cumplir no es resolver el riesgo: cada hito queda registrado aparte.</div>
    </div>
  )
}

function Tabla({ cabeza, filas }: { cabeza: string[]; filas: Array<Array<ReactNode>> }) {
  return (
    <div style={{ overflowX: 'auto' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
        <thead><tr>{cabeza.map(h => <th key={h} style={{ textAlign: 'left', padding: '6px 4px', color: C.suave, borderBottom: `1px solid ${C.borde}` }}>{h}</th>)}</tr></thead>
        <tbody>
          {filas.map((f, i) => (
            <tr key={i} style={{ borderTop: `1px solid ${C.borde}` }}>
              {f.map((c, j) => <td key={j} style={{ padding: '6px 4px', verticalAlign: 'top' }}>{c}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}


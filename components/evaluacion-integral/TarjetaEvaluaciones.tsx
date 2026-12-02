'use client'
/**
 * components/evaluacion-integral/TarjetaEvaluaciones.tsx
 *
 * Tarjeta del Panel Principal (§4). Indicadores útiles y clicables que llevan
 * al acceso «Evaluaciones». Sólo lectura: usa la simulación (no escribe nada).
 * Si el rol no tiene acceso (403) o la migración no está aplicada, no se muestra.
 */
import { useEffect, useState } from 'react'
import { simulacion as cargarSimulacion } from '@/lib/evaluacion-integral/cliente'
import { controlesVisibles, simulacionVisible } from '@/lib/evaluacion-integral/acceso'
import { C, Indicador, caja, h3, sub } from './comun'
import type { Pestana } from './EvaluacionIntegralPanel'

export default function TarjetaEvaluaciones({ onIr }: { onIr: (label: string, pestana?: Pestana, filtro?: string) => void }) {
  const [sim, setSim] = useState<any | null>(null)
  useEffect(() => {
    let vigente = true
    cargarSimulacion(14).then(r => { if (vigente && !r?.migracionPendiente) setSim(r) }).catch(() => undefined)
    return () => { vigente = false }
  }, [])
  if (!sim) return null
  const v = sim.vigiladores
  const pendAdm = sim.filas.filter((f: any) => !f.fuentes.includes('administracion')).length
  const pendOps = sim.filas.filter((f: any) => !f.fuentes.includes('operaciones')).length
  const objSinEvaluar = sim.objetivos.distribucion.sin_evaluar
  return (
    <div style={{ ...caja, marginTop: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
        <h3 style={h3}>Evaluaciones</h3>
        <button type="button" onClick={() => onIr('Evaluaciones')} style={{ background: 'none', border: 'none', color: C.azul, cursor: 'pointer', fontSize: 12.5 }}>Abrir Evaluaciones →</button>
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <Indicador titulo="Pendientes de Administración" valor={pendAdm} onClick={() => onIr('Pendientes de Administración', 'vigiladores', 'pendientes_administracion')} />
        <Indicador titulo="Pendientes de Operaciones" valor={pendOps} onClick={() => onIr('Pendientes de Operaciones', 'vigiladores', 'pendientes_operaciones')} />
        <Indicador titulo="Vigiladores sin evaluar" valor={v.distribucion.sin_evaluar} onClick={() => onIr('Vigiladores sin evaluar', 'vigiladores', 'sin_evaluar')} />
        <Indicador titulo="Vigiladores C" valor={v.distribucion.C} color={C.rojo} onClick={() => onIr('Vigiladores C', 'vigiladores', 'C')} />
        <Indicador titulo="Objetivos sin evaluar" valor={objSinEvaluar} color={objSinEvaluar ? C.ambar : undefined} onClick={() => onIr('Objetivos', 'objetivos')} />
        <Indicador titulo="Alertas documentales" valor={sim.documental?.sinCredencialVigente ?? 0} color={C.ambar} onClick={() => onIr('Alertas documentales', 'vigiladores', 'documental')} />
        {simulacionVisible() && <Indicador titulo="Asignaciones con riesgo (14 d)" valor={sim.asignaciones.analizadas - (sim.asignaciones.porNivel?.normal ?? 0)} onClick={() => onIr('Compatibilidad', 'compatibilidad')} />}
        {controlesVisibles() && <Indicador titulo="Controles estimados (14 d)" valor={sim.controles.estimados} onClick={() => onIr('Resumen', 'resumen')} />}
      </div>
      <div style={{ ...sub, marginTop: 6 }}>{v.provisionales} de {v.total} con resultado provisional · cobertura promedio {Math.round((v.coberturaPromedio || 0) * 100)} %{sim.simulacion !== false ? ' · reglas en simulación' : ''}</div>
    </div>
  )
}

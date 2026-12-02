'use client'
/**
 * components/evaluacion-integral/EvaluacionesHub.tsx
 *
 * Acceso común «Evaluaciones» (§4). Reúne las pantallas que ya existen sin
 * duplicarlas: cada tarjeta abre la vista o la pestaña correspondiente.
 * El menú lateral no cambia (tests/menu-admin-nav.test.ts fija sus ids): el
 * acceso vive en Guardias y en la tarjeta del Panel Principal.
 */
import { C, caja, h3, sub } from './comun'
import { simulacionVisible } from '@/lib/evaluacion-integral/acceso'

export type DestinoEvaluaciones =
  | { vista: 'desempeno' | 'evaluacion_supervisor' }
  | { menu: 'evaluacion_supervisores' }
  | { pestana: 'resumen' | 'vigiladores' | 'objetivos' | 'compatibilidad' | 'configuracion'; filtro?: string }

const TARJETAS: Array<{ titulo: string; texto: string; destino: DestinoEvaluaciones; etapa?: 2 }> = [
  { titulo: 'Mi Desempeño', texto: 'Evaluación automática mensual (existente). Fuente Aplicación.', destino: { vista: 'desempeno' } },
  { titulo: 'Evaluación de Supervisores', texto: 'Evaluación mensual que hacen los supervisores. Fuente Supervisión.', destino: { vista: 'evaluacion_supervisor' } },
  { titulo: 'Evaluación de Administración', texto: 'Formularios del sector: borradores, pendientes y ratificación.', destino: { pestana: 'vigiladores', filtro: 'pendientes_administracion' } },
  { titulo: 'Evaluación de Operaciones', texto: 'Formularios del sector: borradores, pendientes y ratificación.', destino: { pestana: 'vigiladores', filtro: 'pendientes_operaciones' } },
  { titulo: 'Evaluación integral de vigiladores', texto: 'Puntaje por fuentes, categoría ABC, cobertura y provisionales.', destino: { pestana: 'resumen' } },
  { titulo: 'Evaluación de objetivos', texto: 'Factores, necesidades por puesto y franja, habilitaciones.', destino: { pestana: 'objetivos' } },
  { titulo: 'Compatibilidad', texto: 'Vigilador ↔ objetivo, riesgo de asignación y alternativas.', destino: { pestana: 'compatibilidad' }, etapa: 2 },
  { titulo: 'Historial y antecedentes', texto: 'Ficha del vigilador: evaluaciones anteriores, antecedentes y documentación.', destino: { pestana: 'vigiladores' } },
  { titulo: 'Evaluación de supervisores (legajo)', texto: 'Desempeño de los supervisores.', destino: { menu: 'evaluacion_supervisores' } },
]

export default function EvaluacionesHub({ ir, veLegajoSupervisores }: { ir: (d: DestinoEvaluaciones) => void; veLegajoSupervisores: boolean }) {
  const visibles = TARJETAS.filter(t => (t.etapa !== 2 || simulacionVisible()) && ('menu' in t.destino ? veLegajoSupervisores : true))
  return (
    <div style={{ color: C.texto }}>
      <div style={{ ...sub, marginBottom: 10 }}>Todas las evaluaciones en un solo lugar. Cada sector evalúa sólo lo que puede conocer; las evaluaciones de cada sector son independientes.</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 10 }}>
        {visibles.map(t => (
          <button key={t.titulo} type="button" onClick={() => ir(t.destino)} style={{ ...caja, textAlign: 'left', cursor: 'pointer', margin: 0 }}>
            <h3 style={h3}>{t.titulo}</h3>
            <div style={sub}>{t.texto}</div>
          </button>
        ))}
      </div>
    </div>
  )
}

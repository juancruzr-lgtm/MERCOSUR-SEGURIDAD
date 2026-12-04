'use client'
// Servicio eventual (contrato con «factura a cuenta y cierre»): Facturación decide cuándo facturar.
// «Factura a cuenta»: las horas que se elijan (p. ej. el 50 % del presupuesto).
// «Factura de cierre»: las horas hechas (propuestas desde Reportes, se pueden corregir) menos lo facturado a cuenta.
import { supabase } from '@/lib/supabase'
import { fetchPaginado } from '@/lib/fetch-paginado'
import { api, leer } from '@/lib/facturacion/datos'
import { horasReportesDelMes } from '@/lib/facturacion/horas-facturadas'
import { fechaArgentina } from '@/lib/periodo-argentina'
import { S, pesos } from './comun'

const CHICO: React.CSSProperties = { ...S.btn2, padding: '3px 9px', fontSize: 12 }
const FECHA = /^\d{4}-\d{2}-\d{2}$/
const aIso = (t: string) => { const m = t.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/); return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : t.trim() }
const aTexto = (d: string) => d.split('-').reverse().join('/')

/** Horas hechas según Reportes (turnos y fichajes) de los objetivos del contrato entre dos fechas. */
async function horasHechas(contratoId: string, desde: string, hasta: string): Promise<number | null> {
  const vincs = await leer<{ objetivo_id: string }>('fact_contrato_objetivos', q => q.eq('contrato_id', contratoId).is('anulado_at', null), 'objetivo_id')
  const ids = vincs.map(v => v.objetivo_id)
  if (!ids.length) return null
  const [turnos, registros] = await Promise.all([
    fetchPaginado<any>((a, b) => supabase.from('turnos').select('*').in('objetivo_id', ids).gte('fecha', desde).lte('fecha', hasta).order('fecha').order('id').range(a, b)),
    fetchPaginado<any>((a, b) => supabase.from('registros_asistencia').select('*,turno:turnos!inner(fecha, objetivo_id)').in('turno.objetivo_id', ids)
      .gte('turno.fecha', desde).lte('turno.fecha', hasta).order('id').range(a, b)),
  ])
  return horasReportesDelMes(turnos, registros)
}

/** El error también en una ventana: el mensaje de la pantalla queda arriba de todo y no se ve desde la fila. */
async function conAviso<T>(fn: () => Promise<T>): Promise<T> {
  try { return await fn() } catch (e: any) { alert(`No se pudo armar la factura: ${e?.message ?? e}`); throw e }
}

export default function AccionesEventual({ contrato, ocupado, correr, alCambiar }: {
  contrato: { id: string; nombre?: string; vigencia_desde?: string | null }
  ocupado: boolean
  correr: (fn: () => Promise<unknown>, ok?: string) => unknown
  alCambiar: () => Promise<void> | void
}) {
  return <>
    <button style={CHICO} disabled={ocupado} title="Factura las horas que elijas (por ejemplo el 50 % del presupuesto), a la tarifa del contrato. Se descuenta en la factura de cierre." onClick={() => {
      const h = prompt(`FACTURA A CUENTA — ${contrato.nombre ?? ''}\n\n¿Cuántas horas se facturan a cuenta? (p. ej. 120 = 50 % de 240 h)`)
      if (!h) return
      correr(async () => {
        const r = await conAviso(() => api<{ total_c: number }>('a-cuenta', { contrato_id: contrato.id, tipo: 'a_cuenta', horas: h }))
        await alCambiar()
        alert(`Factura a cuenta armada por ${pesos(r.total_c)}: abrila, revisala, aprobala y emitila.`)
      })
    }}>Factura a cuenta</button>{' '}
    <button style={CHICO} disabled={ocupado} title="Factura las horas hechas menos lo ya facturado a cuenta. Las horas salen de Reportes y se pueden corregir." onClick={() => {
      const hoy = fechaArgentina()
      const d0 = contrato.vigencia_desde ?? hoy
      const d = prompt(`FACTURA DE CIERRE — ${contrato.nombre ?? ''}\n\n¿Desde qué fecha? (dd/mm/aaaa)`, aTexto(d0))
      if (!d) return
      const h = prompt('¿Hasta qué fecha (último día del servicio)? (dd/mm/aaaa)', aTexto(hoy))
      if (!h) return
      const desde = aIso(d), hasta = aIso(h)
      if (!FECHA.test(desde) || !FECHA.test(hasta)) { alert('Fechas inválidas: usá dd/mm/aaaa'); return }
      correr(async () => {
        const hechas = await horasHechas(contrato.id, desde, hasta)
        const hs = prompt(`Horas hechas del ${aTexto(desde)} al ${aTexto(hasta)}${hechas != null ? ` según Reportes: ${String(hechas).replace('.', ',')} h` : ' (el contrato no tiene objetivo vinculado: escribilas)'}.\n\nCorregí si hace falta. Se les descuenta lo facturado a cuenta.`,
          hechas != null ? String(hechas).replace('.', ',') : '')
        if (!hs) return
        const r = await conAviso(() => api<{ total_c: number }>('a-cuenta', { contrato_id: contrato.id, tipo: 'cierre', horas: hs, desde, hasta }))
        await alCambiar()
        alert(`Factura de cierre armada por ${pesos(r.total_c)}: abrila, revisala, aprobala y emitila.`)
      })
    }}>Factura de cierre</button>
  </>
}

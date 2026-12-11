'use client'
// Mis finanzas — los gráficos principales del Resumen, uno a la vez (pestañas): evolución, costo por hora,
// clientes, gastos y estructura, caja y respaldo, y economía familiar. Cada barra o porción se puede
// tocar para abrir su composición en el panel lateral, hasta el movimiento original.
// Sólo presenta cifras del modelo económico del mes: no calcula nada nuevo.
import { useContext, useState, type ReactNode } from 'react'
import { C, MesCtx, Nota, Tarjeta, horasTxt, mesCorto, mesLargo, mpesos, pct, pesos, type Destino, type Tablero } from './comun'
import { BarrasH, ColumnasConLinea, Torta, type FilaH, type PuntoColumna } from './graficos'
import type { ModeloMes } from '@/lib/finanzas/modelo'
import { GRUPOS, type GrupoEconomico } from '@/lib/finanzas/estructura-economica'
import { SIN_GRUPO, partidasFamilia, totales } from '@/lib/finanzas/familia'
import type { DatosFamilia, Panel } from './Resumen'

type Vista = 'evolucion' | 'costo_hora' | 'clientes' | 'gastos' | 'caja' | 'familia'
const VISTAS: [Vista, string][] = [['evolucion', 'Evolución'], ['costo_hora', 'Costo por hora'], ['clientes', 'Clientes'], ['gastos', 'Gastos y estructura'], ['caja', 'Caja y respaldo'], ['familia', 'Economía familiar']]
const COSTO = GRUPOS.filter((g) => g.costo)
const ph = (v: number, h: number) => (h ? v / h : null)
const porHora = (v: number) => `$ ${pesos(Math.round(v))}/h`

export default function GraficosPrincipales({ t, ir, graficoCaja, graficoIngresos, graficoRespaldo, fam, abrir, abrirFamilia }: {
  t: Tablero; ir?: (d: Destino) => void; graficoCaja: ReactNode; graficoIngresos: ReactNode; graficoRespaldo?: ReactNode; fam: DatosFamilia | null
  /** Abre la composición del mes en el panel lateral (null si no hay cálculo de ese mes). */
  abrir?: (p: Panel, mes: string, soloGrupos?: GrupoEconomico[]) => void
  abrirFamilia?: (mes: string) => void
}) {
  const [vista, setVista] = useState<Vista>('evolucion')
  const ctx = useContext(MesCtx)
  const modelos = t.resultado.map((r) => r.modelo).filter((m): m is ModeloMes => !!m)
  const m = modelos.find((x) => x.mes === ctx?.mes) ?? modelos[modelos.length - 1]
  const toca = (p: Panel, mes: string, g?: GrupoEconomico[]) => (abrir ? () => abrir(p, mes, g) : undefined)

  let cuerpo: ReactNode = null
  if (vista === 'evolucion') {
    const puntos: PuntoColumna[] = modelos.map((x) => ({
      etiqueta: mesCorto(x.mes), valor: { v: x.horas, nat: x.nat, fuente: 'turnos del mes' }, linea: null,
      tip: { titulo: mesLargo(x.mes), alTocar: toca('vendi', x.mes), filas: [{ etiqueta: 'horas vendidas', valor: horasTxt(x.horas), nat: x.nat }, { etiqueta: 'precio promedio', valor: x.horas ? porHora(x.ingresos / x.horas) : '—', color: C.aqua }] },
    }))
    cuerpo = <>
      {graficoIngresos}
      <ColumnasConLinea pregunta="¿Cuántas horas se vendieron y a qué precio?" nombreColumna="Horas vendidas" nombreLinea="" puntos={puntos} fmt={(v) => v.toLocaleString('es-AR', { maximumFractionDigits: 0 })}
        subtitulo="Horas de los turnos del mes; el precio promedio (facturación ÷ horas) está en el detalle de cada columna. Tocá un mes para ver quiénes compran."
        tabla={{ columnas: ['Mes', 'Horas vendidas', 'Facturación', 'Precio promedio por hora'], filas: modelos.map((x) => [mesLargo(x.mes), horasTxt(x.horas), mpesos(x.ingresos), x.horas ? porHora(x.ingresos / x.horas) : '—']) }} />
    </>
  } else if (!m) {
    cuerpo = <Nota>Todavía no hay un mes con el modelo económico calculado.</Nota>
  } else if (vista === 'costo_hora') {
    // Cada grupo una sola vez: las partes suman el costo total por hora (sin subtotales repetidos).
    const filas: FilaH[] = COSTO.filter((g) => m.grupos[g.k]).map((g) => ({
      etiqueta: `${g.letra} · ${g.t}`, valor: { v: ph(m.grupos[g.k], m.horas), nat: g.k === 'sin_asignar' ? 'estimado' : m.nat, fuente: 'costo del grupo ÷ horas vendidas' },
      color: g.k === 'sin_asignar' ? C.naranja : C.azul,
      tip: { titulo: g.t, alTocar: toca('costos', m.mes, [g.k]), filas: [{ etiqueta: 'por hora', valor: porHora(ph(m.grupos[g.k], m.horas) ?? 0) }, { etiqueta: 'en el mes', valor: mpesos(m.grupos[g.k]) }] },
    }))
    const tot = ph(m.costo, m.horas) ?? 0, precio = ph(m.ingresos, m.horas) ?? 0
    filas.push({ etiqueta: '= Costo total por hora', valor: { v: tot, nat: m.nat, fuente: 'costo total ÷ horas' }, color: C.naranja, tip: { titulo: 'Costo total por hora', alTocar: toca('costos', m.mes), filas: [{ etiqueta: 'por hora', valor: porHora(tot) }, { etiqueta: 'en el mes', valor: mpesos(m.costo) }] } })
    filas.push({ etiqueta: 'Precio promedio por hora', valor: { v: precio, nat: m.ingresosEstimados ? 'estimado' : 'real', fuente: 'facturación ÷ horas' }, color: C.aqua, tip: { titulo: 'Precio promedio por hora', alTocar: toca('vendi', m.mes), filas: [{ etiqueta: 'por hora', valor: porHora(precio) }] } })
    filas.push({ etiqueta: 'Margen por hora', valor: { v: precio - tot, nat: m.nat, fuente: 'precio − costo total' }, color: precio - tot < 0 ? C.rojo : C.aqua, tip: { titulo: 'Margen por hora', alTocar: toca('gano', m.mes), filas: [{ etiqueta: 'por hora', valor: porHora(precio - tot) }, { etiqueta: 'margen', valor: pct(m.ingresos ? m.resultado / m.ingresos : null) }] } })
    cuerpo = <BarrasH pregunta={`¿De qué se compone el costo de una hora en ${mesLargo(m.mes)}?`} fmt={(v) => pesos(Math.round(v))} filas={filas} anchoEtiqueta={260}
      subtitulo="Cada grupo económico una sola vez: los grupos suman el costo total por hora. Tocá un grupo para ver sus conceptos y movimientos."
      tabla={{ columnas: ['Concepto', 'Por hora', 'En el mes'], filas: filas.map((f, i) => [f.etiqueta, f.valor.v != null ? porHora(f.valor.v) : '—', i < filas.length - 3 ? mpesos(m.grupos[COSTO.filter((g) => m.grupos[g.k])[i].k]) : i === filas.length - 3 ? mpesos(m.costo) : i === filas.length - 2 ? mpesos(m.ingresos) : mpesos(m.resultado)]) }} />
  } else if (vista === 'clientes') {
    const cs = [...m.clientes].filter((c) => c.ingresos || c.resultado).sort((a, b) => b.resultado - a.resultado)
    cuerpo = <BarrasH pregunta={`¿Qué clientes dejan ganancia en ${mesLargo(m.mes)}?`} anchoEtiqueta={240}
      subtitulo="Resultado de cada cliente con toda la estructura repartida. Tocá un cliente para ver la contribución de todos."
      filas={cs.map((c) => ({
        etiqueta: c.cliente, valor: { v: c.resultado, nat: m.nat, fuente: 'ingresos − costo del cliente − estructura repartida' }, color: c.resultado < 0 ? C.rojo : C.aqua,
        tip: { titulo: c.cliente, alTocar: toca('clientes', m.mes), filas: [{ etiqueta: 'ingresos', valor: mpesos(c.ingresos) }, { etiqueta: 'contribución', valor: mpesos(c.contribucion) }, { etiqueta: 'resultado', valor: mpesos(c.resultado) }, { etiqueta: 'horas', valor: horasTxt(c.horas) }] },
      }))}
      tabla={{ columnas: ['Cliente', 'Horas', 'Ingresos', 'Contribución', 'Resultado', 'Resultado por hora'], filas: cs.map((c) => [c.cliente, horasTxt(c.horas), mpesos(c.ingresos), mpesos(c.contribucion), mpesos(c.resultado), c.horas ? porHora(c.resultado / c.horas) : '—']) }} />
  } else if (vista === 'gastos') {
    cuerpo = <Torta pregunta={`¿En qué se va el costo de ${mesLargo(m.mes)} (${mpesos(m.costo)})?`} subtitulo="Por grupo económico. Tocá una porción para ver sus conceptos, su respaldo y los movimientos originales."
      porciones={COSTO.map((g) => ({ etiqueta: g.t, valor: m.grupos[g.k], tip: { titulo: g.t, alTocar: toca('costos', m.mes, [g.k]), filas: [{ etiqueta: 'en el mes', valor: mpesos(m.grupos[g.k]) }, { etiqueta: 'por hora', valor: m.horas ? porHora(m.grupos[g.k] / m.horas) : '—' }] } }))}
      tabla={{ columnas: ['Grupo', 'Importe', '% del costo', 'Por hora'], filas: COSTO.map((g) => [g.t, mpesos(m.grupos[g.k]), pct(m.costo ? m.grupos[g.k] / m.costo : null), m.horas ? porHora(m.grupos[g.k] / m.horas) : '—']) }} />
  } else if (vista === 'caja') {
    cuerpo = <>{graficoCaja}{graficoRespaldo}</>
  } else if (vista === 'familia') {
    if (!fam) cuerpo = <Nota>Cargando la economía familiar…</Nota>
    else {
      const { partidas } = partidasFamilia({ meses: [m.mes], mesEnCurso: fam.mesEnCurso, grupos: fam.grupos, sueldos: fam.sueldos, banco: fam.banco, efectivo: fam.efectivo, tarjeta: fam.tarjeta })
      const grupos = [...fam.grupos, { id: SIN_GRUPO, nombre: 'Familia, sin asignar' }]
      const porGrupo = grupos.map((g) => ({ g, x: totales(partidas.filter((p) => p.grupo === g.id)) })).filter((y) => y.x.familiar)
      const fin = m.resultado - totales(partidas).familiar
      const filas: FilaH[] = [
        { etiqueta: 'Resultado de la empresa', valor: { v: m.resultado, nat: m.nat, fuente: 'modelo económico' }, color: C.azul, tip: { titulo: 'Resultado de la empresa', alTocar: toca('gano', m.mes), filas: [{ etiqueta: 'resultado', valor: mpesos(m.resultado) }] } },
        ...porGrupo.map(({ g, x }) => ({ etiqueta: `− ${g.nombre}`, valor: { v: -x.familiar, nat: 'real' as const, fuente: 'gastos personales, su tarjeta, retiros y efectivo' }, color: C.naranja,
          tip: { titulo: g.nombre, alTocar: abrirFamilia ? () => abrirFamilia(m.mes) : undefined, filas: [{ etiqueta: 'gastos personales', valor: mpesos(x.gastos + x.tarjeta) }, { etiqueta: 'retiros y efectivo', valor: mpesos(x.retiros + x.efectivo) }] } })),
        { etiqueta: '= Después de la familia', valor: { v: fin, nat: m.nat, fuente: 'resultado − gastos de la familia' }, color: fin < 0 ? C.rojo : C.aqua, tip: { titulo: 'Después de la familia', alTocar: abrirFamilia ? () => abrirFamilia(m.mes) : undefined, filas: [{ etiqueta: 'queda', valor: mpesos(fin) }] } },
      ]
      cuerpo = <>
        <BarrasH pregunta={`¿Cuánto queda después de los gastos de la familia en ${mesLargo(m.mes)}?`} filas={filas} anchoEtiqueta={240} subtitulo="Los sueldos de los socios no se restan: ya son costo de la empresa. Tocá para ver el detalle."
          tabla={{ columnas: ['Concepto', 'Importe'], filas: filas.map((f) => [f.etiqueta, mpesos(f.valor.v)]) }} />
        {ir && <div><button className="btn" onClick={() => ir({ seccion: 'familia' })}>Ver Economía familiar completa ›</button></div>}
      </>
    }
  }

  return (
    <Tarjeta>
      <div style={{ display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }}>
        <b style={{ fontSize: 16 }}>Gráficos principales</b>
        {m && vista !== 'evolucion' && vista !== 'caja' && <span style={{ fontSize: 13, opacity: 0.8 }}>{mesLargo(m.mes)}</span>}
      </div>
      <div role="tablist" aria-label="Gráficos principales" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {VISTAS.map(([k, txt]) => <button key={k} role="tab" aria-selected={vista === k} className={vista === k ? 'btn btn-primary' : 'btn'} onClick={() => setVista(k)}>{txt}</button>)}
      </div>
      <div role="tabpanel" style={{ display: 'grid', gap: 12, minWidth: 0 }}>{cuerpo}</div>
    </Tarjeta>
  )
}

'use client'
// Mis finanzas — Economía familiar: vista consolidada por grupo familiar (sueldos informativos,
// consumos personales de tarjeta, retiros, gastos personales pagados por la empresa y efectivo),
// con la relación con la empresa, cuotas futuras, recurrentes y un simulador de reducción.
// Sin juicios ni alertas: sólo datos, con la composición de cada importe.
import { useEffect, useMemo, useState } from 'react'
import { C, Nota, TablaScroll, Tarjeta, api, mesCorto, mesLargo, mpesos, pct, pesos, pesos0, type Tablero, type Valor } from './comun'
import { BarrasH, ColumnasAgrupadas, Lineas, Torta, type FilaH } from './graficos'
import { useGerente } from './Gerente'
import {
  CONCEPTOS, SIN_GRUPO, cuotasFuturas, partidasFamilia, recurrentes, totales,
  type BancoFam, type Concepto, type EfectivoFam, type GrupoFam, type Partida, type SueldoFam, type TarjetaFam,
} from '@/lib/finanzas/familia'

interface Datos {
  hoy: string; mesEnCurso: string; grupos: GrupoFam[]; sueldos: SueldoFam[]; mesesConPlanilla: string[]
  banco: BancoFam[]; sinIdentificar: { id: string; fecha: string; mes: string; importe_c: number; texto: string; categoria: string | null }[]
  efectivo: EfectivoFam[]; tarjeta: TarjetaFam[]; variacion: { mes: string; variacion_c: number }[]
}
const INICIO = '2026-07-01'
const COLORES = ['#338ced', '#e76624', '#00a888', '#a78bfa', '#6b7280']
const R = { textAlign: 'right' as const }
const V = (v: number, fuente = ''): Valor => ({ v, nat: 'real', fuente })
const suma = (ps: Partida[]) => ps.reduce((a, p) => a + p.importe_c, 0)

export default function Familia({ t }: { t: Tablero }) {
  const [d, setD] = useState<Datos | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [vista, setVista] = useState<string>('acumulado')
  const [conSueldos, setConSueldos] = useState(true)
  const [detalle, setDetalle] = useState<{ titulo: string; ps: Partida[] } | null>(null)
  const ger = useGerente(t)
  useEffect(() => { api<Datos>('familia').then(setD).catch((e) => setError(e.message)) }, [])

  const calc = useMemo(() => {
    if (!d) return null
    const meses: string[] = []
    for (let m = INICIO; m <= d.mesEnCurso;) { meses.push(m); const x = new Date(`${m}T12:00:00Z`); x.setUTCMonth(x.getUTCMonth() + 1); m = x.toISOString().slice(0, 10) }
    const cerrados = meses.filter((m) => m < d.mesEnCurso)
    const { partidas, pendientes, tarjetaEmpresa } = partidasFamilia({ meses, mesEnCurso: d.mesEnCurso, grupos: d.grupos, sueldos: d.sueldos, banco: d.banco, efectivo: d.efectivo, tarjeta: d.tarjeta })
    const hayAsignar = partidas.some((p) => p.grupo === SIN_GRUPO) || pendientes.some((p) => p.grupo === SIN_GRUPO)
    const grupos: GrupoFam[] = [...d.grupos, ...(hayAsignar ? [{ id: SIN_GRUPO, nombre: 'Familia, sin asignar' }] : [])]
    return { meses, cerrados, partidas, pendientes, tarjetaEmpresa, grupos, futuras: cuotasFuturas(d.tarjeta), rec: recurrentes(partidas.filter((p) => p.mes < d.mesEnCurso), cerrados) }
  }, [d])

  if (error) return <Tarjeta>No se pudo cargar el informe familiar: {error}</Tarjeta>
  if (!d || !calc) return <Tarjeta>Cargando el informe familiar…</Tarjeta>
  const { meses, cerrados, partidas, pendientes, tarjetaEmpresa, grupos, futuras, rec } = calc
  const parcial = d.mesEnCurso
  const enVista = (p: { mes: string }) => (vista === 'acumulado' ? cerrados.includes(p.mes) : p.mes === vista)
  const nMeses = vista === 'acumulado' ? cerrados.length : 1
  // Los sueldos se promedian sobre los meses con planilla cargada; el resto, sobre todos los meses completos.
  const nPlanilla = vista === 'acumulado' ? Math.max(1, cerrados.filter((m) => d.mesesConPlanilla.includes(m)).length) : 1
  const promedio = (x: { total: number; sueldos: number; extras: number }) => (x.total - x.sueldos - x.extras) / Math.max(1, nMeses) + (x.sueldos + x.extras) / nPlanilla
  const cuenta = (p: Partida) => conSueldos || (p.concepto !== 'sueldos' && p.concepto !== 'extras')
  const psV = partidas.filter(enVista).filter(cuenta)
  const nombre = (g: string) => grupos.find((x) => x.id === g)?.nombre ?? 'Familia, sin asignar'
  const color = (g: string) => COLORES[Math.max(0, grupos.findIndex((x) => x.id === g)) % COLORES.length]
  const totGrupo = new Map(grupos.map((g) => [g.id, totales(psV.filter((p) => p.grupo === g.id))]))
  const totFam = totales(psV)
  const tituloVista = vista === 'acumulado' ? `acumulado ${mesCorto(cerrados[0] ?? INICIO)}–${mesCorto(cerrados[cerrados.length - 1] ?? INICIO)} (${cerrados.length} meses completos)` : `${mesLargo(vista)}${vista === parcial ? ' (mes en curso, parcial)' : ''}`
  const abrir = (titulo: string, ps: Partida[]) => setDetalle({ titulo, ps: [...ps].sort((a, b) => b.importe_c - a.importe_c) })
  const celda = (g: string | null, k: Concepto | 'total' | 'familiar') => {
    const ps = psV.filter((p) => (g == null || p.grupo === g) && (k === 'total' ? true : k === 'familiar' ? CONCEPTOS.find((c) => c.k === p.concepto)!.fam : p.concepto === k))
    const v = suma(ps)
    return v ? <button className="btn" style={{ border: 'none', background: 'none', padding: 0, color: 'inherit', textDecoration: 'underline dotted' }} onClick={() => abrir(`${g ? nombre(g) : 'Total familiar'} · ${k === 'total' ? 'total' : k === 'familiar' ? 'total destinado a fines familiares' : CONCEPTOS.find((c) => c.k === k)!.t} · ${tituloVista}`, ps)}>{pesos0(v)}</button> : '—'
  }
  const sinPlanilla = cerrados.filter((m) => !d.mesesConPlanilla.includes(m))

  // ---- series mensuales por grupo
  const porMes = (g: string | null, filtro: (p: Partida) => boolean = () => true) => meses.map((m) => suma(partidas.filter((p) => p.mes === m && (g == null || p.grupo === g) && cuenta(p) && filtro(p))))
  const fam = (p: Partida) => CONCEPTOS.find((c) => c.k === p.concepto)!.fam

  // ---- empresa
  const calculos = ger.g?.calculos ?? []
  const filaEmpresa = (m: string) => {
    const c = calculos.find((x) => x.costo.mes === m)
    const f = t.flujo.find((x) => x.mes === m)
    const ps = partidas.filter((p) => p.mes === m)
    const tot = (k: Concepto) => suma(ps.filter((p) => p.concepto === k))
    return {
      m, resultado: c ? c.costo.ingresos - c.costo.costo : null, flujo: f && f.fuente !== 'sin_datos' ? f.flujoOperativo : null,
      sueldosFam: tot('sueldos') + tot('extras'), gastos: tot('gastos') + tot('tarjeta'), retiros: tot('retiros') + tot('efectivo'),
      familiar: suma(ps.filter(fam)), inversiones: f ? f.inversiones : null, variacion: d.variacion.find((x) => x.mes === m)?.variacion_c ?? null, parcial: m === parcial || f?.fuente === 'extractos_parcial',
    }
  }

  // ---- rubros y comercios
  const gastoFam = partidas.filter((p) => cerrados.includes(p.mes) && fam(p) && p.concepto !== 'retiros' && p.concepto !== 'efectivo')
  const rubros = Array.from(new Set(gastoFam.map((p) => p.rubro))).sort()
  const porRubro = rubros.map((r) => ({ r, total: suma(gastoFam.filter((p) => p.rubro === r)) })).sort((a, b) => b.total - a.total)
  const comercios = new Map<string, Partida[]>()
  for (const p of gastoFam) { const k = p.texto.replace(/\s+\d+\/\d+$/, '').slice(0, 40); comercios.set(k, [...(comercios.get(k) ?? []), p]) }
  const topComercios = Array.from(comercios, ([k, ps]) => ({ k, ps, total: suma(ps) })).sort((a, b) => b.total - a.total).slice(0, 15)

  // ---- tarjetas por titular
  const titulares = Array.from(new Set([...partidas, ...pendientes, ...tarjetaEmpresa].filter((p) => p.origen === 'tarjeta').map((p) => p.integrante ?? 'Sin titular')))
  const enCerr = (p: Partida) => cerrados.includes(p.mes)
  const filaTit = (n: string) => {
    const de = (ps: Partida[]) => ps.filter((p) => p.origen === 'tarjeta' && (p.integrante ?? 'Sin titular') === n && enCerr(p))
    return { n, personal: de(partidas), empresa: de(tarjetaEmpresa), pendiente: de(pendientes), tarjetas: Array.from(new Set([...de(partidas), ...de(tarjetaEmpresa), ...de(pendientes)].map((p) => p.tarjeta).filter(Boolean))) }
  }

  const exportar = () => {
    const filas = [['Concepto', ...grupos.map((g) => g.nombre), 'Total familiar']]
    for (const c of CONCEPTOS) filas.push([c.t, ...grupos.map((g) => String((totGrupo.get(g.id)![c.k] / 100).toFixed(2))), String((totFam[c.k] / 100).toFixed(2))])
    filas.push(['Total', ...grupos.map((g) => String((totGrupo.get(g.id)!.total / 100).toFixed(2))), String((totFam.total / 100).toFixed(2))])
    const csv = '﻿' + filas.map((f) => f.map((x) => `"${x.replace(/"/g, '""')}"`).join(';')).join('\n')
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })); a.download = `economia-familiar-${vista}.csv`; a.click(); URL.revokeObjectURL(a.href)
  }

  return (
    <div className="fam-informe" style={{ display: 'grid', gap: 12 }}>
      <style>{'@media print{body *{visibility:hidden}.fam-informe,.fam-informe *{visibility:visible}.fam-informe{position:absolute;left:0;top:0;width:100%}.fam-no-print{display:none!important}.fam-informe .card{break-inside:avoid}}'}</style>
      <Tarjeta>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <b style={{ fontSize: 16 }}>Economía familiar · {tituloVista}</b>
          <span className="fam-no-print" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            <select value={vista} onChange={(e) => { setVista(e.target.value); setDetalle(null) }}>
              <option value="acumulado">Acumulado desde julio (meses completos)</option>
              {meses.map((m) => <option key={m} value={m}>{mesLargo(m)}{m === parcial ? ' (parcial)' : ''}</option>)}
            </select>
            <label style={{ fontSize: 13 }}><input type="checkbox" checked={conSueldos} onChange={(e) => setConSueldos(e.target.checked)} /> incluir sueldos</label>
            <button className="btn" onClick={() => window.print()}>Imprimir</button>
            <button className="btn" onClick={exportar}>Exportar cuadro (CSV)</button>
          </span>
        </div>
        <Nota>
          Los sueldos y extras salen de la planilla de Administración y siguen siendo costo de la empresa: se muestran como ingreso recibido por cada grupo, no se suman como retiro.
          Tarjetas: se cuentan los consumos personales de cada resumen (mes del ciclo), nunca el pago bancario. Lo pendiente de clasificar y lo que no tiene socio asignado va aparte, sin repartir.
          {sinPlanilla.length > 0 && <> Sin planilla de sueldos cargada: {sinPlanilla.map(mesLargo).join(', ')} (los sueldos de esos meses no figuran).</>}
          {' '}{mesLargo(parcial)} es el mes en curso: parcial y fuera del acumulado.
        </Nota>
      </Tarjeta>

      <Tarjeta>
        <b>Cuadro comparativo por grupo familiar</b>
        <TablaScroll>
          <table className="table" style={{ fontSize: 14 }}>
            <thead><tr><th>Concepto</th>{grupos.map((g) => <th key={g.id} style={{ ...R, color: color(g.id) }}>{g.nombre}</th>)}<th style={R}>Total familiar</th></tr></thead>
            <tbody>
              {CONCEPTOS.filter((c) => conSueldos || c.fam).map((c) => <tr key={c.k}><td>{c.t}{!c.fam && <span style={{ fontSize: 11, opacity: 0.6 }}> (costo de la empresa)</span>}</td>{grupos.map((g) => <td key={g.id} style={R}>{celda(g.id, c.k)}</td>)}<td style={R}>{celda(null, c.k)}</td></tr>)}
              <tr style={{ fontWeight: 600 }}><td>Total destinado a fines familiares (sin sueldos)</td>{grupos.map((g) => <td key={g.id} style={R}>{celda(g.id, 'familiar')}</td>)}<td style={R}>{celda(null, 'familiar')}</td></tr>
              {conSueldos && <tr style={{ fontWeight: 600 }}><td>Total de recursos recibidos o consumidos</td>{grupos.map((g) => <td key={g.id} style={R}>{celda(g.id, 'total')}</td>)}<td style={R}>{celda(null, 'total')}</td></tr>}
              <tr><td>Promedio mensual</td>{grupos.map((g) => <td key={g.id} style={R}>{pesos0(promedio(totGrupo.get(g.id)!))}</td>)}<td style={R}>{pesos0(promedio(totFam))}</td></tr>
              <tr><td>Participación sobre el total familiar</td>{grupos.map((g) => <td key={g.id} style={R}>{pct(totFam.total ? totGrupo.get(g.id)!.total / totFam.total : null)}</td>)}<td style={R}>100 %</td></tr>
              {vista !== 'acumulado' && <tr style={{ opacity: 0.8 }}><td>Promedio mensual jul–último mes completo</td>{grupos.map((g) => <td key={g.id} style={R}>{pesos0(suma(partidas.filter((p) => p.grupo === g.id && enCerr(p) && cuenta(p))) / Math.max(1, cerrados.length))}</td>)}<td style={R}>{pesos0(suma(partidas.filter((p) => enCerr(p) && cuenta(p))) / Math.max(1, cerrados.length))}</td></tr>}
              <tr style={{ opacity: 0.8 }}><td>Consumos de tarjeta pendientes de clasificar (aparte)</td>{grupos.map((g) => { const ps = pendientes.filter((p) => p.grupo === g.id && enVista(p)); return <td key={g.id} style={R}>{ps.length ? <button className="btn" style={{ border: 'none', background: 'none', padding: 0, color: 'inherit', textDecoration: 'underline dotted' }} onClick={() => abrir(`${g.nombre} · tarjeta pendiente de clasificar`, ps)}>{pesos0(suma(ps))}</button> : '—'}</td> })}<td style={R}>{pesos0(suma(pendientes.filter(enVista)))}</td></tr>
            </tbody>
          </table>
        </TablaScroll>
        <Nota>Tocá un importe para ver su composición completa.</Nota>
      </Tarjeta>

      {detalle && <Detalle titulo={detalle.titulo} ps={detalle.ps} cerrar={() => setDetalle(null)} />}

      <Tarjeta>
        <ColumnasAgrupadas pregunta="¿Cuánto recibió o consumió cada grupo por mes?" series={grupos.map((g) => ({ nombre: g.nombre, color: color(g.id) }))}
          subtitulo={`${conSueldos ? 'Con' : 'Sin'} sueldos. ${mesLargo(parcial)} parcial.`}
          grupos={meses.map((m) => ({ etiqueta: mesCorto(m) + (m === parcial ? '*' : ''), barras: grupos.map((g) => V(porMes(g.id)[meses.indexOf(m)])),
            tip: { titulo: mesLargo(m), filas: grupos.map((g) => ({ etiqueta: g.nombre, valor: pesos0(porMes(g.id)[meses.indexOf(m)]), color: color(g.id) })) } }))}
          tabla={{ columnas: ['Mes', ...grupos.map((g) => g.nombre)], filas: meses.map((m, i) => [mesLargo(m), ...grupos.map((g) => pesos0(porMes(g.id)[i]))]) }} />
      </Tarjeta>

      <Tarjeta>
        <b>Composición por grupo ({tituloVista})</b>
        <Apiladas filas={grupos.map((g) => ({ etiqueta: g.nombre, partes: CONCEPTOS.filter((c) => conSueldos || c.fam).map((c, i) => ({ nombre: c.t, valor: totGrupo.get(g.id)![c.k], color: COLORES[i % COLORES.length] })) }))} />
      </Tarjeta>

      <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))' }}>
        {grupos.map((g) => {
          const ps = psV.filter((p) => p.grupo === g.id && fam(p))
          const rs = Array.from(new Set(ps.map((p) => p.rubro))).map((r) => ({ etiqueta: r, valor: suma(ps.filter((p) => p.rubro === r)) }))
          return <Tarjeta key={g.id}><Torta pregunta={`${g.nombre}: ¿en qué se fue? (sin sueldos)`} subtitulo={tituloVista} porciones={rs.map((r) => ({ ...r, tip: { titulo: r.etiqueta, filas: [{ etiqueta: 'importe', valor: pesos0(r.valor) }] } }))}
            tabla={{ columnas: ['Rubro', 'Importe'], filas: rs.sort((a, b) => b.valor - a.valor).map((r) => [r.etiqueta, pesos0(r.valor)]) }} /></Tarjeta>
        })}
      </div>

      <Tarjeta>
        <Lineas pregunta="¿Cómo evoluciona lo destinado a fines familiares?" x={meses.map((m) => mesCorto(m) + (m === parcial ? '*' : ''))} fmt={pesos0}
          subtitulo="Sin sueldos: tarjetas personales, retiros, efectivo y gastos personales pagados por la empresa. * parcial."
          series={[{ nombre: 'Total familiar', color: C.texto, valores: porMes(null, fam).map((v, i) => ({ ...V(v), nat: meses[i] === parcial ? 'estimado' : 'real' })) },
            ...grupos.map((g) => ({ nombre: g.nombre, color: color(g.id), valores: porMes(g.id, fam).map((v) => V(v)) }))]}
          tabla={{ columnas: ['Mes', 'Total', ...grupos.map((g) => g.nombre)], filas: meses.map((m, i) => [mesLargo(m), pesos0(porMes(null, fam)[i]), ...grupos.map((g) => pesos0(porMes(g.id, fam)[i]))]) }} />
      </Tarjeta>

      <Tarjeta>
        <b>Tarjetas por titular (meses completos)</b>
        <TablaScroll>
          <table className="table" style={{ fontSize: 13 }}>
            <thead><tr><th>Titular</th><th>Tarjetas</th><th style={R}>Personales</th><th style={R}>Empresa</th><th style={R}>Pendientes</th><th style={R}>Total</th><th style={R}>Promedio mensual</th></tr></thead>
            <tbody>{titulares.map(filaTit).map((x) => <tr key={x.n}><td>{x.n}</td><td>{x.tarjetas.map((t) => `…${t}`).join(', ')}</td>
              <td style={R}><Ver ps={x.personal} t={`${x.n} · personales`} abrir={abrir} /></td><td style={R}><Ver ps={x.empresa} t={`${x.n} · empresa`} abrir={abrir} /></td><td style={R}><Ver ps={x.pendiente} t={`${x.n} · pendientes`} abrir={abrir} /></td>
              <td style={R}>{pesos0(suma([...x.personal, ...x.empresa, ...x.pendiente]))}</td><td style={R}>{pesos0(suma([...x.personal, ...x.empresa, ...x.pendiente]) / Math.max(1, cerrados.length))}</td></tr>)}</tbody>
          </table>
        </TablaScroll>
        <BarrasH pregunta="Consumos de tarjeta por titular" filas={titulares.map(filaTit).map((x): FilaH => ({ etiqueta: x.n, valor: V(suma(x.personal)), color: C.azul, tip: { titulo: x.n, filas: [{ etiqueta: 'personales', valor: pesos0(suma(x.personal)) }, { etiqueta: 'empresa', valor: pesos0(suma(x.empresa)) }, { etiqueta: 'pendientes', valor: pesos0(suma(x.pendiente)) }] } }))}
          subtitulo="Consumos personales (el resto, en el tooltip)." anchoEtiqueta={190} tabla={{ columnas: ['Titular', 'Personales'], filas: titulares.map(filaTit).map((x) => [x.n, pesos0(suma(x.personal))]) }} />
      </Tarjeta>

      <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))' }}>
        <Tarjeta><BarrasH pregunta="Principales rubros de consumo (meses completos)" anchoEtiqueta={170} subtitulo="Rubro deducido del comercio o del detalle (descriptivo)."
          filas={porRubro.map((r): FilaH => ({ etiqueta: r.r, valor: V(r.total), color: C.naranja, tip: { titulo: r.r, filas: [{ etiqueta: 'total', valor: pesos0(r.total) }, { etiqueta: 'promedio mensual', valor: pesos0(r.total / Math.max(1, cerrados.length)) }] } }))}
          tabla={{ columnas: ['Rubro', 'Total', 'Promedio mensual'], filas: porRubro.map((r) => [r.r, pesos0(r.total), pesos0(r.total / Math.max(1, cerrados.length))]) }} /></Tarjeta>
        <Tarjeta><BarrasH pregunta="Principales comercios y destinos (meses completos)" anchoEtiqueta={230}
          filas={topComercios.map((c): FilaH => ({ etiqueta: c.k, valor: V(c.total), color: C.aqua, tip: { titulo: c.k, filas: [{ etiqueta: 'total', valor: pesos0(c.total) }, { etiqueta: 'movimientos', valor: String(c.ps.length) }] } }))}
          tabla={{ columnas: ['Comercio', 'Total', 'Movimientos'], filas: topComercios.map((c) => [c.k, pesos0(c.total), String(c.ps.length)]) }} /></Tarjeta>
      </div>

      <Tarjeta>
        <b>Relación con la situación de Mercosur</b>
        <Nota>Resultado económico = cálculo del tablero del gerente (devengado). Flujo operativo = caja de la operación (extractos). Son cosas distintas. Inversiones y variación de disponibilidades van aparte.</Nota>
        <TablaScroll>
          <table className="table" style={{ fontSize: 13 }}>
            <thead><tr><th>Mes</th><th style={R}>Resultado económico</th><th style={R}>Flujo operativo</th><th style={R}>Sueldos de la familia (en el costo)</th><th style={R}>Gastos personales pagados por la empresa</th><th style={R}>Retiros</th><th style={R}>Total a fines familiares</th><th style={R}>Inversiones (neto)</th><th style={R}>Variación de disponibilidades</th></tr></thead>
            <tbody>{meses.map(filaEmpresa).map((x) => <tr key={x.m}><td>{mesLargo(x.m)}{x.parcial ? ' (parcial)' : ''}</td><td style={R}>{mpesos(x.resultado)}</td><td style={R}>{mpesos(x.flujo)}</td><td style={R}>{mpesos(x.sueldosFam)}</td><td style={R}>{mpesos(x.gastos)}</td><td style={R}>{mpesos(x.retiros)}</td><td style={R}><b>{mpesos(x.familiar)}</b></td><td style={R}>{mpesos(x.inversiones)}</td><td style={R}>{mpesos(x.variacion)}</td></tr>)}</tbody>
          </table>
        </TablaScroll>
      </Tarjeta>

      <Tarjeta>
        <b>Cuotas de tarjeta pendientes (próximos resúmenes)</b>
        <TablaScroll>
          <table className="table" style={{ fontSize: 13 }}>
            <thead><tr><th>Mes</th>{grupos.map((g) => <th key={g.id} style={R}>{g.nombre}</th>)}<th style={R}>Total</th></tr></thead>
            <tbody>{Array.from(new Set(futuras.map((f) => f.mes))).map((m) => <tr key={m}><td>{mesLargo(m)}</td>{grupos.map((g) => { const f = futuras.find((x) => x.mes === m && x.grupo === g.id); return <td key={g.id} style={R}>{f ? pesos0(f.importe_c) : '—'}</td> })}<td style={R}>{pesos0(futuras.filter((f) => f.mes === m).reduce((a, f) => a + f.importe_c, 0))}</td></tr>)}</tbody>
          </table>
        </TablaScroll>
        <details><summary style={{ cursor: 'pointer', fontSize: 13 }}>Ver cada compra en cuotas</summary>
          <TablaScroll><table className="table" style={{ fontSize: 12 }}><thead><tr><th>Mes</th><th>Grupo</th><th>Comercio</th><th>Cuota</th><th>Tratamiento</th><th style={R}>Importe</th></tr></thead>
            <tbody>{futuras.flatMap((f) => f.partidas.map((p, i) => <tr key={`${f.mes}${f.grupo}${i}`}><td>{mesCorto(f.mes)}</td><td>{nombre(f.grupo)}</td><td>{p.comercio}</td><td>{p.cuota}</td><td>{p.tratamiento}</td><td style={R}>{pesos0(p.importe_c)}</td></tr>))}</tbody></table></TablaScroll>
        </details>
      </Tarjeta>

      <Ajustes partidas={partidas.filter((p) => enCerr(p) && fam(p))} cerrados={cerrados} grupos={grupos} rec={rec} nombre={nombre} />

      <Tarjeta>
        <b>Pendientes de identificar o asignar (no se reparten)</b>
        <TablaScroll>
          <table className="table" style={{ fontSize: 13 }}>
            <tbody>
              <tr><td>Consumos de tarjeta sin clasificar (empresa o personal)</td><td style={R}><Ver ps={pendientes.filter(enCerr)} t="Tarjeta sin clasificar" abrir={abrir} /></td></tr>
              <tr><td>Gastos familiares sin socio asignado</td><td style={R}><Ver ps={partidas.filter((p) => p.grupo === SIN_GRUPO && enCerr(p))} t="Sin socio asignado" abrir={abrir} /></td></tr>
              <tr><td>Movimientos bancarios sin identificar (bandeja)</td><td style={R}>{d.sinIdentificar.length ? `${d.sinIdentificar.length} · ${pesos0(d.sinIdentificar.reduce((a, x) => a + x.importe_c, 0))} neto` : '—'}</td></tr>
            </tbody>
          </table>
        </TablaScroll>
        <Nota>Para asignarlos se usan las pantallas existentes: Gastos con tarjeta (clasificar consumo), Pendientes (bandeja del banco) y Gastos (socio de cada gasto personal).</Nota>
      </Tarjeta>
    </div>
  )
}

function Ver({ ps, t, abrir }: { ps: Partida[]; t: string; abrir: (t: string, ps: Partida[]) => void }) {
  const v = suma(ps)
  return v ? <button className="btn" style={{ border: 'none', background: 'none', padding: 0, color: 'inherit', textDecoration: 'underline dotted' }} onClick={() => abrir(t, ps)}>{pesos0(v)}</button> : <>—</>
}

function Detalle({ titulo, ps, cerrar }: { titulo: string; ps: Partida[]; cerrar: () => void }) {
  const [orden, setOrden] = useState<'importe' | 'fecha'>('importe')
  const l = orden === 'fecha' ? [...ps].sort((a, b) => a.fecha.localeCompare(b.fecha)) : ps
  return (
    <Tarjeta style={{ border: `1px solid ${C.azul}` }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <b>{titulo}</b><span style={{ opacity: 0.75 }}>{ps.length} partidas · {pesos(suma(ps))}</span>
        <span className="fam-no-print" style={{ display: 'flex', gap: 6 }}>
          <button className="btn" aria-pressed={orden === 'importe'} onClick={() => setOrden('importe')}>Por importe</button>
          <button className="btn" aria-pressed={orden === 'fecha'} onClick={() => setOrden('fecha')}>Por fecha</button>
          <button className="btn" onClick={cerrar}>Cerrar</button>
        </span>
      </div>
      <TablaScroll>
        <table className="table" style={{ fontSize: 12 }}>
          <thead><tr><th>Fecha</th><th>Mes</th><th>Origen</th><th>Integrante / tarjeta</th><th>Comercio o detalle</th><th>Rubro</th><th>Cuotas</th><th>Moneda</th><th style={R}>Importe</th></tr></thead>
          <tbody>{l.slice(0, 500).map((p) => <tr key={p.id + p.concepto}><td>{p.fecha.slice(0, 10)}</td><td>{mesCorto(p.mes)}</td><td>{p.origen}</td><td>{p.integrante ?? ''}{p.tarjeta ? ` …${p.tarjeta}` : ''}</td><td>{p.texto}</td><td>{p.rubro}</td>
            <td>{p.cuotas ? `${p.cuota}/${p.cuotas}` : ''}</td><td>{p.usd_c ? `USD ${(p.usd_c / 100).toLocaleString('es-AR')}` : 'ARS'}</td><td style={R}>{pesos(p.importe_c)}</td></tr>)}</tbody>
        </table>
      </TablaScroll>
      {l.length > 500 && <Nota>Se muestran las primeras 500 partidas.</Nota>}
    </Tarjeta>
  )
}

function Apiladas({ filas }: { filas: { etiqueta: string; partes: { nombre: string; valor: number; color: string }[] }[] }) {
  const max = Math.max(1, ...filas.map((f) => f.partes.reduce((a, p) => a + Math.max(0, p.valor), 0)))
  const leyenda = filas[0]?.partes ?? []
  return (
    <div style={{ display: 'grid', gap: 10 }}>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', fontSize: 12 }}>{leyenda.map((p) => <span key={p.nombre}><span style={{ display: 'inline-block', width: 10, height: 10, background: p.color, marginRight: 4 }} />{p.nombre}</span>)}</div>
      {filas.map((f) => {
        const tot = f.partes.reduce((a, p) => a + Math.max(0, p.valor), 0)
        return (
          <div key={f.etiqueta} style={{ display: 'grid', gridTemplateColumns: '170px 1fr 110px', gap: 8, alignItems: 'center' }}>
            <span style={{ fontSize: 13 }}>{f.etiqueta}</span>
            <div style={{ display: 'flex', height: 26, width: `${(tot / max) * 100}%`, minWidth: 2, borderRadius: 4, overflow: 'hidden' }}>
              {f.partes.filter((p) => p.valor > 0).map((p) => <div key={p.nombre} title={`${p.nombre}: ${pesos0(p.valor)} (${pct(tot ? p.valor / tot : null)})`} style={{ width: `${(p.valor / tot) * 100}%`, background: p.color }} />)}
            </div>
            <span style={{ fontSize: 13, textAlign: 'right' }}>{pesos0(tot)}</span>
          </div>
        )
      })}
      <TablaScroll>
        <table className="table" style={{ fontSize: 12 }}>
          <thead><tr><th>Grupo</th>{leyenda.map((p) => <th key={p.nombre} style={R}>{p.nombre}</th>)}</tr></thead>
          <tbody>{filas.map((f) => <tr key={f.etiqueta}><td>{f.etiqueta}</td>{f.partes.map((p) => <td key={p.nombre} style={R}>{pesos0(p.valor)}</td>)}</tr>)}</tbody>
        </table>
      </TablaScroll>
    </div>
  )
}

/** Cuadro descriptivo para evaluar ajustes y simulador de reducción (sin juicios ni alertas). */
function Ajustes({ partidas, cerrados, grupos, rec, nombre }: {
  partidas: Partida[]; cerrados: string[]; grupos: GrupoFam[]; nombre: (g: string) => string
  rec: ReturnType<typeof recurrentes>
}) {
  const [redGrupo, setRedGrupo] = useState<Record<string, string>>({})
  const [redRubro, setRedRubro] = useState<Record<string, string>>({})
  const n = Math.max(1, cerrados.length)
  const ultimo = cerrados[cerrados.length - 1]
  const previos = cerrados.slice(0, -1)
  const rubros = Array.from(new Set(partidas.map((p) => p.rubro))).sort()
  const celdaRG = (r: string, g: string) => suma(partidas.filter((p) => p.rubro === r && p.grupo === g)) / n
  const prom = (r: string) => suma(partidas.filter((p) => p.rubro === r)) / n
  const ult = (r: string) => suma(partidas.filter((p) => p.rubro === r && p.mes === ultimo))
  const antes = (r: string) => (previos.length ? suma(partidas.filter((p) => p.rubro === r && previos.includes(p.mes))) / previos.length : 0)
  const num = (s: string | undefined) => Math.min(100, Math.max(0, Number((s ?? '').replace(',', '.')) || 0)) / 100
  // Ahorro mensual: cada partida se reduce por el mayor de los dos porcentajes (grupo o rubro), sin sumarlos dos veces.
  const ahorroMes = partidas.reduce((a, p) => a + p.importe_c * Math.max(num(redGrupo[p.grupo]), num(redRubro[p.rubro])), 0) / n
  const porGrupo = grupos.map((g) => ({ g, v: partidas.filter((p) => p.grupo === g.id).reduce((a, p) => a + p.importe_c * Math.max(num(redGrupo[p.grupo]), num(redRubro[p.rubro])), 0) / n }))
  return (
    <>
      <Tarjeta>
        <b>Promedio mensual por rubro y grupo (meses completos, sin sueldos)</b>
        <TablaScroll>
          <table className="table" style={{ fontSize: 13 }}>
            <thead><tr><th>Rubro</th>{grupos.map((g) => <th key={g.id} style={R}>{g.nombre}</th>)}<th style={R}>Promedio mensual</th><th style={R}>{ultimo ? mesCorto(ultimo) : ''}</th><th style={R}>Promedio meses anteriores</th><th style={R}>Variación</th></tr></thead>
            <tbody>{rubros.sort((a, b) => prom(b) - prom(a)).map((r) => { const a = antes(r), u = ult(r); return <tr key={r}><td>{r}</td>{grupos.map((g) => <td key={g.id} style={R}>{pesos0(celdaRG(r, g.id))}</td>)}<td style={R}>{pesos0(prom(r))}</td><td style={R}>{pesos0(u)}</td><td style={R}>{pesos0(a)}</td><td style={R}>{a ? pct((u - a) / a, 0) : '—'}</td></tr> })}</tbody>
          </table>
        </TablaScroll>
      </Tarjeta>
      <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))' }}>
        <Tarjeta>
          <b>Gastos que se repiten (3 meses o más)</b>
          <TablaScroll><table className="table" style={{ fontSize: 12 }}><thead><tr><th>Grupo</th><th>Comercio o destino</th><th>Rubro</th><th>Meses</th><th style={R}>Promedio mensual</th></tr></thead>
            <tbody>{rec.recur.slice(0, 30).map((x, i) => <tr key={i}><td>{nombre(x.grupo)}</td><td>{x.texto}</td><td>{x.rubro}</td><td>{x.meses}</td><td style={R}>{pesos0(x.promedio_c)}</td></tr>)}</tbody></table></TablaScroll>
        </Tarjeta>
        <Tarjeta>
          <b>Gastos no repetidos de 1 M o más</b>
          <TablaScroll><table className="table" style={{ fontSize: 12 }}><thead><tr><th>Fecha</th><th>Grupo</th><th>Detalle</th><th style={R}>Importe</th></tr></thead>
            <tbody>{rec.extra.slice(0, 30).map((p) => <tr key={p.id}><td>{p.fecha.slice(0, 10)}</td><td>{nombre(p.grupo)}</td><td>{p.texto}</td><td style={R}>{pesos0(p.importe_c)}</td></tr>)}</tbody></table></TablaScroll>
        </Tarjeta>
      </div>
      <Tarjeta>
        <b>Simulador: ¿cuánto quedaría disponible si se reduce el gasto familiar?</b>
        <Nota>Ingresá un porcentaje de reducción por grupo o por rubro. Si una partida tiene los dos, se toma el mayor (no se suman). Base: promedio de los meses completos, sin sueldos.</Nota>
        <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))' }}>
          <div style={{ display: 'grid', gap: 4 }}>{grupos.map((g) => <label key={g.id} style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 13 }}><span style={{ width: 170 }}>{g.nombre}</span><input style={{ width: 70 }} inputMode="decimal" value={redGrupo[g.id] ?? ''} onChange={(e) => setRedGrupo({ ...redGrupo, [g.id]: e.target.value })} placeholder="0" /> %</label>)}</div>
          <div style={{ display: 'grid', gap: 4 }}>{rubros.map((r) => <label key={r} style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 13 }}><span style={{ width: 170 }}>{r}</span><input style={{ width: 70 }} inputMode="decimal" value={redRubro[r] ?? ''} onChange={(e) => setRedRubro({ ...redRubro, [r]: e.target.value })} placeholder="0" /> %</label>)}</div>
        </div>
        <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap', fontSize: 15 }}>
          <span>Disponible adicional por mes: <b>{pesos0(ahorroMes)}</b></span><span>Por año: <b>{pesos0(ahorroMes * 12)}</b></span>
        </div>
        <Nota>{porGrupo.filter((x) => x.v).map((x) => `${x.g.nombre}: ${pesos0(x.v)}/mes`).join(' · ')}</Nota>
      </Tarjeta>
    </>
  )
}


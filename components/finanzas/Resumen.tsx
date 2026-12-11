'use client'
// Mis finanzas — Resumen: indicadores del último mes y del acumulado, y tres gráficos.
import { useContext, useEffect, useState, type ReactNode } from 'react'
import { C, FUENTE_FLUJO, Nota, Sello, SelloParcial, Tarjeta, costoValor, flujoCompleto, mesCorto, mesLargo, mpesos, natCompuesta, pct, pesos, resultadoValor, valorFlujo,
  type MesResultado, type Naturaleza, type Tablero, type Valor } from './comun'
import { BarrasH, ColumnasAgrupadas, ColumnasConLinea, type FilaH } from './graficos'
import type { ModeloMes } from '@/lib/finanzas/modelo'
import { GerenteCtx, movDeSub } from './Gerente'
import { TortaPartes } from './Hora'
import { GRUPOS, type GrupoEconomico } from '@/lib/finanzas/estructura-economica'
import { comportamientoCostos, coberturaEstructura } from '@/lib/finanzas/contribucion'
import { equilibrioDelMes, type CalculoMes } from '@/lib/finanzas/gerente'
import type { Destino } from './comun'
import { MesCtx, api } from './comun'
import Indicadores from './Indicadores'
import { usePanel } from './PanelLateral'
import { DesgloseGastos } from './Gastos'
import GraficosPrincipales from './GraficosPrincipales'
import type { ClaveKpi } from '@/lib/finanzas/indicadores'
import { SIN_GRUPO, partidasFamilia, totales, type BancoFam, type EfectivoFam, type GrupoFam, type SueldoFam, type TarjetaFam } from '@/lib/finanzas/familia'

function Indicador({ titulo, valor, nat, pie, parcial, onClick, activo }: { titulo: string; valor: string; nat?: Naturaleza; pie?: ReactNode; parcial?: boolean; onClick?: () => void; activo?: boolean }) {
  return (
    <div className="card" role={onClick ? 'button' : undefined} tabIndex={onClick ? 0 : undefined} onClick={onClick} onKeyDown={onClick ? (e) => { if (e.key === 'Enter') onClick() } : undefined}
      title={onClick ? 'Tocá para ver la composición' : undefined}
      style={{ padding: 10, display: 'grid', gap: 2, minWidth: 0, cursor: onClick ? 'pointer' : undefined, outline: activo ? `2px solid ${C.azul}` : undefined }}>
      <div style={{ fontSize: 12, opacity: 0.75 }}>{titulo}</div>
      <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
        <span style={{ fontSize: 26, fontWeight: 700, lineHeight: 1.15 }}>{valor}</span>{nat && <Sello nat={nat} />}{parcial && <SelloParcial />}
      </div>
      {pie && <div style={{ fontSize: 11, opacity: 0.7 }}>{pie}</div>}
    </div>
  )
}

const prom = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null)

export default function Resumen({ t, bandeja, ir }: { t: Tablero; bandeja: number; ir?: (d: Destino) => void }) {
  const completos = t.flujo.filter(flujoCompleto)
  const parciales = t.flujo.filter((f) => f.fuente === 'extractos_parcial')
  const ultF = completos[completos.length - 1]
  const ultimoConDatos = [...t.flujo].reverse().find((f) => f.fuente !== 'sin_datos')
  const acumFlujo = completos.reduce((a, f) => a + f.flujoOperativo, 0)

  const conRes = t.resultado.map((r) => ({ r, v: resultadoValor(r) })).filter((x): x is { r: MesResultado; v: Valor & { informado: boolean } } => x.v != null)
  // Mes de referencia: el último terminado que calcula el modelo económico (el mes en curso nunca se muestra como resultado).
  const mesElegido = useContext(MesCtx)?.mes
  const ultR = conRes.find((x) => x.r.mes === mesElegido) ?? [...conRes].reverse().find((x) => x.r.modelo) ?? conRes[conRes.length - 1]
  const calculados = t.resultado.filter((r) => r.resultado != null && r.ingresos.v)
  const acumRes = conRes.reduce((a, x) => a + (x.v.v ?? 0), 0)
  const natAcum = conRes.length ? natCompuesta(conRes.map((x) => x.v)) : 'falta'
  const margenAcum = calculados.length ? calculados.reduce((a, r) => a + r.resultado!, 0) / calculados.reduce((a, r) => a + r.ingresos.v!, 0) : null
  const pendImporte = t.flujo.reduce((a, f) => a + f.pendientes, 0)
  const mesResp = t.respaldo.length ? t.respaldo.map((r) => r.mes).sort().pop()! : null
  const resp = t.respaldo.filter((r) => r.mes === mesResp)
  const [verResp, setVerResp] = useState(false)
  const panelR = usePanel()
  const gerR = useContext(GerenteCtx)
  const historiaR = (gerR?.g?.calculos ?? []).map((x) => x.costo)
  const KPI_PANEL: Record<ClaveKpi, Panel> = { horas: 'vendi', facturacion: 'vendi', precio: 'vendi', costos: 'costos', resultado: 'gano', margen: 'gano' }
  const detalleKpi = (k: ClaveKpi, mes: string) => {
    const mm = t.resultado.find((r) => r.mes === mes)?.modelo, cc = gerR?.g?.calculos.find((x) => x.costo.mes === mes)
    return mm && cc ? <PanelComposicion p={KPI_PANEL[k]} m={mm} c={cc} historia={historiaR} t={t} ir={ir} /> : null
  }
  const [verFam, setVerFam] = useState(false)
  const fam = useFamiliaMes()
  const natResp: Naturaleza = resp.length ? (resp.every((r) => r.naturaleza === 'real') ? 'real' : 'estimado') : 'falta'

  // --- gráfico 1: flujo operativo mensual + acumulado (sólo meses completos) ---
  let acum = 0
  const puntos = t.flujo.map((f) => {
    const completo = flujoCompleto(f)
    if (completo) acum += f.flujoOperativo
    const v = valorFlujo(f, f.flujoOperativo)
    return {
      etiqueta: mesCorto(f.mes), sub: f.fuente === 'historico' ? 'hist.' : f.fuente === 'extractos_parcial' ? 'parcial' : f.fuente === 'sin_datos' ? 's/d' : '',
      valor: v, linea: completo ? acum : null, parcial: f.fuente === 'extractos_parcial',
      tip: { titulo: `${mesLargo(f.mes)} · ${FUENTE_FLUJO[f.fuente]}`, alTocar: ir ? () => ir({ seccion: 'flujo' }) : undefined, filas: v ? [
        { etiqueta: 'flujo operativo', valor: pesos(f.flujoOperativo), nat: v.nat, fuente: v.fuente },
        ...(completo ? [{ etiqueta: 'acumulado', valor: pesos(acum), color: C.aqua, fuente: 'suma de los meses completos' }] : [{ etiqueta: 'acumulado', valor: 'no suma (mes incompleto)' }]),
      ] : [{ etiqueta: 'flujo operativo', valor: 'sin datos', nat: 'falta' as const, fuente: 'no hay extractos ni histórico del mes' }] },
    }
  })

  // --- gráfico 2: ingresos vs costo total, con el resultado ---
  const grupos = t.resultado.map((r) => {
    const cv = costoValor(r), rv = resultadoValor(r)
    return {
      etiqueta: mesCorto(r.mes), barras: [r.ingresos, cv], punto: rv,
      tip: { titulo: mesLargo(r.mes), alTocar: panelR && detalleKpi('resultado', r.mes) ? () => panelR.abrir(`Resultado · ${mesLargo(r.mes)}`, detalleKpi('resultado', r.mes)) : undefined, filas: [
        { etiqueta: 'ingresos', valor: r.ingresos.v != null ? pesos(r.ingresos.v) : 'falta', nat: r.ingresos.nat, fuente: r.ingresos.fuente, color: C.azul },
        { etiqueta: 'costo total', valor: cv ? pesos(cv.v) : 'falta', nat: cv?.nat ?? 'falta', fuente: cv?.fuente ?? 'faltan componentes obligatorios', color: C.naranja },
        { etiqueta: rv?.informado ? 'resultado informado por el análisis' : 'resultado', valor: rv ? pesos(rv.v) : 'falta', nat: rv?.nat ?? 'falta', fuente: rv?.fuente, color: C.aqua },
      ] },
    }
  })

  // --- gráfico 3: último mes vs mes anterior vs promedio ---
  const ref = ultR?.r.mes ?? ultF?.mes
  const idx = ref ? t.meses.indexOf(ref) : -1
  const filasComp: FilaH[] = []
  if (idx >= 0) {
    const metricas: { n: string; val: (i: number) => Valor | null }[] = [
      { n: 'Flujo operativo', val: (i) => (flujoCompleto(t.flujo[i]) ? valorFlujo(t.flujo[i], t.flujo[i].flujoOperativo) : null) },
      { n: 'Ingresos', val: (i) => (t.resultado[i].ingresos.v != null ? t.resultado[i].ingresos : null) },
      { n: 'Costo total', val: (i) => costoValor(t.resultado[i]) },
      { n: 'Resultado', val: (i) => resultadoValor(t.resultado[i]) },
    ]
    for (const m of metricas) {
      const todos = t.meses.map((_, i) => m.val(i)).filter((v): v is Valor => v != null && v.v != null)
      const actual = m.val(idx)
      const ant = idx > 0 ? m.val(idx - 1) : null
      const p = prom(todos.map((v) => v.v!))
      const fila = (et: string, v: Valor | null, color: string, fuente: string) => filasComp.push({
        etiqueta: `${m.n} · ${et}`, color, valor: v ?? { v: null, nat: 'falta', fuente: 'sin dato' },
        tip: { titulo: `${m.n} · ${et}`, filas: [{ etiqueta: m.n.toLowerCase(), valor: v?.v != null ? pesos(v.v) : 'falta', nat: v?.nat ?? 'falta', fuente }] },
      })
      fila(mesCorto(ref!), actual, C.azul, actual?.fuente ?? 'sin dato')
      fila(idx > 0 ? mesCorto(t.meses[idx - 1]) : 'mes anterior', ant, C.naranja, ant?.fuente ?? 'sin dato del mes anterior')
      fila('promedio', p == null ? null : { v: p, nat: natCompuesta(todos), fuente: `promedio de ${todos.length} mes(es) con dato del período` }, C.aqua, `promedio de ${todos.length} mes(es) con dato del período`)
    }
  }

  const graficoRespaldo = resp.length > 0 ? (
    <div style={{ display: 'grid', gap: 6 }}>
      <b>Respaldo financiero de {mesLargo(mesResp!)}: {mpesos(resp.reduce((a, r) => a + Number(r.valor_c), 0))}</b>
      <TortaPartes pregunta="¿Dónde está el respaldo?" partes={resp.map((r) => ({ t: `${r.concepto}${r.banco ? ` (${r.banco})` : ''}`, v: Number(r.valor_c) }))} />
      <Nota>Respaldo = FIMA + dólares en Galicia (Balanz aparte). Fuente de cada línea: {Array.from(new Set(resp.map((r) => r.fuente))).join(' · ')}.</Nota>
    </div>
  ) : null
  const graficoCaja = (
        <ColumnasConLinea pregunta="¿Cuánta caja generó la operación cada mes?" nombreColumna="Flujo operativo" nombreLinea="Acumulado (meses completos)" puntos={puntos}
          subtitulo="Sin traspasos entre cuentas propias, inversiones, socios ni gastos personales de la familia. «hist.» = histórico (análisis manual); «parcial» = un solo banco (incompleto, no suma al acumulado)."
          tabla={{ columnas: ['Mes', 'Fuente', 'Flujo operativo', 'Acumulado'], filas: puntos.map((p, i) => [mesLargo(t.flujo[i].mes), <>{FUENTE_FLUJO[t.flujo[i].fuente]} {p.parcial && <SelloParcial />}</>, p.valor ? pesos(p.valor.v) : '—', p.linea != null ? pesos(p.linea) : '—']) }} />
  )
  const graficoIngresos = (
        <ColumnasAgrupadas pregunta="¿Los ingresos cubrieron el costo total?" series={[{ nombre: 'Ingresos', color: C.azul }, { nombre: 'Costo total', color: C.naranja }]} nombrePunto="Resultado" grupos={grupos}
          subtitulo="Devengado por mes de servicio. Punto hueco = resultado no real o informado por el análisis."
          tabla={{ columnas: ['Mes', 'Ingresos', 'Costo total', 'Resultado'], filas: t.resultado.map((r) => { const cv = costoValor(r), rv = resultadoValor(r)
            return [mesLargo(r.mes), r.ingresos.v != null ? <>{pesos(r.ingresos.v)} <Sello nat={r.ingresos.nat} /></> : <Sello nat="falta" />, cv ? <>{pesos(cv.v)} <Sello nat={cv.nat} /></> : <Sello nat="falta" />,
              rv ? <>{pesos(rv.v)} <Sello nat={rv.nat} />{rv.informado && ' (informado por el análisis)'}</> : <Sello nat="falta" />] }) }} />
  )
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <Indicadores t={t} ir={ir} detalle={detalleKpi} />
      {ultR?.r.modelo && <Respuestas m={ultR.r.modelo} bandeja={bandeja} t={t} ir={ir} />}
      <div style={{ display: 'grid', gap: 8, gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))' }}>
        <Indicador titulo={`Flujo operativo · ${ultF ? mesLargo(ultF.mes) : 'sin mes completo'}`} valor={mpesos(ultF?.flujoOperativo)} nat={ultF ? 'real' : 'falta'}
          pie={ultF ? <>Fuente: {FUENTE_FLUJO[ultF.fuente]}{ultimoConDatos && ultimoConDatos.fuente === 'extractos_parcial' && <> · {mesLargo(ultimoConDatos.mes)} está incompleto y no se muestra como mes</>}</> : 'Sin meses con extractos completos ni histórico'} />
        <Indicador titulo="Flujo operativo acumulado" valor={mpesos(completos.length ? acumFlujo : null)} nat={completos.length ? 'real' : 'falta'}
          pie={`${completos.length} mes(es) completos${parciales.length ? ` · excluye ${parciales.length} mes(es) parciales` : ''}`} />
        {/* El resultado del mes ya está en los indicadores y en «lo esencial»: esta tarjeta muestra lo que
            agrega, el resultado después de lo destinado a la familia. Sin modelo del mes (análisis histórico)
            queda el resultado devengado, porque no figura en otro lado. */}
        {ultR?.r.modelo && fam ? (
          <Indicador titulo={`Después de la familia · ${mesLargo(ultR.r.mes)}`} valor={mpesos(familiaDelMes(fam, ultR.r.modelo).final)} nat={ultR.v.nat}
            onClick={() => (panelR ? panelR.abrir(`Después de la familia · ${mesLargo(ultR.r.mes)}`, <ResultadoFinal m={ultR.r.modelo!} d={fam} />) : setVerFam(!verFam))} activo={verFam}
            pie={<>Resultado de la empresa {mpesos(ultR.v.v)} menos lo destinado a fines familiares · ver detalle</>} />
        ) : (
          <Indicador titulo={`Resultado devengado · ${ultR ? mesLargo(ultR.r.mes) : '—'}`} valor={mpesos(ultR?.v.v)} nat={ultR?.v.nat ?? 'falta'}
            pie={ultR ? (ultR.v.informado ? 'Resultado informado por el análisis' : `Margen ${pct(ultR.r.margen)}`) : 'Faltan componentes obligatorios'} />
        )}
        <Indicador titulo="Resultado acumulado" valor={mpesos(conRes.length ? acumRes : null)} nat={natAcum} pie={`${conRes.length} mes(es) con resultado`} />
        <Indicador titulo="Margen del período" valor={pct(margenAcum)} nat={calculados.length ? natCompuesta(calculados.map((r) => resultadoValor(r)!)) : 'falta'}
          pie={`Resultado ÷ ingresos de ${calculados.length} mes(es) calculados`} />
        <Indicador onClick={ir ? () => ir({ seccion: 'cierre' }) : undefined} titulo="Pendientes de la bandeja" valor={`${bandeja}`} pie={<>Importe neto en el período: {pesos(pendImporte)} · ver el cierre del mes</>} />
        <Indicador onClick={resp.length ? () => (panelR ? panelR.abrir('Respaldo financiero', graficoRespaldo) : setVerResp(!verResp)) : undefined} activo={verResp} titulo={`Respaldo financiero${mesResp ? ` · ${mesLargo(mesResp)}` : ''}`} valor={mpesos(resp.length ? resp.reduce((a, r) => a + Number(r.valor_c), 0) : null)} nat={natResp}
          pie={resp.length ? resp.map((r) => `${r.concepto}: ${mpesos(Number(r.valor_c))}`).join(' · ') : 'Sin datos de respaldo en el período'} />
      </div>

      {verFam && ultR?.r.modelo && fam && <ResultadoFinal m={ultR.r.modelo} d={fam} onCerrar={() => setVerFam(false)} />}
      {verResp && resp.length > 0 && (
        <Tarjeta>
          <b>Respaldo financiero de {mesLargo(mesResp!)}: {mpesos(resp.reduce((a, r) => a + Number(r.valor_c), 0))}</b>
          <TortaPartes pregunta="¿Dónde está el respaldo?" partes={resp.map((r) => ({ t: `${r.concepto}${r.banco ? ` (${r.banco})` : ''}`, v: Number(r.valor_c) }))} />
          <Nota>Respaldo = FIMA + dólares en Galicia (Balanz aparte). Fuente de cada línea: {Array.from(new Set(resp.map((r) => r.fuente))).join(' · ')}. La evolución mensual de la caja está en «Caja y respaldo».</Nota>
        </Tarjeta>)}
      <GraficosPrincipales t={t} ir={ir} graficoCaja={graficoCaja} graficoIngresos={graficoIngresos} graficoRespaldo={graficoRespaldo} fam={fam}
        abrir={panelR ? (p, mes, soloGrupos) => { const mm = t.resultado.find((r) => r.mes === mes)?.modelo, cc = gerR?.g?.calculos.find((x) => x.costo.mes === mes); if (mm && cc) panelR.abrir(`Composición · ${mesLargo(mes)}`, <PanelComposicion p={p} m={mm} c={cc} historia={historiaR} t={t} ir={ir} soloGrupos={soloGrupos} />) } : undefined}
        abrirFamilia={panelR && fam ? (mes) => { const mm = t.resultado.find((r) => r.mes === mes)?.modelo; if (mm) panelR.abrir(`Después de la familia · ${mesLargo(mes)}`, <ResultadoFinal m={mm} d={fam} />) } : undefined} />
      <Tarjeta>
        {filasComp.length ? (
          <BarrasH pregunta={`¿Cómo viene ${ref ? mesLargo(ref) : 'el último mes'} frente al mes anterior y al promedio?`} filas={filasComp} anchoEtiqueta={190} alturaFila={22}
            tabla={{ columnas: ['Indicador', 'Importe', 'Naturaleza'], filas: filasComp.map((f) => [f.etiqueta, f.valor.v != null ? pesos(f.valor.v) : '—', <Sello key="s" nat={f.valor.nat} />]) }} />
        ) : <Nota>Todavía no hay un mes con datos para comparar.</Nota>}
      </Tarjeta>
    </div>
  )
}

/** Las preguntas de la pantalla principal, con las cifras del modelo económico único del mes terminado. */
function Respuestas({ m, bandeja, t, ir }: { m: ModeloMes; bandeja: number; t: Tablero; ir?: (d: Destino) => void }) {
  const ger = useContext(GerenteCtx)
  const c = ger?.g?.calculos.find((x) => x.costo.mes === m.mes) ?? null
  const historia = (ger?.g?.calculos ?? []).map((x) => x.costo)
  const [abierto, setAbierto] = useState<Panel | null>(null)
  const panel = usePanel()
  // Con panel lateral, la composición se abre al costado (la pantalla queda como estaba); si no, debajo.
  const ab = (p: Panel) => (c ? { onClick: () => (panel ? panel.abrir(`Composición · ${mesLargo(m.mes)}`, <PanelComposicion p={p} m={m} c={c} historia={historia} t={t} ir={ir} />) : setAbierto(abierto === p ? null : p)), activo: !panel && abierto === p } : {})
  const op = m.grupos.directo + m.grupos.indirecto
  const prov = m.nat !== 'real' || m.ingresosEstimados !== 0 || m.costoEstimado !== 0 || m.costoPendiente !== 0
  const h = (v: number | null) => (v == null ? '—' : `${pesos(Math.round(v))}/h`)
  const aportan = [...m.clientes].sort((a, b) => b.contribucion - a.contribucion)
  const cubren = (() => { let acc = 0, n = 0; for (const c of aportan) { if (acc >= m.fijo) break; acc += c.contribucion; n++ } return acc >= m.fijo ? n : null })()
  const nat: Naturaleza = prov ? 'estimado' : 'real'
  return (
    <Tarjeta>
      <b>{mesLargo(m.mes)}: lo esencial</b>
      <Nota>Mes terminado. Mismas cifras en Resultado, Gastos, Composición, Contribución y Simulador.{prov ? ' Resultado provisional: hay ingresos o costos estimados o pendientes (ver abajo).' : ''}</Nota>
      <div style={{ display: 'grid', gap: 8, gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))' }}>
        <Indicador {...ab('vendi')} titulo="¿Cuánto vendí?" valor={mpesos(m.ingresos)} nat={m.ingresosEstimados ? 'estimado' : 'real'} pie={<>{m.horas.toLocaleString('es-AR', { maximumFractionDigits: 0 })} h · {h(m.porHora.precio)}{m.ingresosEstimados ? <> · {mpesos(m.ingresosEstimados)} sin factura todavía</> : null}</>} />
        <Indicador {...ab('servicio')} titulo="¿Cuánto cuesta prestar el servicio?" valor={mpesos(op)} nat={nat} pie={<>vigilancia y supervisión · {h(m.porHora.operativo)}</>} />
        <Indicador {...ab('administrar')} titulo="¿Cuánto cuesta administrar?" valor={mpesos(m.grupos.administrativo)} nat={nat} pie={<>{h(m.porHora.administrativo)} · fiscal y financiero {mpesos(m.grupos.fiscal)}</>} />
        <Indicador {...ab('estructura')} titulo="¿Cuánto cuesta sostener la estructura?" valor={mpesos(m.fijo)} nat={nat} pie="costo fijo del mes (no baja si se pierde un cliente)" />
        <Indicador {...ab('gano')} titulo={prov ? '¿Cuánto gano? (provisional)' : '¿Cuánto gano?'} valor={mpesos(m.resultado)} nat={nat} pie={<>margen {pct(m.ingresos ? m.resultado / m.ingresos : null)}{m.rango.min !== m.rango.max ? <> · rango {mpesos(m.rango.min)} a {mpesos(m.rango.max)}</> : null}</>} />
        <Indicador {...ab('clientes')} titulo="¿Qué clientes aportan?" valor={aportan.length ? aportan[0].cliente : '—'} pie={<>{aportan.slice(0, 3).map((c) => `${c.cliente} ${mpesos(c.contribucion)}`).join(' · ')}{cubren ? <> · hacen falta {cubren} de {aportan.length} clientes para cubrir la estructura</> : null}</>} />
        <Indicador {...ab('vender')} titulo="¿Cuánto necesito vender?" valor={mpesos(m.equilibrioFacturacion)} nat={nat} pie={<>{m.equilibrioHoras != null ? `${m.equilibrioHoras.toLocaleString('es-AR', { maximumFractionDigits: 0 })} h` : '—'} de equilibrio · margen de seguridad {pct(m.margenSeguridad)}</>} />
        <Indicador {...ab('falta')} titulo="¿Qué información falta?" valor={mpesos(m.ingresosEstimados + m.costoEstimado + m.costoPendiente + m.faltantes.total)} nat={prov ? 'estimado' : 'real'} pie={<>ingresos sin factura {mpesos(m.ingresosEstimados)} · costos estimados o provisionados {mpesos(m.costoEstimado)} · costo sin clasificar {mpesos(m.costoPendiente)} (podría no ser de la empresa: {mpesos(m.dudoso)}){m.faltantes.total ? <> · faltan incorporar {mpesos(m.faltantes.total)}</> : null} · conciliado {pct(m.conciliado.ingresos)} de ingresos y {pct(m.conciliado.costos)} de costos · {bandeja} movimiento(s) en la bandeja</>} />
      </div>
      {abierto && c && <PanelComposicion p={abierto} m={m} c={c} historia={historia} t={t} ir={ir} onCerrar={() => setAbierto(null)} />}
    </Tarjeta>
  )
}

export type Panel = 'vendi' | 'servicio' | 'administrar' | 'estructura' | 'gano' | 'clientes' | 'vender' | 'falta' | 'costos'
const finMes = (m: string) => { const [a, mm] = m.slice(0, 7).split('-').map(Number); return `${m.slice(0, 7)}-${String(new Date(a, mm, 0).getDate()).padStart(2, '0')}` }
const RR = { textAlign: 'right' as const }

/** Panel de composición de un indicador del Resumen: gráfico, partes, % y acceso a los movimientos originales. */
export function PanelComposicion({ p, m, c, historia, t, ir, onCerrar, soloGrupos }: { p: Panel; m: ModeloMes; c: CalculoMes; historia: CalculoMes['costo'][]; t: Tablero; ir?: (d: Destino) => void; onCerrar?: () => void
  /** Para p = 'costos': sólo estos grupos (p. ej. al tocar una porción de la torta). */
  soloGrupos?: GrupoEconomico[] }) {
  const k = c.costo
  const panel = usePanel()
  const subs = (gs: GrupoEconomico[]) => k.grupos.filter((x) => gs.includes(x.grupo)).sort((a, b) => b.importe - a.importe)
  const verMov = (sub: string) => {
    const d = movDeSub(sub)
    if (!d || !panel) return null
    const inicial = d.tratamiento === 'bandeja' ? { clase: 'pendiente' as const } : { clase: 'todo' as const, categoria: d.categoria }
    return <button className="btn" style={{ fontSize: 11, padding: '0 6px' }} onClick={() => panel.bajar(sub, <DesgloseGastos mes={m.mes} inicial={inicial} />)}>Ver movimientos</button>
  }
  const mov = (sub: string) => { const d = movDeSub(sub); if (d && panel) return verMov(sub); return d && ir ? <button className="btn" style={{ fontSize: 11, padding: '0 6px' }} onClick={() => ir({ seccion: 'movimientos', desde: m.mes.slice(0, 10), hasta: finMes(m.mes), ...d })}>Movimientos</button> : null }
  const tablaSubs = (gs: GrupoEconomico[]) => {
    const tot = subs(gs).reduce((a, x) => a + x.importe, 0)
    const hh = (v: number) => (m.horas ? pesos(Math.round(v / m.horas)) : '—')
    // Un bloque por grupo, con su nombre completo y subtotal; debajo, cada concepto con su respaldo y sus movimientos.
    return (
      <table className="table" style={{ fontSize: 12 }}>
        <thead><tr><th>Grupo y concepto</th><th style={RR}>Importe</th><th style={RR}>$/h</th><th style={RR}>% del total</th><th>Respaldo</th><th /></tr></thead>
        <tbody>{gs.map((g) => {
          const xs = subs([g]), st = xs.reduce((a, x) => a + x.importe, 0)
          if (!xs.length) return null
          const nombre = g === 'sin_asignar' ? 'Costo sin grupo asignado (pagos que todavía no tienen rubro: hay que clasificarlos)' : GRUPOS.find((x) => x.k === g)?.t ?? g
          return [
            <tr key={g} style={{ fontWeight: 700, background: 'rgba(148,163,184,.12)' }}><td>{nombre}</td><td style={RR}>{mpesos(st)}</td><td style={RR}>{hh(st)}</td><td style={RR}>{pct(tot ? st / tot : null)}</td><td /><td /></tr>,
            ...xs.map((x) => <tr key={g + x.sub}><td style={{ paddingLeft: 22 }}>{x.sub}</td><td style={RR}>{mpesos(x.importe)}</td><td style={RR}>{hh(x.importe)}</td>
              <td style={RR}>{pct(tot ? x.importe / tot : null)}</td><td><Sello nat={x.nat === 'pendiente' ? 'falta' : x.nat} titulo={x.fuente} /></td><td>{mov(x.sub)}</td></tr>),
          ]
        })}
          <tr style={{ fontWeight: 700 }}><td>Total</td><td style={RR}>{mpesos(tot)}</td><td style={RR}>{hh(tot)}</td><td /><td /><td /></tr></tbody>
      </table>)
  }
  const porGrupo = (gs: GrupoEconomico[]) => gs.map((g) => ({ t: GRUPOS.find((x) => x.k === g)!.t, v: m.grupos[g] }))
  let titulo = '', cuerpo: ReactNode = null, nota = ''
  if (p === 'costos') {
    const gs = soloGrupos ?? GRUPOS.filter((g) => g.costo).map((g) => g.k)
    const tot = gs.reduce((a, g) => a + m.grupos[g], 0)
    titulo = soloGrupos ? `${gs.map((g) => GRUPOS.find((x) => x.k === g)!.t).join(' + ')} · ${mesLargo(m.mes)}: ${mpesos(tot)}` : `Costo total de ${mesLargo(m.mes)}: ${mpesos(m.costo)}`
    cuerpo = <>{gs.length > 1 && <TortaPartes pregunta="¿En qué grupos se compone?" partes={porGrupo(gs)} />}{tablaSubs(gs)}</>
    nota = 'Costo devengado por mes de servicio, agrupado sin repetir importes: cada concepto está en un solo grupo y los grupos suman el costo total. «Ver movimientos» abre los pagos del banco y la tarjeta detrás del concepto (criterio de caja, por mes de pago).'
  } else if (p === 'vendi') {
    titulo = `Ventas de ${mesLargo(m.mes)}: ${mpesos(m.ingresos)}`
    const cs = [...c.clientes].filter((x) => x.ingresos).sort((a, b) => b.ingresos - a.ingresos)
    cuerpo = <>
      <TortaPartes pregunta="¿Quiénes compran?" partes={cs.map((x) => ({ t: x.cliente, v: x.ingresos }))} />
      <table className="table" style={{ fontSize: 12 }}><thead><tr><th>Cliente</th><th style={RR}>Horas</th><th style={RR}>Facturado</th><th style={RR}>Ajuste</th><th style={RR}>A facturar (estimado)</th><th style={RR}>Ingresos</th><th style={RR}>Precio/h</th><th style={RR}>Tarifa/h</th></tr></thead>
        <tbody>{cs.map((x) => <tr key={x.cliente}><td>{x.cliente}</td><td style={RR}>{Math.round(x.horas).toLocaleString('es-AR')}</td><td style={RR}>{mpesos(x.facturado)}</td><td style={RR}>{x.ajuste ? mpesos(x.ajuste) : '—'}</td>
          <td style={RR}>{x.aFacturar ? <>{mpesos(x.aFacturar)} <Sello nat="estimado" titulo={x.estimadoCon ?? ''} /></> : '—'}</td><td style={RR}>{mpesos(x.ingresos)}</td><td style={RR}>{x.precioHora ? pesos(Math.round(x.precioHora)) : '—'}</td><td style={RR}>{x.tarifaHora ? pesos(Math.round(x.tarifaHora)) : '—'}</td></tr>)}</tbody></table>
    </>
    nota = 'Ingresos sin IVA por mes de servicio: facturas, remitos y ajustes; lo que falta facturar se estima con el abono o la tarifa vigente y se reemplaza al llegar la factura. Los comprobantes originales están en Facturación.'
  } else if (p === 'servicio') {
    titulo = `Prestar el servicio en ${mesLargo(m.mes)}: ${mpesos(m.grupos.directo + m.grupos.indirecto)}`
    cuerpo = <><TortaPartes pregunta="Directo e indirecto" partes={porGrupo(['directo', 'indirecto'])} />{tablaSubs(['directo', 'indirecto'])}</>
    nota = 'Costo operativo directo = vigiladores (sueldo, cargas, extras, eventuales). Costo operativo indirecto = supervisión, vehículos, aguinaldo y otros indirectos. Las personas y su costo por cliente están en Rentabilidad por cliente → composición de la hora.'
  } else if (p === 'administrar') {
    titulo = `Administrar en ${mesLargo(m.mes)}: ${mpesos(m.grupos.administrativo)} (+ fiscal y financiero ${mpesos(m.grupos.fiscal)})`
    cuerpo = <><TortaPartes pregunta="Administración, fiscal y financiero" partes={subs(['administrativo', 'fiscal']).map((x) => ({ t: x.sub, v: x.importe }))} />{tablaSubs(['administrativo', 'fiscal'])}</>
  } else if (p === 'estructura') {
    const cc = comportamientoCostos(k, historia)
    const COMP: Record<string, string> = { variable: 'variable', semivariable: 'semivariable', fijo: 'fijo', extraordinario: 'extraordinario', sin_datos: 'sin datos (se trata como fijo)' }
    const EV: Record<string, string> = { si: 'sí', no: 'no', con_demora: 'con demora', por_escalones: 'por escalones' }
    titulo = `Sostener la estructura en ${mesLargo(m.mes)}: ${mpesos(m.fijo)} de costo fijo`
    cuerpo = <>
      <TortaPartes pregunta="¿Qué compone la estructura fija y semivariable?" partes={cc.filter((x) => x.comportamiento !== 'variable').map((x) => ({ t: x.concepto, v: x.importe }))} />
      <table className="table" style={{ fontSize: 12 }}><thead><tr><th>Rubro</th><th style={RR}>Importe</th><th>Comportamiento</th><th>¿Baja si se pierde un cliente?</th><th>Criterio</th></tr></thead>
        <tbody>{cc.map((x) => <tr key={x.concepto}><td>{x.concepto}</td><td style={RR}>{mpesos(x.importe)}</td><td>{COMP[x.comportamiento]}</td><td>{EV[x.evitable] ?? x.evitable}</td><td style={{ fontSize: 11 }}>{x.criterio}</td></tr>)}</tbody></table>
      <b style={{ fontSize: 13 }}>Detalle por grupo: cada concepto, su respaldo y el botón para ver los movimientos del banco</b>
      {tablaSubs(['indirecto', 'administrativo', 'fiscal', 'extraordinario', 'sin_asignar'])}
    </>
    nota = `Costo fijo = costo total − variable atribuible a clientes (laboral, eventuales, impuestos sobre ventas) − extraordinarios. Es un subtotal: incluye supervisión, administración y estructura general; no se suma a «prestar el servicio» ni a «administrar», que miran los mismos costos por grupo. Desde «Movimientos» se llega a la persona o proveedor y al movimiento original.`
  } else if (p === 'gano') {
    titulo = `Resultado de ${mesLargo(m.mes)}: ${mpesos(m.resultado)} (rango ${mpesos(m.rango.min)} a ${mpesos(m.rango.max)})`
    const filas: [string, number][] = [['Ingresos', m.ingresos], ...GRUPOS.filter((g) => g.costo).map((g) => [`− ${g.t}`, -m.grupos[g.k]] as [string, number]), ['= Resultado', m.resultado]]
    cuerpo = <table className="table" style={{ fontSize: 12 }}><tbody>
      <tr style={{ fontWeight: 600 }}><td>Resultado documentado (comprobantes y pagos)</td><td style={RR}>{mpesos(m.resultados.documentado)}</td><td /></tr>
      <tr style={{ fontWeight: 600 }}><td>Resultado provisional (+ servicio sin facturar − obligaciones devengadas)</td><td style={RR}>{mpesos(m.resultados.provisional)}</td><td /></tr>
      <tr><td>Resultado proyectado (+ estimaciones sin respaldo)</td><td style={RR}>{mpesos(m.resultados.proyectado)}</td><td /></tr>
      {m.sinDeterminar.map((x) => <tr key={x.concepto}><td style={{ paddingLeft: 18 }}>sin determinar: {x.concepto}{x.horas ? ` (${Math.round(x.horas).toLocaleString('es-AR')} h)` : ''}</td><td style={RR}>{mpesos(x.incidencia)}</td><td style={{ fontSize: 11 }}>{x.fuente}</td></tr>)}
      {filas.map(([a, v]) => <tr key={a} style={{ fontWeight: a.startsWith('=') || a === 'Ingresos' ? 600 : 400 }}><td>{a}</td><td style={RR}>{mpesos(v)}</td><td style={RR}>{pct(m.ingresos ? v / m.ingresos : null)}</td></tr>)}
      <tr><td>Desfavorable: faltan incorporar {mpesos(m.faltantes.total)} y podrían no cobrarse {mpesos(m.ingresosSinTarifa)} sin tarifa</td><td style={RR}>{mpesos(m.rango.min)}</td><td /></tr>
      <tr><td>Favorable: {mpesos(m.dudoso)} podrían no ser costo de la empresa</td><td style={RR}>{mpesos(m.rango.max)}</td><td /></tr></tbody></table>
    nota = 'Provisional mientras haya ingresos estimados, costos provisionados o sin clasificar: el detalle está en «¿Qué información falta?» y en la bandeja.'
  } else if (p === 'clientes') {
    const cob = coberturaEstructura(c)
    titulo = `Contribución de cada cliente en ${mesLargo(m.mes)} (estructura fija ${mpesos(cob.fijo)})`
    cuerpo = <table className="table" style={{ fontSize: 12 }}><thead><tr><th>#</th><th>Cliente</th><th style={RR}>Ingresos</th><th style={RR}>Contribución</th><th style={RR}>%</th><th style={RR}>Acumulada</th><th style={RR}>Cubre de la estructura</th></tr></thead>
      <tbody>{cob.filas.map((x) => <tr key={x.cliente}><td>{x.orden}</td><td>{x.cliente}</td><td style={RR}>{mpesos(x.ingresos)}</td><td style={{ ...RR, color: x.contribucion < 0 ? C.rojo : undefined }}>{mpesos(x.contribucion)}</td><td style={RR}>{pct(x.contribucionPct)}</td><td style={RR}>{mpesos(x.acumulada)}</td><td style={RR}>{pct(x.cubierto)}</td></tr>)}</tbody></table>
    nota = 'Contribución = ingresos − costo laboral − eventuales − impuestos sobre ventas. Para el detalle de cada cliente: Rentabilidad por cliente.'
  } else if (p === 'vender') {
    const eq = equilibrioDelMes(k)
    titulo = `Para no perder en ${mesLargo(m.mes)}: ${mpesos(m.equilibrioFacturacion)}`
    cuerpo = <table className="table" style={{ fontSize: 12 }}><tbody>
      <tr><td>Costo variable por hora</td><td style={RR}>{pesos(Math.round(eq.variableHora))}</td></tr>
      <tr><td>Impuestos sobre las ventas</td><td style={RR}>{pct(eq.tasaFiscal)}</td></tr>
      <tr><td>Estructura semivariable + fija del mes</td><td style={RR}>{mpesos(eq.semivariable)} + {mpesos(eq.fijo)}</td></tr>
      <tr><td>Precio actual por hora</td><td style={RR}>{eq.precio != null ? pesos(Math.round(eq.precio)) : '—'}</td></tr>
      <tr style={{ fontWeight: 600 }}><td>Horas de equilibrio al precio actual</td><td style={RR}>{m.equilibrioHoras != null ? Math.round(m.equilibrioHoras).toLocaleString('es-AR') + ' h' : '—'}</td></tr>
      <tr style={{ fontWeight: 600 }}><td>Facturación de equilibrio</td><td style={RR}>{mpesos(m.equilibrioFacturacion)}</td></tr>
      <tr><td>Margen de seguridad (cuánto pueden caer las ventas antes de perder)</td><td style={RR}>{pct(m.margenSeguridad)}</td></tr></tbody></table>
  } else if (p === 'falta') {
    const pend = k.grupos.filter((x) => x.nat !== 'real').sort((a, b) => b.importe - a.importe)
    titulo = `Información que falta en ${mesLargo(m.mes)}`
    cuerpo = <table className="table" style={{ fontSize: 12 }}><thead><tr><th>Concepto</th><th style={RR}>Importe</th><th>Naturaleza</th><th /></tr></thead><tbody>
      <tr><td>Ingresos sin comprobante (estimados)</td><td style={RR}>{mpesos(m.ingresosEstimados)}</td><td><Sello nat="estimado" /></td><td /></tr>
      {pend.map((x) => <tr key={x.grupo + x.sub}><td>{x.sub}</td><td style={RR}>{mpesos(x.importe)}</td><td><Sello nat={x.nat === 'pendiente' ? 'falta' : x.nat} titulo={x.fuente} /></td><td>{mov(x.sub)}</td></tr>)}
      {m.faltantes.aguinaldo > 0 && <tr><td>Aguinaldo del mes sin cargar (no está en el costo)</td><td style={RR}>{mpesos(m.faltantes.aguinaldo)}</td><td><Sello nat="falta" /></td><td /></tr>}
      {m.faltantes.embargos > 0 && <tr><td>Embargos de los sueldos del mes todavía no depositados (no están en el costo)</td><td style={RR}>{mpesos(m.faltantes.embargos)}</td><td><Sello nat="falta" /></td><td /></tr>}
    </tbody></table>
    nota = 'Al cargar el dato real (F.931, factura, clasificación) la estimación se reemplaza sola, sin duplicarse, y se recalculan todas las pantallas. Las decisiones están en Tablero del gerente → Para decidir.'
  }
  return (
    <div style={onCerrar ? { border: `1px solid ${C.azul}`, borderRadius: 8, padding: 10, display: 'grid', gap: 8, marginTop: 8 } : { display: 'grid', gap: 8 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}><b>{titulo}</b>{onCerrar && <button className="btn" onClick={onCerrar}>Cerrar</button>}</div>
      <div style={{ overflowX: 'auto', display: 'grid', gap: 8 }}>{cuerpo}</div>
      {nota && <Nota>{nota}</Nota>}
    </div>
  )
}

export type DatosFamilia = { mesEnCurso: string; grupos: GrupoFam[]; sueldos: SueldoFam[]; banco: BancoFam[]; efectivo: EfectivoFam[]; tarjeta: TarjetaFam[] }

/**
 * Resultado de la empresa y lo que queda después de los gastos de la familia del mismo mes (gastos
 * personales pagados por la empresa, retiros y transferencias a socios, efectivo y consumos personales de
 * tarjeta). Los sueldos de los socios no se restan: ya son costo de la empresa. Mismas partidas que
 * Economía familiar.
 */
export function useFamiliaMes(): DatosFamilia | null {
  const [d, setD] = useState<DatosFamilia | null>(null)
  useEffect(() => { api<DatosFamilia>('familia').then(setD).catch(() => setD(null)) }, [])
  return d
}
function familiaDelMes(d: DatosFamilia, m: ModeloMes) {
  const { partidas } = partidasFamilia({ meses: [m.mes], mesEnCurso: d.mesEnCurso, grupos: d.grupos, sueldos: d.sueldos, banco: d.banco, efectivo: d.efectivo, tarjeta: d.tarjeta })
  return { final: m.resultado - totales(partidas).familiar }
}
export function ResultadoFinal({ m, d, onCerrar }: { m: ModeloMes; d: DatosFamilia; onCerrar?: () => void }) {
  const { partidas, pendientes } = partidasFamilia({ meses: [m.mes], mesEnCurso: d.mesEnCurso, grupos: d.grupos, sueldos: d.sueldos, banco: d.banco, efectivo: d.efectivo, tarjeta: d.tarjeta })
  const t = totales(partidas)
  const sinClasificar = pendientes.reduce((a, p) => a + p.importe_c, 0)
  const final = m.resultado - t.familiar
  const grupos = [...d.grupos, { id: SIN_GRUPO, nombre: 'Familia, sin asignar' }]
  const porGrupo = grupos.map((g) => ({ g, t: totales(partidas.filter((p) => p.grupo === g.id)) })).filter((x) => x.t.familiar)
  return (
    <div className="card" style={{ padding: 10, display: 'grid', gap: 6 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}><b>¿Cuánto queda después de los gastos de la familia? · {mesLargo(m.mes)}</b>{onCerrar && <button className="btn" onClick={onCerrar}>Cerrar</button>}</div>
      <table className="table" style={{ fontSize: 13, maxWidth: 620 }}><tbody>
        <tr style={{ fontWeight: 600 }}><td>Resultado de la empresa</td><td style={RR}>{mpesos(m.resultado)}</td></tr>
        {porGrupo.map(({ g, t: x }) => (
          <tr key={g.id}><td>− {g.nombre}: gastos personales {mpesos(x.gastos + x.tarjeta)} (banco {mpesos(x.gastos)} · su tarjeta {mpesos(x.tarjeta)}){x.retiros + x.efectivo ? ` · retiros ${mpesos(x.retiros + x.efectivo)}` : ''}</td><td style={RR}>{mpesos(-x.familiar)}</td></tr>
        ))}
        <tr style={{ fontWeight: 700, fontSize: 15 }}><td>= Resultado final (después de los gastos de la familia)</td><td style={{ ...RR, color: final < 0 ? C.rojo : C.aqua }}>{mpesos(final)}</td></tr>
      </tbody></table>
      <Nota>Los sueldos de los socios no se restan porque ya son costo de la empresa. El resultado de la empresa es {m.nat === 'real' && !m.ingresosEstimados && !m.costoPendiente ? 'definitivo' : 'provisional'} (rango {mpesos(m.rango.min)} a {mpesos(m.rango.max)}).{sinClasificar ? ` Hay ${mpesos(sinClasificar)} de tarjeta sin clasificar: hoy cuentan como costo de la empresa; si son personales, el resultado de la empresa sube y lo de la familia baja en lo mismo, y el resultado final no cambia.` : ''} El detalle está en Economía familiar.</Nota>
    </div>
  )
}

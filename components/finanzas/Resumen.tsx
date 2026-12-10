'use client'
// Mis finanzas — Resumen: indicadores del último mes y del acumulado, y tres gráficos.
import type { ReactNode } from 'react'
import { C, FUENTE_FLUJO, Nota, Sello, SelloParcial, Tarjeta, costoValor, flujoCompleto, mesCorto, mesLargo, mpesos, natCompuesta, pct, pesos, resultadoValor, valorFlujo,
  type MesResultado, type Naturaleza, type Tablero, type Valor } from './comun'
import { BarrasH, ColumnasAgrupadas, ColumnasConLinea, type FilaH } from './graficos'
import type { ModeloMes } from '@/lib/finanzas/modelo'

function Indicador({ titulo, valor, nat, pie, parcial }: { titulo: string; valor: string; nat?: Naturaleza; pie?: ReactNode; parcial?: boolean }) {
  return (
    <div className="card" style={{ padding: 10, display: 'grid', gap: 2, minWidth: 0 }}>
      <div style={{ fontSize: 12, opacity: 0.75 }}>{titulo}</div>
      <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
        <span style={{ fontSize: 20, fontWeight: 600 }}>{valor}</span>{nat && <Sello nat={nat} />}{parcial && <SelloParcial />}
      </div>
      {pie && <div style={{ fontSize: 11, opacity: 0.7 }}>{pie}</div>}
    </div>
  )
}

const prom = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null)

export default function Resumen({ t, bandeja }: { t: Tablero; bandeja: number }) {
  const completos = t.flujo.filter(flujoCompleto)
  const parciales = t.flujo.filter((f) => f.fuente === 'extractos_parcial')
  const ultF = completos[completos.length - 1]
  const ultimoConDatos = [...t.flujo].reverse().find((f) => f.fuente !== 'sin_datos')
  const acumFlujo = completos.reduce((a, f) => a + f.flujoOperativo, 0)

  const conRes = t.resultado.map((r) => ({ r, v: resultadoValor(r) })).filter((x): x is { r: MesResultado; v: Valor & { informado: boolean } } => x.v != null)
  // Mes de referencia: el último terminado que calcula el modelo económico (el mes en curso nunca se muestra como resultado).
  const ultR = [...conRes].reverse().find((x) => x.r.modelo) ?? conRes[conRes.length - 1]
  const calculados = t.resultado.filter((r) => r.resultado != null && r.ingresos.v)
  const acumRes = conRes.reduce((a, x) => a + (x.v.v ?? 0), 0)
  const natAcum = conRes.length ? natCompuesta(conRes.map((x) => x.v)) : 'falta'
  const margenAcum = calculados.length ? calculados.reduce((a, r) => a + r.resultado!, 0) / calculados.reduce((a, r) => a + r.ingresos.v!, 0) : null
  const pendImporte = t.flujo.reduce((a, f) => a + f.pendientes, 0)
  const mesResp = t.respaldo.length ? t.respaldo.map((r) => r.mes).sort().pop()! : null
  const resp = t.respaldo.filter((r) => r.mes === mesResp)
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
      tip: { titulo: `${mesLargo(f.mes)} · ${FUENTE_FLUJO[f.fuente]}`, filas: v ? [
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
      tip: { titulo: mesLargo(r.mes), filas: [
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

  return (
    <div style={{ display: 'grid', gap: 12 }}>
      {ultR?.r.modelo && <Respuestas m={ultR.r.modelo} bandeja={bandeja} />}
      <div style={{ display: 'grid', gap: 8, gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))' }}>
        <Indicador titulo={`Flujo operativo · ${ultF ? mesLargo(ultF.mes) : 'sin mes completo'}`} valor={mpesos(ultF?.flujoOperativo)} nat={ultF ? 'real' : 'falta'}
          pie={ultF ? <>Fuente: {FUENTE_FLUJO[ultF.fuente]}{ultimoConDatos && ultimoConDatos.fuente === 'extractos_parcial' && <> · {mesLargo(ultimoConDatos.mes)} está incompleto y no se muestra como mes</>}</> : 'Sin meses con extractos completos ni histórico'} />
        <Indicador titulo="Flujo operativo acumulado" valor={mpesos(completos.length ? acumFlujo : null)} nat={completos.length ? 'real' : 'falta'}
          pie={`${completos.length} mes(es) completos${parciales.length ? ` · excluye ${parciales.length} mes(es) parciales` : ''}`} />
        <Indicador titulo={`Resultado devengado · ${ultR ? mesLargo(ultR.r.mes) : '—'}`} valor={mpesos(ultR?.v.v)} nat={ultR?.v.nat ?? 'falta'}
          pie={ultR ? (ultR.v.informado ? 'Resultado informado por el análisis' : `Margen ${pct(ultR.r.margen)}`) : 'Faltan componentes obligatorios'} />
        <Indicador titulo="Resultado acumulado" valor={mpesos(conRes.length ? acumRes : null)} nat={natAcum} pie={`${conRes.length} mes(es) con resultado`} />
        <Indicador titulo="Margen del período" valor={pct(margenAcum)} nat={calculados.length ? natCompuesta(calculados.map((r) => resultadoValor(r)!)) : 'falta'}
          pie={`Resultado ÷ ingresos de ${calculados.length} mes(es) calculados`} />
        <Indicador titulo="Pendientes de la bandeja" valor={`${bandeja}`} pie={`Importe neto en el período: ${pesos(pendImporte)}`} />
        <Indicador titulo={`Respaldo${mesResp ? ` · ${mesLargo(mesResp)}` : ''}`} valor={mpesos(resp.length ? resp.reduce((a, r) => a + Number(r.valor_c), 0) : null)} nat={natResp}
          pie={resp.length ? resp.map((r) => `${r.concepto}: ${mpesos(Number(r.valor_c))}`).join(' · ') : 'Sin datos de respaldo en el período'} />
      </div>

      <Tarjeta>
        <ColumnasConLinea pregunta="¿Cuánta caja generó la operación cada mes?" nombreColumna="Flujo operativo" nombreLinea="Acumulado (meses completos)" puntos={puntos}
          subtitulo="Sin traspasos entre cuentas propias, inversiones, socios ni gastos personales de la familia. «hist.» = histórico (análisis manual); «parcial» = un solo banco (incompleto, no suma al acumulado)."
          tabla={{ columnas: ['Mes', 'Fuente', 'Flujo operativo', 'Acumulado'], filas: puntos.map((p, i) => [mesLargo(t.flujo[i].mes), <>{FUENTE_FLUJO[t.flujo[i].fuente]} {p.parcial && <SelloParcial />}</>, p.valor ? pesos(p.valor.v) : '—', p.linea != null ? pesos(p.linea) : '—']) }} />
      </Tarjeta>
      <Tarjeta>
        <ColumnasAgrupadas pregunta="¿Los ingresos cubrieron el costo total?" series={[{ nombre: 'Ingresos', color: C.azul }, { nombre: 'Costo total', color: C.naranja }]} nombrePunto="Resultado" grupos={grupos}
          subtitulo="Devengado por mes de servicio. Punto hueco = resultado no real o informado por el análisis."
          tabla={{ columnas: ['Mes', 'Ingresos', 'Costo total', 'Resultado'], filas: t.resultado.map((r) => { const cv = costoValor(r), rv = resultadoValor(r)
            return [mesLargo(r.mes), r.ingresos.v != null ? <>{pesos(r.ingresos.v)} <Sello nat={r.ingresos.nat} /></> : <Sello nat="falta" />, cv ? <>{pesos(cv.v)} <Sello nat={cv.nat} /></> : <Sello nat="falta" />,
              rv ? <>{pesos(rv.v)} <Sello nat={rv.nat} />{rv.informado && ' (informado por el análisis)'}</> : <Sello nat="falta" />] }) }} />
      </Tarjeta>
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
function Respuestas({ m, bandeja }: { m: ModeloMes; bandeja: number }) {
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
        <Indicador titulo="¿Cuánto vendí?" valor={mpesos(m.ingresos)} nat={m.ingresosEstimados ? 'estimado' : 'real'} pie={<>{m.horas.toLocaleString('es-AR', { maximumFractionDigits: 0 })} h · {h(m.porHora.precio)}{m.ingresosEstimados ? <> · {mpesos(m.ingresosEstimados)} sin factura todavía</> : null}</>} />
        <Indicador titulo="¿Cuánto cuesta prestar el servicio?" valor={mpesos(op)} nat={nat} pie={<>vigilancia y supervisión · {h(m.porHora.operativo)}</>} />
        <Indicador titulo="¿Cuánto cuesta administrar?" valor={mpesos(m.grupos.administrativo)} nat={nat} pie={<>{h(m.porHora.administrativo)} · fiscal y financiero {mpesos(m.grupos.fiscal)}</>} />
        <Indicador titulo="¿Cuánto cuesta sostener la estructura?" valor={mpesos(m.fijo)} nat={nat} pie="costo fijo del mes (no baja si se pierde un cliente)" />
        <Indicador titulo={prov ? '¿Cuánto gano? (provisional)' : '¿Cuánto gano?'} valor={mpesos(m.resultado)} nat={nat} pie={<>margen {pct(m.ingresos ? m.resultado / m.ingresos : null)}{m.rango.min !== m.rango.max ? <> · rango {mpesos(m.rango.min)} a {mpesos(m.rango.max)}</> : null}</>} />
        <Indicador titulo="¿Qué clientes aportan?" valor={aportan.length ? aportan[0].cliente : '—'} pie={<>{aportan.slice(0, 3).map((c) => `${c.cliente} ${mpesos(c.contribucion)}`).join(' · ')}{cubren ? <> · hacen falta {cubren} de {aportan.length} clientes para cubrir la estructura</> : null}</>} />
        <Indicador titulo="¿Cuánto necesito vender?" valor={mpesos(m.equilibrioFacturacion)} nat={nat} pie={<>{m.equilibrioHoras != null ? `${m.equilibrioHoras.toLocaleString('es-AR', { maximumFractionDigits: 0 })} h` : '—'} de equilibrio · margen de seguridad {pct(m.margenSeguridad)}</>} />
        <Indicador titulo="¿Qué información falta?" valor={mpesos(m.ingresosEstimados + m.costoEstimado + m.costoPendiente + m.faltantes.total)} nat={prov ? 'estimado' : 'real'} pie={<>ingresos sin factura {mpesos(m.ingresosEstimados)} · costos estimados o provisionados {mpesos(m.costoEstimado)} · costo sin clasificar {mpesos(m.costoPendiente)} (podría no ser de la empresa: {mpesos(m.dudoso)}){m.faltantes.total ? <> · faltan incorporar {mpesos(m.faltantes.total)}</> : null} · conciliado {pct(m.conciliado.ingresos)} de ingresos y {pct(m.conciliado.costos)} de costos · {bandeja} movimiento(s) en la bandeja</>} />
      </div>
    </Tarjeta>
  )
}

'use client'
// Mis finanzas — Margen de contribución, estructura fija y simulación comercial. Reutiliza el cálculo
// del tablero del gerente (mismos costos, sin duplicaciones). Todo lo simulado es proyección: no
// modifica datos reales, tarifas, contratos ni liquidaciones.
import { useMemo, useState } from 'react'
import { C, Nota, Sello, TablaScroll, Tarjeta, horasTxt, mesCorto, mesLargo, mpesos, pct, pesos0, useMesCompartido } from './comun'
import { BarrasH, Cascada, ColumnasAgrupadas, ColumnasConLinea, Lineas, type FilaH, type Paso } from './graficos'
import type { CalculoMes } from '@/lib/finanzas/gerente'
import { coberturaEstructura, comportamientoCostos, contribucionCliente, equilibrioEmpresa, estructuraFija, historiaFijoVariable, simularNuevo, simularPerdida } from '@/lib/finanzas/contribucion'

const R = { textAlign: 'right' as const }
const h0 = (v: number | null | undefined) => (v == null ? '—' : pesos0(v))
const TIPO = { sin_precio: 'Sin ingresos identificados (no se evalúa)', pierde: 'No cubre su costo variable', sostiene: 'Contribuye (resultado repartido negativo)', gana: 'Contribuye y gana' }
const COMP = { variable: 'Variable', semivariable: 'Semivariable', fijo: 'Fijo', extraordinario: 'Extraordinario', sin_datos: 'Sin datos (se trata como fijo)' }
const EVIT = { si: 'Sí', con_demora: 'Con demora', por_escalones: 'Por escalones', no: 'No' }

export default function Contribucion({ calculos, plazos, antiguedad, hoy }: { calculos: CalculoMes[]; plazos: Record<string, number>; antiguedad: Record<string, string>; hoy: string }) {
  const reales = calculos.filter((c) => c.costo.nat === 'real' && c.costo.grupos.length)
  const [mes, setMes] = useMesCompartido(reales.map((x) => x.costo.mes), reales[reales.length - 1]?.costo.mes ?? '')
  const c = reales.find((x) => x.costo.mes === mes) ?? reales[reales.length - 1]
  if (!c) return <Tarjeta><Nota>No hay meses terminados con costos por persona: no se puede calcular la contribución.</Nota></Tarjeta>
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <Tarjeta>
        <label style={{ fontSize: 13 }}>Mes: <select value={c.costo.mes} onChange={(e) => setMes(e.target.value)}>{reales.map((x) => <option key={x.costo.mes} value={x.costo.mes}>{mesLargo(x.costo.mes)}</option>)}</select></label>
        <Nota>Contribución = ingresos − costo laboral directo − eventuales − impuestos sobre las ventas. Lo que queda sostiene la estructura. Base: horas de turno. Montos sin IVA.</Nota>
      </Tarjeta>
      <PorCliente c={c} />
      <Cobertura c={c} />
      <Equilibrio c={c} calculos={reales} />
      <Comportamiento c={c} calculos={reales} />
      <Perdida c={c} plazos={plazos} antiguedad={antiguedad} hoy={hoy} />
      <Nuevo c={c} />
    </div>
  )
}

function PorCliente({ c }: { c: CalculoMes }) {
  const cs = c.clientes.map(contribucionCliente).sort((a, b) => b.contribucion - a.contribucion)
  const filas: FilaH[] = cs.filter((x) => x.contribucionHora != null && x.tipo !== 'sin_precio').map((x) => ({
    etiqueta: x.cliente, color: x.tipo === 'sin_precio' ? C.gris : x.tipo === 'pierde' ? C.rojo : x.tipo === 'sostiene' ? C.naranja : C.azul, valor: { v: x.contribucionHora!, nat: x.nat, fuente: 'tablero del gerente' },
    tip: { titulo: x.cliente, filas: [{ etiqueta: 'contribución por hora', valor: h0(x.contribucionHora) }, { etiqueta: 'resultado por hora (con estructura)', valor: h0(x.horas ? x.resultado / x.horas : null) }, { etiqueta: 'situación', valor: TIPO[x.tipo] }] },
  }))
  return (
    <Tarjeta>
      <BarrasH pregunta={`¿Cuánto aporta cada cliente por hora en ${mesLargo(c.costo.mes)}?`} fmt={pesos0} filas={filas}
        subtitulo="Contribución por hora (antes de repartir la estructura). Azul: gana después de la estructura · naranja: contribuye pero el resultado repartido es negativo · rojo: no cubre su costo variable."
        tabla={{ columnas: ['Cliente', 'Contribución/h', 'Situación'], filas: filas.map((f) => [f.etiqueta, h0(f.valor.v), f.tip.filas[2].valor]) }} />
      <TablaScroll>
        <table className="table" style={{ fontSize: 12 }}>
          <thead><tr><th>Cliente</th><th style={R}>Horas</th><th style={R}>Ingresos</th><th style={R}>Precio/h</th><th>Facturación</th><th style={R}>Costo laboral</th><th style={R}>Variables</th><th style={R}>Impuestos</th><th style={R}>Contribución</th><th style={R}>Contrib./h</th><th style={R}>% contrib.</th><th style={R}>Estructura asignada</th><th style={R}>Resultado</th><th>Situación</th></tr></thead>
          <tbody>{cs.map((x) => <tr key={x.cliente}><td>{x.cliente}{x.nat !== 'real' ? <> <Sello nat={x.nat} /></> : null}</td><td style={R}>{horasTxt(x.horas)}</td><td style={R}>{mpesos(x.ingresos)}</td><td style={R}>{h0(x.precioHora)}</td><td style={{ fontSize: 11 }}>{x.modalidad === 'abono' ? `abono ${mpesos(x.abonoVigente ?? 0)}/mes (precio/h equivalente)` : x.modalidad === 'remito' ? 'horas × remito' : x.modalidad === 'hora' ? 'tarifa por hora' : '—'}{x.estimadoCon ? ` · sin factura: estimado por ${x.estimadoCon === 'abono' ? 'abono vigente' : x.estimadoCon === 'tarifa' ? 'tarifa vigente' : x.estimadoCon === 'remito' ? 'remito' : 'precio del último mes'}` : ''}</td>
            <td style={R}>{mpesos(x.laboral)}</td><td style={R}>{mpesos(x.variables)}</td><td style={R}>{mpesos(x.impuestos)}</td><td style={R}><b>{mpesos(x.contribucion)}</b></td><td style={R}>{h0(x.contribucionHora)}</td><td style={R}>{pct(x.contribucionPct)}</td>
            <td style={R}>{mpesos(x.estructura)}</td><td style={R}>{mpesos(x.resultado)}</td><td>{TIPO[x.tipo]}</td></tr>)}</tbody>
        </table>
      </TablaScroll>
      <Nota>Rentabilidad integral = resultado después de repartir la estructura por horas (criterio actual, sin cambios). Un cliente naranja deja de aportar {''}a la estructura si se pierde: el resultado de la empresa empeora aunque su resultado repartido sea negativo.</Nota>
    </Tarjeta>
  )
}

function Cobertura({ c }: { c: CalculoMes }) {
  const cob = coberturaEstructura(c)
  const [sel, setSel] = useState<Set<string> | null>(null)
  const elegidos = sel ?? new Set(cob.filas.map((x) => x.cliente))
  const contribSel = cob.filas.filter((x) => elegidos.has(x.cliente)).reduce((a, x) => a + x.contribucion, 0)
  const toggle = (cli: string) => { const s = new Set(elegidos); if (s.has(cli)) s.delete(cli); else s.add(cli); setSel(s) }
  return (
    <Tarjeta>
      <ColumnasConLinea pregunta={`¿Qué clientes sostienen la estructura de ${mesLargo(c.costo.mes)}?`} nombreColumna="Contribución acumulada" nombreLinea="Costo fijo mensual"
        subtitulo={`Clientes ordenados por contribución. Línea: costo fijo mensual ${mpesos(cob.fijo)} (estructura sin extraordinarios; lo sin grupo asignado se trata como fijo).`}
        puntos={cob.filas.map((x) => ({ etiqueta: x.cliente.slice(0, 14), valor: { v: x.acumulada, nat: x.nat, fuente: 'tablero del gerente' }, linea: cob.fijo,
          tip: { titulo: x.cliente, filas: [{ etiqueta: 'contribución', valor: mpesos(x.contribucion) }, { etiqueta: 'acumulada', valor: mpesos(x.acumulada) }, { etiqueta: 'estructura cubierta', valor: pct(x.cubierto) }] } }))}
        tabla={{ columnas: ['#', 'Cliente', 'Contribución', 'Acumulada', '% estructura'], filas: cob.filas.map((x) => [x.orden, x.cliente, mpesos(x.contribucion), mpesos(x.acumulada), pct(x.cubierto)]) }} />
      <TablaScroll>
        <table className="table" style={{ fontSize: 12 }}>
          <tbody>
            <tr><td>Costo fijo mensual</td><td style={R}>{mpesos(cob.fijo)}</td></tr>
            <tr><td>Clientes necesarios para cubrirlo (de mayor a menor contribución)</td><td style={R}>{cob.necesarios ?? 'no alcanza con todos'}</td></tr>
            <tr><td>Contribución adicional una vez cubierta la estructura (resultado habitual)</td><td style={R}>{mpesos(cob.excedente)}</td></tr>
            <tr><td>Dependencia: el principal ({cob.dependencia.principal}) · los 3 principales · los 5 principales</td><td style={R}>{pct(cob.dependencia.top1)} · {pct(cob.dependencia.top3)} · {pct(cob.dependencia.top5)}</td></tr>
            <tr><td>Sin el cliente principal, ¿se cubre la estructura?</td><td style={R}>{cob.dependencia.sinPrincipalCubre ? 'Sí' : 'No'}</td></tr>
          </tbody>
        </table>
      </TablaScroll>
      <b style={{ fontSize: 13 }}>Combinación de clientes: ¿alcanza para cubrir la estructura?</b>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, fontSize: 12, margin: '6px 0' }}>
        {cob.filas.map((x) => <label key={x.cliente} style={{ display: 'flex', gap: 3, alignItems: 'center' }}><input type="checkbox" checked={elegidos.has(x.cliente)} onChange={() => toggle(x.cliente)} />{x.cliente}</label>)}
      </div>
      <Nota>Elegidos: contribución {mpesos(contribSel)} contra costo fijo {mpesos(cob.fijo)} → {contribSel >= cob.fijo ? `cubren la estructura y dejan ${mpesos(contribSel - cob.fijo)}` : `faltan ${mpesos(cob.fijo - contribSel)} (${pct(cob.fijo ? contribSel / cob.fijo : null)} cubierto)`}.</Nota>
    </Tarjeta>
  )
}

function Equilibrio({ c, calculos }: { c: CalculoMes; calculos: CalculoMes[] }) {
  const eq = equilibrioEmpresa(c)
  const hist = historiaFijoVariable(calculos)
  return (
    <Tarjeta>
      <b>Punto de equilibrio de la empresa ({mesLargo(c.costo.mes)})</b>
      <TablaScroll>
        <table className="table" style={{ fontSize: 12 }}>
          <tbody>
            <tr><td>Costo fijo mensual</td><td style={R}>{mpesos(eq.fijo)}</td></tr>
            <tr><td>Margen de contribución promedio ponderado (con la composición real de clientes y tarifas)</td><td style={R}>{pesos0(eq.mcHora)}/h · {pct(eq.mcPct)} de las ventas</td></tr>
            <tr style={{ fontWeight: 600 }}><td>Horas necesarias para cubrir la estructura</td><td style={R}>{eq.horasEq == null ? 'la contribución no es positiva' : horasTxt(eq.horasEq)}</td></tr>
            <tr style={{ fontWeight: 600 }}><td>Facturación necesaria (sin IVA)</td><td style={R}>{eq.facturacionEq == null ? '—' : mpesos(eq.facturacionEq)}</td></tr>
            <tr><td>Horas actuales por encima (o debajo) del equilibrio</td><td style={R}>{eq.diferenciaHoras == null ? '—' : horasTxt(eq.diferenciaHoras)}</td></tr>
            <tr><td>Margen de seguridad (cuánto pueden caer las ventas con la misma mezcla antes de perder)</td><td style={R}>{pct(eq.margenSeguridad)}</td></tr>
            <tr><td>Supervisión: {eq.escalon.supervisores} supervisor(es), {eq.escalon.horasPorSupervisor ? Math.round(eq.escalon.horasPorSupervisor) : '—'} h por supervisor hoy</td><td style={R}>otro supervisor (~{mpesos(eq.escalon.costoSupervisor)}/mes) cada {eq.escalon.horasPorSupervisor ? Math.round(eq.escalon.horasPorSupervisor) : '—'} h adicionales</td></tr>
            <tr><td>Administración: {eq.escalon.administrativos} persona(s)</td><td style={R}>sin datos de capacidad: no se proyecta un escalón (decisión del titular)</td></tr>
            {eq.extraordinario ? <tr><td>Extraordinarios del mes (fuera del equilibrio habitual)</td><td style={R}>{mpesos(eq.extraordinario)}</td></tr> : null}
          </tbody>
        </table>
      </TablaScroll>
      <Lineas pregunta="¿Cómo cambia el costo por hora según las horas vendidas?" fmt={pesos0} x={eq.curva.map((p) => `${Math.round(p.f * 100)} %`)}
        subtitulo="Con la estructura fija de este mes: más horas diluyen el costo fijo. Al crecer, cada escalón de horas por supervisor suma un supervisor (ver la tabla); la simulación de contratos nuevos lo incluye."
        series={[{ nombre: 'Costo fijo por hora', color: C.naranja, valores: eq.curva.map((p) => ({ v: p.fijoHora, nat: 'proyectado', fuente: 'simulación' })) }, { nombre: 'Costo total por hora', color: C.azul, valores: eq.curva.map((p) => ({ v: p.totalHora, nat: 'proyectado', fuente: 'simulación' })) }]}
        tabla={{ columnas: ['Horas', 'Fijo/h', 'Total/h'], filas: eq.curva.map((p) => [horasTxt(p.horas), h0(p.fijoHora), h0(p.totalHora)]) }} />
      <ColumnasAgrupadas pregunta="¿Cómo evolucionaron los costos fijos y variables?" series={[{ nombre: 'Variable', color: C.azul }, { nombre: 'Fijo', color: C.naranja }]}
        subtitulo="Variable = laboral directo + eventuales + impuestos sobre ventas. Fijo = el resto, sin extraordinarios."
        grupos={hist.map((h) => ({ etiqueta: mesCorto(h.mes), barras: [{ v: h.variable, nat: 'real', fuente: 'tablero' }, { v: h.fijo, nat: 'real', fuente: 'tablero' }], tip: { titulo: mesLargo(h.mes), filas: [{ etiqueta: 'variable', valor: mpesos(h.variable) }, { etiqueta: 'fijo', valor: mpesos(h.fijo) }, { etiqueta: 'horas', valor: horasTxt(h.horas) }] } }))}
        tabla={{ columnas: ['Mes', 'Variable', 'Fijo', 'Horas'], filas: hist.map((h) => [mesCorto(h.mes), mpesos(h.variable), mpesos(h.fijo), horasTxt(h.horas)]) }} />
    </Tarjeta>
  )
}

function Comportamiento({ c, calculos }: { c: CalculoMes; calculos: CalculoMes[] }) {
  const cs = comportamientoCostos(c.costo, calculos.map((x) => x.costo))
  return (
    <Tarjeta>
      <b>¿Qué costos bajan si se venden menos horas?</b>
      <Nota>Clasificación complementaria a los grupos A–E. Directo no es lo mismo que variable, ni indirecto que fijo. El criterio sale de la naturaleza de cada costo y se contrasta con los meses reales (elasticidad); si no hay datos suficientes se dice.</Nota>
      <TablaScroll>
        <table className="table" style={{ fontSize: 12 }}>
          <thead><tr><th>Concepto</th><th style={R}>{mesCorto(c.costo.mes)}</th><th>Comportamiento</th><th>Incremental</th><th>Evitable al perder un contrato</th><th>Atribuible a un cliente</th><th>Criterio</th><th>Evidencia</th></tr></thead>
          <tbody>{cs.map((x) => <tr key={x.concepto}><td>{x.concepto}</td><td style={R}>{mpesos(x.importe)}</td><td>{COMP[x.comportamiento]}</td><td>{x.incremental === 'si' ? 'Sí' : x.incremental === 'no' ? 'No' : 'Por escalones'}</td><td>{EVIT[x.evitable]}</td><td>{x.atribuible ? 'Sí' : 'No'}</td><td>{x.criterio}</td><td style={{ fontSize: 11 }}>{x.evidencia}</td></tr>)}</tbody>
        </table>
      </TablaScroll>
    </Tarjeta>
  )
}

function Perdida({ c, plazos, antiguedad, hoy }: { c: CalculoMes; plazos: Record<string, number>; antiguedad: Record<string, string>; hoy: string }) {
  const clientes = useMemo(() => [...c.clientes].sort((a, b) => b.horas - a.horas).map((x) => x.cliente), [c])
  const inicial = clientes.find((x) => /CIRSE|CIRCULO DE SUBOFICIALES/i.test(x))
  const [sel, setSel] = useState<string[]>(inicial ? [inicial] : clientes.slice(0, 1))
  const [desvincular, setDesv] = useState(true)
  const [reasig, setReasig] = useState('')
  const s = simularPerdida(c, sel, { plazos, antiguedad, hoy, desvincular, horasReasignables: reasig === '' ? undefined : Number(reasig) })
  const k = c.costo, base = k.ingresos - k.costo
  const pasos: Paso[] = [
    { etiqueta: 'Resultado actual', valor: { v: base, nat: 'real', fuente: 'tablero' }, tipo: 'total', tip: { titulo: 'Resultado del mes', filas: [{ etiqueta: 'resultado', valor: mpesos(base) }] } },
    { etiqueta: 'Ingresos perdidos', valor: { v: s.ingresos, nat: 'proyectado', fuente: 'simulación' }, tipo: 'baja', tip: { titulo: 'Ingresos que desaparecen', filas: [{ etiqueta: 'por mes', valor: mpesos(s.ingresos) }] } },
    { etiqueta: 'Costo evitado (90 d)', valor: { v: s.horizontes[2].costoEvitado, nat: 'proyectado', fuente: 'simulación' }, tipo: 'sube', tip: { titulo: 'Costo que se evita a 90 días', filas: [{ etiqueta: 'por mes', valor: mpesos(s.horizontes[2].costoEvitado) }] } },
    { etiqueta: 'Resultado a 90 d', valor: { v: s.horizontes[2].resultado, nat: 'proyectado', fuente: 'simulación' }, tipo: 'total', tip: { titulo: 'Resultado mensual a 90 días', filas: [{ etiqueta: 'resultado', valor: mpesos(s.horizontes[2].resultado) }] } },
  ]
  return (
    <Tarjeta>
      <b>Simulación: pérdida de clientes <Sello nat="proyectado" /></b>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, fontSize: 12, margin: '6px 0' }}>
        {clientes.map((x) => <label key={x} style={{ display: 'flex', gap: 3, alignItems: 'center' }}><input type="checkbox" checked={sel.includes(x)} onChange={() => setSel(sel.includes(x) ? sel.filter((y) => y !== x) : [...sel, x])} />{x}</label>)}
      </div>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', fontSize: 12, alignItems: 'center' }}>
        <label><input type="checkbox" checked={desvincular} onChange={(e) => setDesv(e.target.checked)} /> Desvincular a los vigiladores dedicados que no se puedan reasignar</label>
        <label>Horas reasignables <input type="number" min={0} placeholder={String(Math.round(k.horasSinCosto))} value={reasig} onChange={(e) => setReasig(e.target.value)} style={{ width: 90 }} /> h (por defecto: horas cubiertas hoy por eventuales)</label>
      </div>
      {!sel.length ? <Nota>Elegí uno o más clientes.</Nota> : <>
        <Nota>Pierde {horasTxt(s.horas)} y {mpesos(s.ingresos)} de ingresos por mes. Personas afectadas: {s.personas} ({s.dedicados} con la mitad o más de sus horas ahí: {s.reasignados} reasignables, {s.separados} sin lugar; {s.parciales} siguen en otros objetivos). Desvinculación estimada: {mpesos(s.costoDesvinculacion)} (indemnización por antigüedad + preaviso + integración; bruto ≈ neto ÷ 0,83{s.sinAntiguedad ? `; ${s.sinAntiguedad} sin fecha de ingreso en el legajo: se toma 1 año` : ''}). Supervisores que sobran por escalón: {s.supervisoresQueSobran}.</Nota>
        <Nota>Reasignar no ahorra por sí mismo: sólo baja el costo si el vigilador reemplaza horas que hoy se pagan a eventuales ({horasTxt(s.capacidadEventuales)} en el mes). Es un supuesto: no se verificó que los horarios y objetivos sean compatibles. Si no hay horas de eventuales para cubrir, el sueldo se mantiene o hay desvinculación. Equilibrio: {s.equilibrioAntes == null ? '—' : horasTxt(s.equilibrioAntes)} hoy → {s.equilibrioDespues == null ? 'la contribución no alcanza' : horasTxt(s.equilibrioDespues)} con los clientes que quedan ({horasTxt(s.horasQueQuedan)} vendidas, {pesos0(s.mcHoraQueQueda)}/h de contribución).</Nota>
        <TablaScroll>
          <table className="table" style={{ fontSize: 12 }}>
            <thead><tr><th>Plazo</th><th style={R}>Ingresos del mes</th><th style={R}>Costo evitado</th><th style={R}>Costo que permanece</th><th style={R}>Costo/h</th><th style={R}>Fijo/h</th><th style={R}>Resultado del mes</th><th style={R}>Margen</th><th style={R}>Caja acumulada</th><th>Qué pasa</th></tr></thead>
            <tbody>
              <tr><td>Hoy</td><td style={R}>{mpesos(k.ingresos)}</td><td /><td style={R}>{mpesos(k.costo)}</td><td style={R}>{h0(k.horas ? k.costo / k.horas : null)}</td><td style={R}>{h0(k.horas ? estructuraFija(c).fijo / k.horas : null)}</td><td style={R}>{mpesos(base)}</td><td style={R}>{pct(k.ingresos ? base / k.ingresos : null)}</td><td /><td>situación real del mes</td></tr>
              {s.horizontes.map((x) => <tr key={x.dias}><td>{x.dias ? `${x.dias} días` : 'Inmediato'}</td><td style={R}>{mpesos(x.ingresos)}</td><td style={R}>{mpesos(x.costoEvitado)}</td><td style={R}>{mpesos(x.costoQuePermanece)}</td><td style={R}>{h0(x.costoHora)}</td><td style={R}>{h0(x.fijoHora)}</td>
                <td style={R}>{mpesos(x.resultado)}</td><td style={R}>{pct(x.margen)}</td><td style={R}>{mpesos(x.caja)}</td><td style={{ fontSize: 11 }}>{x.nota}</td></tr>)}
            </tbody>
          </table>
        </TablaScroll>
        <Cascada pregunta="¿Cuánto cuesta realmente perderlos?" fmt={mpesos} pasos={pasos} subtitulo="Resultado mensual: actual, ingresos que se van, costo que se logra evitar a 90 días y resultado que queda. La desvinculación es un costo único aparte."
          tabla={{ columnas: ['Paso', 'Importe'], filas: pasos.map((p) => [p.etiqueta, mpesos(p.valor.v ?? 0)]) }} />
        <Nota>Caja: los ingresos dejan de entrar al vencer el plazo de cobro de cada cliente; la desvinculación se paga a los 30 días. Es una estimación: no reemplaza el cálculo de la liquidación final.</Nota>
      </>}
    </Tarjeta>
  )
}

function Nuevo({ c }: { c: CalculoMes }) {
  const k = c.costo
  const labH = k.horas - k.horasSinCosto ? (k.rubros.sueldos_vig + k.rubros.cargas_vig + k.rubros.extras_vig) / (k.horas - k.horasSinCosto) : 0
  const [f, setF] = useState({ horas: '720', precio: String(Math.round(k.horas ? k.ingresos / k.horas / 100 : 0)), costo: String(Math.round(labH / 100)), recursos: '0', inicial: '0', escalones: true, margen: '15' })
  const n = (x: string) => Number(x.replace(',', '.')) || 0
  const r = simularNuevo(c, { horas: n(f.horas), precioHora: n(f.precio) * 100, costoLaboralHora: n(f.costo) * 100, recursosMes: n(f.recursos) * 100, inicial: n(f.inicial) * 100, escalones: f.escalones, margenObjetivo: n(f.margen) / 100 })
  const campo = (t: string, kk: 'horas' | 'precio' | 'costo' | 'recursos' | 'inicial' | 'margen', suf: string) => <label style={{ display: 'grid', gap: 2, fontSize: 12 }}>{t}<span><input type="number" min={0} value={f[kk]} onChange={(e) => setF({ ...f, [kk]: e.target.value })} style={{ width: 110 }} /> {suf}</span></label>
  const pasos: Paso[] = [
    { etiqueta: 'Ingresos', valor: { v: r.ingresos, nat: 'proyectado', fuente: 'simulación' }, tipo: 'total', tip: { titulo: 'Ingresos del contrato', filas: [{ etiqueta: 'por mes', valor: mpesos(r.ingresos) }] } },
    { etiqueta: 'Laboral', valor: { v: r.laboral, nat: 'proyectado', fuente: 'simulación' }, tipo: 'baja', tip: { titulo: 'Costo laboral', filas: [{ etiqueta: 'por mes', valor: mpesos(r.laboral) }] } },
    { etiqueta: 'Impuestos', valor: { v: r.impuestos, nat: 'proyectado', fuente: 'simulación' }, tipo: 'baja', tip: { titulo: 'IIBB, DReI e impuestos bancarios', filas: [{ etiqueta: 'por mes', valor: mpesos(r.impuestos) }] } },
    { etiqueta: 'Recursos y escalones', valor: { v: n(f.recursos) * 100 + r.costoEscalon, nat: 'proyectado', fuente: 'simulación' }, tipo: 'baja', tip: { titulo: 'Recursos adicionales + supervisores por escalón', filas: [{ etiqueta: 'por mes', valor: mpesos(n(f.recursos) * 100 + r.costoEscalon) }] } },
    { etiqueta: 'Resultado incremental', valor: { v: r.resultadoIncremental, nat: 'proyectado', fuente: 'simulación' }, tipo: 'total', tip: { titulo: 'Resultado incremental', filas: [{ etiqueta: 'por mes', valor: mpesos(r.resultadoIncremental) }] } },
  ]
  return (
    <Tarjeta>
      <b>Simulación: contrato nuevo <Sello nat="proyectado" /></b>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'end' }}>
        {campo('Horas por mes', 'horas', 'h')}{campo('Precio por hora (sin IVA)', 'precio', '$')}{campo('Costo laboral por hora', 'costo', '$')}
        {campo('Recursos adicionales por mes', 'recursos', '$')}{campo('Puesta en marcha (única)', 'inicial', '$')}{campo('Margen objetivo', 'margen', '%')}
        <label style={{ fontSize: 12 }}><input type="checkbox" checked={f.escalones} onChange={(e) => setF({ ...f, escalones: e.target.checked })} /> Sumar supervisores por escalón</label>
      </div>
      <Nota>Costo laboral por defecto: sueldo, cargas y extras por hora de vigiladores de {mesLargo(k.mes)} ({pesos0(labH)}). Hoy hay {r.horasPorSupervisor ? Math.round(r.horasPorSupervisor) : '—'} h por supervisor y {r.horasPorVigilador ? Math.round(r.horasPorVigilador) : '—'} h por vigilador: el contrato pide {r.vigiladoresNecesarios ?? '—'} vigilador(es) más{r.supervisoresNuevos ? ` y ${r.supervisoresNuevos} supervisor(es) (${mpesos(r.costoEscalon)}/mes)` : ''}. La capacidad no es ilimitada: hay que contratar y capacitar.</Nota>
      <TablaScroll>
        <table className="table" style={{ fontSize: 12 }}>
          <tbody>
            <tr><td>Contribución adicional</td><td style={R}>{mpesos(r.contribucion)} ({h0(r.contribucionHora)}/h)</td></tr>
            <tr style={{ fontWeight: 600 }}><td>Resultado incremental por mes</td><td style={R}>{mpesos(r.resultadoIncremental)}</td></tr>
            {r.inicial ? <tr><td>Puesta en marcha: se recupera en</td><td style={R}>{r.recuperoMeses == null ? 'no se recupera' : `${r.recuperoMeses.toFixed(1)} meses`}</td></tr> : null}
            <tr><td>Horas de equilibrio de la empresa: antes → después</td><td style={R}>{equilibrioEmpresa(c).horasEq == null ? '—' : horasTxt(equilibrioEmpresa(c).horasEq!)} → {r.equilibrioDespues == null ? '—' : horasTxt(r.equilibrioDespues)}</td></tr>
            <tr><td>Costo promedio por hora de la empresa: antes → después</td><td style={R}>{h0(r.costoHoraAntes)} → {h0(r.costoHoraDespues)}</td></tr>
            <tr><td>Margen de la empresa: antes → después</td><td style={R}>{pct(r.margenAntes)} → {pct(r.margenDespues)}</td></tr>
            <tr style={{ fontWeight: 600 }}><td>Precio mínimo incremental (cubre su costo laboral, recursos e impuestos)</td><td style={R}>{h0(r.precioMinimo)}</td></tr>
            <tr style={{ fontWeight: 600 }}><td>Precio de equilibrio integral (además, su parte de la estructura)</td><td style={R}>{h0(r.precioIntegral)}</td></tr>
            <tr style={{ fontWeight: 600 }}><td>Precio objetivo para un margen de {f.margen} %</td><td style={R}>{h0(r.precioObjetivo)}</td></tr>
          </tbody>
        </table>
      </TablaScroll>
      <Cascada pregunta="¿Cuánto deja el contrato nuevo por mes?" fmt={mpesos} pasos={pasos} tabla={{ columnas: ['Paso', 'Importe'], filas: pasos.map((p) => [p.etiqueta, mpesos(p.valor.v ?? 0)]) }} />
    </Tarjeta>
  )
}

'use client'
// Mis finanzas — Simulador de paritaria. Usa la fórmula única de lib/finanzas/costos
// (equilibrioBase / equilibrioProyectado). Es sólo una simulación: no toca nada.
import { useState } from 'react'
import { equilibrioBase, equilibrioProyectado, type Supuestos } from '@/lib/finanzas/costos'
import { C, Nota, Sello, TablaScroll, Tarjeta, horasTxt, mesLargo, pct, pesos0, type BaseSimulador, type Tablero, type Valor } from './comun'
import { BarrasH, type FilaH } from './graficos'
import { useGerente } from './Gerente'
import { baseSimuladorGerente } from '@/lib/finanzas/gerente'

export const ROTULO_SIMULACION = 'Simulación: no modifica tarifas, contratos, liquidaciones, facturas ni cobranzas'
const COMP: { k: 'rem' | 'nr' | 'extras' | 'cargas' | 'aguinaldo' | 'otros' | 'indirecto' | 'estructura'; t: string; base: (b: BaseSimulador) => number }[] = [
  { k: 'rem', t: 'Sueldo remunerativo', base: (b) => b.sueldoRem }, { k: 'nr', t: 'Sueldo no remunerativo', base: (b) => b.sueldoNr },
  { k: 'extras', t: 'Horas extras', base: (b) => b.extras }, { k: 'cargas', t: 'Cargas sociales', base: (b) => b.cargas },
  { k: 'aguinaldo', t: 'Aguinaldo', base: (b) => b.aguinaldo }, { k: 'otros', t: 'Otros haberes', base: (b) => b.otros },
  { k: 'indirecto', t: 'Indirecto', base: (b) => b.indirecto }, { k: 'estructura', t: 'Estructura', base: (b) => b.estructura },
]

/** Cálculo del simulador (puro, exportado para las pruebas). Importes en centavos. */
export function simular(b: BaseSimulador, s: Supuestos) {
  const act = equilibrioBase(b)
  const pr = equilibrioProyectado(b, s)
  const horas = s.horas ?? b.horas
  const q = horas / b.horas
  const t = b.tIibb + b.tDrei
  const filas = COMP.map((c) => {
    const actual = c.base(b)
    const proy = pr.componentes[c.k] * (c.k === 'estructura' ? 1 : q) // la estructura no escala con las horas
    return { k: c.k, t: c.t, actual, proyectado: proy, actualHora: actual / b.horas, proyectadoHora: proy / horas }
  })
  const imp0 = (act.costoSinImpuestos / (1 - t)) * t
  filas.push({ k: 'impuestos' as any, t: 'DReI + Ingresos Brutos', actual: imp0, proyectado: pr.impuestos, actualHora: imp0 / b.horas, proyectadoHora: pr.impuestos / horas })
  return { actual: act.equilibrio, proyectado: pr.equilibrio, variacion: act.equilibrio ? pr.equilibrio / act.equilibrio - 1 : 0, filas, horas }
}

const num = (s: string) => { const n = Number(s.replace(',', '.')); return Number.isFinite(n) ? n : 0 }

export default function Simulador({ t }: { t: Tablero }) {
  // Base: el último mes real del tablero del gerente (horas de turno, costo sin duplicaciones). Si
  // todavía no cargó, la base del resultado (método del análisis), rotulada como tal.
  const { g } = useGerente(t)
  const ult = g ? [...g.calculos].reverse().find((c) => c.costo.nat === 'real' && c.costo.horas > 0) : undefined
  const tb = t.baseSimulador
  const fracRem = tb && tb.sueldoRem + tb.sueldoNr > 0 ? tb.sueldoRem / (tb.sueldoRem + tb.sueldoNr) : 0.8
  const b = ult ? { ...baseSimuladorGerente(ult, fracRem), fraccionRemunerativaSupuesta: !tb || tb.fraccionRemunerativaSupuesta } : tb
  const deGerente = Boolean(ult)
  const [f, setF] = useState({ rem: '0', nr: '0', extrasIndexa: true, nrLlevaCargas: false, estructura: '0', horas: '' })
  if (!b) return <Tarjeta><b>{ROTULO_SIMULACION}</b><Nota>No hay un mes con resultado completo y horas en el período: no hay base para simular. Cargá los parámetros que faltan o ampliá el período.</Nota></Tarjeta>
  const horas = num(f.horas) > 0 ? num(f.horas) : b.horas
  const s: Supuestos = { subaRem: num(f.rem) / 100, subaNr: num(f.nr) / 100, extrasIndexa: f.extrasIndexa, nrLlevaCargas: f.nrLlevaCargas, subaEstructura: num(f.estructura) / 100, horas }
  const r = simular(b, s)
  const P = (fuente: string, v: number): Valor => ({ v, nat: 'proyectado', fuente })
  const filasG: FilaH[] = r.filas.flatMap((x) => [
    { etiqueta: `${x.t} · actual`, color: C.naranja, valor: { v: x.actualHora, nat: 'real', fuente: `base: ${mesLargo(b.mes)}` } as Valor, tip: { titulo: `${x.t} · actual`, filas: [{ etiqueta: 'por hora', valor: pesos0(x.actualHora), nat: 'real' as const, fuente: `base del simulador (${mesLargo(b.mes)})` }] } },
    { etiqueta: `${x.t} · simulado`, color: C.naranja, valor: P('simulación', x.proyectadoHora), tip: { titulo: `${x.t} · simulado`, filas: [{ etiqueta: 'por hora', valor: pesos0(x.proyectadoHora), nat: 'proyectado' as const, fuente: 'simulación de paritaria' }] } },
  ])
  const clientes = (ult ? ult.clientes.map((c) => ({ cliente: c.cliente, precioHora: c.precioHora })) : t.clientes.filter((c) => c.mes === b.mes)).filter((c) => c.precioHora != null).sort((a, z) => z.precioHora! - a.precioHora!)
  const filasCli: FilaH[] = clientes.map((c) => ({
    etiqueta: c.cliente, color: c.precioHora! < r.proyectado ? C.rojo : C.azul, valor: { v: c.precioHora!, nat: 'real', fuente: 'ingresos ÷ horas del cliente' },
    marcaTexto: c.precioHora! < r.proyectado ? '▼ bajo el nuevo equilibrio' : undefined,
    tip: { titulo: c.cliente, filas: [{ etiqueta: 'precio por hora', valor: pesos0(c.precioHora), nat: 'real', fuente: `${mesLargo(b.mes)}` }, { etiqueta: 'nuevo equilibrio', valor: pesos0(r.proyectado), nat: 'proyectado', fuente: 'simulación' }] },
  }))
  const campo = (label: string, k: 'rem' | 'nr' | 'estructura' | 'horas', suf: string) => (
    <label style={{ display: 'grid', gap: 2, fontSize: 12 }}>{label}
      <span style={{ display: 'flex', gap: 4, alignItems: 'center' }}><input type="number" step="0.1" placeholder={k === 'horas' ? String(Math.round(b!.horas)) : '0'} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} style={{ width: 110 }} />{suf}</span>
    </label>
  )
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <Tarjeta>
        <div role="note" style={{ fontWeight: 600, border: `1px dashed ${C.azul}`, borderRadius: 8, padding: '6px 10px' }}>{ROTULO_SIMULACION}</div>
        <Nota>Base: {mesLargo(b.mes)} · {horasTxt(b.horas)} {deGerente ? 'de turnos, con el costo del tablero del gerente (sin duplicaciones; supervisión y administración en «Indirecto»)' : '(método del análisis: el tablero del gerente todavía no cargó)'}{b.fraccionRemunerativaSupuesta ? ' · la parte remunerativa del sueldo se SUPONE en 80 % (no hay liquidación del mes)' : ''}. Todo lo simulado lleva el sello <Sello nat="proyectado" />.</Nota>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'end' }}>
          {campo('Suba remunerativa', 'rem', '%')}{campo('Suba no remunerativa', 'nr', '%')}{campo('Suba de estructura', 'estructura', '%')}{campo('Horas del mes', 'horas', 'h')}
          <label style={{ fontSize: 12, display: 'flex', gap: 4, alignItems: 'center' }}><input type="checkbox" checked={f.extrasIndexa} onChange={(e) => setF({ ...f, extrasIndexa: e.target.checked })} />Las extras siguen al básico</label>
          <label style={{ fontSize: 12, display: 'flex', gap: 4, alignItems: 'center' }}><input type="checkbox" checked={f.nrLlevaCargas} onChange={(e) => setF({ ...f, nrLlevaCargas: e.target.checked })} />El no remunerativo lleva cargas</label>
        </div>
        <div style={{ display: 'grid', gap: 8, gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))' }}>
          <div className="card" style={{ padding: 10 }}><div style={{ fontSize: 12, opacity: 0.75 }}>Equilibrio actual</div><b data-testid="eq-actual" style={{ fontSize: 20 }}>{pesos0(r.actual)}/h</b></div>
          <div className="card" style={{ padding: 10, border: `1px dashed ${C.azul}` }}><div style={{ fontSize: 12, opacity: 0.75 }}>Equilibrio simulado <Sello nat="proyectado" /></div><b data-testid="eq-proyectado" style={{ fontSize: 20, fontStyle: 'italic' }}>{pesos0(r.proyectado)}/h</b></div>
          <div className="card" style={{ padding: 10, border: `1px dashed ${C.azul}` }}><div style={{ fontSize: 12, opacity: 0.75 }}>Variación <Sello nat="proyectado" /></div><b style={{ fontSize: 20, fontStyle: 'italic' }}>{pct(r.variacion)}</b></div>
        </div>
        <TablaScroll>
          <table className="table" style={{ fontSize: 13 }}>
            <thead><tr><th>Componente</th><th style={{ textAlign: 'right' }}>Actual (mes)</th><th style={{ textAlign: 'right' }}>Simulado (mes)</th><th style={{ textAlign: 'right' }}>Actual por hora</th><th style={{ textAlign: 'right' }}>Simulado por hora</th></tr></thead>
            <tbody>
              {r.filas.map((x) => (
                <tr key={x.t}><td>{x.t}</td><td style={{ textAlign: 'right' }}>{pesos0(x.actual)}</td><td style={{ textAlign: 'right', fontStyle: 'italic' }}>{pesos0(x.proyectado)} <Sello nat="proyectado" /></td>
                  <td style={{ textAlign: 'right' }}>{pesos0(x.actualHora)}</td><td style={{ textAlign: 'right', fontStyle: 'italic' }}>{pesos0(x.proyectadoHora)} <Sello nat="proyectado" /></td></tr>
              ))}
              <tr style={{ fontWeight: 600 }}><td>Equilibrio por hora</td><td /><td /><td style={{ textAlign: 'right' }}>{pesos0(r.actual)}</td><td style={{ textAlign: 'right', fontStyle: 'italic' }}>{pesos0(r.proyectado)} <Sello nat="proyectado" /></td></tr>
            </tbody>
          </table>
        </TablaScroll>
      </Tarjeta>
      <Tarjeta>
        <BarrasH pregunta="¿Qué componente mueve el equilibrio?" subtitulo="Por hora: actual (sólido) vs simulado (contorno discontinuo = proyectado)." filas={filasG} anchoEtiqueta={210} alturaFila={20}
          tabla={{ columnas: ['Componente', 'Por hora', 'Naturaleza'], filas: filasG.map((x) => [x.etiqueta, pesos0(x.valor.v), <Sello key="s" nat={x.valor.nat} />]) }} />
      </Tarjeta>
      <Tarjeta>
        {filasCli.length ? (
          <BarrasH pregunta="¿Qué clientes quedarían por debajo del nuevo equilibrio?" fmt={pesos0} filas={filasCli}
            subtitulo={`Precio por hora de ${mesLargo(b.mes)} frente al equilibrio actual (línea llena) y al simulado (línea discontinua).`}
            referencias={[{ valor: r.actual, etiqueta: 'actual' }, { valor: r.proyectado, etiqueta: 'simulado', proyectado: true }]}
            tabla={{ columnas: ['Cliente', 'Precio por hora', 'Equilibrio actual', 'Equilibrio simulado', ''], filas: clientes.map((c) => [c.cliente, pesos0(c.precioHora), pesos0(r.actual), <>{pesos0(r.proyectado)} <Sello nat="proyectado" /></>, c.precioHora! < r.proyectado ? '▼ bajo el nuevo equilibrio' : 'cubre']) }} />
        ) : <Nota>No hay precio por hora de clientes en {mesLargo(b.mes)}.</Nota>}
      </Tarjeta>
    </div>
  )
}

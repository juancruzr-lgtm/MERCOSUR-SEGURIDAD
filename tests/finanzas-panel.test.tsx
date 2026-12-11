// Mis finanzas — interfaz. Tablero FICTICIO (ningún dato real): meses con extractos, con
// histórico, sin datos y parcial; componentes «falta» y «estimado»; clientes.
import { readFileSync, readdirSync } from 'fs'
import { join } from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { armarTablero, type Entrada } from '@/lib/finanzas/tablero'
import { equilibrioBase } from '@/lib/finanzas/costos'

vi.mock('@/lib/supabase', () => ({ supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'token-de-prueba' } } }) }, rpc: async () => ({ data: true, error: null }) } }))
vi.mock('@/lib/pdf-imagen', () => ({ textoDePdf: async () => '' }))

import { cargarTablero, type Tablero } from '@/components/finanzas/comun'
import Resumen from '@/components/finanzas/Resumen'
import Flujo from '@/components/finanzas/Flujo'
import Resultado from '@/components/finanzas/Resultado'
import Clientes from '@/components/finanzas/Clientes'
import Simulador, { ROTULO_SIMULACION, simular } from '@/components/finanzas/Simulador'
import { Parametros } from '@/components/finanzas/Operacion'
import FinanzasPanel from '@/components/finanzas/FinanzasPanel'

const M = 100_000_000 // un millón de pesos, en centavos
function entradaFicticia(): Entrada {
  const r = (mes: string, banco: string, categoria: string | null, tratamiento: string, total_c: number, estado = 'clasificado') => ({ mes, banco, categoria, tratamiento, estado, cantidad: 1, total_c })
  const h = (mes: string, ambito: 'flujo' | 'resultado', concepto: string, valor_c: number, naturaleza = 'real') => ({ mes, ambito, banco: ambito === 'flujo' ? 'consolidado' : null, concepto, valor_c, naturaleza, fuente: 'análisis ficticio' })
  return {
    resumen: [
      r('2026-09-01', 'galicia', 'COBROS', 'operativo', 50 * M), r('2026-09-01', 'galicia', 'SUELDOS', 'operativo', -25 * M), r('2026-09-01', 'galicia', 'PROVEEDORES', 'operativo', -6 * M),
      r('2026-09-01', 'galicia', 'DREI', 'operativo', -1 * M), r('2026-09-01', 'galicia', 'APORTES', 'traspaso_propio', 3 * M), r('2026-09-01', 'galicia', 'FIMA', 'inversion', -4 * M),
      r('2026-09-01', 'galicia', 'SOCIOS', 'socio', -2 * M), r('2026-09-01', 'galicia', null, 'bandeja', -1 * M, 'bandeja'),
      r('2026-10-01', 'galicia', 'COBROS', 'operativo', 55 * M), r('2026-10-01', 'galicia', 'SUELDOS', 'operativo', -27 * M), r('2026-10-01', 'galicia', 'SERVICIOS', 'operativo', -3 * M),
      r('2026-10-01', 'galicia', 'POSIBLES GASTOS PERSONALES', 'personal', -1 * M), r('2026-10-01', 'galicia', 'DREI', 'operativo', -1 * M),
      r('2026-11-01', 'municipal', 'COBROS', 'operativo', 5 * M), r('2026-11-01', 'municipal', 'GASTOS BANCARIOS', 'operativo', -0.2 * M),
    ],
    historico: [
      h('2026-06-01', 'flujo', 'COBROS', 40 * M), h('2026-06-01', 'flujo', 'SUELDOS', -30 * M), h('2026-06-01', 'resultado', 'RESULTADO', 4 * M),
      h('2026-07-01', 'flujo', 'COBROS', 42 * M), h('2026-07-01', 'flujo', 'SUELDOS', -31 * M), h('2026-07-01', 'flujo', 'FLUJO OPERATIVO', 11 * M),
      h('2026-07-01', 'resultado', 'INGRESOS', 42 * M), h('2026-07-01', 'resultado', 'SUELDO NETO', 25 * M), h('2026-07-01', 'resultado', 'CARGAS', 7 * M, 'estimado'),
      h('2026-07-01', 'resultado', 'ESTRUCTURA', 4 * M), h('2026-07-01', 'resultado', 'HORAS', 900000),
    ],
    parametros: [{ mes: '2026-09-01', clave: 'f931', valor: 80_000, naturaleza: 'real' }, { mes: '2026-10-01', clave: 'aguinaldo', valor: 10_000, naturaleza: 'provisionado' }],
    comprobantes: [
      { mes: '2026-09-01', cliente: 'CLIENTE ALFA', tipo: 1, neto_c: 30 * M, total_c: 36.3 * M }, { mes: '2026-09-01', cliente: 'CLIENTE BETA', tipo: 1, neto_c: 20 * M, total_c: 24.2 * M },
      { mes: '2026-10-01', cliente: 'CLIENTE ALFA', tipo: 1, neto_c: 32 * M, total_c: 38.72 * M }, { mes: '2026-10-01', cliente: 'CLIENTE BETA', tipo: 1, neto_c: 18 * M, total_c: 21.78 * M },
      { mes: '2026-10-01', cliente: 'CLIENTE GAMA', tipo: 6, neto_c: 0, total_c: 6.05 * M },
    ],
    remitos: [],
    horasCliente: [
      { mes: '2026-09-01', cliente: 'CLIENTE ALFA', horas: 4000 }, { mes: '2026-09-01', cliente: 'CLIENTE BETA', horas: 3500 },
      { mes: '2026-10-01', cliente: 'CLIENTE ALFA', horas: 4000 }, { mes: '2026-10-01', cliente: 'CLIENTE BETA', horas: 4200 }, { mes: '2026-10-01', cliente: 'CLIENTE GAMA', horas: 400 },
    ],
    horasMes: [{ mes: '2026-09-01', horas: 7500 }, { mes: '2026-10-01', horas: 8600 }],
    liquidaciones: [{ mes: '2026-09-01', neto_c: 24 * M, imponible_c: 20 * M, no_imponible_c: 5 * M }, { mes: '2026-10-01', neto_c: 26 * M, imponible_c: 22 * M, no_imponible_c: 5 * M }],
  }
}
const TABLERO = (): Tablero => JSON.parse(JSON.stringify({ desde: '2026-06-01', hasta: '2026-11-01', avisos: [], ...armarTablero(entradaFicticia(), '2026-06-01', '2026-11-01') }))
const html = (el: any) => renderToString(el).replace(/<!-- -->/g, '')
const sinNumerosRotos = (s: string) => { expect(s).not.toMatch(/NaN/); expect(s).not.toMatch(/Infinity/); expect(s).not.toContain('undefined') }

describe('Mis finanzas — interfaz', () => {
  let llamadas: { url: string; auth: string | null }[] = []
  beforeEach(() => {
    llamadas = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      llamadas.push({ url, auth: new Headers(init?.headers).get('Authorization') })
      const cuerpo = url.includes('/tablero') ? TABLERO() : url.includes('/estado') ? { titular: true, bandeja: 3, cuentas: [] }
        : url.includes('/resumen') ? { filas: [], parametros: [{ mes: '2026-09-01', clave: 'f931', valor: 80000, naturaleza: 'real', origen: 'titular' }] } : {}
      return new Response(JSON.stringify(cuerpo), { status: 200, headers: { 'content-type': 'application/json' } })
    }))
  })
  afterEach(() => vi.unstubAllGlobals())

  it('el tablero ficticio tiene lo que hay que mostrar', () => {
    const t = TABLERO()
    expect(t.flujo.map((f) => f.fuente)).toEqual(['historico', 'historico', 'sin_datos', 'extractos', 'extractos', 'extractos_parcial'])
    expect(t.resultado[0].resultadoHistorico).toBe(4 * M)
    expect(t.resultado[4].cargas.nat).toBe('estimado')
    expect(t.resultado[4].extras.nat).toBe('falta')
    expect(t.baseSimulador?.mes).toBe('2026-10-01')
  })

  it('pide el tablero por la API con la sesión, sin caché y con el período', async () => {
    const t = await cargarTablero('2026-06', '2026-11')
    expect(t.meses).toHaveLength(6)
    expect(llamadas[0].url).toBe('/api/finanzas/tablero?desde=2026-06&hasta=2026-11')
    expect(llamadas[0].auth).toBe('Bearer token-de-prueba')
    const init = (fetch as any).mock.calls[0][1]
    expect(init.cache).toBe('no-store')
  })

  it('Resumen: indicadores, sellos de naturaleza, tres gráficos con «Ver tabla» y sin NaN', () => {
    const s = html(createElement(Resumen, { t: TABLERO(), bandeja: 3 }))
    sinNumerosRotos(s)
    for (const n of ['real', 'provisionado', 'falta']) expect(s).toContain(`data-nat="${n}"`) // oct: aguinaldo provisionado + cargas estimadas → manda la más débil
    expect(s).toContain('Flujo operativo acumulado')
    expect(s).toContain('Pendientes de la bandeja')
    expect(s).toContain('excluye 1 mes(es) parciales')
    expect(s).toMatch(/M\$/)
    expect(s.match(/Ver tabla/g)?.length).toBe(3)
    // Los gráficos principales van en pestañas (uno a la vez): por defecto, la evolución.
    expect(s).toContain('Gráficos principales')
    expect(s).toContain('¿Los ingresos cubrieron el costo total?')
    for (const p of ['Costo por hora', 'Gastos y estructura', 'Caja y respaldo', 'Economía familiar']) expect(s).toContain(p)
  })

  it('Flujo: fuente de cada mes (extractos, histórico, parcial) y lo no operativo aparte', () => {
    const s = html(createElement(Flujo, { t: TABLERO(), ir: () => {} }))
    sinNumerosRotos(s)
    expect(s).toContain('histórico (análisis manual)')
    expect(s).toContain('extractos')
    expect(s).toContain('data-parcial="1"')
    expect(s).toContain('Fuera del operativo')
    expect(s).toContain('Traspasos entre cuentas propias')
    expect(s).toContain('DREI')
    expect(s).toContain('Ver los movimientos de') // drill-down en meses con extractos
    expect(s).toContain('¿En qué se fue el gasto operativo?')
  })

  it('Resultado: cascada con «falta» + botón a Parámetros; estimado rotulado; resultado informado por el análisis', () => {
    const t = TABLERO()
    const s = html(createElement(Resultado, { t, ir: () => {} }))
    sinNumerosRotos(s)
    expect(s).toContain('data-nat="falta"')
    expect(s).toContain('data-nat="estimado"')
    expect(s).toContain('data-nat="provisionado"')
    expect(s).toContain('Cargar en Parámetros')
    expect(s).toContain('¿El precio por hora cubre el costo por hora?')
    const solo = html(createElement(Resultado, { t: { ...t, resultado: t.resultado.slice(0, 1) }, ir: () => {} }))
    expect(solo).toContain('Resultado informado por el análisis')
  })

  it('Clientes: margen rotulado «estimado con el costo medio por hora», concentración y sin NaN', () => {
    const s = html(createElement(Clientes, { t: TABLERO() }))
    sinNumerosRotos(s)
    expect(s).toContain('estimado con el costo medio por hora')
    expect(s).toContain('CLIENTE ALFA')
    expect(s).toContain('data-nat="estimado"')
    expect(s).toContain('¿Cuánto depende el ingreso de cada cliente?')
  })

  it('Simulador: con suba 0 el equilibrio simulado es igual al actual; rótulo fijo y sello proyectado', () => {
    const t = TABLERO()
    const b = t.baseSimulador!
    const r = simular(b, { subaRem: 0, subaNr: 0, subaEstructura: 0 })
    expect(r.proyectado).toBeCloseTo(r.actual, 6)
    expect(r.actual).toBeCloseTo(equilibrioBase(b).equilibrio, 6)
    expect(r.filas.reduce((a, f) => a + f.proyectado, 0)).toBeCloseTo(r.filas.reduce((a, f) => a + f.actual, 0), 4)
    const sube = simular(b, { subaRem: 0.1 })
    expect(sube.proyectado).toBeGreaterThan(r.actual)
    const s = html(createElement(Simulador, { t }))
    sinNumerosRotos(s)
    expect(s).toContain(ROTULO_SIMULACION)
    expect(s).toContain('data-nat="proyectado"')
    const eq = (id: string) => s.match(new RegExp(`data-testid="${id}"[^>]*>([^<]*)<`))?.[1]
    expect(eq('eq-actual')).toBeTruthy()
    expect(eq('eq-proyectado')).toBe(eq('eq-actual'))
  })

  it('Parámetros: grilla por mes con todas las claves y el formulario precargado', () => {
    const s = html(createElement(Parametros, { meses: TABLERO().meses, precarga: { mes: '2026-10-01', clave: 'extras' } }))
    for (const t of ['Facturado neto', 'Sueldo neto', 'Horas extras', 'F.931', 'Aguinaldo', 'Otros haberes', 'Estructura', 'DReI', 'Ingresos Brutos', 'Horas', 'FIMA $', 'FIMA US$', 'Cuenta US$', 'Dólar MEP']) expect(s).toContain(t)
    expect(s).toMatch(/value="2026-10"/)
    expect(s).toMatch(/<option value="extras" selected="">/)
  })

  it('el panel arranca sin datos en el HTML y no usa almacenamiento del navegador', () => {
    expect(html(createElement(FinanzasPanel))).toContain('Cargando…')
    const dir = join(process.cwd(), 'components', 'finanzas')
    for (const f of readdirSync(dir)) {
      const src = readFileSync(join(dir, f), 'utf8')
      expect(src, f).not.toMatch(/(localStorage|sessionStorage|indexedDB)\s*[.[]/)
      expect(src, f).not.toMatch(/https?:\/\//)
    }
  })
})

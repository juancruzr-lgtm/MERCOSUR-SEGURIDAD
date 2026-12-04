import { readFileSync } from 'fs'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import { alertas, indicadores, normalizarFila, pesos, totalEmpresa, type FilaCostoSupervision } from '@/lib/costos-supervision'

const fila = (p: Partial<FilaCostoSupervision>): FilaCostoSupervision => ({
  supervisor_id: 'x', supervisor: 'X', gastos_total: 0, gastos_cantidad: 0, supervisiones: 0, objetivos: 0,
  dias_actividad: 0, dias_gps: 0, km_gps: 0, horas_activas: 0, ...p,
})

// Datos ficticios con la forma de un mes real.
const A = fila({ supervisor_id: 'a', gastos_total: 400000, gastos_cantidad: 50, supervisiones: 350, dias_actividad: 30, dias_gps: 27, km_gps: 1600, horas_activas: 440 })
const B = fila({ supervisor_id: 'b', gastos_total: 380000, gastos_cantidad: 40, supervisiones: 290, dias_actividad: 30, dias_gps: 27, km_gps: 1800, horas_activas: 410 })
const C = fila({ supervisor_id: 'c', gastos_total: 370000, gastos_cantidad: 27, supervisiones: 110, dias_actividad: 25, dias_gps: 22, km_gps: 830, horas_activas: 220 })
const D = fila({ supervisor_id: 'd', gastos_total: 100000, gastos_cantidad: 3, supervisiones: 4, dias_actividad: 3, dias_gps: 1, km_gps: 0.1, horas_activas: 4 })
const E = fila({ supervisor_id: 'e', supervisiones: 18, dias_actividad: 9 })

describe('costos de supervisión', () => {
  it('normaliza los numeric que llegan como texto', () => {
    const f = normalizarFila({ supervisor_id: 'u', supervisor: 'U', gastos_total: '1234.50', km_gps: '10.0', supervisiones: 3 })
    expect(f.gastos_total).toBe(1234.5)
    expect(f.km_gps).toBe(10)
    expect(f.horas_activas).toBe(0)
  })

  it('indicadores por supervisor; sin medida no hay cociente', () => {
    expect(indicadores(A).porSupervision).toBeCloseTo(400000 / 350)
    expect(indicadores(A).porKm).toBe(250)
    expect(indicadores(E)).toEqual({ porKm: null, porSupervision: null, porHora: null })
  })

  it('el total de la empresa no se abarata con quien no tiene gastos', () => {
    const t = totalEmpresa([A, B, C, E])
    expect(t.gastos_total).toBe(1150000)
    expect(t.porSupervision).toBeCloseTo(1150000 / (350 + 290 + 110))
    expect(t.supervisiones).toBe(350 + 290 + 110 + 18)
  })

  it('avisos: gastos casi sin actividad, GPS escaso, costo alto y supervisión sin gastos', () => {
    const t = totalEmpresa([A, B, C, D, E])
    expect(alertas(A, t)).toEqual([])
    expect(alertas(D, t).map(a => a.tipo)).toEqual(['sin_actividad', 'gps_escaso'])
    expect(alertas(C, t).map(a => a.tipo)).toEqual(['costo_alto'])
    expect(alertas(E, t).map(a => a.tipo)).toEqual(['gps_escaso', 'sin_gastos'])
  })

  it('formato en pesos', () => {
    expect(pesos(null)).toBe('—')
    expect(pesos(1542.4)).toMatch(/^\$ 1\.542$/)
  })
})

describe('pantalla y permisos', () => {
  const raiz = join(__dirname, '..')
  const app = readFileSync(join(raiz, 'app', 'dashboard', 'AppClient.tsx'), 'utf8')
  const sql = readFileSync(join(raiz, 'supabase', 'migrations', '20270109110000_costos_supervision_mes.sql'), 'utf8')

  it('AppClient muestra la pantalla sólo a Gerencia o admin pleno', () => {
    expect(app).toContain("page === 'costos_supervision' && (esGerenciaReal(user) || esAdminPleno(user)) && <CostosSupervisionPanel />")
    expect(app).toContain('veCostosSupervision: esGerenciaReal(user) || esAdminPleno(user)')
  })

  it('la RPC valida Gerencia en el servidor y no se expone a anon', () => {
    expect(sql).toMatch(/es_gerencia_actual\(\) or public\.tiene_acceso_admin_pleno_actual\(\)/)
    expect(sql).toContain("errcode = '42501'")
    expect(sql).toMatch(/revoke all on function public\.costos_supervision_mes\(text\) from public, anon/)
    expect(sql).toContain('America/Argentina/Buenos_Aires')
    expect(sql).not.toMatch(/\b(insert|update|delete)\b\s+(into|public\.|from)/i)
  })
})

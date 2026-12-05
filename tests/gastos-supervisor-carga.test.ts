import { readFileSync } from 'fs'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import { errorFormularioGasto, fechaMinimaGasto, interpretarTicket, parsearMonto } from '@/lib/gastos-ticket-lectura'

const HOY = '2026-12-04'

describe('lectura del ticket', () => {
  it('toma lo válido y descarta lo inventado o fuera de rango', () => {
    expect(interpretarTicket({ es_ticket: true, fecha: '2026-12-03', monto: 45210.456, categoria: 'combustible', litros: 30.5, comercio: '  YPF Ruta 12 ' }, HOY))
      .toEqual({ es_ticket: true, fecha: '2026-12-03', monto: 45210.46, categoria: 'combustible', litros: 30.5, comercio: 'YPF Ruta 12' })
    const mala = interpretarTicket({ es_ticket: true, fecha: '2027-01-01', monto: -3, categoria: 'comida', litros: 20, comercio: '' }, HOY)!
    expect(mala.fecha).toBeNull()
    expect(mala.monto).toBeNull()
    expect(mala.categoria).toBeNull()
    expect(mala.litros).toBeNull()
    expect(mala.comercio).toBeNull()
    expect(interpretarTicket('texto', HOY)).toBeNull()
  })

  it('litros sólo para combustible', () => {
    expect(interpretarTicket({ es_ticket: true, categoria: 'peaje', litros: 10 }, HOY)!.litros).toBeNull()
  })
})

describe('formulario', () => {
  it('montos en formato argentino', () => {
    expect(parsearMonto('12.345,67')).toBe(12345.67)
    expect(parsearMonto('12345,6')).toBe(12345.6)
    expect(parsearMonto('$ 1.500')).toBe(1500)
    expect(parsearMonto('9864.03')).toBe(9864.03)
    expect(parsearMonto('abc')).toBeNull()
  })

  it('valida fecha (no futura, últimos 35 días), monto y tipo', () => {
    const ok = { fecha: HOY, monto: '10.000', categoria: 'combustible', litros: '' }
    expect(errorFormularioGasto(ok, HOY)).toBeNull()
    expect(errorFormularioGasto({ ...ok, fecha: '2026-12-05' }, HOY)).toMatch(/futura/)
    expect(errorFormularioGasto({ ...ok, fecha: '2026-10-01' }, HOY)).toMatch(/35/)
    expect(errorFormularioGasto({ ...ok, monto: '0' }, HOY)).toMatch(/monto/)
    expect(errorFormularioGasto({ ...ok, categoria: '' }, HOY)).toMatch(/tipo/)
    expect(errorFormularioGasto({ ...ok, litros: '900' }, HOY)).toMatch(/Litros/)
    expect(fechaMinimaGasto(HOY)).toBe('2026-10-30')
  })
})

describe('base y pantallas', () => {
  const raiz = join(__dirname, '..')
  const sql = readFileSync(join(raiz, 'supabase', 'migrations', '20270109120000_gastos_supervisores_carga_app.sql'), 'utf8')
  const cierre = readFileSync(join(raiz, 'components', 'cierre', 'CierreOperativoPanel.tsx'), 'utf8')
  const gastos = readFileSync(join(raiz, 'components', 'cierre', 'GastosDelDia.tsx'), 'utf8')
  const ruta = readFileSync(join(raiz, 'app', 'api', 'gastos', 'ticket', 'route.ts'), 'utf8')

  it('la carga deriva la identidad de auth.uid(), es idempotente y guarda hora y GPS', () => {
    expect(sql).toMatch(/where u\.auth_user_id = auth\.uid\(\)/)
    expect(sql).toContain('pg_advisory_xact_lock')
    expect(sql).toMatch(/'repetido', true/)
    expect(sql).toContain('cargado_lat')
    expect(sql).toMatch(/America\/Argentina\/Buenos_Aires/)
  })

  it('la foto sólo puede ser la que subió el servidor para ese gasto y ese supervisor', () => {
    expect(sql).toMatch(/v_path := v_actor::text \|\| '\/' \|\| p_client_id::text \|\| '\.jpg'/)
    expect(sql).toMatch(/storage\.objects o where o\.bucket_id = 'gastos-tickets'/)
    expect(sql).toMatch(/'gastos-tickets', 'gastos-tickets', false/)
  })

  it('anular conserva la fila y exige motivo; ningún RPC queda para anon', () => {
    expect(sql).toMatch(/set estado = 'anulado', anulado_motivo/)
    expect(sql).not.toMatch(/delete from public\.gastos_supervisores/)
    const funciones = Array.from(sql.matchAll(/create or replace function public\.([a-z_]+)\(/g), m => m[1])
    for (const f of funciones) expect(sql, f).toMatch(new RegExp(`revoke all on function public\\.${f}\\([^)]*\\) from public, anon`))
  })

  it('Cierre muestra Mis gastos y la ruta pide permiso a la base antes de subir', () => {
    expect(cierre).toContain('<GastosDelDia usuarioId={usuarioId} />')
    expect(gastos).toContain('ubicacionActual()')
    expect(gastos).toContain('capture="environment"')
    expect(ruta).toContain("rpc('gasto_supervisor_destino_ticket'")
    expect(ruta).toContain("rpc('gasto_supervisor_ver_ticket'")
  })
})

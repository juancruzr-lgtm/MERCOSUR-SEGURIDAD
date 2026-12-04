import { describe, expect, it } from 'vitest'
import { readFileSync } from 'fs'
import { itemsDeSalidasAnticipadas, salidaIdDeItem } from '@/lib/cierre-datos'

// Las salidas anticipadas se resuelven desde el Cierre Operativo del supervisor
// y la app móvil ya no tiene pestaña Salidas. Lo que importa: que el item lleve
// a la salida correcta y que el formulario sea el MISMO de la bandeja.

describe('salida anticipada en el cierre', () => {
  it('el item del cierre lleva al id de la salida', () => {
    const [item] = itemsDeSalidasAnticipadas([{
      id: 'abc-123', turno_id: 't1', objetivo_id: 'o1', fecha: '2026-12-03',
      salida_registrada: '2026-12-03T18:40:00', segundos_antes: 1200, estado: 'detectada',
    }])
    expect(item.categoria).toBe('salidas')
    expect(salidaIdDeItem(item.id)).toBe('abc-123')
  })

  it('otros items no son salidas', () => {
    expect(salidaIdDeItem('ronda:abc')).toBeNull()
    expect(salidaIdDeItem('salida:')).toBeNull()
  })

  it('el cierre resuelve con el formulario de la bandeja, no con uno propio', () => {
    const panel = readFileSync('components/cierre/CierreOperativoPanel.tsx', 'utf8')
    expect(panel).toContain("import { FormResolucion } from '@/components/supervisiones/SalidasAnticipadasPanel'")
    expect(panel).not.toContain('Resolver en Salidas anticipadas')
    expect(panel).not.toMatch(/rpc\(\s*'resolver_salidas_anticipadas'/)
  })

  it('la app del supervisor ya no tiene pestaña Salidas; Administración conserva la bandeja', () => {
    const movil = readFileSync('components/supervisor/SupervisorMobile.tsx', 'utf8')
    expect(movil).not.toContain("id: 'salidas'")
    expect(movil).not.toContain('SalidasAnticipadasPanel')
    expect(readFileSync('app/dashboard/AppClient.tsx', 'utf8')).toContain('<SalidasAnticipadasPanel />')
  })
})

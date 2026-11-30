import { describe, expect, it, vi } from 'vitest'

// El test sólo mira la función pura: React, los paneles y Supabase no hacen falta.
vi.mock('react', () => ({ useCallback: vi.fn(), useEffect: vi.fn(), useMemo: vi.fn(), useRef: vi.fn(), useState: vi.fn() }))
vi.mock('react/jsx-runtime', () => ({ jsx: vi.fn(), jsxs: vi.fn(), Fragment: 'fragment' }))
vi.mock('react/jsx-dev-runtime', () => ({ jsxDEV: vi.fn(), Fragment: 'fragment' }))
vi.mock('@/components/protocolos/ProtocoloObjetivoPanel', () => ({ default: () => null }))
vi.mock('@/components/rondas/RondasSupervisionPanel', () => ({ default: () => null }))
vi.mock('@/components/protocolos/ProtocolosPorAprobar', () => ({ default: () => null }))
vi.mock('@/lib/protocolos-datos', () => ({ cargarResumenGeneral: vi.fn() }))
vi.mock('@/lib/rondas', () => ({ obtenerResumenRondasPorObjetivo: vi.fn() }))

import { textoRondas } from '@/components/protocolos/ControlProtocolos'

describe('textoRondas', () => {
  it('sin datos: "Sin rondas" en gris', () => {
    expect(textoRondas(undefined)).toEqual({ t: 'Sin rondas', c: '#94a3b8' })
  })
  it('una sola activa', () => {
    expect(textoRondas({ total: 1, activas: 1 }).t).toBe('1 ronda activa')
    expect(textoRondas({ total: 1, activas: 1 }).c).toBe('#4ade80')
  })
  it('activas e inactivas', () => {
    expect(textoRondas({ total: 3, activas: 2 }).t).toBe('2 rondas activas · 1 inactiva')
  })
  it('todas inactivas: amarillo', () => {
    expect(textoRondas({ total: 2, activas: 0 })).toEqual({ t: '2 rondas inactivas', c: '#fbbf24' })
  })
})

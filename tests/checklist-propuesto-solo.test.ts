import { describe, expect, it, vi } from 'vitest'

// Sólo la regla pura: React y los datos no hacen falta.
vi.mock('react', () => ({ useCallback: vi.fn(), useEffect: vi.fn(), useMemo: vi.fn(), useRef: vi.fn(), useState: vi.fn() }))
vi.mock('react/jsx-runtime', () => ({ jsx: vi.fn(), jsxs: vi.fn(), Fragment: 'fragment' }))
vi.mock('react/jsx-dev-runtime', () => ({ jsxDEV: vi.fn(), Fragment: 'fragment' }))
vi.mock('@/lib/protocolo-controles-datos', () => ({}))
vi.mock('@/lib/protocolos', () => ({ fechaHoraAR: vi.fn() }))

import { versionParaProponerSolo } from '@/components/protocolos/ControlesProtocoloPanel'

const version = (id: string, estado: string, instrucciones = 0) =>
  ({ id, estado, puesto_id: null, instrucciones: Array.from({ length: instrucciones }, (_, i) => ({ id: `${id}-${i}` })) }) as any
const panel = (versiones: any[], preparar = true) => ({ versiones, permisos: { preparar } }) as any

describe('versionParaProponerSolo', () => {
  it('protocolo que rige y la IA nunca lo leyó: se pide solo', () => {
    expect(versionParaProponerSolo(panel([version('v1', 'vigente')]), new Set())).toBe('v1')
  })
  it('ya leído por la IA: no se vuelve a pedir', () => {
    expect(versionParaProponerSolo(panel([version('v1', 'vigente', 3)]), new Set())).toBeNull()
  })
  it('ya pedido en esta sesión (p. ej. al aprobar): no se repite', () => {
    expect(versionParaProponerSolo(panel([version('v1', 'vigente')]), new Set(['v1']))).toBeNull()
  })
  it('quien mira no puede preparar protocolos: no se pide', () => {
    expect(versionParaProponerSolo(panel([version('v1', 'vigente')], false), new Set())).toBeNull()
  })
  it('sólo borrador, nada rige: no se pide', () => {
    expect(versionParaProponerSolo(panel([version('v1', 'borrador')]), new Set())).toBeNull()
    expect(versionParaProponerSolo(null, new Set())).toBeNull()
  })
})

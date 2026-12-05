import { describe, it, expect } from 'vitest'
import { esCuentaGalicia, normalizarCuentaGalicia } from '@/lib/cuenta-banco'

describe('normalizarCuentaGalicia', () => {
  it('completa a 14 dígitos una cuenta de Galicia cargada corta', () => {
    expect(normalizarCuentaGalicia('407097512209')).toBe('00407097512209') // 12 → 14
    expect(normalizarCuentaGalicia('4906522208')).toBe('00004906522208')   // 10 → 14
  })
  it('deja igual una cuenta de Galicia que ya tiene 14 dígitos', () => {
    expect(normalizarCuentaGalicia('00407097512209')).toBe('00407097512209')
  })
  it('no toca un CBU (22 dígitos) ni una cuenta de otro banco', () => {
    expect(normalizarCuentaGalicia('0720237988000004763790')).toBe('0720237988000004763790')
    expect(esCuentaGalicia('0720237988000004763790')).toBe(false)
  })
  it('no toca vacío ni basura', () => {
    expect(normalizarCuentaGalicia('')).toBe('')
    expect(normalizarCuentaGalicia('alias.mp')).toBe('alias.mp')
  })
})

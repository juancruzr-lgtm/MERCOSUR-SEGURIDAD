import { describe, expect, it } from 'vitest'
import { leerClave, urlConParametros } from '@/lib/finanzas/navegacion'

const SECCIONES = ['resumen', 'gastos', 'gerente'] as const

describe('Mis finanzas: pantalla en la URL', () => {
  it('lee sólo claves admitidas', () => {
    expect(leerClave('?page=finanzas_privado&fin=gastos', 'fin', SECCIONES)).toBe('gastos')
    expect(leerClave('?page=finanzas_privado', 'fin', SECCIONES)).toBeNull()
    expect(leerClave('?fin=otra', 'fin', SECCIONES)).toBeNull()
    expect(leerClave('?fin=GASTOS', 'fin', SECCIONES)).toBeNull()
    expect(leerClave('?fin=<script>', 'fin', SECCIONES)).toBeNull()
  })

  it('conserva page y cambia o quita fin/sub', () => {
    expect(urlConParametros('/dashboard', '?page=finanzas_privado', { fin: 'gerente', sub: null })).toBe('/dashboard?page=finanzas_privado&fin=gerente')
    expect(urlConParametros('/dashboard', '?page=finanzas_privado&fin=gerente&sub=caja', { fin: 'gastos', sub: null })).toBe('/dashboard?page=finanzas_privado&fin=gastos')
    expect(urlConParametros('/dashboard', '?page=finanzas_privado&fin=gerente', { sub: 'caja' })).toBe('/dashboard?page=finanzas_privado&fin=gerente&sub=caja')
    expect(urlConParametros('/dashboard', '?fin=x', { fin: null })).toBe('/dashboard')
  })
})

import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'

// Administración veía el campo "Cuenta bancaria" en la ficha, lo llenaba y al
// guardar se descartaba sin aviso (sólo Gerencia escribe el CBU): parecía
// cargado y no salía en la planilla de pagos a otros bancos.
const leer = (p: string) => readFileSync(p, 'utf8').replace(/\r/g, '')

describe('CBU: quien no puede cargarlo no lo pierde en silencio', () => {
  it('la ficha sólo deja escribir la cuenta a quien tiene capacidad económica', () => {
    const src = leer('app/dashboard/AppClient.tsx')
    expect(src).toMatch(/\{puedeEconomicoForm\s*\n\s*\? <input style=\{S\.input\} inputMode="numeric" value=\{form\.cuenta_bancaria\}/)
    expect(src).toMatch(/placeholder="La carga Administración" disabled readOnly/)
  })
  it('la API rechaza un CBU de quien no puede cargarlo, con 403', () => {
    const src = leer('app/api/usuarios/route.ts')
    expect(src).toMatch(/if \(campo === 'cuenta_bancaria' && !puedeEconomico\) \{\s*\n\s*if \(String\(body\[campo\] \?\? ''\)\.trim\(\)\) return \{ error: 'Sólo Administración o Gerencia/)
    expect(src).toMatch(/status: \/\^Sólo \(Gerencia\|Administración\)\/\.test/)
    expect(src).not.toMatch(/if \(campo === 'cuenta_bancaria' && !puedeEconomico\) continue/)
  })
})

describe('quién carga el CBU (JC 04/12/2026: lo carga Administración)', () => {
  it('Administración y Gerencia sí; supervisores, dirección operativa y el override admin pleno no', async () => {
    const { puedeCargarCuentaBancaria } = await import('@/lib/capacidades')
    expect(puedeCargarCuentaBancaria({ rol: 'admin', puesto_organizacional: 'administracion' } as any)).toBe(true)
    expect(puedeCargarCuentaBancaria({ rol: 'admin', puesto_organizacional: 'gerencia' } as any)).toBe(true)
    expect(puedeCargarCuentaBancaria({ rol: 'admin', puesto_organizacional: 'direccion_operativa' } as any)).toBe(false)
    expect(puedeCargarCuentaBancaria({ rol: 'supervisor', puesto_organizacional: 'jefe_supervisores' } as any)).toBe(false)
    expect(puedeCargarCuentaBancaria({ rol: 'admin', puesto_organizacional: 'direccion_operativa', acceso_admin_pleno: true } as any)).toBe(false)
    expect(puedeCargarCuentaBancaria(null)).toBe(false)
  })
  it('la ficha, la carga de la lista y la API usan la misma regla', () => {
    expect(leer('app/dashboard/AppClient.tsx')).toMatch(/const puedeEconomicoForm = puedeCargarCuentaBancaria\(user\)/)
    expect(leer('app/dashboard/AppClient.tsx')).toMatch(/const puedeEconomico = puedeCargarCuentaBancaria\(sujeto \?\? null\)/)
    expect(leer('app/api/usuarios/route.ts').match(/const puedeEconomico = puedeCargarCuentaBancaria\(perfil\)/g)).toHaveLength(2)
  })
})

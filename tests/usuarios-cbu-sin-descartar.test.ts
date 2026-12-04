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
    expect(src).toMatch(/placeholder="La carga Gerencia" disabled readOnly/)
  })
  it('la API rechaza un CBU de quien no puede cargarlo, con 403', () => {
    const src = leer('app/api/usuarios/route.ts')
    expect(src).toMatch(/if \(campo === 'cuenta_bancaria' && !puedeEconomico\) \{\s*\n\s*if \(String\(body\[campo\] \?\? ''\)\.trim\(\)\) return \{ error: 'Sólo Gerencia/)
    expect(src).not.toMatch(/if \(campo === 'cuenta_bancaria' && !puedeEconomico\) continue/)
  })
})

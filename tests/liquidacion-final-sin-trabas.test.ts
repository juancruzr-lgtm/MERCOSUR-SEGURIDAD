import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { partirPendientes, ordenarConceptos, mesDeLaFinal, PREFIJO_A_REVISAR } from '@/lib/liquidacion-final-datos'

// JC 10/12/2026: la liquidación final se exporta sin trabas (sólo frena el CUIL),
// los conceptos se ven en orden alfabético y la lista muestra un mes por vez.
const leer = (p: string) => readFileSync(p, 'utf8').replace(/\r/g, '')

describe('pendientes: sólo el CUIL frena; el resto queda «A revisar»', () => {
  it('evaluar indemnizaciones, período Visual, ya liquidado… pasan a advertencia', () => {
    const r = partirPendientes([
      { clave: 'evaluar:indemnizacion_antiguedad', detalle: 'Evaluar: Indemnización por antigüedad' },
      { clave: 'visual_periodo', detalle: 'Indicá el período' },
      { clave: 'cuil', detalle: 'Falta el CUIL' },
      { clave: 'ya_liquidado:001', detalle: 'Ya se envió el 001' },
    ])
    expect(r.bloquean.map(x => x.clave)).toEqual(['cuil'])
    expect(r.aRevisar).toEqual([
      PREFIJO_A_REVISAR + 'Evaluar: Indemnización por antigüedad',
      PREFIJO_A_REVISAR + 'Indicá el período',
      PREFIJO_A_REVISAR + 'Ya se envió el 001',
    ])
  })
  it('se aplica al guardar el cálculo (lo que la base mira para aprobar)', () => {
    const src = leer('lib/liquidacion-final-datos.ts')
    expect(src).toMatch(/const \{ bloquean, aRevisar \} = partirPendientes\(res\.faltantes\)\n\s*res\.faltantes = bloquean\n\s*res\.advertencias\.unshift\(\.\.\.aRevisar\)\n\s*const hash/)
  })
  it('la pantalla los muestra en un recuadro «A revisar» que no frena', () => {
    const src = leer('components/liquidacion/LiquidacionFinalPanel.tsx')
    expect(src).toMatch(/A revisar \(\{aRevisar\.length\}\) — no frena la exportación/)
  })
})

describe('conceptos en orden alfabético', () => {
  it('por nombre, sin contar signos iniciales; a igual nombre, por código', () => {
    const l = ordenarConceptos([
      { codigo: '217', concepto: 'sac sobre vacaciones no goz' },
      { codigo: '001', concepto: 'horas trabajadas' },
      { codigo: '214', concepto: '"Suma No Remunerativa – Acuerdo 2025' },
      { codigo: '006', concepto: 'Feriado' },
      { codigo: '212', concepto: 'GRATIFICACION EXTRAORDINARIA' },
      { codigo: '208', concepto: 'Vac No Goz' },
      { codigo: '203', concepto: 'Viaticos' },
      { codigo: '204', concepto: 'presentismo' },
      { codigo: '120003', concepto: 'sac proporcional' },
    ])
    expect(l.map(x => x.codigo)).toEqual(['006', '212', '001', '204', '120003', '217', '214', '208', '203'])
  })
  it('la tabla del borrador usa ese orden', () => {
    expect(leer('components/liquidacion/LiquidacionFinalPanel.tsx')).toMatch(/\{ordenarConceptos\(lineas\)\.map\(l =>/)
  })
})

describe('sólo las liquidaciones del mes', () => {
  it('el mes es el de la baja; si falta, el del borrador', () => {
    expect(mesDeLaFinal({ mes: '2026-12', baja: { fecha_baja: '2026-11-20' } })).toBe('2026-11')
    expect(mesDeLaFinal({ mes: '2026-12', baja: { fecha_baja: null } })).toBe('2026-12')
  })
  it('la lista y el lote reciben sólo las del mes elegido', () => {
    const src = leer('components/liquidacion/LiquidacionFinalPanel.tsx')
    expect(src).toMatch(/<LoteLiquidacionesFinales finales=\{delMes\}/)
    expect(src).toMatch(/\{delMes\.map\(f => \(/)
  })
})

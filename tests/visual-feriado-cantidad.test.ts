import { describe, it, expect } from 'vitest'
import { filasConsolidadasDePlantilla } from '@/lib/excel-trabajo-liquidacion'

// FERIADO (006): Visual multiplica Cantidad × Importe unitario. La consolidación
// debe mandar el 006 con Cantidad = nº de feriados (columna K) e Importe = UNITARIO
// (= total/cantidad), para que "2 feriados" salga 2 × $día y no 1 × $total. El resto
// de los conceptos no cambia (Cantidad 1 + Importe = total).

function plantilla(filas: Array<{ r: number; emp: string; legajo: string; cuil: string; nombre: string; feriados: number; totalAT: number; valor001?: number }>) {
  const encab = 6
  const celdas: Array<{ ref: string; v: any; f?: string }> = [
    { ref: `AT${encab}`, v: '006' },   // código del feriado (header)
    { ref: `AJ${encab}`, v: '001' },   // otro código cualquiera (header)
  ]
  for (const f of filas) {
    celdas.push({ ref: `BD${f.r}`, v: f.emp })
    celdas.push({ ref: `A${f.r}`, v: f.legajo })
    celdas.push({ ref: `B${f.r}`, v: f.cuil })
    celdas.push({ ref: `D${f.r}`, v: f.nombre })
    celdas.push({ ref: `K${f.r}`, v: f.feriados })
    celdas.push({ ref: `AT${f.r}`, v: f.totalAT })
    if (f.valor001 != null) celdas.push({ ref: `AJ${f.r}`, v: f.valor001 })
  }
  return { celdas, estilos: { encabezado: encab } } as any
}

describe('consolidación del FERIADO (006) para Visual', () => {
  it('2 feriados → Cantidad 2 e Importe unitario (total/2)', () => {
    const pl = plantilla([{ r: 7, emp: 'v1', legajo: 'ALMADA', cuil: '20144945817', nombre: 'ALMADA  E', feriados: 2, totalAT: 81624 }])
    const c = filasConsolidadasDePlantilla(pl).find(x => x.codigo === '006')!
    expect(c.cantidad).toBe(2)
    expect(c.importe).toBe(40812)
  })

  it('1 feriado → Cantidad 1 e Importe = el día (= total)', () => {
    const pl = plantilla([{ r: 7, emp: 'v2', legajo: 'BLANCO', cuil: '20206740672', nombre: 'BLANCO  R', feriados: 1, totalAT: 40812 }])
    const c = filasConsolidadasDePlantilla(pl).find(x => x.codigo === '006')!
    expect(c.cantidad).toBe(1)
    expect(c.importe).toBe(40812)
  })

  it('otros conceptos no cambian: siguen Cantidad 1 e Importe = total', () => {
    const pl = plantilla([{ r: 7, emp: 'v3', legajo: 'X', cuil: '20111111110', nombre: 'X', feriados: 0, totalAT: 0, valor001: 150000 }])
    const c = filasConsolidadasDePlantilla(pl).find(x => x.codigo === '001')!
    expect(c.cantidad).toBe(1)
    expect(c.importe).toBe(150000)
  })
})

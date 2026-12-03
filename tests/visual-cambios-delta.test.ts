import { describe, expect, it } from 'vitest'
import { seleccionarLineasCambio } from '@/lib/visual-generar'
import { compararEnviadoVsActual } from '@/lib/liquidacion-cambios'

// Delta a Visual: el archivo de "sólo los cambios" debe llevar únicamente los
// conceptos AGREGADOS o MODIFICADOS, con su valor ACTUAL (vivo), y dejar afuera
// lo que no cambió y lo QUITADO (que no se puede sacar importando).

const env = (cuil: string, codigo: string, cantidad: number | null, importe: number | null) => ({ cuil, codigo, cantidad, importe })
const vivo = (cuil: string, cod_interno: string, codigo: string, cantidad: number | null, importe: number | null) => ({ cuil, cod_interno, codigo, cantidad, importe })

describe('seleccionarLineasCambio: delta a Visual', () => {
  it('un feriado AGREGADO (006) sale solo, con el valor actual', () => {
    const enviado = [env('20111111110', '001', 200, 150000)]
    const actual = [
      vivo('20111111110', '501', '001', 200, 150000),  // sin cambio
      vivo('20111111110', '501', '006', 1, 8500),       // feriado nuevo
    ]
    const { filas, quitados } = seleccionarLineasCambio(enviado, actual, compararEnviadoVsActual)
    expect(quitados).toHaveLength(0)
    expect(filas).toHaveLength(1)
    expect(filas[0]).toMatchObject({ legajo: '501', cuil: '20111111110', codigo: '006', cantidad: 1, importe: 8500 })
  })

  it('una corrección de horas MODIFICA 001 y sale con el importe nuevo', () => {
    const enviado = [env('20222222220', '001', 200, 150000)]
    const actual = [vivo('20222222220', '777', '001', 210, 157500)]
    const { filas } = seleccionarLineasCambio(enviado, actual, compararEnviadoVsActual)
    expect(filas).toHaveLength(1)
    expect(filas[0]).toMatchObject({ codigo: '001', cantidad: 210, importe: 157500, legajo: '777' })
  })

  it('lo que NO cambió no se incluye', () => {
    const enviado = [env('20333333330', '001', 200, 150000), env('20333333330', '101', 0, 0)]
    const actual = [vivo('20333333330', '888', '001', 200, 150000), vivo('20333333330', '888', '101', 0, 0)]
    const { filas, quitados } = seleccionarLineasCambio(enviado, actual, compararEnviadoVsActual)
    expect(filas).toHaveLength(0)
    expect(quitados).toHaveLength(0)
  })

  it('un concepto QUITADO (133 ya no corresponde) se avisa pero NO se exporta', () => {
    const enviado = [env('20444444440', '001', 200, 150000), env('20444444440', '133', 0, 0)]
    const actual = [vivo('20444444440', '999', '001', 200, 150000)]  // 133 desapareció
    const { filas, quitados } = seleccionarLineasCambio(enviado, actual, compararEnviadoVsActual)
    expect(filas).toHaveLength(0)
    expect(quitados).toEqual([{ cuil: '20444444440', codigo: '133' }])
  })

  it('el pareo no depende del formato del CUIL (con o sin guiones)', () => {
    const enviado = [env('20-55555555-0', '006', 1, 5000)]
    const actual = [vivo('20555555550', '640', '006', 2, 10000)]   // mismo CUIL, otro formato, importe cambió
    const { filas } = seleccionarLineasCambio(enviado, actual, compararEnviadoVsActual)
    expect(filas).toHaveLength(1)
    expect(filas[0]).toMatchObject({ codigo: '006', cantidad: 2, importe: 10000 })
  })

  it('mezcla: agregado + modificado de varias personas, cuenta personas distintas', () => {
    const enviado = [env('20111111110', '001', 100, 50000), env('20222222220', '001', 100, 50000)]
    const actual = [
      vivo('20111111110', 'A', '001', 100, 50000),  // sin cambio
      vivo('20111111110', 'A', '006', 1, 4000),      // agregado
      vivo('20222222220', 'B', '001', 120, 60000),   // modificado
    ]
    const { filas } = seleccionarLineasCambio(enviado, actual, compararEnviadoVsActual)
    expect(filas.map(f => `${f.cuil}:${f.codigo}`).sort()).toEqual(['20111111110:006', '20222222220:001'])
    expect(new Set(filas.map(f => f.cuil)).size).toBe(2)
  })
})

import { describe, it, expect } from 'vitest'
import { construirLineasVisual, clasificarBloqueados, type ConceptoCfg, type PersonaPadron } from '@/lib/visual-export'
import { completarPadronPorCuil, haberesDeSnapshot, type HaberRow } from '@/lib/visual-generar'
import { readFileSync } from 'node:fs'

// REGLA (JC 04/12/2026): cuenta el CUIL; nadie queda afuera de Visual por el
// legajo ni por no estar en el padrón. Noviembre 2026: personas con turnos no se
// mandaron porque no tenían fila en liquidacion_persona, y una compartía legajo.
// CUIL ficticios (no son personas reales).
const catalogo = new Map<string, ConceptoCfg>([['001', { politica: 'valor', entrada: 'IMP' }]])
const correr = (padron: PersonaPadron[], haberes: Map<string, any[]>) => construirLineasVisual({
  padron, catalogo, haberes, dias: new Map(padron.map(p => [p.persona_id, 20])),
  permanentes: new Map(), expedientes: new Map(), lineaCero: [],
})
const h = (importe: number) => [{ codigo: '001', cantidad: null, importe }]

describe('COD_INTERNO repetido entre CUIL distintos', () => {
  // JC 04/12/2026: "si dos cuil tienen el mismo legajo se genera igual".
  it('se genera igual con los dos CUIL y queda una advertencia con los nombres (no frena)', () => {
    const r = correr([
      { persona_id: 'a', cod_interno: '002 Bis', cuil: '20111111112', nombre: 'UNO' },
      { persona_id: 'b', cod_interno: '002 bis ', cuil: '20222222223', nombre: 'DOS' },
      { persona_id: 'c', cod_interno: 'TRES', cuil: '20333333334', nombre: 'TRES' },
    ], new Map([['a', h(10)], ['b', h(20)], ['c', h(30)]]))
    expect(r.bloqueados).toEqual([])
    expect(clasificarBloqueados(r.bloqueados).identidadFaltante).toEqual([])
    expect(Array.from(new Set(r.lineas.map(l => l.cuil))).sort()).toEqual(['20111111112', '20222222223', '20333333334'])
    const rep = r.advertencias.filter(a => a.tipo === 'cod_interno_repetido')
    expect(rep).toHaveLength(1)
    expect(rep[0].detalle).toMatch(/COD_INTERNO "002 BIS" repetido: UNO \(CUIL 20111111112\), DOS \(CUIL 20222222223\)\. Se exportan todos/)
    expect(r.padron.filter(x => x.estado === 'exporta')).toHaveLength(3)
  })
  it('el mismo CUIL con varias líneas no es repetido', () => {
    const r = correr([{ persona_id: 'a', cod_interno: 'X', cuil: '20111111112', nombre: 'UNO' }],
      new Map([['a', [...h(10), { codigo: '001', cantidad: null, importe: 5 }]]]))
    expect(r.advertencias.filter(a => a.tipo === 'cod_interno_repetido')).toEqual([])
  })
})

describe('completarPadronPorCuil: quien tiene horas y no está en el padrón entra igual', () => {
  const fila = (o: Partial<HaberRow>): HaberRow => ({ empleado_id: 'u1', codigo: '001', cantidad: null, importe: 1, ...o })

  it('sin fila en el padrón: entra con CUIL y legajo de la planilla, con aviso', () => {
    const porUsuario = new Map<string, any>()
    const { agregadas, avisos } = completarPadronPorCuil([], porUsuario, [
      fila({ empleado_id: 'u1', cuil: '20-44444444-5', legajo_visual: 'NUEVO', nombre: 'NUEVO' }),
      fila({ empleado_id: 'u1', codigo: '203' }),
    ])
    expect(agregadas).toHaveLength(1)
    expect(agregadas[0]).toMatchObject({ usuario_id: 'u1', cuil: '20444444445', cod_interno: 'NUEVO', estado_liquidable: 'activo' })
    expect(porUsuario.get('u1')).toBe(agregadas[0])
    expect(avisos[0].tipo).toBe('fuera_del_padron')
  })

  it('el CUIL ya está en el padrón sin usuario: se vincula a esa persona (no se duplica)', () => {
    const p = { id: 'p9', usuario_id: null, cuil: '20555555556', nombre: 'CINCO' }
    const porUsuario = new Map<string, any>()
    const { agregadas, avisos } = completarPadronPorCuil([p], porUsuario, [fila({ empleado_id: 'u5', cuil: '20555555556' })])
    expect(agregadas).toEqual([])
    expect(porUsuario.get('u5')).toBe(p)
    expect(avisos[0].tipo).toBe('vinculado_por_cuil')
  })

  it('ya vinculado (activo o excluido a propósito): no se toca', () => {
    const p = { id: 'p1', usuario_id: 'u1', cuil: '20111111112', estado_liquidable: 'excluido' }
    const porUsuario = new Map<string, any>([['u1', p]])
    expect(completarPadronPorCuil([p], porUsuario, [fila({})])).toEqual({ agregadas: [], avisos: [] })
  })

  it('sin legajo: entra igual y la validación de identidad lo frena (no se saltea)', () => {
    const porUsuario = new Map<string, any>()
    const { agregadas } = completarPadronPorCuil([], porUsuario, [fila({ cuil: '20444444445', legajo_visual: null, nombre: 'SIN LEGAJO' })])
    const r = correr([{ persona_id: agregadas[0].id, cod_interno: agregadas[0].cod_interno, cuil: agregadas[0].cuil, nombre: 'SIN LEGAJO' }],
      new Map([[agregadas[0].id, h(1)]]))
    expect(r.bloqueados.map(b => b.tipo)).toEqual(['falta_cod_interno'])
  })

  it('haberesDeSnapshot lleva la identidad de la planilla y las 4 llamadas lo usan', () => {
    expect(haberesDeSnapshot([{ empleado_id: 'u1', legajo_visual: 'L', cuil: '20111111112', nombre: 'N', codigo: '001', cantidad: 1, importe: 2 }]))
      .toEqual([{ empleado_id: 'u1', codigo: '001', cantidad: 1, importe: 2, cuil: '20111111112', legajo_visual: 'L', nombre: 'N' }])
    const src = readFileSync('lib/visual-generar.ts', 'utf8')
    expect(src.match(/const haberRows: HaberRow\[\] = haberesDeSnapshot\(prep\.snapshotFilas\)/g)).toHaveLength(4)
    expect(src).toMatch(/completarPadronPorCuil\(personas, personaPorUsuario, haberRows\)/)
  })
})

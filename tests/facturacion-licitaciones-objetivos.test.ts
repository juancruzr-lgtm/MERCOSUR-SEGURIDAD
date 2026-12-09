import { describe, expect, it } from 'vitest'
import { objetivosLigables } from '@/lib/facturacion/licitaciones-objetivos'

const objs = [
  { id: 'a', nombre: 'PLANETARIO (CULTURA)', cliente: 'MUNI', estado: 'activo' },
  { id: 'b', nombre: 'ADUANA (CULTURA)', cliente: 'MUNI', estado: 'inactivo' },
  { id: 'c', nombre: 'VIEJO', cliente: 'MUNI', estado: 'inactivo' },
]

describe('objetivos para ligar a una licitación', () => {
  it('muestra los inactivos que tienen horas para facturar', () => {
    const r = objetivosLigables(objs, { elegidos: [], conHoras: new Set(['b']) }).map(o => o.id)
    expect(r).toEqual(['a', 'b'])
  })
  it('no muestra inactivos sin horas, salvo que ya estén ligados', () => {
    expect(objetivosLigables(objs, { elegidos: [], conHoras: new Set() }).map(o => o.id)).toEqual(['a'])
    expect(objetivosLigables(objs, { elegidos: ['c'], conHoras: new Set() }).map(o => o.id)).toEqual(['a', 'c'])
  })
  it('el filtro también alcanza a los inactivos con horas', () => {
    expect(objetivosLigables(objs, { elegidos: [], conHoras: new Set(['b']), filtro: 'aduana' }).map(o => o.id)).toEqual(['b'])
  })
})

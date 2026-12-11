import { describe, it, expect } from 'vitest'
import { deflateRawSync, crc32 } from 'node:zlib'
import { leerZip } from '@/lib/finanzas/zip'

// Arma un .zip mínimo en memoria (datos ficticios) para probar el lector.
function armarZip(archivos: [string, string, boolean][]) {
  const locales: Buffer[] = [], centrales: Buffer[] = []
  let off = 0
  for (const [nombre, texto, comprimir] of archivos) {
    const plano = Buffer.from(texto, 'latin1'), datos = comprimir ? deflateRawSync(plano) : plano, n = Buffer.from(nombre)
    const crc = typeof crc32 === 'function' ? crc32(plano) : 0
    const l = Buffer.alloc(30); l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(20, 4); l.writeUInt16LE(comprimir ? 8 : 0, 8); l.writeUInt32LE(crc, 14)
    l.writeUInt32LE(datos.length, 18); l.writeUInt32LE(plano.length, 22); l.writeUInt16LE(n.length, 26)
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 6); c.writeUInt16LE(comprimir ? 8 : 0, 10); c.writeUInt32LE(crc, 16)
    c.writeUInt32LE(datos.length, 20); c.writeUInt32LE(plano.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(off, 42)
    locales.push(l, n, datos); centrales.push(c, n); off += 30 + n.length + datos.length
  }
  const dir = Buffer.concat(centrales), e = Buffer.alloc(22)
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(archivos.length, 8); e.writeUInt16LE(archivos.length, 10); e.writeUInt32LE(dir.length, 12); e.writeUInt32LE(off, 16)
  return new Uint8Array(Buffer.concat([...locales, dir, e]))
}

describe('leerZip', () => {
  it('lee entradas comprimidas y sin comprimir, con carpetas', () => {
    const z = leerZip(armarZip([['libro/libro_iva.xml', '<periodo>202607</periodo>', true], ['comprobantes_ventas.csv', 'Fecha;Total\n2026-07-01;1,00', false]]))
    expect(new TextDecoder().decode(z.get('libro_iva.xml'))).toBe('<periodo>202607</periodo>')
    expect(new TextDecoder('latin1').decode(z.get('comprobantes_ventas.csv'))).toContain('1,00')
  })
  it('rechaza lo que no es zip', () => {
    expect(() => leerZip(new Uint8Array(Buffer.from('no soy un zip')))).toThrow(/no es un archivo .zip/i)
  })
})

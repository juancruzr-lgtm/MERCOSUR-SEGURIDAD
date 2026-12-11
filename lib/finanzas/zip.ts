// Lector mínimo de archivos .zip (sólo servidor): lee el directorio central y descomprime con
// zlib (métodos 0 «stored» y 8 «deflate»). Alcanza para los zip que entrega ARCA (Libro IVA
// Digital) sin agregar dependencias. No admite zip cifrados, multivolumen ni ZIP64.
import { inflateRawSync } from 'node:zlib'

const MAX_DESCOMPRIMIDO = 50 * 1024 * 1024

export function leerZip(buf: Uint8Array): Map<string, Uint8Array> {
  const b = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength)
  // Fin del directorio central: firma 0x06054b50, buscada desde el final (hay hasta 64 KB de comentario).
  let eocd = -1
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 65535); i--) if (b.readUInt32LE(i) === 0x06054b50) { eocd = i; break }
  if (eocd < 0) throw new Error('No es un archivo .zip válido')
  const total = b.readUInt16LE(eocd + 10)
  let p = b.readUInt32LE(eocd + 16)
  const salida = new Map<string, Uint8Array>()
  let acumulado = 0
  for (let k = 0; k < total; k++) {
    if (b.readUInt32LE(p) !== 0x02014b50) throw new Error('Directorio del .zip dañado')
    const flags = b.readUInt16LE(p + 8), metodo = b.readUInt16LE(p + 10)
    const comprimido = b.readUInt32LE(p + 20), tamano = b.readUInt32LE(p + 24)
    const nLen = b.readUInt16LE(p + 28), xLen = b.readUInt16LE(p + 30), cLen = b.readUInt16LE(p + 32)
    const local = b.readUInt32LE(p + 42)
    const nombre = b.subarray(p + 46, p + 46 + nLen).toString(flags & 0x800 ? 'utf8' : 'latin1')
    p += 46 + nLen + xLen + cLen
    if (nombre.endsWith('/')) continue
    if (flags & 0x1) throw new Error('El .zip está cifrado')
    if (comprimido === 0xffffffff || tamano === 0xffffffff) throw new Error('Formato ZIP64 no admitido')
    acumulado += tamano
    if (acumulado > MAX_DESCOMPRIMIDO) throw new Error('El contenido del .zip es demasiado grande')
    if (b.readUInt32LE(local) !== 0x04034b50) throw new Error('Entrada del .zip dañada')
    const ini = local + 30 + b.readUInt16LE(local + 26) + b.readUInt16LE(local + 28)
    const datos = b.subarray(ini, ini + comprimido)
    let plano: Buffer
    if (metodo === 0) plano = Buffer.from(datos)
    else if (metodo === 8) plano = inflateRawSync(datos, { maxOutputLength: MAX_DESCOMPRIMIDO })
    else throw new Error(`Método de compresión ${metodo} no admitido`)
    if (plano.length !== tamano) throw new Error('Entrada del .zip incompleta')
    salida.set(nombre.split('/').pop() ?? nombre, new Uint8Array(plano))
  }
  return salida
}

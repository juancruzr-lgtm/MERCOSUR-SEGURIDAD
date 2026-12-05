/**
 * Finanzas — cifrado de los textos sensibles (sólo servidor).
 *
 * AES-256-GCM con una clave que NO está en la base: variable de entorno del servidor
 * `FIN_CLAVES` = JSON {"v1":"<32 bytes en base64>", …} y `FIN_CLAVE_ACTIVA` = "v1".
 * Formato guardado: `<versión>:<iv b64>:<tag b64>:<texto cifrado b64>`. Rotar = agregar v2,
 * activarla y re-cifrar; las versiones viejas siguen descifrando mientras estén en FIN_CLAVES.
 *
 * Para buscar por igualdad sin descifrar (p. ej. un CUIT) se guarda un HMAC-SHA256 con una
 * subclave derivada (HKDF) de la versión FIN_CLAVE_HMAC (v1 por defecto, fija al rotar): no revela el valor y no sirve para descifrar.
 *
 * Qué protege y qué no: docs/finanzas/PRIVACIDAD.md («Límites»).
 */
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto'

type Claves = { activa: string; claves: Record<string, Buffer>; hmac: string }

export class SinClave extends Error {
  // El detalle dice QUÉ variable falla (nunca su valor), para poder corregirla en el hosting.
  constructor(detalle?: string) { super('Falta configurar la clave de cifrado de Finanzas en el servidor' + (detalle ? ` (${detalle})` : '')) }
}

export function clavesDesde(env: Record<string, string | undefined> = process.env): Claves {
  const raw = env.FIN_CLAVES
  const activa = (env.FIN_CLAVE_ACTIVA ?? 'v1').trim()
  // El HMAC usa una versión FIJA (no la activa): rotar la clave de cifrado no obliga a
  // recalcular las huellas. Sólo cambia si se retira esa versión (FIN_CLAVE_HMAC).
  const hmac = (env.FIN_CLAVE_HMAC ?? 'v1').trim()
  if (!raw) throw new SinClave('no llega FIN_CLAVES')
  let obj: Record<string, string>
  try { obj = JSON.parse(raw.trim()) } catch { throw new SinClave('FIN_CLAVES no tiene el formato {"v1":"…"}') }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new SinClave('FIN_CLAVES no tiene el formato {"v1":"…"}')
  const claves: Record<string, Buffer> = {}
  for (const [v, b64] of Object.entries(obj)) {
    const k = Buffer.from(b64, 'base64')
    if (k.length !== 32 || !/^v\d+$/.test(v)) throw new Error('Clave de Finanzas inválida (se esperan 32 bytes en base64 por versión v1, v2…)')
    claves[v] = k
  }
  if (!claves[activa]) throw new SinClave(`FIN_CLAVE_ACTIVA=${/^v\d+$/.test(activa) ? activa : '?'} no está en FIN_CLAVES`)
  if (!claves[hmac]) throw new SinClave('la versión del HMAC no está en FIN_CLAVES')
  return { activa, claves, hmac }
}

export function cifrar(texto: string, c: Claves = clavesDesde()): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', c.claves[c.activa], iv)
  const ct = Buffer.concat([cipher.update(texto, 'utf8'), cipher.final()])
  return `${c.activa}:${iv.toString('base64')}:${cipher.getAuthTag().toString('base64')}:${ct.toString('base64')}`
}

export function descifrar(guardado: string, c: Claves = clavesDesde()): string {
  const [v, iv, tag, ct] = guardado.split(':')
  const k = c.claves[v]
  if (!k || !iv || !tag || ct == null) throw new Error('Texto cifrado ilegible o de una clave que ya no está')
  const d = createDecipheriv('aes-256-gcm', k, Buffer.from(iv, 'base64'))
  d.setAuthTag(Buffer.from(tag, 'base64'))
  return Buffer.concat([d.update(Buffer.from(ct, 'base64')), d.final()]).toString('utf8')
}

/** Cifra bytes (archivo original) con el mismo esquema; devuelve iv|tag|ct en un solo Buffer con la versión al frente. */
export function cifrarBytes(bytes: Uint8Array, c: Claves = clavesDesde()): Buffer {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', c.claves[c.activa], iv)
  const ct = Buffer.concat([cipher.update(bytes), cipher.final()])
  const v = Buffer.from(c.activa.padEnd(8, ' '))
  return Buffer.concat([v, iv, cipher.getAuthTag(), ct])
}

export function descifrarBytes(b: Buffer, c: Claves = clavesDesde()): Buffer {
  const v = b.subarray(0, 8).toString().trim()
  const k = c.claves[v]
  if (!k) throw new Error('Archivo cifrado con una clave que ya no está')
  const d = createDecipheriv('aes-256-gcm', k, b.subarray(8, 20))
  d.setAuthTag(b.subarray(20, 36))
  return Buffer.concat([d.update(b.subarray(36)), d.final()])
}

/** HMAC para igualdades (CUIT, número de cuenta). Normaliza a dígitos/mayúsculas antes. */
export function huella(valor: string, c: Claves = clavesDesde()): string {
  const sub = Buffer.from(hkdfSync('sha256', c.claves[c.hmac], Buffer.alloc(0), 'finanzas-hmac', 32))
  return createHmac('sha256', sub).update(valor.replace(/[\s.-]/g, '').toUpperCase()).digest('hex')
}

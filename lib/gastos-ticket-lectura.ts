// Lectura de tickets de gastos con IA: prompt, schema y validación de la
// respuesta. Puro (sin red): lo usa la ruta /api/gastos/ticket y las pruebas.
//
// La lectura es una AYUDA para completar el formulario: el supervisor siempre
// revisa y confirma. Si la IA falla, se carga a mano.

export type CategoriaGasto = 'combustible' | 'peaje' | 'estacionamiento' | 'lavado' | 'reparacion' | 'otro'

export const CATEGORIAS_GASTO: readonly CategoriaGasto[] = ['combustible', 'peaje', 'estacionamiento', 'lavado', 'reparacion', 'otro']

export const ETIQUETA_CATEGORIA_GASTO: Record<string, string> = {
  combustible: 'Combustible', peaje: 'Peaje', estacionamiento: 'Estacionamiento', lavado: 'Lavado',
  reparacion: 'Reparación', otro: 'Otro', sin_clasificar: 'Sin clasificar',
}

export type LecturaTicket = {
  es_ticket: boolean
  fecha: string | null
  monto: number | null
  categoria: CategoriaGasto | null
  litros: number | null
  comercio: string | null
}

export const PROMPT_TICKET = `Es la foto de un ticket o factura de un gasto de un supervisor de seguridad en Argentina
(combustible, peaje, estacionamiento, lavado, reparación del vehículo u otro).
Leé SOLO lo que se ve impreso. No inventes datos: si algo no se lee con claridad, devolvé null.
- es_ticket: true si la imagen es un comprobante de compra legible.
- fecha: la fecha de la compra en formato YYYY-MM-DD (los tickets argentinos usan día/mes/año).
- monto: el TOTAL pagado en pesos, como número (sin separador de miles; punto decimal). No el subtotal ni el IVA.
- categoria: combustible, peaje, estacionamiento, lavado, reparacion u otro.
- litros: sólo si es combustible y el ticket los dice; si no, null.
- comercio: nombre de la estación o comercio, corto.`

export const SCHEMA_TICKET: Record<string, unknown> = {
  type: 'object',
  properties: {
    es_ticket: { type: 'boolean' },
    fecha: { type: 'string', nullable: true },
    monto: { type: 'number', nullable: true },
    categoria: { type: 'string', enum: [...CATEGORIAS_GASTO], nullable: true },
    litros: { type: 'number', nullable: true },
    comercio: { type: 'string', nullable: true },
  },
  required: ['es_ticket', 'fecha', 'monto', 'categoria', 'litros', 'comercio'],
}

/** Valida y limpia lo que devolvió la IA. Nunca confía en el formato. */
export function interpretarTicket(json: unknown, hoy: string): LecturaTicket | null {
  if (!json || typeof json !== 'object') return null
  const j = json as Record<string, unknown>
  const num = (v: unknown, max: number) => (typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= max ? Math.round(v * 100) / 100 : null)
  const fecha = typeof j.fecha === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(j.fecha) && !Number.isNaN(Date.parse(j.fecha)) && j.fecha <= hoy
    ? j.fecha : null
  const categoria = typeof j.categoria === 'string' && (CATEGORIAS_GASTO as readonly string[]).includes(j.categoria)
    ? j.categoria as CategoriaGasto : null
  const comercio = typeof j.comercio === 'string' && j.comercio.trim() ? j.comercio.trim().slice(0, 120) : null
  return {
    es_ticket: j.es_ticket === true,
    fecha,
    monto: num(j.monto, 2_000_000),
    categoria,
    litros: categoria === 'combustible' ? num(j.litros, 500) : null,
    comercio,
  }
}

/** Fecha mínima que acepta la base (35 días atrás). */
export function fechaMinimaGasto(hoy: string): string {
  const d = new Date(`${hoy}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() - 35)
  return d.toISOString().slice(0, 10)
}

/** Validación del formulario antes de enviar (la base vuelve a validar). */
export function errorFormularioGasto(f: { fecha: string, monto: string, categoria: string, litros: string }, hoy: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.fecha)) return 'Indicá la fecha del gasto'
  if (f.fecha > hoy) return 'La fecha no puede ser futura'
  if (f.fecha < fechaMinimaGasto(hoy)) return 'Sólo gastos de los últimos 35 días'
  const monto = parsearMonto(f.monto)
  if (monto == null || monto <= 0 || monto > 2_000_000) return 'Indicá el monto total'
  if (!(CATEGORIAS_GASTO as readonly string[]).includes(f.categoria)) return 'Elegí el tipo de gasto'
  if (f.litros.trim()) {
    const l = parsearMonto(f.litros)
    if (l == null || l <= 0 || l > 500) return 'Litros inválidos'
  }
  return null
}

/** Acepta "12.345,67", "12345,67", "12345.67" o "12345". */
export function parsearMonto(texto: string): number | null {
  const t = texto.trim().replace(/\$|\s/g, '')
  if (!t) return null
  let normal = t
  if (t.includes(',')) normal = t.replace(/\./g, '').replace(',', '.')
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) normal = t.replace(/\./g, '')
  const n = Number(normal)
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null
}

// Mis finanzas — estructura económica de la empresa (decisión del titular, 09/12/2026).
// Un único clasificador para movimientos bancarios y consumos de tarjeta: cada importe tiene UN grupo
// económico y un subgrupo. Las agrupaciones son vistas: no cambian la categoría ni el tratamiento
// guardados, y nunca suman un importe dos veces.
//
//   A directo · B indirecto operativo · C administrativo · D fiscal y financiero · E extraordinario
//   F familiar y socios (fuera del costo) · G inversiones y patrimonio (fuera del costo)
//   «no_costo»: pagos a cuenta, IVA, deuda de períodos anteriores, VEP (las cargas salen del F.931 o
//   de la provisión), traspasos. «sin_asignar»: costo de la empresa todavía sin grupo (se muestra
//   aparte y cuenta en el total: no se esconde ni se inventa una clasificación).

export type GrupoEconomico = 'directo' | 'indirecto' | 'administrativo' | 'fiscal' | 'extraordinario' | 'sin_asignar' | 'familiar' | 'inversion' | 'no_costo'
export const GRUPOS: { k: GrupoEconomico; letra: string; t: string; costo: boolean; comportamiento: 'variable' | 'semivariable' | 'fijo' | 'extraordinario' | 'mixto' | null }[] = [
  { k: 'directo', letra: 'A', t: 'Costo operativo directo', costo: true, comportamiento: 'variable' },
  { k: 'indirecto', letra: 'B', t: 'Costo operativo indirecto', costo: true, comportamiento: 'semivariable' },
  { k: 'administrativo', letra: 'C', t: 'Costo administrativo', costo: true, comportamiento: 'fijo' },
  { k: 'fiscal', letra: 'D', t: 'Costo fiscal y financiero', costo: true, comportamiento: 'variable' },
  { k: 'extraordinario', letra: 'E', t: 'Gastos extraordinarios', costo: true, comportamiento: 'extraordinario' },
  { k: 'sin_asignar', letra: '·', t: 'Costo sin grupo asignado (pendiente)', costo: true, comportamiento: 'mixto' },
  { k: 'familiar', letra: 'F', t: 'Gastos familiares y de socios', costo: false, comportamiento: null },
  { k: 'inversion', letra: 'G', t: 'Inversiones y patrimonio', costo: false, comportamiento: null },
  { k: 'no_costo', letra: '–', t: 'No es costo del período', costo: false, comportamiento: null },
]
export const nombreGrupo = (g: GrupoEconomico) => GRUPOS.find((x) => x.k === g)?.t ?? g

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/** Categorías que el titular puede usar al reclasificar para fijar el grupo (reutiliza la reclasificación). */
const POR_CATEGORIA: Record<string, [GrupoEconomico, string]> = {
  COMBUSTIBLE: ['indirecto', 'Combustible operativo'],
  VEHICULOS: ['indirecto', 'Vehículos operativos'], 'VEHÍCULOS': ['indirecto', 'Vehículos operativos'],
  MANTENIMIENTO: ['indirecto', 'Mantenimiento'],
  UNIFORMES: ['indirecto', 'Uniformes'],
  EQUIPAMIENTO: ['indirecto', 'Equipamiento'],
  'TECNOLOGIA OPERATIVA': ['indirecto', 'Tecnología operativa'], 'TECNOLOGÍA OPERATIVA': ['indirecto', 'Tecnología operativa'],
  'COMUNICACIONES OPERATIVAS': ['indirecto', 'Comunicaciones operativas'],
  'GASTOS DE SUPERVISION': ['indirecto', 'Gastos de supervisión'], 'GASTOS DE SUPERVISIÓN': ['indirecto', 'Gastos de supervisión'],
  OFICINA: ['administrativo', 'Gastos de oficina'],
  'TECNOLOGIA ADMINISTRATIVA': ['administrativo', 'Tecnología administrativa'], 'TECNOLOGÍA ADMINISTRATIVA': ['administrativo', 'Tecnología administrativa'],
  HONORARIOS: ['administrativo', 'Honorarios profesionales'],
  INTERESES: ['fiscal', 'Intereses'],
  'COSTO FISCAL': ['fiscal', 'Otros costos fiscales'],
  'GASTOS BANCARIOS': ['fiscal', 'Comisiones e impuestos bancarios'],
  DREI: ['fiscal', 'DReI'],
  EXTRAORDINARIOS: ['extraordinario', 'Compras y gastos extraordinarios'],
  SUELDOS: ['directo', 'Sueldos (acreditación bancaria)'],
  EVENTUALES: ['directo', 'Eventuales'],
  'GASTOS PERSONALES DE LA FAMILIA': ['familiar', 'Gastos de la familia'],
  FINANCIERO: ['inversion', 'Fondos e inversiones'],
  'APORTES / CUENTAS PROPIAS': ['inversion', 'Traspasos entre cuentas propias'],
  COBROS: ['no_costo', 'Cobros'],
  REVERSOS: ['no_costo', 'Reversos y devoluciones'],
}

/**
 * Grupo y subgrupo de un egreso. `tratamiento` manda para lo que no es costo (personal, socio,
 * inversión, traspaso, deuda vieja); después la categoría elegida por el titular; después el texto.
 */
export function grupoDe(x: { categoria: string | null; detalle?: string | null; comercio?: string | null; tratamiento?: string | null }): { grupo: GrupoEconomico; sub: string } {
  const cat = (x.categoria ?? '').toUpperCase().trim()
  const trat = x.tratamiento ?? ''
  const t = norm(`${cat} ${x.detalle ?? ''} ${x.comercio ?? ''}`)
  if (trat === 'personal') return { grupo: 'familiar', sub: 'Gastos personales y de la familia' }
  if (trat === 'socio') return { grupo: 'familiar', sub: 'Retiros y transferencias a socios' }
  if (trat === 'inversion') return { grupo: 'inversion', sub: 'Fondos e inversiones' }
  if (trat === 'traspaso_propio') return { grupo: 'inversion', sub: 'Traspasos entre cuentas propias' }
  if (trat === 'reverso') return { grupo: 'no_costo', sub: 'Reversos y devoluciones' }
  if (trat === 'deuda_vieja') return { grupo: 'no_costo', sub: 'Cancelación de deuda de períodos anteriores' }
  if (trat === 'bandeja' || !cat) return { grupo: 'sin_asignar', sub: 'Sin clasificar' }
  if (cat === 'IMPUESTOS Y CARGAS' || cat === 'IMPUESTOS A CUENTA' || /percepci|retencion|\bvep\b|plan de pagos/.test(t)) {
    if (/sindicato/.test(t)) return { grupo: 'directo', sub: 'Sindicato (aportes)' }
    return { grupo: 'no_costo', sub: 'VEP, IVA, pagos a cuenta y planes (las cargas salen del F.931 o la provisión)' }
  }
  if (cat === 'HONORARIOS' && /balance anual/.test(t)) return { grupo: 'administrativo', sub: 'Balance anual' }
  if (cat === 'GASTOS BANCARIOS') return /impuesto/.test(t) ? { grupo: 'fiscal', sub: 'Impuesto a los débitos y créditos' } : { grupo: 'fiscal', sub: 'Comisiones e intereses bancarios' }
  const fijo = POR_CATEGORIA[cat]
  if (fijo) return { grupo: fijo[0], sub: fijo[1] }
  // Por texto (categorías genéricas: proveedores, servicios, seguros, tarjeta, otros gastos).
  if (/combustible|nafta|gasoil|\bypf\b|shell|axion|puma energy|estacion de servicio/.test(t)) return { grupo: 'indirecto', sub: 'Combustible operativo' }
  if (/peaje|estacionamiento|autopista/.test(t)) return { grupo: 'indirecto', sub: 'Peajes y estacionamiento' }
  if (/taller|neumatic|gomeria|repuesto|lubric|mecanic|lavadero|patente|automotor/.test(t)) return { grupo: 'indirecto', sub: 'Vehículos y mantenimiento' }
  if (/uniforme|indumentaria|ropa de trabajo|calzado de seguridad/.test(t)) return { grupo: 'indirecto', sub: 'Uniformes' }
  if (/starlink|\bhandy|\bgps\b/.test(t)) return { grupo: 'indirecto', sub: 'Comunicaciones y equipos operativos' }
  if (/telefon|\bclaro\b|movistar|celular/.test(t)) return { grupo: 'indirecto', sub: 'Telefonía y comunicaciones' }
  if (cat === 'SEGUROS' || /seguro|asegurador|sancor|san cristobal|federacion patronal/.test(t)) return { grupo: 'indirecto', sub: 'Seguros' }
  if (/openai|anthropic|claude|supabase|vercel|github|adobe|microsoft|google|hosting|dominio|nic ar|software|zoom|canva|notion/.test(t)) return { grupo: 'administrativo', sub: 'Tecnología y software' }
  if (/\bluz\b|\baguas?\b|\bgas\b|\bepe\b|ecogas|alquiler|expensa|libreria|papeleria|limpieza/.test(t)) return { grupo: 'administrativo', sub: 'Oficina y servicios' }
  if (/publicidad|marketing/.test(t)) return { grupo: 'administrativo', sub: 'Publicidad' }
  if (cat === 'SERVICIOS') return { grupo: 'administrativo', sub: 'Otros servicios' }
  if (/cheques? y echeqs? emitidos/.test(t)) return { grupo: 'sin_asignar', sub: 'Cheques y eCheqs sin beneficiario identificado' }
  if (cat === 'TARJETA DE CRÉDITO' || cat === 'TARJETA DE CREDITO') return { grupo: 'sin_asignar', sub: 'Tarjeta sin resumen (pendiente de descomposición)' }
  if (cat === 'EFECTIVO') return { grupo: 'sin_asignar', sub: 'Extracciones de efectivo (destino sin identificar)' }
  if (cat === 'PROVEEDORES') return { grupo: 'sin_asignar', sub: 'Proveedores sin grupo asignado' }
  return { grupo: 'sin_asignar', sub: x.categoria ? `${x.categoria} (sin grupo asignado)` : 'Sin clasificar' }
}

/**
 * Compra o gasto extraordinario (sólo identificación; NO se normaliza): pago grande a un beneficiario
 * sin pagos en los 180 días anteriores. Se reconoce en el resultado del período y se excluye del
 * costo habitual de funcionamiento.
 */
export function esExtraordinario(importe_c: number, pagosPrevios180: number, grupo: GrupoEconomico): boolean {
  return importe_c >= 300_000_000 && pagosPrevios180 === 0 && (grupo === 'sin_asignar' || grupo === 'indirecto' || grupo === 'administrativo')
}

/** Línea de estructura del mes por grupo (ya sin nombres de beneficiarios). */
export interface LineaGrupo { id?: string; mes: string; origen: 'banco' | 'tarjeta'; grupo: GrupoEconomico; sub: string; importe_c: number }

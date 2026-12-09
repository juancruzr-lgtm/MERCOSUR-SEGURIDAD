/**
 * Objetivos que se ofrecen para ligar a una licitación: los ya ligados, los activos y también los inactivos que
 * todavía tienen horas para facturar (una prefactura sin emitir ni descartar), p. ej. un evento que ya terminó.
 */
export function objetivosLigables<T extends { id: string; nombre?: string | null; cliente?: string | null; estado?: string | null }>(
  objetivos: T[], o: { elegidos: string[]; conHoras: Set<string>; filtro?: string },
): T[] {
  const f = (o.filtro ?? '').trim().toLowerCase()
  return objetivos.filter(x => o.elegidos.includes(x.id) ||
    ((x.estado === 'activo' || o.conHoras.has(x.id)) && (!f || `${x.nombre ?? ''} ${x.cliente ?? ''}`.toLowerCase().includes(f))))
}

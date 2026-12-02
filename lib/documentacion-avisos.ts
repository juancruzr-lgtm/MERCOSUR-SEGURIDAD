/** Texto del push de documentos «para confirmar»: qué documento(s) tiene pendiente. Sin datos sensibles. */
export function cuerpoParaConfirmar(tipos: string[]): string {
  const lista = tipos.length === 1 ? tipos[0] : `${tipos.slice(0, -1).join(', ')} y ${tipos[tipos.length - 1]}`
  return `Administración cargó en tu legajo: ${lista}. Entrá a Mi Legajo → Documentación, abrilo y confirmá que es correcto o avisá si hay un error.`
}

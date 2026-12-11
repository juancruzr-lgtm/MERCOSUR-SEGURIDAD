'use client'
// Mis finanzas — panel lateral de detalle. Cualquier importe o parte de un gráfico puede abrirlo para bajar
// Total → grupo o rubro → concepto → movimiento original sin salir de la pantalla: el período, el mes, el
// cliente y los filtros de abajo quedan como estaban. Cada nivel se apila («‹ Volver» sube uno) y Escape
// o «Cerrar» vuelven a la pantalla.
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'

type Nivel = { titulo: string; contenido: ReactNode }
type Ctx = {
  /** Abre el panel con un nivel nuevo (reemplaza lo abierto). */
  abrir: (titulo: string, contenido: ReactNode) => void
  /** Baja un nivel dentro del panel abierto (o lo abre si está cerrado). */
  bajar: (titulo: string, contenido: ReactNode) => void
  cerrar: () => void
}
const PanelCtx = createContext<Ctx | null>(null)
export const usePanel = () => useContext(PanelCtx)

export function ProveedorPanel({ clave, children }: { clave: string; children: ReactNode }) {
  const [pila, setPila] = useState<Nivel[]>([])
  const abrir = useCallback((titulo: string, contenido: ReactNode) => setPila([{ titulo, contenido }]), [])
  const bajar = useCallback((titulo: string, contenido: ReactNode) => setPila((p) => [...p, { titulo, contenido }]), [])
  const cerrar = useCallback(() => setPila([]), [])
  // Al cambiar de sección (por un enlace del panel o del menú) el panel se cierra.
  useEffect(() => { setPila([]) }, [clave])
  const caja = useRef<HTMLDivElement>(null)
  const abierto = pila.length > 0
  useEffect(() => {
    if (!abierto) return
    const tecla = (e: KeyboardEvent) => { if (e.key === 'Escape') setPila([]) }
    window.addEventListener('keydown', tecla)
    caja.current?.focus()
    return () => window.removeEventListener('keydown', tecla)
  }, [abierto])
  const actual = pila[pila.length - 1]
  return (
    <PanelCtx.Provider value={{ abrir, bajar, cerrar }}>
      {children}
      {abierto && (
        <>
          <div aria-hidden onClick={cerrar} style={{ position: 'fixed', inset: 0, background: 'rgba(2,6,23,.55)', zIndex: 60 }} />
          <div ref={caja} role="dialog" aria-modal="true" aria-label={actual.titulo} tabIndex={-1} className="fin-panel"
            style={{ position: 'fixed', top: 0, right: 0, bottom: 0, width: 'min(760px, 100vw)', background: '#0b1220', borderLeft: '1px solid #334155', zIndex: 61,
              display: 'grid', gridTemplateRows: 'auto 1fr', boxShadow: '-8px 0 24px rgba(0,0,0,.45)', outline: 'none' }}>
            <div style={{ padding: '10px 12px', borderBottom: '1px solid #334155', display: 'grid', gap: 6 }}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                {pila.length > 1 && <button className="btn" onClick={() => setPila((p) => p.slice(0, -1))}>‹ Volver</button>}
                <b style={{ fontSize: 16, flex: 1, minWidth: 0 }}>{actual.titulo}</b>
                <button className="btn" onClick={cerrar} aria-label="Cerrar el detalle">✕ Cerrar</button>
              </div>
              {pila.length > 1 && (
                <nav aria-label="Camino del detalle" style={{ display: 'flex', gap: 4, flexWrap: 'wrap', fontSize: 13, opacity: 0.85 }}>
                  {pila.map((n, i) => (
                    <span key={i}>{i > 0 && ' › '}
                      {i < pila.length - 1
                        ? <button className="btn" style={{ fontSize: 12, padding: '1px 6px' }} onClick={() => setPila((p) => p.slice(0, i + 1))}>{n.titulo}</button>
                        : <span aria-current="page">{n.titulo}</span>}
                    </span>
                  ))}
                </nav>
              )}
            </div>
            <div style={{ overflow: 'auto', padding: 12, display: 'grid', gap: 10, alignContent: 'start' }}>{actual.contenido}</div>
          </div>
        </>
      )}
    </PanelCtx.Provider>
  )
}

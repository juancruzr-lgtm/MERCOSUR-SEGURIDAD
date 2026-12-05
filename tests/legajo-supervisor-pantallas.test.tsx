import { readFileSync } from 'fs'
import { join } from 'path'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { BarraPosicionTurno, GraficoPorHora, MatrizDiaHora } from '@/components/supervisiones/GraficosHorarioSupervision'
import type { FranjaHoraria } from '@/lib/legajo-supervisor'
import { ITEMS_MENU_ADMIN } from '@/lib/menu-admin-nav'

const filas = (p: Partial<FranjaHoraria>[] = []): FranjaHoraria[] =>
  Array.from({ length: 24 }, (_, hora) => ({ hora, enTurno: 0, cubrioOtro: 0, sinProgramacion: 0, fueraTurno: 0, minutosServicio: 0, ...(p[hora] ?? {}) }))

describe('gráfico por hora', () => {
  it('24 columnas con la hora y el detalle en el título (en turno / fuera / servicio)', () => {
    const f = filas()
    f[8] = { hora: 8, enTurno: 3, cubrioOtro: 2, sinProgramacion: 0, fueraTurno: 1, minutosServicio: 600 }
    const html = renderToStaticMarkup(<GraficoPorHora filas={f} />)
    expect(html.match(/>\d\d<\/div>/g)).toHaveLength(24)
    expect(html).toContain('08 h · 6 supervisiones (3 en su turno, 2 cubrió guardia de otro, 0 sin programación, 1 fuera de turno) · 10 h de servicio')
    // colores neutros: ni ámbar ni rojo (ninguna categoría es una falta)
    expect(html).not.toMatch(/#f59e0b|#ef4444|#f97316/i)
    for (const t of ['En su turno', 'Cubrió guardia de otro', 'Sin programación', 'Fuera de turno']) expect(html).toContain(t)
    expect(html).toContain('Horas de servicio programado')
  })
  it('sin supervisiones lo dice, no dibuja ceros como si fueran datos', () => {
    expect(renderToStaticMarkup(<GraficoPorHora filas={filas()} />)).toContain('Sin supervisiones en el período.')
  })
})

describe('matriz y posición en turno', () => {
  it('matriz con los 7 días, lunes primero', () => {
    const m = Array.from({ length: 7 }, () => Array<number>(24).fill(0))
    m[6][20] = 2
    const html = renderToStaticMarkup(<MatrizDiaHora matriz={m} />)
    expect(html.indexOf('Lun')).toBeLessThan(html.indexOf('Dom'))
    expect(html).toContain('Dom 20 h · 2')
  })
  it('posición en turno con porcentajes; vacío lo dice', () => {
    expect(renderToStaticMarkup(<BarraPosicionTurno inicio={1} medio={2} final={1} />)).toContain('Mitad del turno: 2 (50 %)')
    expect(renderToStaticMarkup(<BarraPosicionTurno inicio={0} medio={0} final={0} />)).toContain('Sin supervisiones dentro de turno.')
  })
})

describe('cableado (sobre el código fuente)', () => {
  const app = readFileSync(join(__dirname, '..', 'app', 'dashboard', 'AppClient.tsx'), 'utf8')
  const legajo = readFileSync(join(__dirname, '..', 'app', 'guardias', '[id]', 'LegajoPage.tsx'), 'utf8')
  it('menú, horarios y ranking usan el mismo permiso (la lista de la base)', () => {
    expect(app).toContain("const veLegajoSupervisores = useAccesoLegajoSupervisores(user)")
    // El menú (lib/menu-admin-nav) recibe el mismo permiso y lo usa tal cual.
    expect(app).toMatch(/construirNavAdmin\(\{[\s\S]*?\n\s+veLegajoSupervisores,\r?\n[\s\S]*?\}\)/)
    const ev = ITEMS_MENU_ADMIN.find(i => i.id === 'evaluacion_supervisores')!
    const todo = { supervisarZona: true, supervisarTodasZonas: true, verDashboardGerencial: true, gestionarPersonal: true,
      prepararLiquidacion: true, gestionarFacturacion: true, gestionaDatosSensibles: true, esAdminPleno: true,
      veLegajoSupervisores: true, tableroGerenciaVisible: true, configuracionGuiadaVisible: true, gestionAdministracionVisible: true, veCostosSupervision: true }
    const nada = Object.fromEntries(Object.keys(todo).map(k => [k, false])) as typeof todo
    expect(ev.visible({ ...nada, veLegajoSupervisores: true })).toBe(true)
    expect(ev.visible({ ...todo, veLegajoSupervisores: false })).toBe(false)
    expect(app).toContain("page === 'evaluacion_supervisores' && veLegajoSupervisores && <EvaluacionSupervisoresPanel verRanking={veLegajoSupervisores} />")
    expect(app).not.toContain('puedeVerEvaluacionSupervisores')
    expect(app).not.toContain('puedeVerLegajoSupervisores')
  })
  it('la pestaña «Legajo operativo» sólo aparece a quien la base autoriza', () => {
    expect(legajo).toContain('const veLegajoOperativo = useAccesoLegajoSupervisores(')
    expect(legajo).toContain("{ id: 'operativo', label: 'Legajo operativo' }")
    expect(legajo).toContain("SECCIONES.filter(s => s.id !== 'operativo' || veLegajoOperativo)")
    expect(legajo).toMatch(/veLegajoOperativo\s*\?\s*<LegajoOperativoSupervisor supervisorId=\{empleadoId\} \/>/)
  })
})

import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseAdmin, requireCapacidad } from '../../_lib/employee-auth'
import { escribirPlanillaPersonalVisual, type EmpleadoVisual } from '@/lib/visual-personal'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 30

const ISO = /^\d{4}-\d{2}-\d{2}$/
// Último mes por defecto: del 1 del mes en curso (AR) a hoy.
function rangoPorDefecto(): { desde: string; hasta: string } {
  const hoy = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Argentina/Buenos_Aires' }))
  const hasta = hoy.toISOString().slice(0, 10)
  const desde = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}-01`
  return { desde, hasta }
}

/**
 * Movimientos de empleados para Visual en [desde, hasta]: ALTAS (ingreso en el
 * período) + BAJAS (fecha_baja en el período). Una fila por persona: si alguien
 * entró y se fue en el mismo período, va una sola fila con ingreso + fecha de
 * baja (Visual lo crea e inactiva de una). Corre con service_role (lee PII).
 */
async function cargarMovimientos(client: any, desde: string, hasta: string): Promise<{ empleados: EmpleadoVisual[]; error: string | null }> {
  const { data, error } = await client.rpc('movimientos_personal_visual', { p_desde: desde, p_hasta: hasta })
  if (error) return { empleados: [], error: error.message || String(error) }
  const porUsuario = new Map<string, EmpleadoVisual>()
  for (const r of (data ?? []) as any[]) {
    const uid = String(r.usuario_id)
    const prev = porUsuario.get(uid)
    const fila: EmpleadoVisual = prev ?? {
      usuario_id: uid,
      legajo: r.legajo ?? null, legajo_visual: r.legajo_visual ?? null,
      apellido: r.apellido ?? null, nombre: r.nombre ?? null, cuil: r.cuil ?? null, dni: r.dni ?? null,
      cuenta_bancaria: r.cuenta_bancaria ?? null, telefono: r.telefono ?? null, email: r.email ?? null,
      fecha_nacimiento: r.fecha_nacimiento ?? null, nacionalidad: r.nacionalidad ?? null, fecha_ingreso: r.fecha_ingreso ?? null,
      domicilio_calle: r.domicilio_calle ?? null, domicilio_numero: r.domicilio_numero ?? null,
      domicilio_piso_depto: r.domicilio_piso_depto ?? null, domicilio_localidad: r.domicilio_localidad ?? null,
      domicilio_provincia: r.domicilio_provincia ?? null, domicilio_cp: r.domicilio_cp ?? null,
      contacto_emergencia_telefono: r.contacto_emergencia_telefono ?? null,
      obra_social_nombre: r.obra_social_nombre ?? null, obra_social_codigo: r.obra_social_codigo ?? null,
      sueldo_base: r.sueldo_base != null ? Number(r.sueldo_base) : null,
      fecha_baja: null,
    }
    // La fila de baja aporta la fecha de baja (inactiva en Visual).
    if (r.fecha_baja) fila.fecha_baja = String(r.fecha_baja)
    porUsuario.set(uid, fila)
  }
  const empleados = Array.from(porUsuario.values()).sort((a, b) =>
    Number(Boolean(a.fecha_baja)) - Number(Boolean(b.fecha_baja)) ||
    (a.apellido ?? '').localeCompare(b.apellido ?? ''))
  return { empleados, error: null }
}

// Exporta la "Planilla de importación de personal" de Visual con los MOVIMIENTOS
// (altas + bajas) del período ?desde=YYYY-MM-DD&hasta=YYYY-MM-DD (por defecto, el
// mes en curso).
export async function GET(req: NextRequest) {
  const admin = getSupabaseAdmin()
  if (admin.error) return NextResponse.json({ error: admin.error }, { status: 500 })
  const noAutorizado = await requireCapacidad(req, admin.client, 'preparar_liquidacion')
  if (noAutorizado) return noAutorizado

  const def = rangoPorDefecto()
  const qd = req.nextUrl.searchParams.get('desde')
  const qh = req.nextUrl.searchParams.get('hasta')
  const desde = qd && ISO.test(qd) ? qd : def.desde
  const hasta = qh && ISO.test(qh) ? qh : def.hasta

  const { empleados, error } = await cargarMovimientos(admin.client, desde, hasta)
  if (error) return NextResponse.json({ error }, { status: 500 })
  const r = await escribirPlanillaPersonalVisual(empleados)

  return new NextResponse(r.buffer, {
    status: 200,
    headers: {
      'Content-Type': 'application/vnd.ms-excel',
      'Content-Disposition': `attachment; filename="MovimientosVisual_${desde}_a_${hasta}.xls"`,
      'X-Personal-Activos': String(r.activos),
      'X-Personal-Bajas': String(r.bajas),
      'X-Personal-Faltantes': String(r.conFaltantes),
    },
  })
}

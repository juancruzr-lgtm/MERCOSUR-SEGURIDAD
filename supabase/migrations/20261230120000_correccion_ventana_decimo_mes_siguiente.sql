-- Ventana de corrección de horas: hasta el día 10 del mes SIGUIENTE al turno.
--
-- Decisión JC (02/12/2026): las horas de un turno se pueden corregir (incluido
-- reconocer horas POR ENCIMA del turno, que se pagan y se facturan) hasta el
-- día 10 del mes siguiente al del turno, en hora Argentina. Pasado ese límite,
-- el mes queda cerrado para Administración y Supervisión; sólo Gerencia puede
-- corregir, con motivo. El candado aplica por igual a la corrección de Reportes
-- y a la del supervisor, porque ambas usan esta misma RPC.
--
-- Implementa la decisión de Gerencia que 20261220163000_asistencia_rpc_alcance_y_periodo
-- dejó pendiente: esa migración agregó el control de alcance y el helper
-- periodo_liquidacion_cerrado, pero NO bloqueaba por período (decisión del 20/11).
-- Acá JC define la regla: no es por período consolidado sino por FECHA (el 10 del
-- mes siguiente). Única diferencia con 20261220163000: el bloque "Ventana de
-- corrección" después del control de alcance. El resto del cuerpo es idéntico.

CREATE OR REPLACE FUNCTION public.corregir_registro_asistencia(p_registro_id uuid, p_payload jsonb, p_comentario text, p_reconocer_fuera_de_turno boolean DEFAULT false)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_uid                       uuid;
  v_modificado_por            uuid;
  v_turno_id                  uuid;
  v_hora_inicio               time;
  v_hora_fin                  time;
  v_entrada_real              time;
  v_salida_real               time;
  v_entrada_eff               time;
  v_salida_eff                time;
  v_rows                      int;
  v_before_guardia_final_id   uuid;
  v_before_objetivo_final_id  uuid;
  v_before_hora_entrada_final time;
  v_before_hora_salida_final  time;
  v_before_comentario_final   text;
  v_before_horas_liquidables  numeric;
  v_after_guardia_final_id    uuid;
  v_after_objetivo_final_id   uuid;
  v_after_hora_entrada_final  time;
  v_after_hora_salida_final   time;
  v_after_comentario_final    text;
  v_after_horas_liquidables   numeric;
  v_key                       text;
  v_allowed_keys              text[] := ARRAY[
    'guardia_final_id',
    'objetivo_final_id',
    'hora_entrada_final',
    'hora_salida_final',
    'comentario_final'
  ];
  v_turno_fecha               date;
  v_turno_objetivo            uuid;
  v_limite                    date;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'No autenticado: auth.uid() es NULL';
  END IF;

  SELECT id
  INTO v_modificado_por
  FROM public.usuarios
  WHERE auth_user_id = v_uid
    AND estado       = 'activo'
    AND rol          IN ('admin', 'supervisor');

  IF NOT FOUND THEN
    RAISE EXCEPTION
      'No autorizado: se requiere rol admin o supervisor con estado activo';
  END IF;

  IF p_reconocer_fuera_de_turno AND COALESCE(btrim(p_comentario), '') = '' THEN
    RAISE EXCEPTION 'Reconocer un horario fuera del turno programado requiere un motivo';
  END IF;

  FOR v_key IN SELECT jsonb_object_keys(p_payload) LOOP
    IF NOT (v_key = ANY(v_allowed_keys)) THEN
      RAISE EXCEPTION 'Clave no permitida en payload';
    END IF;
  END LOOP;

  SELECT
    ra.turno_id, t.hora_inicio, t.hora_fin,
    ra.hora_entrada_real, ra.hora_salida_real,
    ra.guardia_final_id, ra.objetivo_final_id,
    ra.hora_entrada_final, ra.hora_salida_final,
    ra.comentario_final, ra.horas_liquidables,
    t.fecha, t.objetivo_id
  INTO
    v_turno_id, v_hora_inicio, v_hora_fin,
    v_entrada_real, v_salida_real,
    v_before_guardia_final_id, v_before_objetivo_final_id,
    v_before_hora_entrada_final, v_before_hora_salida_final,
    v_before_comentario_final, v_before_horas_liquidables,
    v_turno_fecha, v_turno_objetivo
  FROM public.registros_asistencia ra
  JOIN public.turnos t ON t.id = ra.turno_id
  WHERE ra.id = p_registro_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Registro no encontrado o su turno no existe';
  END IF;

  -- NUEVO (F-05): el turno tiene que estar en el alcance del actor.
  IF NOT public.alcanza_turno_actual(v_turno_id) THEN
    RAISE EXCEPTION 'FUERA_DE_ALCANCE: el turno de este registro no está en tu alcance operativo'
      USING ERRCODE = '42501';
  END IF;

  -- ── Ventana de corrección (JC 02/12/2026) ──────────────────────────────────
  -- Hasta el día 10 del mes siguiente al turno (hora Argentina) cualquiera con
  -- rol puede corregir. Pasado ese día el mes está cerrado: sólo Gerencia (o
  -- quien tenga delegación de Gerencia vigente) puede seguir corrigiendo, con
  -- motivo. El límite es el 10 inclusive.
  v_limite := (date_trunc('month', v_turno_fecha)::date
               + INTERVAL '1 month' + INTERVAL '9 days')::date;
  IF (now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date > v_limite
     AND NOT public.puede_acceder_gerencia_actual()
  THEN
    RAISE EXCEPTION
      'PERIODO_CERRADO: las correcciones del turno del % se cerraron el %. Pasado el 10 del mes siguiente sólo Gerencia puede corregir.',
      to_char(v_turno_fecha, 'DD/MM/YYYY'), to_char(v_limite, 'DD/MM/YYYY')
      USING ERRCODE = '42501';
  END IF;

  IF (p_payload->>'guardia_final_id') IS NOT NULL
     AND (p_payload->>'guardia_final_id') <> ''
  THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.usuarios
      WHERE id = (p_payload->>'guardia_final_id')::uuid
    ) THEN
      RAISE EXCEPTION 'guardia_final_id no existe';
    END IF;
  END IF;

  IF (p_payload->>'objetivo_final_id') IS NOT NULL
     AND (p_payload->>'objetivo_final_id') <> ''
  THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.objetivos
      WHERE id = (p_payload->>'objetivo_final_id')::uuid
    ) THEN
      RAISE EXCEPTION 'objetivo_final_id no existe';
    END IF;
    IF (p_payload->>'objetivo_final_id')::uuid IS DISTINCT FROM v_turno_objetivo
       AND NOT public.alcanza_objetivo_actual((p_payload->>'objetivo_final_id')::uuid) THEN
      RAISE EXCEPTION 'FUERA_DE_ALCANCE: el objetivo final no está en tu alcance operativo'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  v_entrada_eff := COALESCE(NULLIF(p_payload->>'hora_entrada_final', '')::time, v_entrada_real);
  v_salida_eff  := COALESCE(NULLIF(p_payload->>'hora_salida_final',  '')::time, v_salida_real);

  v_after_guardia_final_id   := NULLIF(p_payload->>'guardia_final_id',   '')::uuid;
  v_after_objetivo_final_id  := NULLIF(p_payload->>'objetivo_final_id',  '')::uuid;
  v_after_hora_entrada_final := NULLIF(p_payload->>'hora_entrada_final', '')::time;
  v_after_hora_salida_final  := NULLIF(p_payload->>'hora_salida_final',  '')::time;
  v_after_comentario_final   := NULLIF(p_payload->>'comentario_final',   '');
  v_after_horas_liquidables  := CASE
    WHEN p_reconocer_fuera_de_turno
      THEN public.calcular_horas_reconocidas(v_hora_inicio, v_hora_fin, v_entrada_eff, v_salida_eff)
      ELSE public.calcular_horas_liquidables(v_hora_inicio, v_hora_fin, v_entrada_eff, v_salida_eff)
  END;

  UPDATE public.registros_asistencia
  SET
    guardia_final_id   = v_after_guardia_final_id,
    objetivo_final_id  = v_after_objetivo_final_id,
    hora_entrada_final = v_after_hora_entrada_final,
    hora_salida_final  = v_after_hora_salida_final,
    comentario_final   = v_after_comentario_final,
    horas_liquidables  = v_after_horas_liquidables
  WHERE id = p_registro_id;

  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'UPDATE no afectó exactamente 1 fila';
  END IF;

  IF v_before_guardia_final_id IS DISTINCT FROM v_after_guardia_final_id THEN
    INSERT INTO public.registros_asistencia_auditoria
      (registro_id, turno_id, modificado_por, campo, valor_anterior, valor_nuevo, comentario)
    VALUES (p_registro_id, v_turno_id, v_modificado_por, 'guardia_final_id',
      v_before_guardia_final_id::text, v_after_guardia_final_id::text, p_comentario);
  END IF;

  IF v_before_objetivo_final_id IS DISTINCT FROM v_after_objetivo_final_id THEN
    INSERT INTO public.registros_asistencia_auditoria
      (registro_id, turno_id, modificado_por, campo, valor_anterior, valor_nuevo, comentario)
    VALUES (p_registro_id, v_turno_id, v_modificado_por, 'objetivo_final_id',
      v_before_objetivo_final_id::text, v_after_objetivo_final_id::text, p_comentario);
  END IF;

  IF v_before_hora_entrada_final IS DISTINCT FROM v_after_hora_entrada_final THEN
    INSERT INTO public.registros_asistencia_auditoria
      (registro_id, turno_id, modificado_por, campo, valor_anterior, valor_nuevo, comentario)
    VALUES (p_registro_id, v_turno_id, v_modificado_por, 'hora_entrada_final',
      v_before_hora_entrada_final::text, v_after_hora_entrada_final::text, p_comentario);
  END IF;

  IF v_before_hora_salida_final IS DISTINCT FROM v_after_hora_salida_final THEN
    INSERT INTO public.registros_asistencia_auditoria
      (registro_id, turno_id, modificado_por, campo, valor_anterior, valor_nuevo, comentario)
    VALUES (p_registro_id, v_turno_id, v_modificado_por, 'hora_salida_final',
      v_before_hora_salida_final::text, v_after_hora_salida_final::text, p_comentario);
  END IF;

  IF v_before_comentario_final IS DISTINCT FROM v_after_comentario_final THEN
    INSERT INTO public.registros_asistencia_auditoria
      (registro_id, turno_id, modificado_por, campo, valor_anterior, valor_nuevo, comentario)
    VALUES (p_registro_id, v_turno_id, v_modificado_por, 'comentario_final',
      v_before_comentario_final, v_after_comentario_final, p_comentario);
  END IF;

  IF p_reconocer_fuera_de_turno THEN
    INSERT INTO public.registros_asistencia_auditoria
      (registro_id, turno_id, modificado_por, campo, valor_anterior, valor_nuevo, comentario)
    VALUES (p_registro_id, v_turno_id, v_modificado_por,
      'reconocido_fuera_de_turno', null, 'true', p_comentario);
  END IF;

  IF v_before_horas_liquidables IS DISTINCT FROM v_after_horas_liquidables THEN
    INSERT INTO public.registros_asistencia_auditoria
      (registro_id, turno_id, modificado_por, campo, valor_anterior, valor_nuevo, comentario)
    VALUES (p_registro_id, v_turno_id, v_modificado_por, 'horas_liquidables',
      v_before_horas_liquidables::text, v_after_horas_liquidables::text, p_comentario);
  END IF;

END;
$function$;

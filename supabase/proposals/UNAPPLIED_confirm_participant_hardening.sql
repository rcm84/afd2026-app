-- BORRADOR PARA REVISIÓN — NO EJECUTAR SIN VALIDAR EL CATÁLOGO ACTUAL Y AUTORIZACIÓN EXPLÍCITA.
-- Este archivo vive en supabase/proposals, NO en supabase/migrations.
-- No se ejecutó SQL ni se consultó/modificó Supabase.
--
-- Evidencia usada: el snapshot local reconstruido del 2026-11-28 registra la firma,
-- cuerpo, columnas, constraints y ACL históricos de confirm_participant. El propietario
-- informó que la función activa sigue usando esta ruta y que los cuatro flags de precio
-- ya están aplicados como boolean NOT NULL DEFAULT false. El snapshot es histórico/parcial,
-- no es una baseline aprobada ni acredita el catálogo remoto vigente.
--
-- Compatibilidad intencional:
-- * Conserva firma/argumentos/default/retorno jsonb utilizados por InscriptionPanel.
-- * La llamada actual sb.rpc('confirm_participant', {p_event, p_participant, p_make_vip})
--   no requiere cambio de frontend.
-- * Conserva las claves JSON históricas: participant_id, confirmation_status, is_vip,
--   price_category, amount_due y vip_remaining.
-- * La autorización de ejecución se propone solo para authenticated. Se revoca PUBLIC,
--   anon y service_role; cualquier consumidor externo fuera del repo debe revisarse antes.
--
-- Reglas propuestas:
-- * Cada llamada exige sesión no anónima, membresía activa del evento y scope exacto
--   inscription_admin o inscription_ops en ese mismo evento. No basta afd_is_event_staff.
-- * Una operación nueva solo confirma status=active + confirmation_status=preinscrito.
--   El retry de la misma decisión ya confirmada no escribe; VIP distinto devuelve CONFLICT.
-- * La fila del participante se bloquea antes que inscription_settings. VIP incrementa
--   vip_used bajo el lock de settings y confirma en la misma transacción; cualquier error
--   posterior revierte ambos cambios. El mismo orden de locks coincide con la propuesta QR.
-- * Se exige el flag del precio elegido. 0 es válido si el flag es true; precio faltante,
--   negativo o settings ausentes bloquean. No se crean settings/defaults.
-- * VIP usa solo price_vip, sustituye la tarifa de categoría y consume una sola plaza.
--
-- Relación con el borrador QR:
-- * lookup_registration_qr y approve_registration_qr permanecen separados y no llaman
--   esta función. Esta propuesta no habilita el escáner QR ni reemplaza su aprobación explícita.
-- * Ambas rutas aplican scope exacto, reglas de estado/precio y locks de participante/settings
--   compatibles, para que una repetición cruzada no consuma VIP dos veces.
-- * No modifica RLS/policies, tablas, Check-in, cola offline ni la UI.
--
-- Antes de cualquier aplicación autorizada: volver a cotejar en el catálogo vigente la firma,
-- defaults, owner, ACL, definiciones de columnas/constraints, triggers por fila, los cuatro
-- flags y diferencias desde el snapshot. El snapshot no recuperó los cuerpos de siete event
-- triggers y no puede acreditar RLS, grants efectivos, sintaxis PostgreSQL ni concurrencia.

CREATE OR REPLACE FUNCTION public.confirm_participant(
  p_event uuid,
  p_participant uuid,
  p_make_vip boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_participant public.participants%ROWTYPE;
  v_settings public.inscription_settings%ROWTYPE;
  v_category text;
  v_amount numeric(12,2);
  v_vip_used_after integer;
  v_vip_remaining integer;
  v_rows integer;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '28000', MESSAGE = 'UNAUTHENTICATED';
  END IF;
  IF COALESCE(auth.jwt() ->> 'is_anonymous', 'false') = 'true' THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'FORBIDDEN';
  END IF;
  IF p_event IS NULL OR p_participant IS NULL OR p_make_vip IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'INVALID_REQUEST';
  END IF;

  -- Mantener la membresía activa y el scope autorizante hasta el commit.
  PERFORM 1
  FROM public.event_memberships AS em
  WHERE em.event_id = p_event
    AND em.user_id = v_actor
    AND em.active IS TRUE
  FOR SHARE OF em;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'FORBIDDEN';
  END IF;

  PERFORM 1
  FROM public.commission_members AS cm
  JOIN public.commissions AS c
    ON c.event_id = cm.event_id
   AND c.id = cm.commission_id
  WHERE cm.event_id = p_event
    AND cm.user_id = v_actor
    AND c.event_id = p_event
    AND c.scope IN ('inscription_admin', 'inscription_ops')
  FOR SHARE OF cm, c;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'FORBIDDEN';
  END IF;

  -- La clave interna la aporta el panel legacy; evento + id se comprueban juntos.
  SELECT p.*
    INTO v_participant
  FROM public.participants AS p
  WHERE p.id = p_participant
    AND p.event_id = p_event
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'PARTICIPANT_NOT_FOUND';
  END IF;

  -- Reintento de la misma decisión: respuesta estable sin UPDATE ni consumo de cuota.
  -- Una decisión VIP distinta no modifica silenciosamente una confirmación existente.
  IF v_participant.confirmation_status = 'confirmado' THEN
    IF v_participant.is_vip IS DISTINCT FROM p_make_vip THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'CONFLICT';
    END IF;

    SELECT s.vip_quota - s.vip_used
      INTO v_vip_remaining
    FROM public.inscription_settings AS s
    WHERE s.event_id = p_event;

    RETURN pg_catalog.jsonb_build_object(
      'participant_id', v_participant.id,
      'confirmation_status', v_participant.confirmation_status,
      'is_vip', v_participant.is_vip,
      'price_category', v_participant.price_category,
      'amount_due', v_participant.amount_due,
      'vip_remaining', v_vip_remaining
    );
  END IF;

  IF v_participant.status IS DISTINCT FROM 'active'
     OR v_participant.confirmation_status IS DISTINCT FROM 'preinscrito' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'PARTICIPANT_INELIGIBLE';
  END IF;

  -- Un VIP preexistente en estado preinscrito no permite deducir si su plaza ya se consumió.
  IF v_participant.is_vip IS TRUE THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'CONFLICT';
  END IF;

  -- Toda aprobación nueva exige settings existentes y serializa el uso de cuota.
  SELECT s.*
    INTO v_settings
  FROM public.inscription_settings AS s
  WHERE s.event_id = p_event
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'CONFIGURATION_MISSING';
  END IF;

  IF p_make_vip IS TRUE THEN
    IF v_settings.price_vip_configured IS DISTINCT FROM TRUE
       OR v_settings.price_vip < 0 THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'CONFIGURATION_MISSING';
    END IF;
    IF v_settings.vip_used < 0 OR v_settings.vip_quota < 0 THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'CONFIGURATION_INVALID';
    END IF;
    IF v_settings.vip_used >= v_settings.vip_quota THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'VIP_QUOTA_EXHAUSTED';
    END IF;

    v_category := 'vip';
    v_amount := v_settings.price_vip;

    UPDATE public.inscription_settings AS s
      SET vip_used = s.vip_used + 1,
          updated_at = pg_catalog.now()
    WHERE s.event_id = p_event
    RETURNING s.vip_used INTO v_vip_used_after;

    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'CONFLICT';
    END IF;
    v_vip_remaining := v_settings.vip_quota - v_vip_used_after;
  ELSE
    CASE v_participant.price_category
      WHEN 'local' THEN
        IF v_settings.price_local_configured IS DISTINCT FROM TRUE
           OR v_settings.price_local < 0 THEN
          RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'CONFIGURATION_MISSING';
        END IF;
        v_category := 'local';
        v_amount := v_settings.price_local;
      WHEN 'general' THEN
        IF v_settings.price_general_configured IS DISTINCT FROM TRUE
           OR v_settings.price_general < 0 THEN
          RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'CONFIGURATION_MISSING';
        END IF;
        v_category := 'general';
        v_amount := v_settings.price_general;
      WHEN 'raifd' THEN
        IF v_settings.price_raifd_configured IS DISTINCT FROM TRUE
           OR v_settings.price_raifd < 0 THEN
          RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'CONFIGURATION_MISSING';
        END IF;
        v_category := 'raifd';
        v_amount := v_settings.price_raifd;
      ELSE
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_PRICE_CATEGORY';
    END CASE;

    v_vip_remaining := v_settings.vip_quota - v_settings.vip_used;
  END IF;

  -- Incremento VIP y mutación de participante se confirman o revierten juntos.
  UPDATE public.participants AS p
    SET confirmation_status = 'confirmado',
        confirmed_at = pg_catalog.now(),
        confirmed_by = v_actor,
        is_vip = p_make_vip,
        price_category = v_category,
        amount_due = v_amount,
        updated_at = pg_catalog.now()
  WHERE p.id = p_participant
    AND p.event_id = p_event
    AND p.status = 'active'
    AND p.confirmation_status = 'preinscrito'
    AND p.is_vip IS FALSE;

  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'CONFLICT';
  END IF;

  RETURN pg_catalog.jsonb_build_object(
    'participant_id', p_participant,
    'confirmation_status', 'confirmado',
    'is_vip', p_make_vip,
    'price_category', v_category,
    'amount_due', v_amount,
    'vip_remaining', v_vip_remaining
  );
END;
$function$;

ALTER FUNCTION public.confirm_participant(uuid, uuid, boolean) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.confirm_participant(uuid, uuid, boolean)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.confirm_participant(uuid, uuid, boolean) TO authenticated;

-- No se cambia RLS/policies, tablas ni Check-in. Este archivo es una propuesta local,
-- no evidencia de sintaxis/ACL/runtime/concurrencia en PostgreSQL.

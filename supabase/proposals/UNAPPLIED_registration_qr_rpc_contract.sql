-- BORRADOR DE REVISIÓN — NO EJECUTAR SIN REVISIÓN Y AUTORIZACIÓN EXPLÍCITA.
-- Este archivo vive en supabase/proposals, NO en supabase/migrations. No se ejecutó SQL,
-- no se accedió a Supabase y no se modificó la base de datos.
-- Una RPC es una función PostgreSQL del proyecto afd2026 existente; no es una rama/proyecto
-- Supabase separado. Este borrador no crea recursos pagados ni afirma que una RPC por sí sola
-- genere un costo adicional.
--
-- Estado informado por el propietario (2026-11-29): la migración
-- registration_price_configuration_flags ya se aplicó en afd2026 y confirmó estas cuatro
-- columnas boolean NOT NULL DEFAULT false. Las filas preexistentes permanecen false; no hubo
-- backfill ni otro DDL. Este borrador NO vuelve a declarar ni aplicar esas columnas.
--
-- PR #9 está fusionada en main (merge commit 871d6b347a26f8c5bfdf23a3ab14fc2c38b37374).
-- La UI de configuración de tarifas está en main; la UI QR continúa bloqueada y no llama estas
-- funciones. La propuesta solo declara dos funciones nuevas y privilegios para sus firmas; no
-- cambia RLS/policies, tablas existentes, confirm_participant ni Check-in.
--
-- Base de metadatos: snapshot local reconstruido del 2026-11-28, parcial y NO aprobado como
-- baseline. Las columnas/constraints/índices usados aquí constan en ese inventario; los cuatro
-- flags constan por la confirmación del propietario. El snapshot registra que confirm_participant
-- es SECURITY DEFINER, owner postgres y que el rol postgres existe; su guard amplio no se usa.
-- Los siete cuerpos de event triggers no fueron recuperados. Revísalos antes de aplicar cualquier
-- DDL; este texto es un borrador ejecutable para revisión, no una autorización de ejecución ni una
-- prueba de sintaxis, permisos efectivos, RLS o concurrencia en PostgreSQL.
--
-- Contrato:
-- * Cada RPC exige sesión no anónima, membresía activa en p_event y commission_members del mismo
--   usuario/evento enlazada a commissions con scope EXACTO inscription_admin o inscription_ops.
-- * Lookup resuelve solo participants.event_id=p_event AND participants.qr_token=p_qr_token y no
--   muta. Solo devuelve folio, nombre, estado, confirmación, categoría, VIP e importes CUP; nunca
--   token, id interno, C.I., contacto ni otras columnas.
-- * Aprobar es una RPC separada invocada tras el toque explícito de Confirmar. Solo modifica
--   status=active + confirmation_status=preinscrito. No recibe id, categoría o importe del cliente.
-- * Precio y flags se vuelven a comprobar en servidor. Cero CUP es válido solo con su flag true.
--   VIP usa solo su propio flag/importe, reemplaza la categoría y consume una plaza bajo lock;
--   el máximo es el literal fijo 100 por evento, nunca el valor mutable vip_quota.
-- * Un retry con la misma decisión retorna el estado guardado sin UPDATE/cupo adicional; cambiar
--   la decisión sobre una inscripción confirmada produce CONFLICT.
--
-- NOTA DE REVISIÓN: las funciones se proponen SECURITY DEFINER con owner postgres y search_path
-- vacío, coherente con el owner observado de la RPC existente; objetos de aplicación están
-- calificados. EXECUTE se propone solo para authenticated. El guard interno es obligatorio porque
-- postgres omite RLS. No se crea ni amplía ninguna policy. La concesión de EXECUTE es una decisión
-- explícita del borrador, no una descripción de ACLs ya desplegadas para estas funciones nuevas.

CREATE FUNCTION public.lookup_registration_qr(
  p_event uuid,
  p_qr_token uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_participant record;
  v_settings public.inscription_settings%ROWTYPE;
  v_expected_amount numeric(12,2);
  v_vip_amount numeric(12,2);
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '28000', MESSAGE = 'UNAUTHENTICATED';
  END IF;
  IF COALESCE(auth.jwt() ->> 'is_anonymous', 'false') = 'true' THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'FORBIDDEN';
  END IF;
  IF p_event IS NULL OR p_qr_token IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'INVALID_QR';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.event_memberships AS em
    WHERE em.event_id = p_event
      AND em.user_id = v_actor
      AND em.active IS TRUE
  ) OR NOT EXISTS (
    SELECT 1
    FROM public.commission_members AS cm
    JOIN public.commissions AS c
      ON c.event_id = cm.event_id
     AND c.id = cm.commission_id
    WHERE cm.event_id = p_event
      AND cm.user_id = v_actor
      AND c.event_id = p_event
      AND c.scope IN ('inscription_admin', 'inscription_ops')
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'FORBIDDEN';
  END IF;

  -- Igualdad exacta de evento + token; leer solo los campos que necesita la revisión.
  SELECT p.registration_number,
         p.full_name,
         p.status,
         p.confirmation_status,
         p.price_category,
         p.is_vip,
         p.amount_due
    INTO v_participant
  FROM public.participants AS p
  WHERE p.event_id = p_event
    AND p.qr_token = p_qr_token;

  IF NOT FOUND THEN
    RETURN pg_catalog.jsonb_build_object('result', 'not_found');
  END IF;

  -- Para una inscripción ya confirmada, el importe persistido es el resultado autoritativo.
  -- No se recalcula contra precios que pudieron cambiar después de la confirmación.
  IF v_participant.confirmation_status = 'confirmado' THEN
    v_expected_amount := v_participant.amount_due;
    SELECT s.*
      INTO v_settings
    FROM public.inscription_settings AS s
    WHERE s.event_id = p_event;
    IF FOUND
       AND v_settings.price_vip_configured IS TRUE
       AND v_settings.price_vip >= 0 THEN
      v_vip_amount := v_settings.price_vip;
    END IF;
  ELSIF v_participant.status = 'active'
        AND v_participant.confirmation_status = 'preinscrito' THEN
    SELECT s.*
      INTO v_settings
    FROM public.inscription_settings AS s
    WHERE s.event_id = p_event;
    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'CONFIGURATION_MISSING';
    END IF;

    IF v_participant.is_vip IS TRUE THEN
      IF v_participant.price_category IS DISTINCT FROM 'vip' THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_PRICE_CATEGORY';
      END IF;
      IF v_settings.price_vip_configured IS DISTINCT FROM TRUE
         OR v_settings.price_vip < 0 THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'CONFIGURATION_MISSING';
      END IF;
      v_expected_amount := v_settings.price_vip;
    ELSE
      CASE v_participant.price_category
        WHEN 'local' THEN
          IF v_settings.price_local_configured IS DISTINCT FROM TRUE
             OR v_settings.price_local < 0 THEN
            RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'CONFIGURATION_MISSING';
          END IF;
          v_expected_amount := v_settings.price_local;
        WHEN 'general' THEN
          IF v_settings.price_general_configured IS DISTINCT FROM TRUE
             OR v_settings.price_general < 0 THEN
            RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'CONFIGURATION_MISSING';
          END IF;
          v_expected_amount := v_settings.price_general;
        WHEN 'raifd' THEN
          IF v_settings.price_raifd_configured IS DISTINCT FROM TRUE
             OR v_settings.price_raifd < 0 THEN
            RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'CONFIGURATION_MISSING';
          END IF;
          v_expected_amount := v_settings.price_raifd;
        ELSE
          RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_PRICE_CATEGORY';
      END CASE;
    END IF;

    -- La opción VIP solo presenta importe si está configurada explícitamente. Su ausencia
    -- no bloquea la tarifa base; el cliente no puede confirmar VIP sin ese importe.
    IF v_settings.price_vip_configured IS TRUE
       AND v_settings.price_vip >= 0 THEN
      v_vip_amount := v_settings.price_vip;
    END IF;
  END IF;

  -- Lista blanca de respuesta. No incluir id, qr_token, CI, contacto ni otros campos.
  RETURN pg_catalog.jsonb_build_object(
    'result', 'found',
    'registration_number', v_participant.registration_number,
    'full_name', v_participant.full_name,
    'status', v_participant.status,
    'confirmation_status', v_participant.confirmation_status,
    'price_category', v_participant.price_category,
    'is_vip', v_participant.is_vip,
    'expected_amount_cup', v_expected_amount,
    'vip_amount_cup', v_vip_amount,
    'currency', 'CUP'
  );
END;
$function$;

ALTER FUNCTION public.lookup_registration_qr(uuid, uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.lookup_registration_qr(uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.lookup_registration_qr(uuid, uuid) TO authenticated;

CREATE FUNCTION public.approve_registration_qr(
  p_event uuid,
  p_qr_token uuid,
  p_make_vip boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_participant record;
  v_settings public.inscription_settings%ROWTYPE;
  v_category text;
  v_amount numeric(12,2);
  v_rows integer;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '28000', MESSAGE = 'UNAUTHENTICATED';
  END IF;
  IF COALESCE(auth.jwt() ->> 'is_anonymous', 'false') = 'true' THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'FORBIDDEN';
  END IF;
  IF p_event IS NULL OR p_qr_token IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'INVALID_QR';
  END IF;
  IF p_make_vip IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'INVALID_REQUEST';
  END IF;

  PERFORM 1
    FROM public.event_memberships AS em
    WHERE em.event_id = p_event
      AND em.user_id = v_actor
      AND em.active IS TRUE
    FOR SHARE OF em;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'FORBIDDEN';
  END IF;

  -- Mantener los permisos válidos hasta el commit; una revocación concurrente espera.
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

  -- Lock the exact participant and read only fields needed for the decision.
  SELECT p.registration_number,
         p.status,
         p.confirmation_status,
         p.price_category,
         p.is_vip,
         p.amount_due
    INTO v_participant
  FROM public.participants AS p
  WHERE p.event_id = p_event
    AND p.qr_token = p_qr_token
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'NOT_FOUND';
  END IF;

  -- Check idempotency before settings/price/quota. A retry of the same choice is a no-op;
  -- a different VIP decision is a conflict and never silently changes the confirmed record.
  IF v_participant.confirmation_status = 'confirmado' THEN
    IF v_participant.is_vip IS NOT DISTINCT FROM p_make_vip THEN
      RETURN pg_catalog.jsonb_build_object(
        'result', 'already_confirmed',
        'registration_number', v_participant.registration_number,
        'confirmation_status', v_participant.confirmation_status,
        'price_category', v_participant.price_category,
        'is_vip', v_participant.is_vip,
        'amount_due', v_participant.amount_due,
        'currency', 'CUP'
      );
    END IF;
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'CONFLICT';
  END IF;

  IF v_participant.status IS DISTINCT FROM 'active'
     OR v_participant.confirmation_status IS DISTINCT FROM 'preinscrito' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'PARTICIPANT_INELIGIBLE';
  END IF;

  -- A pre-registration already marked VIP is an inconsistent/legacy state. Do not guess
  -- whether its quota was consumed; this QR approval path leaves it unchanged for review.
  IF v_participant.is_vip IS TRUE THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'CONFLICT';
  END IF;

  -- Lock settings for every new approval so the selected price is consistent with the
  -- configuration at commit; this serializes all VIP approvals for the event.
  SELECT s.*
    INTO v_settings
  FROM public.inscription_settings AS s
  WHERE s.event_id = p_event
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'CONFIGURATION_MISSING';
  END IF;

  IF p_make_vip IS TRUE THEN
    -- VIP replaces the category price and uses only the VIP flag/price.
    IF v_settings.price_vip_configured IS DISTINCT FROM TRUE
       OR v_settings.price_vip < 0 THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'CONFIGURATION_MISSING';
    END IF;
    -- El máximo de 100 es fijo. Las confirmaciones no VIP no pasan por este guard.
    IF v_settings.vip_used < 0
       OR v_settings.vip_used >= 100 THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'VIP_QUOTA_EXHAUSTED';
    END IF;
    v_category := 'vip';
    v_amount := v_settings.price_vip;

    UPDATE public.inscription_settings
      SET vip_used = vip_used + 1,
          updated_at = pg_catalog.now()
    WHERE event_id = p_event;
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
  END IF;

  UPDATE public.participants AS p
    SET confirmation_status = 'confirmado',
        is_vip = p_make_vip,
        price_category = v_category,
        amount_due = v_amount,
        confirmed_at = pg_catalog.now(),
        confirmed_by = v_actor,
        updated_at = pg_catalog.now()
  WHERE p.event_id = p_event
    AND p.qr_token = p_qr_token
    AND p.status = 'active'
    AND p.confirmation_status = 'preinscrito'
  RETURNING p.registration_number,
            p.confirmation_status,
            p.price_category,
            p.is_vip,
            p.amount_due
    INTO v_participant;

  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    -- Raising rolls back any vip_used increment from this same function call.
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'CONFLICT';
  END IF;

  RETURN pg_catalog.jsonb_build_object(
    'result', 'confirmed',
    'registration_number', v_participant.registration_number,
    'confirmation_status', v_participant.confirmation_status,
    'price_category', v_participant.price_category,
    'is_vip', v_participant.is_vip,
    'amount_due', v_participant.amount_due,
    'currency', 'CUP'
  );
END;
$function$;

ALTER FUNCTION public.approve_registration_qr(uuid, uuid, boolean) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.approve_registration_qr(uuid, uuid, boolean)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.approve_registration_qr(uuid, uuid, boolean) TO authenticated;

-- No ALTER TABLE: the four flags were reported already applied. No CREATE/ALTER POLICY,
-- no direct participant table grants, no legacy confirm_participant call/edit, and no Check-in SQL.
--
-- Still required before any execution: review the exact SQL and recovered catalog against the
-- existing project, inspect the seven missing event-trigger definitions and any intervening DDL,
-- then obtain Raymer's explicit authorization. After that, test only in an authorized isolated
-- environment with synthetic accounts/participants. Unit/static mocks are not PostgreSQL or RLS
-- evidence and do not prove grants, transaction behavior, locking, or concurrency.

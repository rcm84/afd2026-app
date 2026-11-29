-- BORRADOR LOCAL — PROPUESTA NO APLICADA — NO EJECUTAR.
-- Este archivo NO es una migration. No se ejecutó este DDL ni se modificó Supabase.
-- El ALTER TABLE es una propuesta aditiva basada solo en los nombres/columnas observados
-- en un inventario estructural parcial. Revisar contra la baseline completa antes de usarlo;
-- no se afirma que todo este archivo sea ejecutable ni listo para aplicar.
-- No contiene cuerpos ejecutables de las RPC: sus implementaciones/grants quedan pendientes.
-- No se modifican RLS, grants, políticas, la UI ni public.confirm_participant.

-- PARTE A — propuesta DDL revisable para la señal explícita por categoría.
-- Las cuatro tarifas existentes son numeric NOT NULL DEFAULT 0. Cada flag nuevo es
-- NOT NULL DEFAULT false: las filas previas quedan sin configurar y no reciben backfill.
-- Un valor 0 solo será válido cuando el flag correspondiente sea TRUE por una acción
-- explícita de configuración de precio en la vía existente, exclusiva de Inscription Admin.
-- No cambiar ni ampliar quién puede administrar precios; inscription_ops no configura precios.
-- Esta propuesta SQL no añade permisos ni RLS. El panel local ya ofrece controles independientes
-- en la ruta admin; su guardado sigue bloqueado hasta que estas columnas se apliquen tras revisar
-- la baseline completa. No ejecutar este borrador ni moverlo a supabase/migrations.
ALTER TABLE public.inscription_settings
  ADD COLUMN IF NOT EXISTS price_local_configured boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS price_general_configured boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS price_raifd_configured boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS price_vip_configured boolean NOT NULL DEFAULT false;

-- PARTE B — contrato RPC pendiente; NO traducir a cuerpos ejecutables sin baseline completa.
-- Firmas tentativas (no existen todavía):
--   public.lookup_registration_qr(p_event uuid, p_qr_token uuid) RETURNS jsonb
--   public.approve_registration_qr(p_event uuid, p_qr_token uuid, p_make_vip boolean) RETURNS jsonb
-- Faltan baseline, definiciones de grants/roles aplicables y entorno aislado; no inventar
-- cuerpos SECURITY DEFINER, propietarios, search_path ni GRANT/REVOKE. Los criterios abajo
-- son contrato de revisión, no una implementación SQL ni evidencia de RLS.

-- GUARD OBLIGATORIO EN CADA RPC:
-- * auth.uid() no es NULL; rechazar auth.jwt()->>'is_anonymous'='true'.
-- * event_memberships del mismo auth.uid() y p_event con active=true.
-- * commission_members del mismo usuario y evento enlazada a commissions del mismo evento,
--   cuyo scope sea EXACTAMENTE inscription_admin o inscription_ops. Sin bypass de coordinator,
--   general, lodging, finance, RAIFD, staff genérico ni comisión de otro evento.
-- * No usar afd_is_event_staff, afd_private.can_commission, afd_private.has_scope ni
--   confirm_participant como autorización de estas RPC.

-- LOOKUP: solo igualdad exacta participants.event_id=p_event AND participants.qr_token=p_qr_token;
-- no lectura por lote, nombre, folio, CI o prefijo, sin mutación al escanear.
-- Respuesta mínima permitida: result, registration_number, full_name, status,
-- confirmation_status, price_category, is_vip, expected_amount_cup, vip_amount_cup,
-- currency='CUP'. Nunca token, id interno, CI/contacto ni filas adicionales.
-- Para mostrar tanto la tarifa base como la opción VIP, validar en settings los flags
-- configurados de ambas tarifas; si falta la fila/flag/importe, CONFIGURATION_MISSING.

-- APPROVE: una llamada separada tras el toque explícito de Confirmar; volver a validar el guard
-- y resolver por evento+token exactos. No aceptar participant_id, categoría ni importe del cliente.
-- Bloquear la fila exacta de participante y la fila de inscription_settings del evento; bajo esos
-- locks, comprobar el estado y elegir en servidor el precio aplicable. Para una transición nueva:
--   * p_make_vip=false: derivar el campo price_* desde participants.price_category (local,
--     general o raifd); bloquear si su flag correspondiente no es TRUE, aunque el importe sea >0.
--     Usar ese price_*; su valor 0 es válido solo con el flag TRUE.
--   * p_make_vip=true: comprobar price_vip_configured IS TRUE y usar price_vip. No exigir el
--     flag base para esta elección; VIP sustituye la tarifa base, nunca se suma.
--   * Un flag FALSE/NULL o importe ausente => CONFIGURATION_MISSING, sin escritura parcial,
--     sin defaults y sin suponer gratuidad.
-- Confirmar solo status='active' y confirmation_status='preinscrito'. Guardar categoría/importe
-- calculados en servidor (CUP), is_vip, confirmation_status, confirmed_at y confirmed_by en
-- una transacción. Para VIP, serializar el acceso a la cuota bajo el lock de settings y aumentar
-- vip_used una sola vez, después de validar vip_quota.
-- Idempotencia antes de exigir flags/precio para una transición nueva: ya confirmado con la misma
-- decisión VIP devuelve el resultado guardado sin UPDATE ni consumo adicional de cupo; decisión
-- distinta devuelve CONFLICT. Otros estados: INELIGIBLE.

-- INVARIANTE DE ALCANCE DE PRECIOS:
-- Solo Inscription Admin puede configurar o editar las cuatro tarifas. No cambiar el gate ni
-- añadir a Inscription Ops, Finance u otros scopes como administradores de precios. El guard
-- RPC de revisión/aprobación permite inscription_admin/inscription_ops, pero eso no otorga permiso
-- para editar precios. No se modifica la autorización de la pantalla/precio existente en este PR.

-- PRUEBAS FUTURAS EN POSTGRES/RLS (no cubiertas por los mocks locales): roles/grants reales,
-- guard exacto, cero configurado/no configurado, flags de las cuatro categorías, default de filas
-- históricas, cambio de flag entre lookup y aprobación, no elegibilidad, carrera por última plaza,
-- idempotencia en transacciones concurrentes y regresión de Check-in.
-- Este archivo debe permanecer en supabase/proposals; nunca mover a supabase/migrations sin una
-- revisión/aprobación separada y pruebas en un entorno aislado autorizado.

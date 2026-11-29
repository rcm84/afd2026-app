export const QR_REVIEW_MIGRATION_APPROVED = false;

const UUID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const SAFE_ERROR_CODES = [
  'UNAUTHENTICATED',
  'FORBIDDEN',
  'INVALID_QR',
  'NOT_FOUND',
  'CONFIGURATION_MISSING',
  'INVALID_PRICE_CATEGORY',
  'PARTICIPANT_INELIGIBLE',
  'VIP_QUOTA_EXHAUSTED',
  'ALREADY_CONFIRMED',
  'CONFLICT',
];

const LOOKUP_FIELDS = [
  'result',
  'registration_number',
  'full_name',
  'status',
  'confirmation_status',
  'price_category',
  'is_vip',
  'expected_amount_cup',
  'vip_amount_cup',
  'currency',
];

const APPROVAL_FIELDS = [
  'result',
  'registration_number',
  'confirmation_status',
  'price_category',
  'is_vip',
  'amount_due',
  'currency',
];

export function isQrReviewEnabled(buildFlag, migrationApproved = QR_REVIEW_MIGRATION_APPROVED) {
  return migrationApproved === true && buildFlag === 'true';
}

export function canReviewRegistrationQr(access, verifiedCoordinatorScope = false) {
  if (!access || typeof access !== 'object') return false;
  if (access.coordinator === true) return verifiedCoordinatorScope === true;
  return access.inscriptionAdmin === true || access.inscriptionOps === true;
}

export function parseRegistrationQr(payload, expectedEventId) {
  if (typeof payload !== 'string' || typeof expectedEventId !== 'string') {
    return {ok: false, error: 'INVALID_QR'};
  }

  const parts = payload.split(':');
  if (
    parts.length !== 3 ||
    parts[0] !== 'AFD1' ||
    !UUID_PATTERN.test(parts[1] || '') ||
    !UUID_PATTERN.test(parts[2] || '') ||
    !UUID_PATTERN.test(expectedEventId)
  ) {
    return {ok: false, error: 'INVALID_QR'};
  }

  if (parts[1].toLowerCase() !== expectedEventId.toLowerCase()) {
    return {ok: false, error: 'INVALID_QR'};
  }

  return {ok: true, token: parts[2].toLowerCase()};
}

function safeErrorCode(error) {
  const message = typeof error?.message === 'string' ? error.message : '';
  return SAFE_ERROR_CODES.find((code) => message.includes(code)) || 'BACKEND_UNAVAILABLE';
}

function pickFields(value, fields) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return Object.fromEntries(fields.filter((field) => Object.hasOwn(value, field)).map((field) => [field, value[field]]));
}

function unwrapRpcResponse(data, fields, acceptedResults) {
  const value = pickFields(data, fields);
  if (!value) return {ok: false, error: 'BACKEND_UNAVAILABLE'};
  if (value.result === 'not_found') return {ok: false, error: 'NOT_FOUND'};
  if (!acceptedResults.includes(value.result)) return {ok: false, error: 'BACKEND_UNAVAILABLE'};
  return {ok: true, value};
}

/**
 * A short-lived, in-memory action pair for the QR panel. The raw QR and token
 * are never persisted, logged, placed in a URL, or returned to the UI.
 * `lookup` only invokes lookup_registration_qr; mutation is a separate call
 * that must be triggered by an explicit user action.
 */
export function createRegistrationQrActions(client, eventId, {enabled = false, canReview = false} = {}) {
  let pendingToken = null;

  return {
    async lookup(payload) {
      pendingToken = null;
      if (canReview !== true) return {ok: false, error: 'FORBIDDEN'};
      if (enabled !== true) return {ok: false, error: 'FEATURE_DISABLED'};
      const parsed = parseRegistrationQr(payload, eventId);
      if (!parsed.ok) return parsed;

      try {
        const {data, error} = await client.rpc('lookup_registration_qr', {
          p_event: eventId,
          p_qr_token: parsed.token,
        });
        if (error) return {ok: false, error: safeErrorCode(error)};

        const normalized = unwrapRpcResponse(data, LOOKUP_FIELDS, ['found']);
        if (!normalized.ok) return normalized;
        pendingToken = parsed.token;
        return {ok: true, participant: normalized.value};
      } catch (error) {
        return {ok: false, error: safeErrorCode(error)};
      }
    },

    async confirm(makeVip) {
      if (canReview !== true) return {ok: false, error: 'FORBIDDEN'};
      if (enabled !== true) return {ok: false, error: 'FEATURE_DISABLED'};
      if (typeof makeVip !== 'boolean') return {ok: false, error: 'INVALID_REQUEST'};
      if (!pendingToken) return {ok: false, error: 'QR_NOT_LOOKED_UP'};

      try {
        const {data, error} = await client.rpc('approve_registration_qr', {
          p_event: eventId,
          p_qr_token: pendingToken,
          p_make_vip: makeVip,
        });
        if (error) return {ok: false, error: safeErrorCode(error)};

        const normalized = unwrapRpcResponse(data, APPROVAL_FIELDS, ['confirmed', 'already_confirmed']);
        if (!normalized.ok) return normalized;
        pendingToken = null;
        return {ok: true, approval: normalized.value};
      } catch (error) {
        return {ok: false, error: safeErrorCode(error)};
      }
    },

    clear() {
      pendingToken = null;
    },
  };
}

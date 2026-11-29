import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {
  canReviewRegistrationQr,
  createRegistrationQrActions as createQrActions,
  isQrReviewEnabled,
  parseRegistrationQr,
  QR_REVIEW_MIGRATION_APPROVED,
} from '../src/features/team/registrationQrReview.js';

// Solo fixtures inventados. Este mock NO ejecuta Postgres, RLS ni las funciones remotas.
const EVENT = '11111111-1111-4111-8111-111111111111';
const TOKEN_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const TOKEN_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const TOKEN_OTHER_EVENT = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const EVENT_OTHER = '22222222-2222-4222-8222-222222222222';
const QR_A = `AFD1:${EVENT}:${TOKEN_A}`;
const createRegistrationQrActions = (client, eventId, options = {}) =>
  createQrActions(client, eventId, {enabled: true, canReview: true, ...options});
const ALLOWED_LOOKUP_FIELDS = [
  'result', 'registration_number', 'full_name', 'status', 'confirmation_status',
  'price_category', 'is_vip', 'expected_amount_cup', 'vip_amount_cup', 'currency',
].sort();

const clone = (value) => JSON.parse(JSON.stringify(value));
const CONFIGURED_PRICE_FLAGS = [
  'price_local_configured',
  'price_general_configured',
  'price_raifd_configured',
  'price_vip_configured',
];

function syntheticParticipant(token, registrationNumber, priceCategory = 'local') {
  return {
    id: `synthetic-id-${registrationNumber}`,
    event_id: EVENT,
    qr_token: token,
    registration_number: registrationNumber,
    full_name: `Persona sintética ${registrationNumber}`,
    status: 'active',
    confirmation_status: 'preinscrito',
    price_category: priceCategory,
    is_vip: false,
    amount_due: 0,
    confirmed_at: null,
    confirmed_by: null,
    carnet_identidad: '00000000000',
    whatsapp: '+00000000000',
  };
}

function makeMockServer({
  participants,
  settingsAvailable = true,
  priceOverrides = {},
  configuredFlags = [],
} = {}) {
  const rows = participants ? clone(participants) : [
    syntheticParticipant(TOKEN_A, 101, 'local'),
    syntheticParticipant(TOKEN_B, 102, 'general'),
  ];
  let settings = settingsAvailable ? {
    event_id: EVENT,
    price_local: 100,
    price_general: 200,
    price_raifd: 150,
    price_vip: 275,
    price_local_configured: false,
    price_general_configured: false,
    price_raifd_configured: false,
    price_vip_configured: false,
    vip_used: 0,
    vip_quota: 100,
    ...priceOverrides,
  } : null;
  // Mapea el diseño propuesto; estos mocks no validan un esquema ni RLS reales.
  if (settings) {
    for (const flag of configuredFlags) {
      if (CONFIGURED_PRICE_FLAGS.includes(flag)) settings[flag] = true;
    }
  }
  const calls = [];
  const memberships = [
    {event_id: EVENT, user_id: 'admin', active: true},
    {event_id: EVENT, user_id: 'ops', active: true},
    {event_id: EVENT, user_id: 'general', active: true},
    {event_id: EVENT, user_id: 'inactive', active: false},
    {event_id: EVENT, user_id: 'coordinator', active: true},
    {event_id: EVENT_OTHER, user_id: 'other-event', active: true},
  ];
  const commissions = [
    {id: 'commission-admin', event_id: EVENT, scope: 'inscription_admin'},
    {id: 'commission-ops', event_id: EVENT, scope: 'inscription_ops'},
    {id: 'commission-general', event_id: EVENT, scope: 'general'},
    {id: 'commission-other', event_id: EVENT_OTHER, scope: 'inscription_admin'},
  ];
  const commissionMembers = [
    {event_id: EVENT, user_id: 'admin', commission_id: 'commission-admin'},
    {event_id: EVENT, user_id: 'ops', commission_id: 'commission-ops'},
    {event_id: EVENT, user_id: 'general', commission_id: 'commission-general'},
    {event_id: EVENT, user_id: 'inactive', commission_id: 'commission-admin'},
    {event_id: EVENT_OTHER, user_id: 'other-event', commission_id: 'commission-other'},
  ];
  let approvalQueue = Promise.resolve();
  let logicalClock = 0;

  function authError(auth, eventId) {
    if (!auth?.userId || auth.anonymous) return 'UNAUTHENTICATED';
    const active = memberships.some((m) => m.event_id === eventId && m.user_id === auth.userId && m.active);
    if (!active) return 'FORBIDDEN';
    const allowedScope = commissionMembers.some((m) => {
      if (m.event_id !== eventId || m.user_id !== auth.userId) return false;
      return commissions.some((c) => c.event_id === eventId && c.id === m.commission_id &&
        ['inscription_admin', 'inscription_ops'].includes(c.scope));
    });
    return allowedScope ? null : 'FORBIDDEN';
  }

  function price(category) {
    if (!settings) return null;
    const mapping = {
      local: {amount: 'price_local', configured: 'price_local_configured'},
      general: {amount: 'price_general', configured: 'price_general_configured'},
      raifd: {amount: 'price_raifd', configured: 'price_raifd_configured'},
      vip: {amount: 'price_vip', configured: 'price_vip_configured'},
    }[category];
    if (!mapping || settings[mapping.configured] !== true) return null;
    const amount = settings[mapping.amount];
    return typeof amount === 'number' && Number.isFinite(amount) && amount >= 0 ? amount : null;
  }

  function lookup(args) {
    const participant = rows.find((p) => p.event_id === args.p_event && p.qr_token === args.p_qr_token);
    if (!participant) return {data: {result: 'not_found'}, error: null};
    if (!settings) return {data: null, error: {message: 'CONFIGURATION_MISSING'}};
    const categoryPrice = price(participant.is_vip ? 'vip' : participant.price_category);
    const vipPrice = price('vip');
    const isPreRegistration = participant.status === 'active' && participant.confirmation_status === 'preinscrito';
    if (isPreRegistration && categoryPrice == null) {
      return {data: null, error: {message: 'CONFIGURATION_MISSING'}};
    }
    const expected = participant.confirmation_status === 'confirmado'
      ? participant.amount_due
      : categoryPrice;
    return {
      data: {
        result: 'found',
        registration_number: participant.registration_number,
        full_name: participant.full_name,
        status: participant.status,
        confirmation_status: participant.confirmation_status,
        price_category: participant.price_category,
        is_vip: participant.is_vip,
        expected_amount_cup: expected,
        vip_amount_cup: vipPrice,
        currency: 'CUP',
      },
      error: null,
    };
  }

  function approve(args) {
    const participant = rows.find((p) => p.event_id === args.p_event && p.qr_token === args.p_qr_token);
    if (!participant) return {data: null, error: {message: 'NOT_FOUND'}};
    if (participant.confirmation_status === 'confirmado') {
      if (participant.is_vip === args.p_make_vip) {
        return {data: {
          result: 'already_confirmed',
          registration_number: participant.registration_number,
          confirmation_status: participant.confirmation_status,
          price_category: participant.price_category,
          is_vip: participant.is_vip,
          amount_due: participant.amount_due,
          currency: 'CUP',
        }, error: null};
      }
      return {data: null, error: {message: 'CONFLICT'}};
    }
    if (!settings) return {data: null, error: {message: 'CONFIGURATION_MISSING'}};
    if (participant.status !== 'active') return {data: null, error: {message: 'PARTICIPANT_INELIGIBLE'}};
    if (participant.confirmation_status !== 'preinscrito') {
      return {data: null, error: {message: 'PARTICIPANT_INELIGIBLE'}};
    }
    if (participant.is_vip) return {data: null, error: {message: 'CONFLICT'}};

    const category = args.p_make_vip ? 'vip' : participant.price_category;
    if (!['local', 'general', 'raifd', 'vip'].includes(category)) {
      return {data: null, error: {message: 'INVALID_PRICE_CATEGORY'}};
    }
    const amount = price(category);
    if (amount == null) return {data: null, error: {message: 'CONFIGURATION_MISSING'}};
    if (args.p_make_vip && settings.vip_used >= 100) {
      return {data: null, error: {message: 'VIP_QUOTA_EXHAUSTED'}};
    }

    if (args.p_make_vip) settings.vip_used += 1;
    participant.confirmation_status = 'confirmado';
    participant.is_vip = args.p_make_vip;
    participant.price_category = category;
    participant.amount_due = amount;
    participant.confirmed_at = `synthetic-time-${++logicalClock}`;
    participant.confirmed_by = 'synthetic-operator';
    return {data: {
      result: 'confirmed',
      registration_number: participant.registration_number,
      confirmation_status: participant.confirmation_status,
      price_category: participant.price_category,
      is_vip: participant.is_vip,
      amount_due: participant.amount_due,
      currency: 'CUP',
    }, error: null};
  }

  function client(auth) {
    return {
      rpc(name, args) {
        calls.push({name, args: clone(args)});
        const denied = authError(auth, args?.p_event);
        if (denied) return Promise.resolve({data: null, error: {message: denied}});
        if (name === 'lookup_registration_qr') return Promise.resolve(lookup(args));
        if (name === 'approve_registration_qr') {
          const run = approvalQueue.then(() => approve(args), () => approve(args));
          approvalQueue = run.then(() => undefined, () => undefined);
          return run;
        }
        return Promise.resolve({data: null, error: {message: 'BACKEND_UNAVAILABLE'}});
      },
    };
  }

  return {
    client,
    calls,
    rows,
    setPriceConfigured(flag, isConfigured) {
      if (!settings || !CONFIGURED_PRICE_FLAGS.includes(flag)) return;
      settings[flag] = isConfigured === true;
    },
    get settings() { return settings; },
    set settings(value) { settings = value; },
  };
}

function makeConfiguredMockServer(options = {}) {
  return makeMockServer({configuredFlags: CONFIGURED_PRICE_FLAGS, ...options});
}

test('MOCK únicamente: estos casos no prueban Postgres, RLS ni el backend remoto', () => {
  assert.equal(QR_REVIEW_MIGRATION_APPROVED, false);
  assert.equal(isQrReviewEnabled('true'), false);
  assert.equal(isQrReviewEnabled('true', true), true);
  assert.equal(isQrReviewEnabled('false', true), false);
});

test('el flag apagado y la falta de alcance bloquean el helper sin llamar RPC', async () => {
  const calls = [];
  const client = {async rpc(name, args) { calls.push({name, args}); return {data: null, error: null}; }};
  const disabled = createQrActions(client, EVENT, {enabled: false, canReview: true});
  assert.deepEqual(await disabled.lookup(QR_A), {ok: false, error: 'FEATURE_DISABLED'});
  assert.deepEqual(await disabled.confirm(false), {ok: false, error: 'FEATURE_DISABLED'});

  const noScope = createQrActions(client, EVENT, {enabled: true, canReview: false});
  assert.deepEqual(await noScope.lookup(QR_A), {ok: false, error: 'FORBIDDEN'});
  assert.deepEqual(await noScope.confirm(false), {ok: false, error: 'FORBIDDEN'});
  assert.deepEqual(calls, []);
});

test('la defensa frontend permite solo Inscription Admin/Ops o scope de coordinador verificado', () => {
  assert.equal(canReviewRegistrationQr({inscriptionAdmin: true}), true);
  assert.equal(canReviewRegistrationQr({inscriptionOps: true}), true);
  assert.equal(canReviewRegistrationQr({financeAdmin: true}), false);
  assert.equal(canReviewRegistrationQr({coordinator: true}, false), false);
  assert.equal(canReviewRegistrationQr({coordinator: true}, true), true);
  assert.equal(canReviewRegistrationQr(null, true), false);
});

test('los errores RPC se reducen a códigos seguros y excepciones no filtran detalle interno', async () => {
  const forbidden = createRegistrationQrActions({
    async rpc() { return {data: null, error: {message: 'FORBIDDEN private diagnostic'}}; },
  }, EVENT);
  assert.deepEqual(await forbidden.lookup(QR_A), {ok: false, error: 'FORBIDDEN'});

  const unknown = createRegistrationQrActions({
    async rpc() { throw new Error('sensitive backend stack detail'); },
  }, EVENT);
  assert.deepEqual(await unknown.lookup(QR_A), {ok: false, error: 'BACKEND_UNAVAILABLE'});

  const approval = createRegistrationQrActions({
    async rpc(name) {
      if (name === 'lookup_registration_qr') return {data: {result: 'found'}, error: null};
      return {data: null, error: {message: 'database diagnostic not for UI'}};
    },
  }, EVENT);
  assert.equal((await approval.lookup(QR_A)).ok, true);
  assert.deepEqual(await approval.confirm(false), {ok: false, error: 'BACKEND_UNAVAILABLE'});
});

test('parse valida formato exacto, UUID y evento antes de llamar RPC', () => {
  assert.deepEqual(parseRegistrationQr(QR_A, EVENT), {ok: true, token: TOKEN_A});
  assert.equal(parseRegistrationQr(`AFD1:${EVENT}:${TOKEN_A}:extra`, EVENT).error, 'INVALID_QR');
  assert.equal(parseRegistrationQr(`BAD:${EVENT}:${TOKEN_A}`, EVENT).error, 'INVALID_QR');
  assert.equal(parseRegistrationQr(`AFD1:${EVENT_OTHER}:${TOKEN_A}`, EVENT).error, 'INVALID_QR');
  assert.equal(parseRegistrationQr('AFD1:not-a-uuid:token', EVENT).error, 'INVALID_QR');
});

test('lookup manda solo evento+token y devuelve una lista permitida sin token/ID/PII', async () => {
  const calls = [];
  const mockClient = {
    async rpc(name, args) {
      calls.push({name, args});
      return {data: {
        result: 'found', registration_number: 101, full_name: 'Nombre sintético', status: 'active',
        confirmation_status: 'preinscrito', price_category: 'local', is_vip: false,
        expected_amount_cup: 100, vip_amount_cup: 275, currency: 'CUP',
        id: 'private-id', qr_token: TOKEN_A, carnet_identidad: '00000000000', whatsapp: '+00000000000',
      }, error: null};
    },
  };
  const actions = createRegistrationQrActions(mockClient, EVENT);
  const result = await actions.lookup(QR_A);

  assert.equal(result.ok, true);
  assert.deepEqual(calls, [{name: 'lookup_registration_qr', args: {p_event: EVENT, p_qr_token: TOKEN_A}}]);
  assert.deepEqual(Object.keys(result.participant).sort(), ALLOWED_LOOKUP_FIELDS);
  assert.equal(JSON.stringify(result).includes(TOKEN_A), false);
  assert.equal('carnet_identidad' in result.participant, false);
  assert.equal('id' in result.participant, false);
});

test('escanear solo ejecuta lookup; la mutación requiere una llamada separada de confirmación', async () => {
  const db = makeConfiguredMockServer();
  const actions = createRegistrationQrActions(db.client({userId: 'ops'}), EVENT);
  const lookup = await actions.lookup(QR_A);
  assert.equal(lookup.ok, true);
  assert.deepEqual(db.calls.map((call) => call.name), ['lookup_registration_qr']);
  assert.equal(db.rows[0].confirmation_status, 'preinscrito');

  const confirmed = await actions.confirm(false);
  assert.equal(confirmed.ok, true);
  assert.deepEqual(db.calls.map((call) => call.name), ['lookup_registration_qr', 'approve_registration_qr']);
  assert.equal(db.rows[0].confirmation_status, 'confirmado');
});

test('los cuatro flags parten false para datos históricos y bloquean aunque exista settings', async () => {
  const db = makeMockServer({configuredFlags: []});
  assert.ok(CONFIGURED_PRICE_FLAGS.every((flag) => db.settings[flag] === false));

  const result = await createRegistrationQrActions(db.client({userId: 'admin'}), EVENT).lookup(QR_A);
  assert.equal(result.ok, false);
  assert.equal(result.error, 'CONFIGURATION_MISSING');
  assert.equal(db.rows[0].confirmation_status, 'preinscrito');
});

test('un precio configurado de 0 CUP es válido y se confirma sin convertirlo en falta de configuración', async () => {
  const db = makeMockServer({
    priceOverrides: {price_local: 0},
    configuredFlags: CONFIGURED_PRICE_FLAGS,
  });
  const actions = createRegistrationQrActions(db.client({userId: 'ops'}), EVENT);
  const lookup = await actions.lookup(QR_A);
  assert.equal(lookup.ok, true);
  assert.equal(lookup.participant.expected_amount_cup, 0);
  const confirmed = await actions.confirm(false);
  assert.equal(confirmed.ok, true);
  assert.equal(confirmed.approval.amount_due, 0);
  assert.equal(db.rows[0].amount_due, 0);
  assert.equal(db.settings.price_local, 0);
});

test('un valor numérico 0 por defecto no cuenta como configuración explícita aunque exista la fila', async () => {
  const db = makeMockServer({
    priceOverrides: {price_local: 0},
    configuredFlags: ['price_general_configured', 'price_raifd_configured', 'price_vip_configured'],
  });
  const actions = createRegistrationQrActions(db.client({userId: 'ops'}), EVENT);
  const lookup = await actions.lookup(QR_A);

  assert.ok(db.settings);
  assert.equal(db.settings.price_local, 0);
  assert.equal(lookup.ok, false);
  assert.equal(lookup.error, 'CONFIGURATION_MISSING');
  assert.equal(db.rows[0].confirmation_status, 'preinscrito');
  assert.equal(db.calls.length, 1);
});

test('cada categoría base bloquea por su propio flag aun si su importe es positivo', async () => {
  const categories = [
    ['local', 'price_local_configured'],
    ['general', 'price_general_configured'],
    ['raifd', 'price_raifd_configured'],
  ];
  for (const [category, missingFlag] of categories) {
    const db = makeMockServer({
      participants: [syntheticParticipant(TOKEN_A, 101, category)],
      configuredFlags: CONFIGURED_PRICE_FLAGS.filter((flag) => flag !== missingFlag),
    });
    const result = await createRegistrationQrActions(db.client({userId: 'ops'}), EVENT).lookup(QR_A);
    assert.ok(db.settings[missingFlag] === false);
    assert.ok(db.settings[{local: 'price_local', general: 'price_general', raifd: 'price_raifd'}[category]] > 0);
    assert.equal(result.ok, false);
    assert.equal(result.error, 'CONFIGURATION_MISSING');
  }
});

test('la falta de precio VIP no bloquea la tarifa base cuando esta sí está configurada', async () => {
  const db = makeMockServer({configuredFlags: ['price_local_configured']});
  const actions = createRegistrationQrActions(db.client({userId: 'ops'}), EVENT);
  const lookup = await actions.lookup(QR_A);
  assert.equal(lookup.ok, true);
  assert.equal(lookup.participant.expected_amount_cup, 100);
  assert.equal(lookup.participant.vip_amount_cup, null);
  const confirmed = await actions.confirm(false);
  assert.equal(confirmed.ok, true);
  assert.equal(db.rows[0].amount_due, 100);
  assert.equal(db.settings.vip_used, 0);
});

test('la aprobación vuelve a validar la configuración explícita en el servidor', async () => {
  const db = makeConfiguredMockServer();
  const actions = createRegistrationQrActions(db.client({userId: 'admin'}), EVENT);
  assert.equal((await actions.lookup(QR_A)).ok, true);
  db.setPriceConfigured('price_local_configured', false);

  const approval = await actions.confirm(false);
  assert.equal(approval.ok, false);
  assert.equal(approval.error, 'CONFIGURATION_MISSING');
  assert.equal(db.rows[0].confirmation_status, 'preinscrito');
  assert.equal(db.rows[0].amount_due, 0);
});

test('VIP usa su propio flag e importe sin exigir el flag de la categoría base al aprobar', async () => {
  const db = makeConfiguredMockServer();
  const actions = createRegistrationQrActions(db.client({userId: 'admin'}), EVENT);
  assert.equal((await actions.lookup(QR_A)).ok, true);
  db.setPriceConfigured('price_local_configured', false);

  const approval = await actions.confirm(true);
  assert.equal(approval.ok, true);
  assert.equal(approval.approval.price_category, 'vip');
  assert.equal(approval.approval.amount_due, db.settings.price_vip);
  assert.equal(db.settings.vip_used, 1);
});

test('VIP bloquea si su flag deja de estar configurado aunque exista una tarifa numérica', async () => {
  const db = makeConfiguredMockServer();
  const actions = createRegistrationQrActions(db.client({userId: 'ops'}), EVENT);
  assert.equal((await actions.lookup(QR_A)).ok, true);
  db.setPriceConfigured('price_vip_configured', false);

  const approval = await actions.confirm(true);
  assert.equal(approval.ok, false);
  assert.equal(approval.error, 'CONFIGURATION_MISSING');
  assert.equal(db.rows[0].confirmation_status, 'preinscrito');
  assert.equal(db.settings.vip_used, 0);
});

test('sin fila de settings se bloquea lookup/aprobación y no se crean defaults', async () => {
  const missing = makeMockServer({settingsAvailable: false});
  const missingActions = createRegistrationQrActions(missing.client({userId: 'admin'}), EVENT);
  const lookup = await missingActions.lookup(QR_A);
  assert.equal(lookup.ok, false);
  assert.equal(lookup.error, 'CONFIGURATION_MISSING');
  assert.equal(missing.settings, null);
  assert.equal(missing.rows[0].confirmation_status, 'preinscrito');

  const removed = makeConfiguredMockServer();
  const actions = createRegistrationQrActions(removed.client({userId: 'ops'}), EVENT);
  assert.equal((await actions.lookup(QR_A)).ok, true);
  removed.settings = null;
  const approval = await actions.confirm(false);
  assert.equal(approval.ok, false);
  assert.equal(approval.error, 'CONFIGURATION_MISSING');
  assert.equal(removed.settings, null);
  assert.equal(removed.rows[0].confirmation_status, 'preinscrito');
  assert.equal(removed.rows[0].amount_due, 0);
});

test('guard mock deniega anónimo, membresía inactiva, general y coordinator sin scope', async () => {
  const db = makeConfiguredMockServer();
  for (const auth of [
    {userId: 'admin', anonymous: true},
    {userId: 'inactive'},
    {userId: 'general'},
    {userId: 'coordinator'},
    {userId: 'other-event'},
  ]) {
    const result = await createRegistrationQrActions(db.client(auth), EVENT).lookup(QR_A);
    assert.equal(result.ok, false);
    assert.ok(['UNAUTHENTICATED', 'FORBIDDEN'].includes(result.error));
  }
  assert.equal(db.calls.length, 5);
});

test('guard mock permite scopes exactos admin y ops con membresía activa', async () => {
  const db = makeConfiguredMockServer();
  for (const userId of ['admin', 'ops']) {
    const result = await createRegistrationQrActions(db.client({userId}), EVENT).lookup(QR_A);
    assert.equal(result.ok, true);
  }
});

test('token/evento inexistentes no provocan lookup amplio y el token inválido no llega a RPC', async () => {
  const db = makeConfiguredMockServer();
  const actions = createRegistrationQrActions(db.client({userId: 'admin'}), EVENT);
  const invalid = await actions.lookup(`AFD1:${EVENT}:${TOKEN_A}:tail`);
  assert.equal(invalid.error, 'INVALID_QR');
  assert.equal(db.calls.length, 0);

  const otherToken = await actions.lookup(`AFD1:${EVENT}:${TOKEN_OTHER_EVENT}`);
  assert.equal(otherToken.error, 'NOT_FOUND');
  assert.deepEqual(db.calls[0], {name: 'lookup_registration_qr', args: {p_event: EVENT, p_qr_token: TOKEN_OTHER_EVENT}});
});

test('la repetición idéntica es idempotente; VIP sustituye precio base y consume una plaza', async () => {
  const db = makeConfiguredMockServer();
  const firstActions = createRegistrationQrActions(db.client({userId: 'admin'}), EVENT);
  assert.equal((await firstActions.lookup(QR_A)).ok, true);
  const first = await firstActions.confirm(true);
  assert.equal(first.ok, true);
  assert.equal(first.approval.result, 'confirmed');
  assert.equal(first.approval.price_category, 'vip');
  assert.equal(first.approval.amount_due, 275);
  assert.notEqual(first.approval.amount_due, db.settings.price_local + db.settings.price_vip);
  assert.equal(db.settings.vip_used, 1);
  const originalTimestamp = db.rows[0].confirmed_at;

  const retryActions = createRegistrationQrActions(db.client({userId: 'ops'}), EVENT);
  assert.equal((await retryActions.lookup(QR_A)).ok, true);
  const retry = await retryActions.confirm(true);
  assert.equal(retry.ok, true);
  assert.equal(retry.approval.result, 'already_confirmed');
  assert.equal(retry.approval.amount_due, 275);
  assert.equal(db.settings.vip_used, 1);
  assert.equal(db.rows[0].confirmed_at, originalTimestamp);
});

test('un reintento ya confirmado mantiene resultado estable aunque cambie el flag de precio', async () => {
  const db = makeConfiguredMockServer();
  const firstActions = createRegistrationQrActions(db.client({userId: 'admin'}), EVENT);
  await firstActions.lookup(QR_A);
  assert.equal((await firstActions.confirm(true)).ok, true);
  const originalTimestamp = db.rows[0].confirmed_at;
  db.setPriceConfigured('price_vip_configured', false);

  const retry = await db.client({userId: 'ops'}).rpc('approve_registration_qr', {
    p_event: EVENT,
    p_qr_token: TOKEN_A,
    p_make_vip: true,
  });
  assert.equal(retry.data.result, 'already_confirmed');
  assert.equal(retry.data.amount_due, 275);
  assert.equal(db.settings.vip_used, 1);
  assert.equal(db.rows[0].confirmed_at, originalTimestamp);
});

test('una decisión VIP distinta tras confirmar produce conflicto sin mutación', async () => {
  const db = makeConfiguredMockServer();
  const first = createRegistrationQrActions(db.client({userId: 'admin'}), EVENT);
  await first.lookup(QR_A);
  assert.equal((await first.confirm(true)).ok, true);
  const timestamp = db.rows[0].confirmed_at;

  const second = createRegistrationQrActions(db.client({userId: 'ops'}), EVENT);
  await second.lookup(QR_A);
  const conflict = await second.confirm(false);
  assert.equal(conflict.ok, false);
  assert.equal(conflict.error, 'CONFLICT');
  assert.equal(db.rows[0].confirmed_at, timestamp);
  assert.equal(db.settings.vip_used, 1);
});

test('al llegar a 100 se bloquea solo VIP; una confirmación no VIP sigue disponible', async () => {
  const db = makeConfiguredMockServer({priceOverrides: {vip_used: 100}});
  const nonVip = createRegistrationQrActions(db.client({userId: 'ops'}), EVENT);
  assert.equal((await nonVip.lookup(QR_A)).ok, true);
  const confirmed = await nonVip.confirm(false);
  assert.equal(confirmed.ok, true);
  assert.equal(db.rows[0].confirmation_status, 'confirmado');
  assert.equal(db.rows[0].is_vip, false);
  assert.equal(db.settings.vip_used, 100);

  const vip = createRegistrationQrActions(db.client({userId: 'admin'}), EVENT);
  assert.equal((await vip.lookup(`AFD1:${EVENT}:${TOKEN_B}`)).ok, true);
  const rejected = await vip.confirm(true);
  assert.equal(rejected.ok, false);
  assert.equal(rejected.error, 'VIP_QUOTA_EXHAUSTED');
  assert.equal(db.rows[1].confirmation_status, 'preinscrito');
  assert.equal(db.settings.vip_used, 100);
});

test('carrera mock por el último cupo VIP solo permite una aprobación', async () => {
  const db = makeConfiguredMockServer({priceOverrides: {vip_used: 99}});
  const admin = createRegistrationQrActions(db.client({userId: 'admin'}), EVENT);
  const ops = createRegistrationQrActions(db.client({userId: 'ops'}), EVENT);
  await Promise.all([admin.lookup(QR_A), ops.lookup(`AFD1:${EVENT}:${TOKEN_B}`)]);
  const results = await Promise.all([admin.confirm(true), ops.confirm(true)]);
  assert.equal(results.filter((result) => result.ok).length, 1);
  assert.equal(results.filter((result) => result.error === 'VIP_QUOTA_EXHAUSTED').length, 1);
  assert.equal(db.settings.vip_used, 100);
  assert.equal(db.rows.filter((row) => row.is_vip).length, 1);
});

test('SQL RPC propuesto: funciones separadas, exact lookup, mínimos datos y sin cambios RLS/Check-in', () => {
  const proposalPath = 'supabase/proposals/UNAPPLIED_registration_qr_rpc_contract.sql';
  const sql = readFileSync(proposalPath, 'utf8');
  const sqlBody = sql.replace(/--[^\n]*/g, ' ');
  assert.equal(proposalPath.includes('/migrations/'), false);
  assert.match(sql.split('\n')[0], /NO EJECUTAR SIN REVISIÓN Y AUTORIZACIÓN EXPLÍCITA/i);
  assert.equal((sqlBody.match(/CREATE FUNCTION public\./g) || []).length, 2);
  assert.match(sqlBody, /CREATE FUNCTION public\.lookup_registration_qr/);
  assert.match(sqlBody, /CREATE FUNCTION public\.approve_registration_qr/);
  assert.doesNotMatch(sqlBody, /\bALTER\s+TABLE\b|\bCREATE\s+POLICY\b|\bALTER\s+POLICY\b/i);
  for (const flag of CONFIGURED_PRICE_FLAGS) {
    assert.ok(sql.includes(flag), `${flag} must be referenced`);
  }
  assert.match(sqlBody, /REVOKE ALL ON FUNCTION public\.lookup_registration_qr/);
  assert.match(sqlBody, /GRANT EXECUTE ON FUNCTION public\.lookup_registration_qr.*TO authenticated/s);
  assert.match(sqlBody, /REVOKE ALL ON FUNCTION public\.approve_registration_qr/);
  assert.match(sqlBody, /GRANT EXECUTE ON FUNCTION public\.approve_registration_qr.*TO authenticated/s);
  assert.doesNotMatch(sqlBody, /confirm_participant|get_checkin_manifest|submit_checkin/i);

  const lookup = sql.match(/CREATE FUNCTION public\.lookup_registration_qr\([\s\S]*?END;\n\$function\$;/)?.[0] || '';
  const approval = sql.match(/CREATE FUNCTION public\.approve_registration_qr\([\s\S]*?END;\n\$function\$;/)?.[0] || '';
  assert.ok(lookup && approval, 'both function bodies must exist in this review draft');
  for (const body of [lookup, approval]) {
    assert.match(body, /auth\.uid\(\)/);
    assert.match(body, /auth\.jwt\(\).*is_anonymous/);
    assert.match(body, /event_memberships/);
    assert.match(body, /em\.active IS TRUE/);
    assert.match(body, /commission_members/);
    assert.match(body, /commissions/);
    assert.match(body, /scope IN \('inscription_admin', 'inscription_ops'\)/);
    assert.match(body, /cm\.event_id = p_event/);
    assert.match(body, /c\.event_id = p_event/);
  }
  assert.match(lookup, /p\.event_id = p_event[\s\S]*p\.qr_token = p_qr_token/);
  assert.doesNotMatch(lookup, /SELECT\s+p\.\*/i);
  assert.doesNotMatch(lookup, /\b(INSERT|UPDATE|DELETE)\b/i);
  const lookupReturn = lookup.slice(lookup.indexOf('RETURN pg_catalog.jsonb_build_object'));
  assert.doesNotMatch(lookupReturn, /'id'|'qr_token'|'carnet_identidad'|'whatsapp'|'phone'/i);
  assert.match(approval, /FOR UPDATE/);
  assert.match(approval, /FOR SHARE OF em/);
  assert.match(approval, /FOR SHARE OF cm, c/);
  assert.match(approval, /status IS DISTINCT FROM 'active'[\s\S]*confirmation_status IS DISTINCT FROM 'preinscrito'/);
  assert.match(approval, /price_local_configured/);
  assert.match(approval, /price_general_configured/);
  assert.match(approval, /price_raifd_configured/);
  assert.match(approval, /price_vip_configured/);
  assert.match(approval, /vip_used[\s\S]*vip_used >= 100/);
  assert.doesNotMatch(approval, /v_settings\.vip_quota/);
  assert.match(approval, /already_confirmed[\s\S]*CONFLICT/);
});

test('el alcance de edición de precios sigue restringido a Inscription Admin', () => {
  const panel = readFileSync('src/features/team/InscriptionPanel.tsx', 'utf8');
  assert.match(panel, /if \(!isAdmin \|\| !data\.value\) return;/);
  assert.match(panel, /tab === 'precios' && isAdmin/);
});

test('la vista no puede activarse por build flag sin aprobar migration y no referencia la RPC antigua', () => {
  const page = readFileSync('src/features/team/RegistrationQrReviewPage.tsx', 'utf8');
  const helper = readFileSync('src/features/team/registrationQrReview.js', 'utf8');
  const blockedPage = page.slice(
    page.indexOf('export default function RegistrationQrReviewPage'),
    page.indexOf('function RegistrationQrReviewEnabledPage'),
  );
  assert.equal(QR_REVIEW_MIGRATION_APPROVED, false);
  assert.equal(isQrReviewEnabled('true'), false);
  assert.match(page, /Función desactivada/);
  assert.match(page, /flag de la tarifa elegida/i);
  assert.match(page, /confirm_explicitly|confirmExplicitly/);
  assert.match(blockedPage, /isQrReviewEnabled/);
  assert.doesNotMatch(blockedPage, /useTeamAccess|sb\.from|createRegistrationQrActions|\.rpc\s*\(/);
  assert.match(page, /enabled && canReview && eventId[\s\S]*createRegistrationQrActions/);
  assert.match(page, /if \(!enabled \|\| !canReview \|\| !camera \|\| !eventId\)/);
  assert.doesNotMatch(page + helper, /\.rpc\s*\(\s*['"]confirm_participant['"]/);
});

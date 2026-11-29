import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildPriceSettingsPayload,
  canEditRegistrationPrices,
  isMissingPriceConfigurationColumns,
  isPriceConfigured,
  readConfiguredPriceFlags,
  REGISTRATION_PRICE_CATEGORIES,
} from '../src/features/team/registrationPriceConfig.js';

const settings = {
  price_local: 100,
  price_general: 200,
  price_vip: 275,
  price_raifd: 150,
  price_local_configured: false,
  price_general_configured: false,
  price_vip_configured: false,
  price_raifd_configured: false,
};

const allFlagsFalse = Object.fromEntries(REGISTRATION_PRICE_CATEGORIES.map(({key}) => [key, false]));

test('los flags inician false y flags ausentes no representan configuración explícita', () => {
  assert.deepEqual(readConfiguredPriceFlags(undefined), allFlagsFalse);
  assert.deepEqual(readConfiguredPriceFlags(settings), allFlagsFalse);
  assert.equal(isPriceConfigured({price_local: 0}, 'local'), false);
  assert.equal(isPriceConfigured({price_local: 80, price_local_configured: false}, 'local'), false);
  assert.equal(isPriceConfigured({price_local: 0, price_local_configured: true}, 'local'), true);
});

test('un admin puede marcar intencionalmente 0 CUP sin activar otras categorías', () => {
  assert.equal(canEditRegistrationPrices({inscriptionAdmin: true}), true);
  const payload = buildPriceSettingsPayload({
    eventId: 'event-synthetic',
    prices: {local: '0'},
    configuredOverrides: {local: true},
    settings,
    updatedAt: '2026-11-28T12:00:00.000Z',
  });

  assert.equal(payload.price_local, 0);
  assert.equal(payload.price_local_configured, true);
  assert.equal(payload.price_general_configured, false);
  assert.equal(payload.price_vip_configured, false);
  assert.equal(payload.price_raifd_configured, false);
});

test('editar otra tarifa conserva sus flags independientes y no activa los demás', () => {
  const localAlreadyConfigured = {...settings, price_local_configured: true};
  const payload = buildPriceSettingsPayload({
    eventId: 'event-synthetic',
    prices: {general: '350'},
    configuredOverrides: {},
    settings: localAlreadyConfigured,
    updatedAt: '2026-11-28T12:00:00.000Z',
  });

  assert.equal(payload.price_general, 350);
  assert.deepEqual(readConfiguredPriceFlags(payload), {
    local: true,
    general: false,
    vip: false,
    raifd: false,
  });
});

test('una configuración ausente sigue bloqueada aunque haya un importe numérico', () => {
  const unconfigured = {price_local: 0, price_general: 200};
  assert.equal(isPriceConfigured(unconfigured, 'local'), false);
  assert.equal(isPriceConfigured(unconfigured, 'general'), false);
});

test('inscription_ops no puede editar precios; solo inscription_admin tiene ese permiso', () => {
  assert.equal(canEditRegistrationPrices({inscriptionOps: true, inscriptionAdmin: false}), false);
  assert.equal(canEditRegistrationPrices({inscriptionAdmin: false}), false);
  assert.equal(canEditRegistrationPrices({inscriptionAdmin: true, inscriptionOps: false}), true);
});

test('detecta columnas de flags aún no instaladas sin confundir errores ajenos', () => {
  assert.equal(isMissingPriceConfigurationColumns({
    message: "Could not find the 'price_local_configured' column of 'inscription_settings' in the schema cache",
  }), true);
  assert.equal(isMissingPriceConfigurationColumns({message: 'permission denied for table inscription_settings'}), false);
});

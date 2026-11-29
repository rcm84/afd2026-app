export const REGISTRATION_PRICE_CATEGORIES = [
  {key: 'local', label: 'Local', amountField: 'price_local', configuredField: 'price_local_configured'},
  {key: 'general', label: 'General', amountField: 'price_general', configuredField: 'price_general_configured'},
  {key: 'vip', label: 'VIP', amountField: 'price_vip', configuredField: 'price_vip_configured'},
  {key: 'raifd', label: 'RAIFD', amountField: 'price_raifd', configuredField: 'price_raifd_configured'},
];

const categoryByKey = Object.fromEntries(
  REGISTRATION_PRICE_CATEGORIES.map((category) => [category.key, category]),
);

export function canEditRegistrationPrices(access) {
  return Boolean(access?.inscriptionAdmin);
}

export function isPriceConfigured(settings, categoryKey) {
  const category = categoryByKey[categoryKey];
  return Boolean(category && settings?.[category.configuredField] === true);
}

export function readConfiguredPriceFlags(settings) {
  return Object.fromEntries(
    REGISTRATION_PRICE_CATEGORIES.map(({key}) => [key, isPriceConfigured(settings, key)]),
  );
}

export function isMissingPriceConfigurationColumns(error) {
  const message = [error?.message, error?.details, error?.hint].filter(Boolean).join(' ');
  return REGISTRATION_PRICE_CATEGORIES.some(({configuredField}) => message.includes(configuredField)) &&
    /(does not exist|schema cache|could not find|unknown column)/i.test(message);
}

export function buildPriceSettingsPayload({
  eventId,
  prices = {},
  configuredOverrides = {},
  settings,
  updatedAt = new Date().toISOString(),
}) {
  const payload = {event_id: eventId, updated_at: updatedAt};

  for (const {key, label, amountField, configuredField} of REGISTRATION_PRICE_CATEGORIES) {
    const draft = prices[key];
    const rawAmount = draft === '' || draft === undefined || draft === null
      ? settings?.[amountField] ?? 0
      : draft;
    const amount = Number(rawAmount);
    if (!Number.isFinite(amount) || amount < 0) {
      throw new Error(`El precio de ${label} debe ser un número igual o mayor que 0.`);
    }

    payload[amountField] = amount;
    payload[configuredField] = Object.prototype.hasOwnProperty.call(configuredOverrides, key)
      ? configuredOverrides[key] === true
      : isPriceConfigured(settings, key);
  }

  return payload;
}

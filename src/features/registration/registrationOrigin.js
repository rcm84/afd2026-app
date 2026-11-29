export const REGISTRATION_ORIGINS = [
  {value: 'raifd', label: 'RAIFD'},
  {value: 'iglesia_local', label: 'Local'},
  {value: 'general', label: 'General'},
];

const LOCAL_ACTIVITIES = new Set(['servicios', 'venta_alimento']);

/** Payload explícito; RAIFD se coteja con el nombre del participante en el servidor. */
export function registrationOriginPayload(originKind, localActivities = []) {
  if (!REGISTRATION_ORIGINS.some(({value}) => value === originKind)) {
    throw new Error('Selecciona una sola procedencia: RAIFD, Local o General.');
  }
  if (!Array.isArray(localActivities) || localActivities.some((value) => !LOCAL_ACTIVITIES.has(value))) {
    throw new Error('Selecciona opciones Local válidas.');
  }
  return {
    p_origin: originKind,
    p_local_activities: originKind === 'iglesia_local' ? [...new Set(localActivities)] : [],
  };
}

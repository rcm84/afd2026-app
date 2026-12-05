export const REGISTRATION_ORIGINS = [
  {value: 'raifd', label: 'RAIFD (cobertura directa)'},
  {value: 'iglesia_local', label: 'Local (Iglesia Fuego y Dinámica)'},
  {value: 'general', label: 'Otras redes y congregaciones'},
];

const LOCAL_ACTIVITIES = new Set(['servicios', 'venta_alimento']);

/**
 * The public RPC still requires p_local_activities, so public mode sends only
 * an empty array. Activity values are accepted and persisted only by team mode.
 */
export function registrationOriginPayload(originKind, localActivities = [], mode = 'public') {
  if (!REGISTRATION_ORIGINS.some(({value}) => value === originKind)) {
    throw new Error('Selecciona una sola procedencia: RAIFD, Local o General.');
  }
  if (!Array.isArray(localActivities) || localActivities.some((value) => !LOCAL_ACTIVITIES.has(value))) {
    throw new Error('Selecciona opciones Local válidas.');
  }
  const includeLocalActivities = mode === 'team' && originKind === 'iglesia_local';
  return {
    p_origin: originKind,
    p_local_activities: includeLocalActivities ? [...new Set(localActivities)] : [],
  };
}

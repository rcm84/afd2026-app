export type RegistrationOrigin = 'raifd' | 'iglesia_local' | 'general';
export type LocalActivity = 'servicios' | 'venta_alimento';

export const REGISTRATION_ORIGINS: ReadonlyArray<{
  value: RegistrationOrigin;
  label: 'RAIFD' | 'Local' | 'General';
}>;

export function registrationOriginPayload(
  originKind: RegistrationOrigin | string,
  localActivities?: LocalActivity[],
): {p_origin: RegistrationOrigin; p_local_activities: LocalActivity[]};

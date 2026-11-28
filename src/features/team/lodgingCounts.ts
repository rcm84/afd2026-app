export type LodgingPreference = 'tengo' | 'necesito' | 'pago';
export type ConfirmationStatus = 'preinscrito' | 'confirmado';

export type LodgingRecord = {
  id: string;
  carnet_identidad: string | null;
  hospedaje: string | null;
  confirmation_status: string | null;
  status: string | null;
};

type Count = { total: number; preinscrito: number; confirmado: number };

export type LodgingCounts = {
  totalUnique: number;
  byPreference: Record<LodgingPreference, Count>;
  needsReview: number;
  needsIdentityReview: number;
};

const preferences: LodgingPreference[] = ['tengo', 'necesito', 'pago'];

export function activeParticipantRows<T extends {status: string | null}>(rows: readonly T[]): T[] {
  return rows.filter((row) => row.status === 'active');
}

export function countLodgingRequestsIfReady(
  rows: readonly LodgingRecord[],
  readiness: {identityAvailable: boolean; loaded: boolean; hasError: boolean},
): LodgingCounts | null {
  if (!readiness.identityAvailable || !readiness.loaded || readiness.hasError) return null;
  return countLodgingRequests(rows);
}

/**
 * Cuenta personas únicas, no filas: un mismo C.I. puede aparecer más de una vez
 * en los datos históricos. Si sus preferencias discrepan, no se adivina cuál
 * es correcta y se envía a revisión.
 */
export function countLodgingRequests(rows: readonly LodgingRecord[]): LodgingCounts {
  const people = new Map<string, LodgingRecord[]>();
  let needsIdentityReview = 0;

  for (const row of activeParticipantRows(rows)) {
    if (row.confirmation_status !== 'preinscrito' && row.confirmation_status !== 'confirmado') continue;

    const carnet = String(row.carnet_identidad ?? '').replace(/\D/g, '');
    if (carnet.length !== 11) {
      needsIdentityReview += 1;
      continue;
    }
    const personKey = `ci:${carnet}`;
    const group = people.get(personKey) ?? [];
    group.push(row);
    people.set(personKey, group);
  }

  const byPreference: LodgingCounts['byPreference'] = {
    tengo: {total: 0, preinscrito: 0, confirmado: 0},
    necesito: {total: 0, preinscrito: 0, confirmado: 0},
    pago: {total: 0, preinscrito: 0, confirmado: 0},
  };
  let needsReview = 0;

  for (const group of people.values()) {
    const choices = new Set(group.map((row) => row.hospedaje).filter((value) => value));
    const preference = choices.size === 1 ? [...choices][0] : undefined;
    if (!preference || !preferences.includes(preference as LodgingPreference)) {
      needsReview += 1;
      continue;
    }

    const status: ConfirmationStatus = group.some((row) => row.confirmation_status === 'confirmado')
      ? 'confirmado'
      : 'preinscrito';
    const count = byPreference[preference as LodgingPreference];
    count.total += 1;
    count[status] += 1;
  }

  return {totalUnique: people.size, byPreference, needsReview, needsIdentityReview};
}

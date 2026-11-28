export type ExpectedRegistrationRow = {
  status: string | null;
  confirmation_status: string | null;
  amount_due: number | string | null;
};

export type ExpectedRegistrationTotal = {
  amount: number;
  participants: number;
};

/**
 * Suma el importe adeudado asignado únicamente a participantes activos
 * confirmados en puerta. No representa dinero cobrado o recibido.
 */
export function expectedRegistrationTotal(
  rows: readonly ExpectedRegistrationRow[],
): ExpectedRegistrationTotal {
  let amount = 0;
  let participants = 0;

  for (const row of rows) {
    if (row.status !== 'active' || row.confirmation_status !== 'confirmado') continue;

    const due = Number(row.amount_due ?? 0);
    if (!Number.isFinite(due)) continue;

    amount += due;
    participants += 1;
  }

  return {amount, participants};
}

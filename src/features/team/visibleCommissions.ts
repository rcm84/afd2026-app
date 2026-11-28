type CommissionWithScope = {scope: string};

export function commissionsForTeamDirectory<T extends CommissionWithScope>(rows: readonly T[]): T[] {
  return rows.filter((commission) => commission.scope !== 'food' && commission.scope !== 'transport');
}

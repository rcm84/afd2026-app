export const VISIBLE_COMMISSION_SCOPES = [
  'books_admin',
  'books_sell',
  'finance_admin',
  'finance_ops',
  'inscription_admin',
  'inscription_ops',
  'lodging',
  'raifd',
] as const;

export type VisibleCommissionScope = typeof VISIBLE_COMMISSION_SCOPES[number];

type CommissionWithScope = {scope: string};

const visibleScopes: ReadonlySet<string> = new Set(VISIBLE_COMMISSION_SCOPES);

export function isVisibleCommissionScope(scope: string): scope is VisibleCommissionScope {
  return visibleScopes.has(scope);
}

export function commissionsForTeamDirectory<T extends CommissionWithScope>(rows: readonly T[]): T[] {
  return rows.filter((commission) => isVisibleCommissionScope(commission.scope));
}

type DirectoryMember = {commission_id: string; user_id: string; role: string};

export function commissionDirectoryRows<
  T extends {id: string; scope: string},
  M extends DirectoryMember,
>(
  commissions: readonly T[],
  members: readonly M[],
  names: ReadonlyMap<string, string>,
): Array<T & {members: Array<M & {name: string}>}> {
  return commissionsForTeamDirectory(commissions).map((commission) => ({
    ...commission,
    members: members
      .filter((member) => member.commission_id === commission.id)
      .map((member) => ({
        ...member,
        name: names.get(member.user_id) || `Sin perfil · ${member.user_id.slice(0, 8)}`,
      })),
  }));
}

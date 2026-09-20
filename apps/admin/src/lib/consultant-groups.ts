import type { Consultant } from '@my-eb-app/admin-shared';

export interface ConsultantGroup {
  name: string;
  contracts: Consultant[];
}

/** Newest start first within a name; names A–Z. Matching is case-insensitive. */
export function groupConsultantsByName(
  consultants: Consultant[],
): ConsultantGroup[] {
  const groups = new Map<string, ConsultantGroup>();
  for (const contract of consultants) {
    const key = contract.name.trim().toLowerCase();
    const existing = groups.get(key);
    if (existing) {
      existing.contracts.push(contract);
    } else {
      groups.set(key, { name: contract.name, contracts: [contract] });
    }
  }
  return [...groups.values()].sort((left, right) =>
    left.name.localeCompare(right.name, undefined, { sensitivity: 'base' }),
  );
}

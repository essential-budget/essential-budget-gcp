import {
  CONSULTANT_TYPES,
  consultantTypeLabel,
  type Consultant,
  type ConsultantType,
} from '@my-eb-app/admin-shared';

export interface ConsultantGroup {
  name: string;
  contracts: Consultant[];
}

export interface ConsultantTypeGroup {
  consultantType: ConsultantType;
  label: string;
  people: ConsultantGroup[];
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

/** Type headings in `CONSULTANT_TYPES` order, then names A–Z inside each. */
export function groupConsultantsByType(
  consultants: Consultant[],
): ConsultantTypeGroup[] {
  const byType = new Map<ConsultantType, Consultant[]>();
  for (const contract of consultants) {
    const existing = byType.get(contract.consultantType);
    if (existing) {
      existing.push(contract);
    } else {
      byType.set(contract.consultantType, [contract]);
    }
  }
  return CONSULTANT_TYPES.filter((consultantType) =>
    byType.has(consultantType),
  ).map((consultantType) => ({
    consultantType,
    label: consultantTypeLabel(consultantType),
    people: groupConsultantsByName(byType.get(consultantType)!),
  }));
}

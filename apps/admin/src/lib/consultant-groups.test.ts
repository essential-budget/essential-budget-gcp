import { describe, expect, it } from 'vitest';
import type { Consultant } from '@my-eb-app/admin-shared';
import { groupConsultantsByName } from './consultant-groups';

const NOW = '2026-09-20T16:00:00.000Z';

function contract(
  overrides: Partial<Consultant> & Pick<Consultant, 'id' | 'name' | 'startsOn'>,
): Consultant {
  return {
    endsOn: null,
    equityPercent: 5,
    notes: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

describe('groupConsultantsByName', () => {
  it('groups case-insensitively and keeps the first spelling as the heading', () => {
    const rows = [
      contract({
        id: '11111111-1111-4111-8111-111111111111',
        name: 'jordan lee',
        startsOn: '2027-01-01',
        equityPercent: 8,
      }),
      contract({
        id: '22222222-2222-4222-8222-222222222222',
        name: 'Jordan Lee',
        startsOn: '2026-09-20',
      }),
      contract({
        id: '33333333-3333-4333-8333-333333333333',
        name: 'Alex Park',
        startsOn: '2026-01-01',
      }),
    ];
    const groups = groupConsultantsByName(rows);
    expect(groups.map((group) => group.name)).toEqual([
      'Alex Park',
      'jordan lee',
    ]);
    expect(groups[1]!.contracts).toHaveLength(2);
  });
});

import { describe, expect, it } from 'vitest';
import type { Consultant } from '@my-eb-app/admin-shared';
import {
  groupConsultantsByName,
  groupConsultantsByType,
  openContractClosedBy,
} from './consultant-groups';

const NOW = '2026-09-20T16:00:00.000Z';

function contract(
  overrides: Partial<Consultant> & Pick<Consultant, 'id' | 'name' | 'startsOn'>,
): Consultant {
  return {
    consultantType: 'social_media',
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

describe('groupConsultantsByType', () => {
  it('puts a type heading above the people in that role', () => {
    const rows = [
      contract({
        id: '11111111-1111-4111-8111-111111111111',
        name: 'Jordan Lee',
        startsOn: '2026-09-20',
      }),
      contract({
        id: '22222222-2222-4222-8222-222222222222',
        name: 'Alex Park',
        startsOn: '2026-01-01',
      }),
    ];
    const groups = groupConsultantsByType(rows);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.consultantType).toBe('social_media');
    expect(groups[0]!.label).toBe('Social Media');
    expect(groups[0]!.people.map((group) => group.name)).toEqual([
      'Alex Park',
      'Jordan Lee',
    ]);
  });
});

describe('openContractClosedBy', () => {
  it('names the open same-name same-type window a later start would close', () => {
    const live = contract({
      id: '11111111-1111-4111-8111-111111111111',
      name: 'Jordan Lee',
      startsOn: '2026-01-01',
    });
    expect(
      openContractClosedBy([live], {
        name: 'jordan lee',
        consultantType: 'social_media',
        startsOn: '2026-07-01',
      })?.id,
    ).toBe(live.id);
  });

  it('ignores a different type and a window that already ended', () => {
    const ended = contract({
      id: '22222222-2222-4222-8222-222222222222',
      name: 'Jordan Lee',
      startsOn: '2026-01-01',
      endsOn: '2026-03-31',
    });
    expect(
      openContractClosedBy([ended], {
        name: 'Jordan Lee',
        consultantType: 'social_media',
        startsOn: '2026-07-01',
      }),
    ).toBeNull();
  });
});

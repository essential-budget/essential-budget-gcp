import { describe, it, expect } from 'vitest';
import {
  AssignableMemberSchema,
  AssignableMembersResponseSchema,
} from './budget-sharing.schema';

/**
 * AssignableMember schemas (shopping-list + recipes plan slice 7.1b, D12 model
 * C): the roster a shopping-list item can be assigned to. The picker writes the
 * member's `pgUserId` into a list item's `asgn`, so the id must be a real UUID;
 * `label` is the display name (public username, else email - guardrail 3).
 */
describe('AssignableMemberSchema', () => {
  it('accepts a member with a UUID pgUserId and a label', () => {
    const member = {
      pgUserId: '11111111-1111-4111-8111-111111111111',
      label: 'chef_jane',
    };
    const parsed = AssignableMemberSchema.safeParse(member);
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data).toEqual(member);
  });

  it('rejects a non-UUID pgUserId (the id is written into asgn)', () => {
    expect(
      AssignableMemberSchema.safeParse({ pgUserId: 'not-a-uuid', label: 'x' })
        .success,
    ).toBe(false);
  });

  it('rejects a missing label', () => {
    expect(
      AssignableMemberSchema.safeParse({
        pgUserId: '11111111-1111-4111-8111-111111111111',
      }).success,
    ).toBe(false);
  });
});

describe('AssignableMembersResponseSchema', () => {
  it('accepts an array of members', () => {
    const roster = [
      { pgUserId: '11111111-1111-4111-8111-111111111111', label: 'owner' },
      {
        pgUserId: '22222222-2222-4222-8222-222222222222',
        label: 'editor@example.com',
      },
    ];
    const parsed = AssignableMembersResponseSchema.safeParse(roster);
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data).toHaveLength(2);
  });

  it('accepts an empty roster (a non-editor sees nothing)', () => {
    expect(AssignableMembersResponseSchema.safeParse([]).success).toBe(true);
  });

  it('rejects an array with a malformed member', () => {
    expect(
      AssignableMembersResponseSchema.safeParse([
        { pgUserId: 'bad', label: 'x' },
      ]).success,
    ).toBe(false);
  });
});

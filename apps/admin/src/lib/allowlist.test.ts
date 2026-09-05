// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';

const { getServerEnv } = vi.hoisted(() => ({ getServerEnv: vi.fn() }));
vi.mock('@/lib/env', () => ({ getServerEnv }));

import { getAllowlist, isAllowed, parseAllowlist } from './allowlist';

describe('parseAllowlist', () => {
  it('lower-cases, trims and drops empty entries', () => {
    expect([
      ...parseAllowlist(' Alice@Example.com , bob@example.com,, ,CAROL@x.io '),
    ]).toEqual(['alice@example.com', 'bob@example.com', 'carol@x.io']);
  });

  it.each([undefined, '', '   ', ',,,'])('is empty for %j', (raw) => {
    expect(parseAllowlist(raw).size).toBe(0);
  });
});

describe('isAllowed', () => {
  const list = parseAllowlist('staff@example.com');

  it('matches a listed email regardless of case and surrounding whitespace', () => {
    expect(isAllowed('staff@example.com', list)).toBe(true);
    expect(isAllowed('  STAFF@Example.COM ', list)).toBe(true);
  });

  it('rejects an unlisted, empty or missing email', () => {
    expect(isAllowed('other@example.com', list)).toBe(false);
    expect(isAllowed('staff@example.com.evil', list)).toBe(false);
    expect(isAllowed('', list)).toBe(false);
    expect(isAllowed('   ', list)).toBe(false);
    expect(isAllowed(undefined, list)).toBe(false);
  });

  it('allows nobody when the list is empty (fail closed)', () => {
    expect(isAllowed('staff@example.com', parseAllowlist(''))).toBe(false);
  });
});

describe('getAllowlist', () => {
  afterEach(() => vi.clearAllMocks());

  it('parses ADMIN_ALLOWED_EMAILS from the server environment', () => {
    getServerEnv.mockReturnValue({ ADMIN_ALLOWED_EMAILS: 'A@b.c, d@e.f' });
    expect([...getAllowlist()]).toEqual(['a@b.c', 'd@e.f']);
    expect(getServerEnv).toHaveBeenCalledTimes(1);
  });
});

import { describe, expect, it } from 'vitest';
import { isPublicSharePath } from './Routes';

describe('isPublicSharePath', () => {
  it('matches a published snapshot link', () => {
    expect(isPublicSharePath('/published/weeknight-pasta-k3f9q2')).toBe(true);
    expect(isPublicSharePath('/published/weeknight-pasta-k3f9q2/')).toBe(true);
  });

  it('matches a public budget preview link', () => {
    expect(
      isPublicSharePath('/budgets/dc000000-0000-4000-8000-000000000001/public'),
    ).toBe(true);
  });

  it('does not match private app routes', () => {
    expect(isPublicSharePath('/')).toBe(false);
    expect(isPublicSharePath('/login')).toBe(false);
    expect(isPublicSharePath('/tracker/budgets')).toBe(false);
    expect(isPublicSharePath('/discover')).toBe(false);
    expect(isPublicSharePath('/profiles/family-demo')).toBe(false);
    // The published index (no slug) and deeper paths are not share links.
    expect(isPublicSharePath('/published/')).toBe(false);
    expect(isPublicSharePath('/published/a/b')).toBe(false);
    expect(isPublicSharePath('/budgets/abc/public/extra')).toBe(false);
  });
});

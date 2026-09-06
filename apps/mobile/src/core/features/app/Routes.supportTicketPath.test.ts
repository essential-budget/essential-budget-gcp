/**
 * `supportTicketPath` (support modal A2): the one place a ticket id becomes
 * a thread URL, so the list row, the notification deep link and any future
 * caller cannot disagree about the shape or forget to encode the id.
 */
import { describe, expect, it } from 'vitest';
import { ROUTES, supportTicketPath } from './Routes';

describe('supportTicketPath', () => {
  it('builds the thread path under the support list route', () => {
    expect(supportTicketPath('11111111-1111-4111-8111-111111111111')).toBe(
      '/user/support/11111111-1111-4111-8111-111111111111',
    );
    expect(supportTicketPath('t-1').startsWith(`${ROUTES.USER_SUPPORT}/`)).toBe(
      true,
    );
  });

  it('matches the registered route pattern', () => {
    expect(ROUTES.USER_SUPPORT_TICKET).toBe(`${ROUTES.USER_SUPPORT}/:ticketId`);
  });

  it('encodes an id that would otherwise change the path', () => {
    expect(supportTicketPath('a/b?c')).toBe('/user/support/a%2Fb%3Fc');
  });
});

/**
 * The support desk's emails (support tickets A1, slice B.2; spec §8,
 * milestone R14, S10, S11; Amendment A1 #1).
 *
 * The milestone's must-fails: the user email's `to` is the ticket owner's
 * address the repository joined, never anything else (review F9); a throwing
 * `sendEmail` yields an `ok: false` event and NO exception (a request that
 * awaited the email inside its transaction would roll the ticket back);
 * an internal note emails nobody; a missing `SUPPORT_TEAM_EMAIL` skips with a
 * warning. Recipients, subjects and idempotency keys are asserted verbatim.
 */

import { describe, it, expect, spyOn, afterEach } from 'bun:test';
import type postgres from 'postgres';
import type { EmailMessage } from '../email.service';
import type { EmailSentEventData } from '../../repositories/support.repository';
import {
  createSupportNotifyDeps,
  messageKey,
  notifyTeamOfTicket,
  notifyTeamOfUserMessage,
  notifyUserOfStaffMessage,
  teamEmailSubject,
  ticketCreatedKey,
  userEmailSubject,
  type SupportNotifyDeps,
} from '../support-notify.service';

const TICKET = '44444444-4444-4444-8444-444444444444';
const MESSAGE = '55555555-5555-4555-8555-555555555555';
const USER_A = '11111111-1111-4111-8111-111111111111';
const STAFF = '33333333-3333-4333-8333-333333333333';
const OWNER_EMAIL = 'owner@example.com';
const STAFF_EMAIL = 'staff@example.com';
const TEAM = 'desk@example.com';

const ticket = {
  id: TICKET,
  category: 'bug' as const,
  subject: 'The chart is blank <after> a "flow"',
  providedName: 'Casey <script>',
};
const message = { id: MESSAGE, body: 'Line one\n<b>not bold</b> & more' };

interface Recorded {
  sent: EmailMessage[];
  events: Array<{
    ticketId: string;
    actorUserId: string | null;
    data: EmailSentEventData;
  }>;
  warns: string[];
  errors: string[];
}

function fakeDeps(overrides: Partial<SupportNotifyDeps> = {}) {
  const recorded: Recorded = { sent: [], events: [], warns: [], errors: [] };
  const deps: SupportNotifyDeps = {
    sendEmail: async (m) => {
      recorded.sent.push(m);
      return { id: `em_${recorded.sent.length}` };
    },
    teamEmail: () => TEAM,
    recordEvent: async (ticketId, actorUserId, data) => {
      recorded.events.push({ ticketId, actorUserId, data });
    },
    log: {
      warn: (m) => recorded.warns.push(m),
      error: (m) => recorded.errors.push(m),
    },
    ...overrides,
  };
  return { deps, recorded };
}

describe('subjects and keys (spec §8, decision 4)', () => {
  it('are the documented shapes', () => {
    expect(teamEmailSubject(ticket)).toBe(
      '[EB Desk] #44444444 bug: The chart is blank <after> a "flow"',
    );
    expect(userEmailSubject(ticket)).toBe(
      'Re: The chart is blank <after> a "flow"',
    );
    expect(ticketCreatedKey(TICKET)).toBe(`support:ticket:${TICKET}:created`);
    expect(messageKey(MESSAGE)).toBe(`support:message:${MESSAGE}`);
  });
});

describe('notifyTeamOfTicket', () => {
  it('emails the team with the created key, branded and escaped, and records ok: true', async () => {
    const { deps, recorded } = fakeDeps();

    const outcome = await notifyTeamOfTicket(
      { ticket, message, actorUserId: USER_A },
      deps,
    );

    expect(outcome).toEqual({
      sent: true,
      emailId: 'em_1',
      idempotencyKey: ticketCreatedKey(TICKET),
    });
    expect(recorded.sent).toHaveLength(1);
    const [email] = recorded.sent;
    expect(email!.to).toBe(TEAM);
    expect(email!.subject).toBe(teamEmailSubject(ticket));
    expect(email!.idempotencyKey).toBe(ticketCreatedKey(TICKET));
    // brandedEmailHtml's header, then the escaped content with line breaks kept.
    expect(email!.html).toContain('Essential Budget');
    expect(email!.html).toContain(
      'New ticket #44444444 from Casey &lt;script&gt;',
    );
    expect(email!.html).toContain(
      '<p>Line one<br />&lt;b&gt;not bold&lt;/b&gt; &amp; more</p>',
    );
    expect(email!.html).not.toContain('<b>not bold</b>');
    expect(email!.html).toContain(`Ticket: ${TICKET}`);
    expect(email!.text).toContain('New ticket #44444444 from Casey <script>');
    expect(email!.text).toContain(message.body);
    expect(recorded.events).toEqual([
      {
        ticketId: TICKET,
        actorUserId: USER_A,
        data: {
          emailId: 'em_1',
          idempotencyKey: ticketCreatedKey(TICKET),
          ok: true,
        },
      },
    ]);
    expect(recorded.warns).toEqual([]);
  });

  it('skips with a warning and no event when SUPPORT_TEAM_EMAIL is unset (S10)', async () => {
    const { deps, recorded } = fakeDeps({ teamEmail: () => undefined });

    const outcome = await notifyTeamOfTicket(
      { ticket, message, actorUserId: USER_A },
      deps,
    );

    expect(outcome).toEqual({
      sent: false,
      skipped: true,
      reason: 'SUPPORT_TEAM_EMAIL is not set',
    });
    expect(recorded.sent).toEqual([]);
    expect(recorded.events).toEqual([]);
    expect(recorded.warns).toEqual([
      'SUPPORT_TEAM_EMAIL is not set; team email skipped',
    ]);
  });

  it('names an anonymous sender "a user"', async () => {
    const { deps, recorded } = fakeDeps();
    await notifyTeamOfTicket(
      {
        ticket: { ...ticket, providedName: null },
        message,
        actorUserId: USER_A,
      },
      deps,
    );
    expect(recorded.sent[0]!.html).toContain('from a user');
  });
});

describe('notifyTeamOfUserMessage', () => {
  it('emails the team with the message key and the reply heading', async () => {
    const { deps, recorded } = fakeDeps();

    const outcome = await notifyTeamOfUserMessage(
      { ticket, message, actorUserId: USER_A },
      deps,
    );

    expect(outcome).toMatchObject({
      sent: true,
      idempotencyKey: messageKey(MESSAGE),
    });
    expect(recorded.sent[0]!.to).toBe(TEAM);
    expect(recorded.sent[0]!.subject).toBe(teamEmailSubject(ticket));
    expect(recorded.sent[0]!.idempotencyKey).toBe(messageKey(MESSAGE));
    expect(recorded.sent[0]!.html).toContain('New reply on #44444444');
    expect(recorded.events[0]!.data.idempotencyKey).toBe(messageKey(MESSAGE));
  });
});

describe('notifyUserOfStaffMessage', () => {
  it('a public reply goes to the ticket owner’s email and nowhere else, keyed by the message', async () => {
    const { deps, recorded } = fakeDeps();

    const outcome = await notifyUserOfStaffMessage(
      {
        ticket,
        message: { ...message, visibility: 'public' },
        ownerEmail: OWNER_EMAIL,
        staffUserId: STAFF,
      },
      deps,
    );

    expect(outcome).toEqual({
      sent: true,
      emailId: 'em_1',
      idempotencyKey: messageKey(MESSAGE),
    });
    expect(recorded.sent).toHaveLength(1);
    const [email] = recorded.sent;
    expect(email!.to).toBe(OWNER_EMAIL);
    expect(email!.to).not.toBe(STAFF_EMAIL);
    expect(email!.to).not.toBe(TEAM);
    expect(email!.subject).toBe('Re: The chart is blank <after> a "flow"');
    expect(email!.idempotencyKey).toBe(messageKey(MESSAGE));
    expect(email!.html).toContain('<p>Hi Casey &lt;script&gt;,</p>');
    expect(email!.html).toContain(
      '<p>Line one<br />&lt;b&gt;not bold&lt;/b&gt; &amp; more</p>',
    );
    expect(email!.html).toContain(
      'Reply in the app to continue the conversation.',
    );
    expect(email!.text).toBe(
      'Hi Casey <script>,\n\nLine one\n<b>not bold</b> & more\n\nReply in the app to continue the conversation.',
    );
    // The event's actor is the staff member who wrote the reply.
    expect(recorded.events).toEqual([
      {
        ticketId: TICKET,
        actorUserId: STAFF,
        data: {
          emailId: 'em_1',
          idempotencyKey: messageKey(MESSAGE),
          ok: true,
        },
      },
    ]);
  });

  it('greets without a name when none was given', async () => {
    const { deps, recorded } = fakeDeps();
    await notifyUserOfStaffMessage(
      {
        ticket: { ...ticket, providedName: null },
        message: { ...message, visibility: 'public' },
        ownerEmail: OWNER_EMAIL,
        staffUserId: STAFF,
      },
      deps,
    );
    expect(recorded.sent[0]!.html).toContain('<p>Hi,</p>');
    expect(recorded.sent[0]!.text.startsWith('Hi,\n\n')).toBe(true);
  });

  it('an internal note emails nobody and records nothing', async () => {
    const { deps, recorded } = fakeDeps();

    const outcome = await notifyUserOfStaffMessage(
      {
        ticket,
        message: { ...message, visibility: 'internal' },
        ownerEmail: OWNER_EMAIL,
        staffUserId: STAFF,
      },
      deps,
    );

    expect(outcome).toEqual({
      sent: false,
      skipped: true,
      reason: 'internal note',
    });
    expect(recorded.sent).toEqual([]);
    expect(recorded.events).toEqual([]);
  });
});

describe('failure never fails the request (R14)', () => {
  it('a throwing sendEmail is an ok: false event with the error, a logged error, and no exception', async () => {
    const { deps, recorded } = fakeDeps({
      sendEmail: async () => {
        throw new Error('Email is not configured');
      },
    });

    const outcome = await notifyTeamOfTicket(
      { ticket, message, actorUserId: USER_A },
      deps,
    );

    expect(outcome).toEqual({
      sent: false,
      skipped: false,
      idempotencyKey: ticketCreatedKey(TICKET),
      error: 'Email is not configured',
    });
    expect(recorded.events).toEqual([
      {
        ticketId: TICKET,
        actorUserId: USER_A,
        data: {
          emailId: null,
          idempotencyKey: ticketCreatedKey(TICKET),
          ok: false,
          error: 'Email is not configured',
        },
      },
    ]);
    expect(recorded.errors).toEqual(['email not sent']);
  });

  it('a non-Error rejection is stringified', async () => {
    const { deps, recorded } = fakeDeps({
      sendEmail: async () => {
        throw 'resend exploded';
      },
    });
    await notifyTeamOfTicket({ ticket, message, actorUserId: USER_A }, deps);
    expect(recorded.events[0]!.data.error).toBe('resend exploded');
  });

  it('a failing event write is logged and the outcome still returned', async () => {
    const { deps, recorded } = fakeDeps({
      recordEvent: async () => {
        throw new Error('db down');
      },
    });

    const outcome = await notifyUserOfStaffMessage(
      {
        ticket,
        message: { ...message, visibility: 'public' },
        ownerEmail: OWNER_EMAIL,
        staffUserId: STAFF,
      },
      deps,
    );

    expect(outcome).toMatchObject({ sent: true, emailId: 'em_1' });
    expect(recorded.errors).toEqual(['email_sent event not recorded']);

    const nonError = fakeDeps({
      recordEvent: async () => {
        throw 'gone';
      },
    });
    await notifyTeamOfTicket(
      { ticket, message, actorUserId: USER_A },
      nonError.deps,
    );
    expect(nonError.recorded.errors).toEqual(['email_sent event not recorded']);
  });
});

describe('createSupportNotifyDeps (the real collaborators)', () => {
  const savedTeam = process.env.SUPPORT_TEAM_EMAIL;
  const savedKey = process.env.RESEND_API_KEY;
  afterEach(() => {
    if (savedTeam === undefined) delete process.env.SUPPORT_TEAM_EMAIL;
    else process.env.SUPPORT_TEAM_EMAIL = savedTeam;
    if (savedKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = savedKey;
  });

  it('reads SUPPORT_TEAM_EMAIL per call, writes the event through the repository, and logs to the console', async () => {
    const statements: Array<{ text: string; values: unknown[] }> = [];
    const fn = (strings: TemplateStringsArray, ...values: unknown[]) => {
      statements.push({
        text: strings.join('$').replace(/\s+/g, ' ').trim(),
        values,
      });
      return Promise.resolve([]);
    };
    fn.json = (value: unknown) => ({ json: value });
    const deps = createSupportNotifyDeps({
      transactionClient: fn as unknown as postgres.TransactionSql,
    });

    process.env.SUPPORT_TEAM_EMAIL = 'set@example.com';
    expect(deps.teamEmail()).toBe('set@example.com');
    delete process.env.SUPPORT_TEAM_EMAIL;
    expect(deps.teamEmail()).toBeUndefined();

    const data: EmailSentEventData = {
      emailId: 'em_9',
      idempotencyKey: messageKey(MESSAGE),
      ok: true,
    };
    await deps.recordEvent(TICKET, STAFF, data);
    expect(statements[0]!.text).toContain("'email_sent', $::jsonb");
    expect(statements[0]!.values).toEqual([
      TICKET,
      STAFF,
      { json: data },
      TICKET,
    ]);

    const warn = spyOn(console, 'warn').mockImplementation(() => undefined);
    const error = spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      deps.log.warn('w', { a: 1 });
      deps.log.error('e');
      expect(warn).toHaveBeenCalledWith('[SupportNotify] w', { a: 1 });
      expect(error).toHaveBeenCalledWith('[SupportNotify] e', undefined);
    } finally {
      warn.mockRestore();
      error.mockRestore();
    }

    // The real sendEmail fails closed without Resend configured (locally).
    delete process.env.RESEND_API_KEY;
    await expect(
      deps.sendEmail({
        to: OWNER_EMAIL,
        subject: 's',
        html: '<p>h</p>',
        text: 't',
      }),
    ).rejects.toThrow('Email is not configured');
  });
});

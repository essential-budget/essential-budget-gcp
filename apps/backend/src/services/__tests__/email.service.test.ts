import { describe, expect, it, beforeEach, afterEach, mock } from 'bun:test';
import { sendEmail, isEmailConfigured } from '../email.service';

/**
 * The email transport fails closed: the inactive-account removal notice
 * treats "email not sent" as "notice not sent", so an unconfigured or
 * rejected send MUST throw rather than resolve quietly.
 */

const savedEnv = {
  RESEND_API_KEY: process.env.RESEND_API_KEY,
  RESEND_FROM_EMAIL: process.env.RESEND_FROM_EMAIL,
};

function okResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200 });
}

beforeEach(() => {
  process.env.RESEND_API_KEY = 're_test_key';
  process.env.RESEND_FROM_EMAIL = 'Essential Budget <support@eb.app>';
});

afterEach(() => {
  if (savedEnv.RESEND_API_KEY === undefined) delete process.env.RESEND_API_KEY;
  else process.env.RESEND_API_KEY = savedEnv.RESEND_API_KEY;
  if (savedEnv.RESEND_FROM_EMAIL === undefined)
    delete process.env.RESEND_FROM_EMAIL;
  else process.env.RESEND_FROM_EMAIL = savedEnv.RESEND_FROM_EMAIL;
});

describe('sendEmail', () => {
  it('POSTs to Resend with the key, the configured sender, and the idempotency key', async () => {
    const fetchImpl = mock(async () => okResponse({ id: 'email-1' }));

    const result = await sendEmail(
      {
        to: 'user@example.com',
        subject: 'Subject',
        html: '<p>Body</p>',
        text: 'Body',
        idempotencyKey: 'account-removal-notice-u1',
      },
      fetchImpl as unknown as typeof fetch,
    );

    expect(result).toEqual({ id: 'email-1' });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe('https://api.resend.com/emails');
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer re_test_key');
    expect(headers['Idempotency-Key']).toBe('account-removal-notice-u1');
    const body = JSON.parse(init.body as string);
    expect(body.from).toBe('Essential Budget <support@eb.app>');
    expect(body.to).toBe('user@example.com');
    expect(body.subject).toBe('Subject');
  });

  it('omits the idempotency header when no key is given', async () => {
    const fetchImpl = mock(async () => okResponse({ id: 'email-2' }));

    await sendEmail(
      { to: 'user@example.com', subject: 's', html: '<p>h</p>', text: 't' },
      fetchImpl as unknown as typeof fetch,
    );

    const [, init] = fetchImpl.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(
      (init.headers as Record<string, string>)['Idempotency-Key'],
    ).toBeUndefined();
  });

  it('throws (fails closed) when the API key is not configured', async () => {
    delete process.env.RESEND_API_KEY;
    const fetchImpl = mock(async () => okResponse({ id: 'never' }));

    expect(isEmailConfigured()).toBe(false);
    await expect(
      sendEmail(
        { to: 'user@example.com', subject: 's', html: 'h', text: 't' },
        fetchImpl as unknown as typeof fetch,
      ),
    ).rejects.toThrow('Email is not configured');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('throws when Resend rejects the send, carrying the status', async () => {
    const fetchImpl = mock(
      async () =>
        new Response(JSON.stringify({ message: 'domain not verified' }), {
          status: 403,
        }),
    );

    await expect(
      sendEmail(
        { to: 'user@example.com', subject: 's', html: 'h', text: 't' },
        fetchImpl as unknown as typeof fetch,
      ),
    ).rejects.toThrow('Resend rejected the send (403)');
  });
});

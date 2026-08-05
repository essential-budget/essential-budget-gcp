/**
 * Transactional email via Resend, the app's only email path.
 *
 * One endpoint: POST https://api.resend.com/emails with a Bearer key
 * (verified against the Resend API reference, 2026-07-30). No SDK: the
 * call is a single fetch, kept dependency-free and injectable for tests.
 *
 * Configuration:
 * - RESEND_API_KEY (Secret Manager): the API key. Absent = email disabled.
 * - RESEND_FROM_EMAIL (backend.env.yaml): the sender, e.g.
 *   'Essential Budget <support@eb.app>'. Must belong to a domain verified
 *   in the Resend dashboard or Resend rejects the send.
 *
 * Sending FAILS CLOSED when either is missing: callers that legally
 * require an email (the inactive-account removal notice) treat that
 * failure as "notice not sent" and do not start their clocks.
 */

const RESEND_ENDPOINT = 'https://api.resend.com/emails';

export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
  /**
   * Resend dedupes sends with the same key for 24 hours, so a same-day
   * retry after a partial failure cannot double-send.
   */
  idempotencyKey?: string;
}

export function isEmailConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY && process.env.RESEND_FROM_EMAIL);
}

export async function sendEmail(
  message: EmailMessage,
  fetchImpl: typeof fetch = fetch,
): Promise<{ id: string }> {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.RESEND_FROM_EMAIL;
  if (!apiKey || !from) {
    throw new Error(
      'Email is not configured (RESEND_API_KEY secret and RESEND_FROM_EMAIL env are required)',
    );
  }

  const response = await fetchImpl(RESEND_ENDPOINT, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      ...(message.idempotencyKey
        ? { 'Idempotency-Key': message.idempotencyKey }
        : {}),
    },
    body: JSON.stringify({
      from,
      to: message.to,
      subject: message.subject,
      html: message.html,
      text: message.text,
    }),
  });

  if (!response.ok) {
    // Resend returns a JSON error body; keep a bounded slice for the log
    // and never echo the request (it contains the recipient address).
    const body = await response.text().catch(() => '');
    throw new Error(
      `Resend rejected the send (${response.status}): ${body.slice(0, 300)}`,
    );
  }

  return (await response.json()) as { id: string };
}

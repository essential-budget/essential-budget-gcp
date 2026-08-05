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

/**
 * The eb.app logo, loaded from the public site (the standard email pattern:
 * a remote image, no attachment). Email clients that block remote images
 * show the alt text instead, and the fixed size keeps the reserved box
 * from collapsing. The source PNG is 163x157.
 */
const EMAIL_LOGO_URL = 'https://eb.app/images/logo/eb-logo-main.png';

/**
 * Wrap an email's body HTML with the shared brand header: the logo next to
 * the "Essential Budget" wordmark, mirroring the public site's `.logo`
 * lockup (light theme: 45px logo, 10px gap, 1.25rem/600 text in #1e293b,
 * Inter stack; eb-app common.css / variables.css). Laid out as a one-row
 * table because email clients like desktop Outlook ignore flexbox. Every
 * HTML email the app sends goes through this so the branding stays in one
 * place.
 */
export function brandedEmailHtml(bodyHtml: string): string {
  return (
    `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 16px;">` +
    `<tr>` +
    `<td style="padding:0 10px 0 0;line-height:0;">` +
    `<img src="${EMAIL_LOGO_URL}" alt="Essential Budget Logo" width="47" height="45" ` +
    `style="display:block;width:47px;height:45px;" />` +
    `</td>` +
    `<td style="font-family:Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Oxygen,Ubuntu,sans-serif;` +
    `font-size:20px;font-weight:600;color:#1e293b;white-space:nowrap;">Essential Budget</td>` +
    `</tr>` +
    `</table>` +
    bodyHtml
  );
}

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

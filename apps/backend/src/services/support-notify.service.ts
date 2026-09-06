import type { SupportCategory } from '@my-eb-app/shared/schemas/support';
import type { MessageVisibility } from '@my-eb-app/admin-shared';
import type { RepositoryOptions } from '../repositories/base.repository';
import {
  createSupportRepository,
  type EmailSentEventData,
} from '../repositories/support.repository';
import {
  brandedEmailHtml,
  sendEmail,
  type EmailMessage,
} from './email.service';
import { escapeHtml } from '../utils/html';

/**
 * The support desk's outbound emails (support tickets A1, spec §8,
 * milestone R14, S10, S11; Amendment A1 #1: emails only, the in-app
 * notification lands with A2).
 *
 *   | trigger              | to                    | subject                                  | key                              |
 *   | new ticket           | SUPPORT_TEAM_EMAIL    | [EB Desk] #<8 hex> <category>: <subject> | support:ticket:<ticketId>:created |
 *   | user reply           | SUPPORT_TEAM_EMAIL    | the same shape                           | support:message:<messageId>      |
 *   | staff PUBLIC reply   | the ticket owner      | Re: <subject>                            | support:message:<messageId>      |
 *   | staff internal note  | nobody                |                                          |                                  |
 *
 * AFTER COMMIT, BEST EFFORT, RECORDED. Every function here runs after the
 * write that produced the email has committed, never inside it, and NEVER
 * throws: a `sendEmail` failure (Resend down, email not configured
 * locally) is logged and recorded as an `email_sent` event with `ok:
 * false`, and the request still answers 201. A successful send records the
 * event with the Resend id. `SUPPORT_TEAM_EMAIL` unset skips the team email
 * with a warning and no event (the ticket row is the truth, S10/M8).
 *
 * THE USER EMAIL GOES TO THE TICKET OWNER. `ownerEmail` is the owner's
 * `users.email` joined by the repository in the same statement that wrote
 * the reply (`StaffMessageResult.ticket.ownerEmail`); the staff member's
 * address never enters this module. Bodies pass through `escapeHtml`, so a
 * message that contains markup arrives as text.
 *
 * The collaborators are injected (the account-deletion shape); the real
 * ones read the env, call Resend and write through the repository.
 */

export interface SupportNotifyDeps {
  sendEmail: (message: EmailMessage) => Promise<{ id: string }>;
  /** `process.env.SUPPORT_TEAM_EMAIL`, read per call so a test can unset it. */
  teamEmail: () => string | undefined;
  recordEvent: (
    ticketId: string,
    actorUserId: string | null,
    data: EmailSentEventData,
  ) => Promise<void>;
  log: {
    warn: (message: string, meta?: Record<string, unknown>) => void;
    error: (message: string, meta?: Record<string, unknown>) => void;
  };
}

export function createSupportNotifyDeps(
  options?: RepositoryOptions,
): SupportNotifyDeps {
  const repository = createSupportRepository(options);
  return {
    sendEmail: (message) => sendEmail(message),
    teamEmail: () => process.env.SUPPORT_TEAM_EMAIL,
    recordEvent: (ticketId, actorUserId, data) =>
      repository.recordEmailEvent(ticketId, actorUserId, data),
    log: {
      warn: (message, meta) => console.warn(`[SupportNotify] ${message}`, meta),
      error: (message, meta) =>
        console.error(`[SupportNotify] ${message}`, meta),
    },
  };
}

/** The ticket fields every email reads. */
export interface NotifyTicket {
  id: string;
  category: SupportCategory;
  subject: string;
  providedName: string | null;
}

export interface NotifyMessage {
  id: string;
  body: string;
}

export type EmailOutcome =
  | { sent: true; emailId: string; idempotencyKey: string }
  | { sent: false; skipped: true; reason: string }
  | { sent: false; skipped: false; idempotencyKey: string; error: string };

export function ticketCreatedKey(ticketId: string): string {
  return `support:ticket:${ticketId}:created`;
}

export function messageKey(messageId: string): string {
  return `support:message:${messageId}`;
}

/** `[EB Desk] #<first 8 hex of the id> <category>: <subject>` */
export function teamEmailSubject(ticket: NotifyTicket): string {
  return `[EB Desk] #${ticket.id.slice(0, 8)} ${ticket.category}: ${ticket.subject}`;
}

export function userEmailSubject(ticket: NotifyTicket): string {
  return `Re: ${ticket.subject}`;
}

/** Escaped, with the message's line breaks kept. */
function paragraph(text: string): string {
  return `<p>${escapeHtml(text).replace(/\r?\n/g, '<br />')}</p>`;
}

function displayName(ticket: NotifyTicket): string {
  return ticket.providedName ? ticket.providedName : 'a user';
}

interface Delivery {
  ticketId: string;
  actorUserId: string | null;
  to: string;
  subject: string;
  bodyHtml: string;
  text: string;
  idempotencyKey: string;
}

/**
 * Sends one email and records the attempt. Never throws: a failed send is
 * an `ok: false` event and a logged error; a failed event write is logged
 * and swallowed too, because nothing here may fail the request (R14).
 */
async function deliver(
  delivery: Delivery,
  deps: SupportNotifyDeps,
): Promise<EmailOutcome> {
  let outcome: EmailOutcome;
  let event: EmailSentEventData;
  try {
    const { id } = await deps.sendEmail({
      to: delivery.to,
      subject: delivery.subject,
      html: brandedEmailHtml(delivery.bodyHtml),
      text: delivery.text,
      idempotencyKey: delivery.idempotencyKey,
    });
    outcome = {
      sent: true,
      emailId: id,
      idempotencyKey: delivery.idempotencyKey,
    };
    event = { emailId: id, idempotencyKey: delivery.idempotencyKey, ok: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    deps.log.error('email not sent', {
      ticketId: delivery.ticketId,
      idempotencyKey: delivery.idempotencyKey,
      error: message,
    });
    outcome = {
      sent: false,
      skipped: false,
      idempotencyKey: delivery.idempotencyKey,
      error: message,
    };
    event = {
      emailId: null,
      idempotencyKey: delivery.idempotencyKey,
      ok: false,
      error: message,
    };
  }

  try {
    await deps.recordEvent(delivery.ticketId, delivery.actorUserId, event);
  } catch (error) {
    deps.log.error('email_sent event not recorded', {
      ticketId: delivery.ticketId,
      idempotencyKey: delivery.idempotencyKey,
      error: error instanceof Error ? error.message : String(error),
    });
  }
  return outcome;
}

function toTeam(
  kind: 'ticket' | 'message',
  args: {
    ticket: NotifyTicket;
    message: NotifyMessage;
    actorUserId: string;
    idempotencyKey: string;
  },
  deps: SupportNotifyDeps,
): Promise<EmailOutcome> {
  const to = deps.teamEmail();
  if (!to) {
    deps.log.warn('SUPPORT_TEAM_EMAIL is not set; team email skipped', {
      ticketId: args.ticket.id,
      idempotencyKey: args.idempotencyKey,
    });
    return Promise.resolve({
      sent: false,
      skipped: true,
      reason: 'SUPPORT_TEAM_EMAIL is not set',
    });
  }
  const heading =
    kind === 'ticket'
      ? `New ticket #${args.ticket.id.slice(0, 8)} from ${escapeHtml(displayName(args.ticket))}`
      : `New reply on #${args.ticket.id.slice(0, 8)} from ${escapeHtml(displayName(args.ticket))}`;
  const bodyHtml =
    `<p><strong>${heading}</strong></p>` +
    `<p>Category: ${escapeHtml(args.ticket.category)}<br />Ticket: ${escapeHtml(args.ticket.id)}</p>` +
    paragraph(args.message.body);
  const text =
    `${kind === 'ticket' ? 'New ticket' : 'New reply on'} #${args.ticket.id.slice(0, 8)} from ${displayName(args.ticket)}\n` +
    `Category: ${args.ticket.category}\nTicket: ${args.ticket.id}\n\n${args.message.body}`;
  return deliver(
    {
      ticketId: args.ticket.id,
      actorUserId: args.actorUserId,
      to,
      subject: teamEmailSubject(args.ticket),
      bodyHtml,
      text,
      idempotencyKey: args.idempotencyKey,
    },
    deps,
  );
}

/** A new ticket: the team is told (key `support:ticket:<id>:created`). */
export function notifyTeamOfTicket(
  args: { ticket: NotifyTicket; message: NotifyMessage; actorUserId: string },
  deps: SupportNotifyDeps,
): Promise<EmailOutcome> {
  return toTeam(
    'ticket',
    { ...args, idempotencyKey: ticketCreatedKey(args.ticket.id) },
    deps,
  );
}

/** A user reply: the team is told (key `support:message:<messageId>`). */
export function notifyTeamOfUserMessage(
  args: { ticket: NotifyTicket; message: NotifyMessage; actorUserId: string },
  deps: SupportNotifyDeps,
): Promise<EmailOutcome> {
  return toTeam(
    'message',
    { ...args, idempotencyKey: messageKey(args.message.id) },
    deps,
  );
}

/**
 * A staff message: a PUBLIC one emails the ticket owner at `ownerEmail`
 * (the repository's join, never the staff member); an internal note emails
 * nobody and records nothing.
 */
export function notifyUserOfStaffMessage(
  args: {
    ticket: NotifyTicket;
    message: NotifyMessage & { visibility: MessageVisibility };
    ownerEmail: string;
    staffUserId: string;
  },
  deps: SupportNotifyDeps,
): Promise<EmailOutcome> {
  if (args.message.visibility !== 'public') {
    return Promise.resolve({
      sent: false,
      skipped: true,
      reason: 'internal note',
    });
  }
  const greeting = args.ticket.providedName
    ? `Hi ${escapeHtml(args.ticket.providedName)},`
    : 'Hi,';
  const bodyHtml =
    `<p>${greeting}</p>` +
    paragraph(args.message.body) +
    `<p>Reply in the app to continue the conversation.</p>`;
  const text =
    `${args.ticket.providedName ? `Hi ${args.ticket.providedName},` : 'Hi,'}\n\n` +
    `${args.message.body}\n\nReply in the app to continue the conversation.`;
  return deliver(
    {
      ticketId: args.ticket.id,
      actorUserId: args.staffUserId,
      to: args.ownerEmail,
      subject: userEmailSubject(args.ticket),
      bodyHtml,
      text,
      idempotencyKey: messageKey(args.message.id),
    },
    deps,
  );
}

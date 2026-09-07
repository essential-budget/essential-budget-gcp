/**
 * Every word the support module shows an operator (milestone R11, S9; slice
 * plan representation decision 10), in one table, the way the A2 modal does
 * it in `apps/mobile`. `strings.test.ts` scans the module's `.tsx` sources
 * and fails on a literal that reached a component any other way; the one
 * other allowed source is `SUPPORT_CATEGORY_LABELS` from
 * `@my-eb-app/shared`, so the desk and the modal name a category with the
 * same words.
 *
 * No entry may promise a response time. The desk is staff-facing, but its
 * text is what a staff member copies into a reply, and the product has
 * committed to no turnaround (parent plan L6). The test enforces it.
 *
 * THE REFUSAL MAPPER KEYS ON `code` FIRST AND STATUS SECOND (representation
 * decision 9). Two layers refuse, and they share statuses: the admin app's
 * own proxy answers `401 NO_SESSION`, `403 NOT_ALLOWLISTED`,
 * `404 NOT_PROXIED`, `503 ADMIN_KEY_UNAVAILABLE` and
 * `502 UPSTREAM_UNREACHABLE` before any upstream call, while the backend
 * answers `401 ADMIN_KEY_REQUIRED` and `403 NOT_STAFF` after one. A
 * status-only mapper would tell an operator who was dropped from the admin
 * allowlist that their account is not staff, and send them to the wrong
 * person for the fix.
 */

/** Refusal codes this module names, whoever produced them. */
export const REFUSAL_CODES = [
  // The admin app's own proxy (`lib/proxy-handler.ts`).
  'NO_SESSION',
  'NOT_ALLOWLISTED',
  'NOT_PROXIED',
  'ADMIN_KEY_UNAVAILABLE',
  'UPSTREAM_UNREACHABLE',
  // The backend's staff chain (`middleware/admin-key.ts`, `middleware/staff.ts`).
  'ADMIN_KEY_REQUIRED',
  'NOT_STAFF',
  // The staff support routes (`routes/support-errors.ts`).
  'NOT_FOUND',
  'CURSOR_INVALID',
  'TICKET_CLOSED',
  'RATE_LIMITED',
  'STORAGE_UNAVAILABLE',
  'ATTACHMENT_INVALID',
  'ATTACHMENT_REJECTED',
  // Raised by the data layer itself, never by a server.
  'NETWORK_FAILED',
  'BAD_RESPONSE',
  'INVALID_INPUT',
] as const;

export type RefusalCode = (typeof REFUSAL_CODES)[number];

/** One refusal, ready to render: what happened, and what to do about it. */
export interface Refusal {
  /** The HTTP status, or `0` when the request never reached a server. */
  status: number;
  /** The code the body carried, or the data layer's own; `null` if neither. */
  code: string | null;
  message: string;
}

export const SUPPORT_STRINGS = {
  /** The module's own chrome. */
  module: {
    title: 'Support',
    queueTitle: 'Ticket queue',
    threadTitle: 'Ticket',
    macrosTitle: 'Canned replies',
  },
  /** States every screen in the module can be in (R5). */
  state: {
    loading: 'Loading...',
    retry: 'Try again',
    empty: 'Nothing here yet.',
  },
  /**
   * The four ticket statuses in words (parent plan D43). The enum members
   * themselves are the wire values and never reach the screen; these do, in
   * the queue's column and in its filter.
   */
  ticketStatus: {
    open: 'Open',
    pending: 'Replied',
    solved: 'Solved',
    closed: 'Closed',
  },
  /** The queue screen (R4, R5). */
  queue: {
    /** The two filter controls, and the two columns of the same name. */
    status: 'Status',
    category: 'Category',
    /** The unset value of each filter: every status, every category. */
    anyStatus: 'Any status',
    anyCategory: 'Any category',
    subject: 'Subject',
    owner: 'Owner',
    lastMessage: 'Last message',
    /** The marker on a row whose owner is a paying customer. */
    premium: 'Premium',
    /** A ticket nobody has written to since it was opened. */
    noMessages: 'No messages',
    /** Fetches the next page and appends it; hidden on the last page. */
    more: 'Show more',
  },
  /** The thread screen: one ticket, its conversation and its history (R6, R7). */
  thread: {
    /** Back to the queue, from a ticket. */
    back: 'Back to the queue',
    /** The three panels, in the order they appear. */
    conversation: 'Conversation',
    history: 'History',
    /** The ticket's own header fields. */
    owner: 'Owner',
    opened: 'Opened',
    updated: 'Last updated',
    firstResponse: 'First reply',
    solved: 'Solved on',
    closed: 'Closed on',
    /** Who wrote a message. Staff are named by role, never by identity. */
    fromCustomer: 'Customer',
    fromStaff: 'Support',
    /**
     * The marker that separates a staff-only note from a reply the customer
     * can read. Rendering the two alike is the mistake that leaks a note's
     * tone into a customer conversation in the operator's head.
     */
    internal: 'Internal note',
    /** Between the old and the new value of a changed field. */
    changeArrow: '→',
    /** An attachment: while it loads, once it is there, and when it is not. */
    attachmentAlt: 'Attachment on this ticket',
    attachmentPending: 'Loading an attachment',
    attachmentUnavailable: 'This attachment could not be loaded.',
  },
  /**
   * The reply composer (R8, R9, S5): the one place a staff member writes on
   * a ticket, and the one place the audience of what they write is chosen.
   *
   * NEITHER AUDIENCE IS PRESELECTED, which is why there is no "default"
   * entry here. A composer that opens on "public" sends an internal aside to
   * a customer the first time an operator types without looking.
   */
  composer: {
    title: 'Reply',
    /** The message field and the hint under it. */
    body: 'Message',
    bodyPlaceholder: 'Type the reply here.',
    /** The audience choice, and its two options (S5). */
    visibility: 'Who can read this',
    public: 'Public reply',
    internal: 'Internal note',
    visibilityHint: 'Choose who can read this before sending.',
    send: 'Send',
    sending: 'Sending...',
    /** The canned-reply picker: it fills the field and sends nothing. */
    macro: 'Canned reply',
    macroNone: 'Insert a canned reply',
    macroEmpty: 'No canned reply applies to this ticket yet.',
    /** The library is still being read: not the same as 'there are none'. */
    macroReading: 'Loading canned replies...',
    /** After a send: the status the backend reported the ticket now holds. */
    sent: 'Sent. The ticket now reads:',
  },
  /**
   * The staff-editable ticket fields (R10). Each save sends only what
   * changed, so two operators editing different fields do not overwrite one
   * another.
   */
  fields: {
    title: 'Ticket fields',
    status: 'Status',
    category: 'Category',
    subject: 'Subject',
    save: 'Save changes',
    saving: 'Saving...',
    saved: 'Saved.',
  },
  /**
   * The canned-reply library (milestone Amendment 4): where the macros the
   * composer offers are written, edited and removed. Without this screen the
   * three write routes have no caller and a macro can only be authored
   * through a SQL client, which is the workflow this milestone replaces.
   *
   * A MACRO IS SHARED TEAM DATA WITH NO UNDO, so removing one is asked
   * first: `confirmRemove` states what is lost, and `removeConfirmed` is the
   * only control that calls the API.
   */
  macros: {
    /** Back to the queue, from the library. */
    back: 'Back to the queue',
    /** The create form, and the button that submits it. */
    add: 'Add a canned reply',
    create: 'Add',
    creating: 'Adding...',
    /** The three editable fields, on the create form and on a row alike. */
    category: 'Category',
    title: 'Title',
    body: 'Reply',
    bodyPlaceholder: 'Type the canned reply here.',
    /** The unset category: a macro offered on every ticket (S4). */
    global: 'All categories',
    /** What an operator can do to a row. */
    edit: 'Edit',
    save: 'Save changes',
    saving: 'Saving...',
    cancel: 'Cancel',
    remove: 'Delete',
    removing: 'Deleting...',
    /** Asked before the one irreversible thing this screen can do. */
    confirmRemove: 'Delete this canned reply? Everyone on the team loses it.',
    removeConfirmed: 'Delete it',
  },
  /**
   * The `support_ticket_events` kinds in words (the `data` payload of a
   * change is rendered beside them, from the values themselves).
   */
  eventKind: {
    created: 'Ticket opened',
    status_changed: 'Status changed',
    category_changed: 'Category changed',
    subject_changed: 'Subject changed',
    viewed_by_staff: 'Viewed by staff',
    message_added: 'Message added',
    email_sent: 'Email sent',
  },
  /**
   * The context capsule (R6): the allowlisted facts the backend captured
   * when the ticket was opened, rendered from the ticket's own `context` -
   * there is no second request for it (S6).
   *
   * `fields` carries one label per member of `SUPPORT_CONTEXT_FIELDS`, and
   * the capsule renders the SHARED list rather than its own, so a field
   * added to the capsule schema cannot quietly go unshown: the component
   * types its lookup as a total map and the string test compares the two
   * key sets.
   */
  capsule: {
    title: 'Context',
    /** A field whose lookup failed, or that the client never sent. */
    unknown: 'Not recorded',
    yes: 'Yes',
    no: 'No',
    /** The builder's own list of the fields it could not read. */
    degraded: 'Some context could not be read:',
    noRecentErrors: 'None recorded',
    fields: {
      appVersion: 'App version',
      platform: 'Platform',
      route: 'Screen',
      userAgent: 'Browser',
      locale: 'Locale',
      timezone: 'Timezone',
      isPremium: 'Premium',
      tier: 'Tier',
      accountAgeDays: 'Account age',
      lastLoginAt: 'Last sign-in',
      plaidLinked: 'Bank linked',
      lastPlaidSyncAt: 'Last bank sync',
      lastPlaidSyncStatus: 'Last bank sync status',
      budgetCount: 'Budgets',
      receiptCount: 'Receipts',
      recentErrors: 'Recent errors',
    },
  },
  /** The refusal texts, by code (R5). */
  refusal: {
    NO_SESSION: 'Your admin session has ended. Sign in again.',
    NOT_ALLOWLISTED:
      'This account is no longer on the admin allowlist. Ask the owner to add it back.',
    NOT_PROXIED: 'The admin app does not forward that address.',
    ADMIN_KEY_UNAVAILABLE:
      'The admin app could not read the admin key. Check the local secret configuration.',
    UPSTREAM_UNREACHABLE:
      'The admin app could not reach the backend. Check that it is running.',
    ADMIN_KEY_REQUIRED:
      'The backend refused the admin key. Check that the admin app and the backend hold the same key.',
    NOT_STAFF: 'This account is not marked as staff on the backend.',
    NOT_FOUND: 'That is gone, or was never there.',
    CURSOR_INVALID: 'That page reference is no longer valid. Reload the queue.',
    TICKET_CLOSED: 'This ticket is closed, so it takes no new messages.',
    RATE_LIMITED: 'Too many requests in a row. Wait a moment and try again.',
    STORAGE_UNAVAILABLE:
      'The backend could not read the file store. Try again.',
    ATTACHMENT_INVALID: 'That attachment cannot be read.',
    ATTACHMENT_REJECTED: 'That attachment was rejected.',
    NETWORK_FAILED:
      'The request did not leave the browser. Check the connection and try again.',
    BAD_RESPONSE:
      'The backend answered in a shape this app does not understand. It may be running an older build.',
    INVALID_INPUT: 'Check the form and try again.',
    /** Neither a known code nor a known status: the last line of defence. */
    unknown: 'Something went wrong. Try again.',
  },
  /** Fallbacks by status, for a refusal that carried no code this app knows. */
  status: {
    unauthenticated: 'The backend refused this request as unauthenticated.',
    forbidden: 'The backend refused this request as not permitted.',
    notFound: 'That is gone, or was never there.',
    invalid: 'The backend refused this request as invalid.',
    server: 'The backend could not complete this request. Try again.',
  },
} as const;

/** True when `code` is one the table names. */
function isRefusalCode(code: string | null): code is RefusalCode {
  return code !== null && (REFUSAL_CODES as readonly string[]).includes(code);
}

/** The text for a status, used only when the code is missing or unknown. */
function statusText(status: number): string {
  if (status === 401) return SUPPORT_STRINGS.status.unauthenticated;
  if (status === 403) return SUPPORT_STRINGS.status.forbidden;
  if (status === 404) return SUPPORT_STRINGS.status.notFound;
  if (status >= 400 && status < 500) return SUPPORT_STRINGS.status.invalid;
  if (status >= 500) return SUPPORT_STRINGS.status.server;
  return SUPPORT_STRINGS.refusal.unknown;
}

/**
 * The one place a refusal becomes words. `code` wins when the table names
 * it, because `NOT_ALLOWLISTED` and `NOT_STAFF` are both `403` and mean
 * opposite things; the status is the fallback for a refusal this app has
 * never seen.
 */
export function refusalMessage(code: string | null, status: number): string {
  return isRefusalCode(code)
    ? SUPPORT_STRINGS.refusal[code]
    : statusText(status);
}

/** A refusal ready to render, from whatever the response carried. */
export function toRefusal(code: string | null, status: number): Refusal {
  return { status, code, message: refusalMessage(code, status) };
}

/**
 * Every user-facing word of Support & Feedback (support modal A2, R6 / D52
 * / L6). Components under `features/support/` render from this table and
 * from `SUPPORT_CATEGORY_LABELS` in `@my-eb-app/shared`, never from an
 * inline literal: `supportStrings.test.ts` scans the folder's sources for
 * stray literals, and checks that no entry here contains `premium`, `free`,
 * `hour`, `day` or `within` (the words that would make a tier or a
 * response-time promise). The only reply promise is `replyExpectation`.
 *
 * Entries that carry a value are functions of that value. The five-word
 * rule is checked on the template with a sentinel argument, so a value
 * (a wait computed by `date-fns`, a version, a platform) may say what it
 * must without the table ever promising it.
 */
export const SUPPORT_STRINGS = {
  /** The feature's name: the header, the hamburger item, the settings card. */
  featureName: 'Support & Feedback',

  /** The modal (R4, R5). */
  modal: {
    title: 'Send a message',
    categoryLabel: 'What is this about?',
    messageLabel: 'Your message',
    messagePlaceholder: 'Tell us what happened or what you need.',
    nameLabel: 'Your name (optional)',
    namePlaceholder: 'How should we address you?',
    screenshotsLabel: 'Screenshots (up to 3)',
    addScreenshot: 'Add screenshot',
    removeScreenshot: 'Remove',
    retryUpload: 'Retry',
    uploading: 'Uploading',
    screenshotAlt: 'Screenshot',
    /** R5, verbatim (L2, D44). */
    disclosure:
      "We'll include your app version, device, plan, and recent error reports so we can help faster.",
    /** R5: the two values the disclosure line names. */
    disclosureFacts: (version: string, platform: string) =>
      `App v${version}, ${platform}`,
    /** R6: the one reply promise, verbatim. */
    replyExpectation:
      'We read every message and reply in the app and by email when we can.',
    /** S11: the success toast. */
    sent: 'Message sent',
  },

  /** The list page (R9). */
  list: {
    sendMessage: 'Send a message',
    empty: "You haven't sent us anything yet.",
    loadFailed: "We couldn't load your messages.",
    retry: 'Retry',
    updated: (relative: string) => `Updated ${relative}`,
  },

  /** The status chip (R9; representation decision 4). */
  status: {
    open: 'Open',
    pending: 'Waiting for you',
    solved: 'Solved',
    closed: 'Closed',
  },

  /** The thread page (R10). */
  thread: {
    /** The header control that returns where the reader came from (S2). */
    back: 'Back',
    you: 'You',
    staff: 'Support',
    composerPlaceholder: 'Write a reply',
    send: 'Send',
    closedNotice: 'This conversation is closed.',
    startNewMessage: 'Start a new message',
    notFound: "We couldn't find that message.",
    backToList: 'Back to your messages',
    attachmentAlt: 'Screenshot',
    attachmentUnavailable: "This image couldn't be loaded.",
  },

  /** The receipt-scan failure toast's second button (R8). */
  reportButton: 'Report',

  /** The settings card (R8, Amendment A1 #3): it navigates to the list. */
  settingsCard: {
    description: 'Send us a message, or read and answer our replies.',
    open: 'Open Support & Feedback',
  },

  /** The refusal envelope, in the user's words (R13). */
  errors: {
    rateLimited: (wait: string) =>
      `You've sent a lot of messages. Try again in ${wait}.`,
    attachmentInvalid:
      "This image can't be used. Try a JPEG, PNG or WebP under 1.5 MB.",
    uploadFailed: 'Upload failed. Try again.',
    invalidInput: 'Please check your message and try again.',
    featureUnavailable: "Support & Feedback isn't available on your account.",
    generic: 'Something went wrong. Try again.',
  },
} as const;

export type SupportStrings = typeof SUPPORT_STRINGS;

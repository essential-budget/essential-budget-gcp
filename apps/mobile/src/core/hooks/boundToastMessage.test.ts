/**
 * boundToastMessage - keeps a toast on one line by shortening the name, not
 * the sentence.
 *
 * WHY THIS EXISTS. The toast sits in the header strip beside the logo, and the
 * header is 60px. A two-line toast is taller than that and overhangs onto the
 * content below (measured at CSS y=8->76 on a Pixel 5 capture). Names are
 * capped at 50 characters by the schema, so a name near that cap is what
 * pushes a message over the line.
 *
 * WHAT IT DELIBERATELY DOES NOT DO. It does not truncate the tail of the
 * message, ever. The sentence carries the verb ("downloaded", "backup
 * created") and the facts ("3 past periods added to History"), which are the
 * parts the user cannot reconstruct; the quoted name is something they just
 * typed. `keeps the verb` pins that for named messages, and `leaves a message
 * with no quoted name whole` pins it for the rest: the first version fell back
 * to a trailing ellipsis there and cut the receipt-sync toast mid-word, which
 * the e2e journey spec caught (run-state decision D5: bound the NAME, not the
 * message).
 */
import { describe, it, expect } from 'vitest';
import { boundToastMessage, TOAST_MESSAGE_MAX } from './useAppToast';

const long = (n: number) => 'x'.repeat(n);

describe('boundToastMessage', () => {
  it('leaves a short message untouched', () => {
    expect(boundToastMessage('Budget deleted')).toBe('Budget deleted');
  });

  it('leaves a message exactly at the limit untouched', () => {
    const exact = long(TOAST_MESSAGE_MAX);
    expect(boundToastMessage(exact)).toBe(exact);
  });

  it('shortens the quoted name and keeps the verb', () => {
    const out = boundToastMessage(`Icon set "${long(60)}" downloaded`);
    // The whole point: the user still learns WHAT happened.
    expect(out.endsWith('" downloaded')).toBe(true);
    expect(out.startsWith('Icon set "')).toBe(true);
    expect(out).toContain('…');
  });

  it('produces a result within the one-line budget when a name can pay for it', () => {
    for (const n of [30, 50, 80, 200]) {
      const out = boundToastMessage(`Theme "${long(n)}" backup created`);
      expect(out.length).toBeLessThanOrEqual(TOAST_MESSAGE_MAX);
    }
  });

  it('leaves a message with no quoted name whole', () => {
    // The receipt-sync toast is a composed sentence: every clause is a fact
    // the user cannot reconstruct, and no part of it is a name. It must reach
    // the screen intact, however long (it wraps instead).
    const sync =
      'Your budget was built from your receipts: 2 budget lines added, 3 past periods added to History. See it on the Setup and Planner tabs.';
    expect(boundToastMessage(sync)).toBe(sync);
    expect(boundToastMessage(long(120))).toBe(long(120));
  });

  it('leaves a message whole when its sentence alone exceeds the budget', () => {
    // Shortening the name cannot save it, and cutting the sentence would drop
    // the verb, so nothing is cut.
    const msg = `${long(60)} "name" ${long(60)}`;
    expect(boundToastMessage(msg)).toBe(msg);
  });

  it('leaves a message containing a single stray quote whole', () => {
    const msg = `Could not save the user's ${long(60)}`;
    expect(boundToastMessage(msg)).toBe(msg);
  });

  it('leaves empty quotes alone without producing a negative slice', () => {
    const msg = `Icon set "" ${long(60)}`;
    expect(boundToastMessage(msg)).toBe(msg);
  });
});

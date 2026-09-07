/**
 * The context capsule (R6). The load-bearing case is the FIELD LIST: the
 * panel walks the shared `SUPPORT_CONTEXT_FIELDS`, so a field added to the
 * capsule schema cannot be captured, stored and never shown - which would
 * leave the product carrying a field's privacy cost for no benefit.
 *
 * The second is the null rule. Every capsule field is nullable because a
 * failed lookup nulls its own field and the ticket still saves, so a null
 * means "not recorded" and must never render as `false`, `0` or an empty
 * cell an operator would read as a value.
 */
import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import {
  SUPPORT_CONTEXT_FIELDS,
  type SupportContext,
} from '@my-eb-app/shared/schemas/support';
import { formatDays, formatMoment } from '../format';
import { SUPPORT_STRINGS } from '../strings';
import { ContextCapsule, formatCapsuleValue } from './context-capsule';

const LOGIN = '2026-09-01T09:30:00.000Z';
const SYNC = '2026-09-05T22:15:00.000Z';
const ERROR_AT = '2026-09-06T11:00:00.000Z';

/** A capsule with every field recorded; overrides null what a case needs. */
function capsule(overrides: Partial<SupportContext> = {}): SupportContext {
  return {
    appVersion: '3.4.5',
    platform: 'web',
    route: '/budgets',
    userAgent: 'Mozilla/5.0 (Test)',
    locale: 'en-GB',
    timezone: 'Europe/London',
    isPremium: true,
    tier: 'plus',
    accountAgeDays: 412,
    lastLoginAt: LOGIN,
    plaidLinked: false,
    lastPlaidSyncAt: SYNC,
    lastPlaidSyncStatus: 'ok',
    budgetCount: 3,
    receiptCount: 0,
    recentErrors: [],
    _degraded: [],
    ...overrides,
  };
}

/** The `<dd>` rendered beside the `<dt>` carrying `label`. */
function valueOf(label: string): string {
  const term = screen.getByText(label);
  return term.nextElementSibling?.textContent ?? '';
}

describe('formatCapsuleValue', () => {
  it('says "not recorded" for a null rather than false or zero', () => {
    const empty = capsule({
      isPremium: null,
      budgetCount: null,
      appVersion: null,
      lastLoginAt: null,
    });
    for (const field of [
      'isPremium',
      'budgetCount',
      'appVersion',
      'lastLoginAt',
    ] as const) {
      expect(formatCapsuleValue(field, empty)).toBe(
        SUPPORT_STRINGS.capsule.unknown,
      );
    }
    // The words for a real false must not be the words for a missing value.
    expect(formatCapsuleValue('plaidLinked', capsule())).toBe(
      SUPPORT_STRINGS.capsule.no,
    );
    expect(formatCapsuleValue('budgetCount', capsule({ budgetCount: 0 }))).toBe(
      '0',
    );
  });

  it('words a boolean, localises a timestamp and gives an age its unit', () => {
    const context = capsule();
    expect(formatCapsuleValue('isPremium', context)).toBe(
      SUPPORT_STRINGS.capsule.yes,
    );
    expect(formatCapsuleValue('lastLoginAt', context)).toBe(
      formatMoment(LOGIN),
    );
    expect(formatCapsuleValue('lastPlaidSyncAt', context)).toBe(
      formatMoment(SYNC),
    );
    expect(formatCapsuleValue('accountAgeDays', context)).toBe(formatDays(412));
    // A plain string is shown as it came, not run through a date formatter.
    expect(formatCapsuleValue('tier', context)).toBe('plus');
    expect(formatCapsuleValue('route', context)).toBe('/budgets');
  });
});

describe('ContextCapsule', () => {
  it('labels every field the shared capsule schema declares', () => {
    render(<ContextCapsule context={capsule()} />);
    for (const field of SUPPORT_CONTEXT_FIELDS) {
      expect(
        screen.getByText(SUPPORT_STRINGS.capsule.fields[field]),
        field,
      ).toBeInTheDocument();
    }
  });

  it('renders the values from the response, without asking for them', () => {
    render(<ContextCapsule context={capsule()} />);
    expect(valueOf(SUPPORT_STRINGS.capsule.fields.appVersion)).toBe('3.4.5');
    expect(valueOf(SUPPORT_STRINGS.capsule.fields.platform)).toBe('web');
    expect(valueOf(SUPPORT_STRINGS.capsule.fields.locale)).toBe('en-GB');
    expect(valueOf(SUPPORT_STRINGS.capsule.fields.isPremium)).toBe(
      SUPPORT_STRINGS.capsule.yes,
    );
    expect(valueOf(SUPPORT_STRINGS.capsule.fields.plaidLinked)).toBe(
      SUPPORT_STRINGS.capsule.no,
    );
    expect(valueOf(SUPPORT_STRINGS.capsule.fields.accountAgeDays)).toBe(
      formatDays(412),
    );
    expect(valueOf(SUPPORT_STRINGS.capsule.fields.lastLoginAt)).toBe(
      formatMoment(LOGIN),
    );
    expect(valueOf(SUPPORT_STRINGS.capsule.fields.receiptCount)).toBe('0');
  });

  it('lists the recent errors, without their stacks', () => {
    render(
      <ContextCapsule
        context={capsule({
          recentErrors: [
            {
              errorName: 'TypeError',
              errorMessage: 'x is not a function',
              url: '/budgets/123',
              createdAt: ERROR_AT,
            },
          ],
        })}
      />,
    );
    const entry = screen.getByTestId('capsule-error');
    expect(within(entry).getByText('TypeError')).toBeInTheDocument();
    expect(within(entry).getByText('x is not a function')).toBeInTheDocument();
    expect(within(entry).getByText('/budgets/123')).toBeInTheDocument();
    expect(within(entry).getByText(formatMoment(ERROR_AT))).toBeInTheDocument();
  });

  it('tells an empty error list apart from one that could not be read', () => {
    const { unmount } = render(<ContextCapsule context={capsule()} />);
    expect(
      screen.getByText(SUPPORT_STRINGS.capsule.noRecentErrors),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('capsule-error')).not.toBeInTheDocument();
    unmount();

    render(<ContextCapsule context={capsule({ recentErrors: null })} />);
    expect(
      screen.queryByText(SUPPORT_STRINGS.capsule.noRecentErrors),
    ).not.toBeInTheDocument();
  });

  it('names the fields the builder could not read, and stays quiet otherwise', () => {
    const { unmount } = render(<ContextCapsule context={capsule()} />);
    expect(screen.queryByTestId('degraded')).not.toBeInTheDocument();
    unmount();

    render(
      <ContextCapsule
        context={capsule({
          isPremium: null,
          budgetCount: null,
          _degraded: ['isPremium', 'budgetCount', 'somethingElse'],
        })}
      />,
    );
    const note = screen.getByTestId('degraded');
    expect(note).toHaveTextContent(SUPPORT_STRINGS.capsule.degraded);
    // Known fields are named the way the panel names them...
    expect(note).toHaveTextContent(SUPPORT_STRINGS.capsule.fields.isPremium);
    expect(note).toHaveTextContent(SUPPORT_STRINGS.capsule.fields.budgetCount);
    // ...and one the panel does not know is shown as it came, not dropped.
    expect(note).toHaveTextContent('somethingElse');
  });
});

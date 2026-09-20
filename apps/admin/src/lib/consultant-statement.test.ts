import { describe, expect, it, vi } from 'vitest';
import type { ConsultantEquity } from '@my-eb-app/admin-shared';
import { CONSULTANT_STRINGS } from '@/app/(app)/consultants/strings';
import {
  calendarMonthRange,
  downloadTextFile,
  statementCsv,
  statementFilename,
  statementHtml,
} from './consultant-statement';

const equity: ConsultantEquity = {
  consultantId: '77777777-7777-4777-8777-777777777777',
  consultantName: 'Jordan, Lee',
  consultantType: 'social_media',
  contractStartsOn: '2026-09-20',
  contractEndsOn: null,
  equityPercent: 5,
  rangeFrom: '2026-09-01',
  rangeTo: '2026-09-30',
  bookSubscriptions: 3,
  revenueCents: 3597,
  aiCostCents: 120,
  plaidCostCents: 90,
  paddleFeeCents: 297,
  hostingCostCents: 0,
  totalCostCents: 507,
  profitCents: 3090,
  equityOwedCents: 155,
};

describe('calendarMonthRange', () => {
  it('uses the last calendar date of the local month', () => {
    expect(calendarMonthRange(new Date(2026, 8, 20))).toEqual({
      from: '2026-09-01',
      to: '2026-09-30',
    });
    expect(calendarMonthRange(new Date(2026, 1, 1))).toEqual({
      from: '2026-02-01',
      to: '2026-02-28',
    });
  });
});

describe('statementCsv', () => {
  it('quotes a name that contains a comma and uses dollars, not cents', () => {
    const csv = statementCsv(equity);
    expect(csv).toContain('"Jordan, Lee"');
    expect(csv).toContain('30.90');
    expect(csv).toContain('1.55');
    expect(csv).toContain(CONSULTANT_STRINGS.list.open);
    expect(csv).not.toContain('3597');
    expect(csv).not.toContain('aiCost');
  });
});

describe('statementHtml', () => {
  it('escapes the name and states the amount owed', () => {
    const html = statementHtml({
      ...equity,
      consultantName: 'Jordan <Lee>',
    });
    expect(html).toContain('Jordan &lt;Lee&gt;');
    expect(html).not.toContain('Jordan <Lee>');
    expect(html).toContain(CONSULTANT_STRINGS.statement.htmlLead);
    expect(html).toContain('Social Media');
  });
});

describe('statementFilename', () => {
  it('slugs the name', () => {
    expect(statementFilename(equity, 'csv')).toBe(
      'jordan-lee-social-media-equity-2026-09-01-2026-09-30.csv',
    );
  });
});

describe('downloadTextFile', () => {
  it('creates an object URL, clicks a download link, and revokes it', () => {
    const href = 'blob:test';
    const create = vi.fn(() => href);
    const revoke = vi.fn();
    vi.stubGlobal('URL', {
      createObjectURL: create,
      revokeObjectURL: revoke,
    });
    const click = vi.fn();
    const remove = vi.fn();
    const link = {
      href: '',
      download: '',
      rel: '',
      click,
      remove,
    } as unknown as HTMLAnchorElement;
    const originalCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation(((
      tagName: string,
      options?: ElementCreationOptions,
    ) => {
      if (tagName === 'a') return link;
      return originalCreateElement(tagName, options);
    }) as typeof document.createElement);
    vi.spyOn(document.body, 'append').mockImplementation(() => {});

    downloadTextFile('x.csv', 'a,b\n', 'text/csv');

    expect(create).toHaveBeenCalled();
    expect(link.download).toBe('x.csv');
    expect(click).toHaveBeenCalled();
    expect(remove).toHaveBeenCalled();
    expect(revoke).toHaveBeenCalledWith(href);
    vi.unstubAllGlobals();
  });
});

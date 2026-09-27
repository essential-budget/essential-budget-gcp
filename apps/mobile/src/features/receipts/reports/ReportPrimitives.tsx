/**
 * Small presentational primitives shared by the four receipt reports:
 * stat blocks for the panel, the basis (disclosure) line, and the community
 * participation banner. All color comes from theme tokens via the SCSS.
 */

import React from 'react';
import { useNavigation } from '@/core/hooks/useNavigation';
import { ROUTES } from '@/core/features/app/Routes';
import type {
  CommunityStatus,
  ReportWindow,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { formatDayKey, formatDayKeyYear } from './reportFormat';

/**
 * SVG path for a five-point star centered on the origin. The best-price
 * marker in the strips and charts: a distinct SHAPE at the same optical size
 * as the dots, filled with the store's own color (identity never repaints).
 */
export function starPath(outer: number, inner: number, points = 5): string {
  const step = Math.PI / points;
  let d = '';
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? outer : inner;
    const a = i * step - Math.PI / 2;
    d += `${i === 0 ? 'M' : 'L'}${(r * Math.cos(a)).toFixed(2)} ${(r * Math.sin(a)).toFixed(2)}`;
  }
  return `${d}Z`;
}

/**
 * Standard container for a bare note shown in the chart area (window-empty,
 * error, and gate states). One place owns the note margins: top-aligned,
 * standard padding on every side, so every report's message starts at the
 * same position instead of each report picking its own spacing.
 */
export const ReportNote: React.FC<{
  testId?: string;
  children: React.ReactNode;
}> = ({ testId, children }) => (
  <div className="rr-note" data-testid={testId}>
    {children}
  </div>
);

export const ReportStat: React.FC<{
  label: string;
  value: React.ReactNode;
  sub?: React.ReactNode;
  quiet?: boolean;
  testId?: string;
}> = ({ label, value, sub, quiet, testId }) => (
  <div className="rr-stat" data-testid={testId}>
    <span className="rr-stat__label">{label}</span>
    <span className={`rr-stat__value${quiet ? ' rr-stat__value--quiet' : ''}`}>
      {value}
    </span>
    {sub !== undefined && sub !== null && (
      <span className="rr-stat__sub">{sub}</span>
    )}
  </div>
);

/** "1 receipt" / "42 receipts". */
export function receiptCountLabel(receipts: number): string {
  return `${receipts} receipt${receipts === 1 ? '' : 's'}`;
}

/** "1 purchase" / "3 purchases". */
export function purchaseCountLabel(purchases: number): string {
  return `${purchases} purchase${purchases === 1 ? '' : 's'}`;
}

/** "Based on 42 receipts, Jan 12 to Jul 3." A range crossing a year
 * boundary carries the years ("Aug 12, 2025 to Aug 4, 2026"): without them
 * the range reads backwards (D-048). A window on one day prints that day
 * once ("Aug 9"). `lead` names what the window covers when the default
 * "Based on N receipts" would not say it (the Price History product basis
 * and list footer, D-123); the dates always come from `window`. */
export const BasisNote: React.FC<{
  window: ReportWindow;
  lead?: string;
  testId?: string;
}> = ({ window, lead, testId = 'report-basis' }) => {
  if (window.receipts === 0 || !window.firstDate || !window.lastDate) {
    return null;
  }
  const crossesYear =
    window.firstDate.slice(0, 4) !== window.lastDate.slice(0, 4);
  const day = crossesYear ? formatDayKeyYear : formatDayKey;
  const dates =
    window.firstDate === window.lastDate
      ? day(window.firstDate)
      : `${day(window.firstDate)} to ${day(window.lastDate)}`;
  return (
    <p className="rr-basis" data-testid={testId}>
      {lead ?? `Based on ${receiptCountLabel(window.receipts)}`}, {dates}.
    </p>
  );
};

const BANNER_COPY: Record<Exclude<CommunityStatus, 'on'>, string> = {
  off: 'Share your receipt prices to unlock area prices: what shoppers near you pay, local price changes, and prices for products you have not bought yet. Sharing is anonymous and off by default.',
  relock:
    'Area prices are paused: scan a receipt this month to keep contributing your share.',
  noarea:
    'Set your area in sharing settings to unlock the prices shoppers near you pay.',
  building:
    'Your area is still building toward enough anonymous contributors. Invite a friend to speed it up.',
};

/**
 * Community participation note (replaces the old full-page gates). Shown only
 * when area comparisons are NOT active. Plain text with an inline link to
 * Settings where the sharing toggle and area live: no card surface, so it
 * reads as a note wherever it appears and the link never wraps to its own
 * row below the copy.
 */
export const CommunityBanner: React.FC<{
  status: CommunityStatus;
  progressPct?: number | null;
}> = ({ status, progressPct }) => {
  const { navigate } = useNavigation();
  if (status === 'on') return null;
  const progress =
    status === 'building' && (progressPct ?? 0) > 0
      ? ` About ${progressPct}% of the way there.`
      : '';
  return (
    <p className="rr-basis" data-testid={`community-banner-${status}`}>
      {BANNER_COPY[status]}
      {progress}{' '}
      <button
        type="button"
        className="rr-link"
        data-testid="shared-settings-link"
        onClick={() => navigate(ROUTES.USER_SETTINGS)}
      >
        Sharing settings
      </button>
    </p>
  );
};

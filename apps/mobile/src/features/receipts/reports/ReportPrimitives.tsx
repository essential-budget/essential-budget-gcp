/**
 * Small presentational primitives shared by the four receipt reports:
 * stat blocks for the panel, the basis (disclosure) line, and the community
 * participation banner. All color comes from theme tokens via the SCSS.
 */

import React from 'react';
import { IonButton } from '@ionic/react';
import { useNavigation } from '@/core/hooks/useNavigation';
import { ROUTES } from '@/core/features/app/Routes';
import type {
  CommunityStatus,
  ReportWindow,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { formatDayKey } from './reportFormat';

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

/** "Based on 42 receipts, Jan 12 to Jul 3." */
export const BasisNote: React.FC<{ window: ReportWindow }> = ({ window }) => {
  if (window.receipts === 0 || !window.firstDate || !window.lastDate) {
    return null;
  }
  return (
    <p className="rr-basis" data-testid="report-basis">
      Based on {window.receipts} receipt{window.receipts === 1 ? '' : 's'},{' '}
      {formatDayKey(window.firstDate)} to {formatDayKey(window.lastDate)}.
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
 * Compact community participation banner (replaces the old full-page gates).
 * Shown only when area comparisons are NOT active; links to Settings where
 * the sharing toggle and area live.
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
    <div className="rr-banner" data-testid={`community-banner-${status}`}>
      <p className="rr-banner__text">
        {BANNER_COPY[status]}
        {progress}
      </p>
      <IonButton
        fill="clear"
        size="small"
        data-testid="shared-settings-link"
        onClick={() => navigate(ROUTES.USER_SETTINGS)}
      >
        Sharing settings
      </IonButton>
    </div>
  );
};

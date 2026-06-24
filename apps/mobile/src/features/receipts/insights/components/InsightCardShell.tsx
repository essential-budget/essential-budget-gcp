/**
 * Shared card frame + formatters for the Insights dashboard (Plan 2 section
 * 3.4). Every card answers a question in its first line of copy, so the shell
 * takes an optional `question` subtitle. Rising PRICES read as bad (danger),
 * falling as good (success) - the opposite of money charts.
 */

import React from 'react';
import { NumberUtils } from '@my-eb-app/shared';

export function fmtPct(p: number): string {
  return `${p > 0 ? '+' : ''}${p.toFixed(1)}%`;
}

/** Color bucket for a price-change percentage (up = more expensive = bad). */
export function pctDirection(p: number): 'up' | 'down' | 'flat' {
  if (p > 0.05) return 'up';
  if (p < -0.05) return 'down';
  return 'flat';
}

/** Format integer cents in the budget currency. */
export function money(cents: number, currency: string): string {
  return NumberUtils.formatCurrency(cents, currency);
}

interface CardShellProps {
  title: string;
  question?: string;
  action?: { label: string; onClick: () => void };
  testId?: string;
  children: React.ReactNode;
}

export const CardShell: React.FC<CardShellProps> = ({
  title,
  question,
  action,
  testId,
  children,
}) => (
  <section className="insight-card" data-testid={testId}>
    <div className="insight-card__head">
      <h2 className="insight-card__title">{title}</h2>
      {action && (
        <button
          type="button"
          className="insight-card__action"
          onClick={action.onClick}
        >
          {action.label}
        </button>
      )}
    </div>
    {question && <p className="insight-card__question">{question}</p>}
    {children}
  </section>
);

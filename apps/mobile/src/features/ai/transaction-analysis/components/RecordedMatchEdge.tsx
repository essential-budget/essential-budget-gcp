import { NumberUtils } from '@/core/utils/NumberUtils';
import {
  closestSpend,
  spendCorresponds,
  type ExistingSpend,
} from '@/features/budget-tracker/planner/utils/duplicateWarning';

interface MatchSpend {
  transaction?: { amount: number; date: string };
  flowEvent?: { change?: { txs?: ExistingSpend[] } };
}

/** The transaction already on the event, preferring a receipt when both qualify. */
export function recordedSpend(match: MatchSpend): ExistingSpend | null {
  const txs = match.flowEvent?.change?.txs ?? [];
  const tx = match.transaction;
  if (!tx) return null;
  const hits = txs.filter((row) => spendCorresponds(tx.amount, tx.date, row));
  const receipts = hits.filter((row) => row.rcptId);
  if (receipts.length > 0) return closestSpend(tx.amount, tx.date, receipts);
  return closestSpend(tx.amount, tx.date, hits);
}

export function recordedMatchLine(
  hit: ExistingSpend,
  currency: string,
): string {
  const amount = NumberUtils.formatCurrency(Math.abs(hit.amount), currency);
  if (hit.rcptId) return `Receipt for ${amount} already on this event`;
  if (hit.bnk) return `A bank charge for ${amount} is already on this event`;
  return `You entered ${amount} on this event`;
}

/** Far-right toggle. It does not select the row and it does not save. */
export function RecordedMatchEdge({
  label,
  onToggle,
}: {
  label: string;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      slot="end"
      data-testid="recorded-edge"
      onClick={(event) => {
        event.stopPropagation();
        onToggle();
      }}
      style={{
        background: 'var(--ion-color-tertiary)',
        color: 'var(--ion-color-tertiary-contrast)',
        border: 'none',
        borderRadius: '8px',
        padding: '8px',
        maxWidth: '88px',
        fontSize: '0.75em',
        lineHeight: 1.2,
      }}
    >
      {label}
    </button>
  );
}

import React from 'react';
import { ICellRendererParams } from 'ag-grid-community';
import ProgressBar from '@/core/components/ProgressBar';
import type { FlowEvent } from '@my-eb-app/shared/types/budget-tracker';
import { parseItemName, formatBadgeText } from '@/utils/itemNameUtils';
import { DateUtils } from '@my-eb-app/shared';
import { NumberUtils } from '@/core/utils/NumberUtils';
import { useApp } from '@/core/features/app/contexts/AppContext';
import PositionBadge from '@/features/budget-tracker/components/PositionBadge';

const NameWithBadgeCellRenderer: React.FC<ICellRendererParams> = (params) => {
  const { currency } = useApp();
  const displayName = params.value || '';
  const itemEvent = params.data as FlowEvent;

  const { name, number } = parseItemName(displayName);

  // Calculate period days for tracking items
  let periodDays: number | undefined;
  if (itemEvent?.periodStart && itemEvent?.periodEnd) {
    const startDate = DateUtils.toDateAtNoon(new Date(itemEvent.periodStart));
    const endDate = DateUtils.toDateAtNoon(new Date(itemEvent.periodEnd));
    periodDays =
      Math.round(
        (endDate.getTime() - startDate.getTime()) / (1000 * 60 * 60 * 24),
      ) + 1;
  }

  const badgeText = formatBadgeText(number, periodDays);

  // Check if this item has tracking enabled
  const isTracked = itemEvent?.item?.trk === true;

  // Check category type for color logic
  const isIncome = itemEvent?.item?.category?.typ === 'I';

  // Calculate spending progress from the cached txTotal on the event
  // (populated by FlowEventCalculator).
  const txTotal = itemEvent?.txTotal ?? 0;
  const hasTransactions = isTracked && txTotal > 0;
  const spendingProgress =
    hasTransactions && itemEvent.amt !== 0
      ? (txTotal / Math.abs(itemEvent.amt)) * 100
      : 0;

  // Thresholds differ by category type:
  // - Income: yellow until goal met, green at 100%+ (goal reached)
  // - Expense: green until limit, yellow at 100%, red when exceeded (over budget)
  const progressThresholds = isIncome
    ? { success: 100, warning: 1 } // Income: green at 100%+, yellow below
    : { danger: 100.0001, warning: 100, success: 1 }; // Expense: red over 100%

  const nameElement = (
    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
      <span>{name}</span>
      <PositionBadge text={badgeText} />
    </div>
  );

  // If tracking spending, show progress bar (even if no transactions yet)
  if (isTracked) {
    return (
      <div style={{ width: '100%', paddingTop: '4px' }}>
        {nameElement}
        <div
          style={{
            marginTop: '4px',
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
          }}
        >
          <ProgressBar
            value={spendingProgress}
            height={4}
            maxWidth="120px"
            style={{ flex: 1 }}
            allowOverflow={true}
            thresholds={progressThresholds}
          />
          <span
            style={{
              fontSize: '0.75em',
              color: isIncome
                ? spendingProgress >= 100
                  ? 'var(--ion-color-success)'
                  : 'var(--ion-color-medium)'
                : spendingProgress > 100
                  ? 'var(--ion-color-danger)'
                  : 'var(--ion-color-medium)',
            }}
          >
            {hasTransactions
              ? `${NumberUtils.formatCurrency(txTotal, currency)} (${Math.round(spendingProgress)}%)`
              : `${Math.round(spendingProgress)}%`}
          </span>
        </div>
      </div>
    );
  }

  return nameElement;
};

// React.memo (R-M3): ag-grid re-renders visible cells on every grid
// refresh; memo skips unchanged rows (row identity is stable since the
// normalizers became identity-preserving).
export default React.memo(NameWithBadgeCellRenderer);

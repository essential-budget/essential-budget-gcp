import React from 'react';
import StandardModalLayout from '@/core/components/StandardModalLayout';

interface AggregatedPeriodInfoModalProps {
  isOpen: boolean;
  onClose: () => void;
}

/**
 * Info modal shown when users double-click on bars in yearly/quarterly views.
 * Explains that these views show totals rather than individual transactions.
 */
const AggregatedPeriodInfoModal: React.FC<AggregatedPeriodInfoModalProps> = ({
  isOpen,
  onClose,
}) => {
  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title="Aggregated View"
      hideSave
    >
      <div style={{ padding: '16px' }}>
        <p style={{ marginBottom: '16px', lineHeight: 1.6 }}>
          This view shows <strong>totals</strong> for each period rather than
          individual transactions.
        </p>
        <p style={{ marginBottom: '16px', lineHeight: 1.6 }}>
          With many transactions per period, showing each one individually would
          make the chart unreadable.
        </p>
        <p style={{ lineHeight: 1.6, color: 'var(--ion-color-medium)' }}>
          To view and edit individual transactions, switch to a shorter time
          period like weekly, pay period, or monthly.
        </p>
      </div>
    </StandardModalLayout>
  );
};

export default AggregatedPeriodInfoModal;

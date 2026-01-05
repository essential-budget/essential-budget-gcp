import React from 'react';
import { Budget } from '@my-eb-app/shared/types/budget-tracker';
import { ACCESS_TYPE } from '@my-eb-app/shared/schemas';
import { ScalableBadge } from '@/core/components/ScalableBadge';

interface BudgetNameCellRendererProps {
  data: Budget;
}

const BudgetNameCellRenderer: React.FC<BudgetNameCellRendererProps> = ({
  data,
}) => {
  // Determine the prefix based on access type
  const isPublic = data.acc === ACCESS_TYPE.PUBLIC || data.isPub;
  const prefix = isPublic ? 'Published by' : 'Shared by';

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        height: '100%',
        lineHeight: '1.2',
      }}
    >
      <div style={{ fontWeight: 500 }}>{data.nm}</div>
      {data.sharedBy && (
        <div style={{ display: 'flex', marginTop: '2px' }}>
          <ScalableBadge
            color="light"
            style={{
              fontSize: '0.7rem',
              padding: '2px 6px',
              fontWeight: 400,
              opacity: 0.8,
            }}
          >
            {prefix} {data.sharedBy}
          </ScalableBadge>
        </div>
      )}
    </div>
  );
};

export default BudgetNameCellRenderer;

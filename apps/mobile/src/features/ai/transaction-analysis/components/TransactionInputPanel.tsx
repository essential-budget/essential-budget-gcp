import React from 'react';
import { SubscriptionView } from '@/core/features/subscription/components/SubscriptionView';

export interface TransactionInputPanelProps {
  isPremium: boolean;
  /**
   * Whether this mode needs a subscription. True for Compare Budget, which
   * calls an AI provider. False for matching, which is deterministic and free,
   * so a free user must reach the input rather than an upgrade panel.
   */
  requiresPremium: boolean;
  /** Content rendered when the input is available (file upload, linked accounts, forms, etc.) */
  inputContent: React.ReactNode;
}

/**
 * Shared input panel for the reconciliation dialog's modes: the upgrade panel
 * where the mode is Premium and the user is not, otherwise the parent-provided
 * input content.
 */
export const TransactionInputPanel: React.FC<TransactionInputPanelProps> = ({
  isPremium,
  requiresPremium,
  inputContent,
}) => {
  if (requiresPremium && !isPremium) {
    return <SubscriptionView />;
  }
  return <>{inputContent}</>;
};

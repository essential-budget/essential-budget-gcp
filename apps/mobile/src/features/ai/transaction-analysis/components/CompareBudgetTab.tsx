import React from 'react';
import { IonButton, IonCard, IonCardContent, IonText } from '@ionic/react';
import type { BudgetAnalysisResponse } from '@my-eb-app/shared';
import type {
  Item,
  Account,
  Category,
} from '@my-eb-app/shared/types/budget-tracker';
import type { CompareBudgetAnalysisPath } from '@/features/plaid/hooks/useBudgetAnalysis';
import type { TransactionInputPanelProps } from './TransactionInputPanel';
import { TransactionInputPanel } from './TransactionInputPanel';
import { CompareBudgetResults } from './CompareBudgetResults';
import { HelpAccordion } from '@/core/components/HelpAccordion';
import { ActionButtons } from './ActionButtons';

interface CompareBudgetTabProps {
  /** The analysis result (from integrated AI or BYOAI) */
  analysis: BudgetAnalysisResponse | null;
  analysisLoading: boolean;
  analysisError: Error | null;
  dataUnchanged: boolean;
  /** Backend path used to compute the result; drives copy variation. */
  analysisPath?: CompareBudgetAnalysisPath | null;
  onDismissUnchanged: () => void;
  onForceAnalysis: () => void;
  onClose: () => void;

  /** Budget data for CompareBudgetResults */
  accounts: Account[];
  categories: Category[];
  items: Item[];
  budgetId: string;
  currency: string;

  /** TransactionInputPanel props (shared across tabs) */
  inputPanelProps: TransactionInputPanelProps;

  /** ActionButtons props */
  step: 'input' | 'prompt' | 'paste';
  isInputReady: boolean;
  isSaveDisabled: boolean;
  effectiveUseIntegratedAI: boolean;
  onAnalyze: () => void;
  onNext: () => void;
  onBack: () => void;
  onSubmit: () => void;
}

/** Compare Budget tab content: error state, results, unchanged warning, or input view. */
export const CompareBudgetTab: React.FC<CompareBudgetTabProps> = ({
  analysis,
  analysisLoading,
  analysisError,
  dataUnchanged,
  analysisPath,
  onDismissUnchanged,
  onForceAnalysis,
  onClose,
  accounts,
  categories,
  items,
  budgetId,
  currency,
  inputPanelProps,
  step,
  isInputReady,
  isSaveDisabled,
  effectiveUseIntegratedAI,
  onAnalyze,
  onNext,
  onBack,
  onSubmit,
}) => {
  const showResults = !!analysis && !analysisLoading;
  const showInput = !showResults && !analysisLoading && !dataUnchanged;

  return (
    <>
      {/* Server error */}
      {analysisError && !analysisLoading && (
        <IonCard color="danger" style={{ margin: '0 0 16px 0' }}>
          <IonCardContent>
            <p style={{ margin: '0 0 8px 0', fontWeight: 500 }}>
              Unable to complete analysis
            </p>
            <p style={{ margin: '0 0 12px 0', fontSize: '0.85rem' }}>
              Something went wrong while comparing your budget. Please try
              again. If the problem persists, contact support.
            </p>
            <IonButton
              size="small"
              fill="solid"
              color="light"
              onClick={onForceAnalysis}
            >
              Try Again
            </IonButton>
          </IonCardContent>
        </IonCard>
      )}

      {/* Results */}
      {showResults && analysis && (
        <CompareBudgetResults
          analysis={analysis}
          accounts={accounts}
          categories={categories}
          items={items}
          budgetId={budgetId}
          currency={currency}
        />
      )}

      {/* Data unchanged warning */}
      {dataUnchanged && !analysisLoading && (
        <div style={{ padding: '2rem 0', textAlign: 'center' }}>
          <IonText color="warning">
            <p style={{ margin: '0 0 8px 0', fontWeight: 500 }}>
              Nothing has changed since your last analysis.
            </p>
          </IonText>
          <IonText color="medium">
            <p style={{ margin: '0 0 12px 0', fontSize: '0.85rem' }}>
              {analysisPath === 'plaid-deterministic'
                ? 'Your bank data is the same as the last comparison.'
                : 'Your bank data is the same. Re-analyzing will use AI credits for identical results.'}
            </p>
          </IonText>
          <div
            style={{ display: 'flex', gap: '8px', justifyContent: 'center' }}
          >
            <IonButton
              size="small"
              fill="outline"
              color="medium"
              onClick={() => {
                onDismissUnchanged();
                onClose();
              }}
            >
              Cancel
            </IonButton>
            <IonButton size="small" fill="outline" onClick={onForceAnalysis}>
              {analysisPath === 'plaid-deterministic'
                ? 'Compare Again'
                : 'Analyze Anyway'}
            </IonButton>
          </div>
        </div>
      )}

      {/* Input view */}
      {showInput && (
        <>
          {step === 'input' && (
            <HelpAccordion title="How does Compare Budget work?">
              <p style={{ margin: '0 0 12px 0' }}>
                Check if your budget plan is still accurate by comparing it
                against your latest bank activity. AI will identify:
              </p>
              <p style={{ margin: '0 0 12px 0' }}>
                <strong>New charges:</strong> Recurring expenses you're paying
                but haven't added to your budget yet.
              </p>
              <p style={{ margin: '0 0 12px 0' }}>
                <strong>Amount changes:</strong> Items where your actual
                spending no longer matches what you budgeted.
              </p>
              <p style={{ margin: 0 }}>
                <strong>Inactive items:</strong> Budget items you may no longer
                need because no recent transactions match them.
              </p>
            </HelpAccordion>
          )}

          <TransactionInputPanel {...inputPanelProps} />

          <ActionButtons
            step={step}
            isInputReady={isInputReady}
            isSaveDisabled={isSaveDisabled}
            effectiveUseIntegratedAI={effectiveUseIntegratedAI}
            onAnalyze={onAnalyze}
            onNext={onNext}
            onBack={onBack}
            onSubmit={onSubmit}
          />
        </>
      )}
    </>
  );
};

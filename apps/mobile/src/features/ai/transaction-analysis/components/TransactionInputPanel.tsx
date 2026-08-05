import React from 'react';
import { IonSegment, IonSegmentButton, IonLabel } from '@ionic/react';
import { AIModeToggle } from '@/core/components/AIModeToggle';
import { SubscriptionView } from '@/core/features/subscription/components/SubscriptionView';
import { PromptCopySection } from './PromptCopySection';
import { PasteResponseSection } from './PasteResponseSection';

type TransactionSource = 'file' | 'plaid';
type WorkflowStep = 'input' | 'prompt' | 'paste';

export interface TransactionInputPanelProps {
  step: WorkflowStep;

  // AI mode
  isPremium: boolean;
  useIntegratedAI: boolean;
  effectiveUseIntegratedAI: boolean;
  onToggleAI: (checked: boolean) => void;
  onCancelPremiumGate: () => void;

  // Transaction source toggle
  transactionSource: TransactionSource;
  onSourceChange: (source: TransactionSource) => void;
  /** Show the file/plaid source toggle */
  showSourceToggle: boolean;

  // BYOAI workflow (prompt/paste steps)
  generatedPrompt: string;
  copied: boolean;
  onCopy: () => void;
  aiResponse: string;
  validationErrors: string[];
  error: string;
  onCopyErrors: () => void;
  onResponseChange: (value: string) => void;

  /** Content rendered during the 'input' step (file upload, linked accounts, forms, etc.) */
  inputContent: React.ReactNode;
  /** Hide the AI mode toggle (when parent renders it separately) */
  hideAIToggle?: boolean;
  /**
   * Whether choosing Integrated AI in this mode needs a subscription. True for
   * Compare Budget, which calls an AI provider. False for matching, which is
   * deterministic and free, so a free user must reach the input rather than an
   * upgrade panel.
   */
  integratedRequiresPremium?: boolean;
}

/**
 * Shared panel for transaction input across all AI dialog modes.
 *
 * Renders:
 * 1. AI mode toggle (step === 'input')
 * 2. Transaction source toggle: file vs plaid (step === 'input', when showSourceToggle)
 * 3. Premium gate check
 * 4. Input step: parent-provided inputContent
 * 5. Prompt step: PromptCopySection (BYOAI)
 * 6. Paste step: PasteResponseSection (BYOAI)
 */
export const TransactionInputPanel: React.FC<TransactionInputPanelProps> = ({
  step,
  isPremium,
  useIntegratedAI,
  effectiveUseIntegratedAI,
  onToggleAI,
  onCancelPremiumGate,
  transactionSource,
  onSourceChange,
  showSourceToggle,
  generatedPrompt,
  copied,
  onCopy,
  aiResponse,
  validationErrors,
  error,
  onCopyErrors,
  onResponseChange,
  inputContent,
  hideAIToggle = false,
  integratedRequiresPremium = true,
}) => {
  // Blocked only where Integrated AI actually costs something to run. The
  // toggle renders the upgrade panel itself; when it is hidden (a budget
  // holding bank data, where Bring Your Own AI is refused outright) this panel
  // must render the explanation instead, or the step would come up empty.
  const premiumBlocked =
    integratedRequiresPremium && useIntegratedAI && !isPremium;

  return (
    <>
      {/* AI Mode Toggle — only on input step */}
      {step === 'input' && !hideAIToggle && (
        <AIModeToggle
          label="AI Mode"
          isPremium={isPremium}
          useIntegratedAI={useIntegratedAI}
          onToggle={onToggleAI}
          onCancelPremiumGate={onCancelPremiumGate}
          showPremiumGate={integratedRequiresPremium}
        />
      )}
      {step === 'input' && hideAIToggle && premiumBlocked && (
        <SubscriptionView onClose={onCancelPremiumGate} />
      )}

      {/* Transaction Source Toggle (file vs plaid) — input step + integrated AI + showSourceToggle */}
      {step === 'input' && effectiveUseIntegratedAI && showSourceToggle && (
        <IonSegment
          value={transactionSource}
          onIonChange={(e) =>
            onSourceChange(e.detail.value as TransactionSource)
          }
          style={{ marginBottom: '1rem' }}
        >
          <IonSegmentButton value="plaid">
            <IonLabel>Connect Bank</IonLabel>
          </IonSegmentButton>
          <IonSegmentButton value="file">
            <IonLabel>Upload File</IonLabel>
          </IonSegmentButton>
        </IonSegment>
      )}

      {/* Content — gated by premium check */}
      {!premiumBlocked && (
        <>
          {(effectiveUseIntegratedAI || step === 'input') &&
          step === 'input' ? (
            inputContent
          ) : step === 'prompt' ? (
            <PromptCopySection
              generatedPrompt={generatedPrompt}
              copied={copied}
              onCopy={onCopy}
            />
          ) : step === 'paste' ? (
            <PasteResponseSection
              aiResponse={aiResponse}
              validationErrors={validationErrors}
              error={error}
              copied={copied}
              onCopyErrors={onCopyErrors}
              onResponseChange={onResponseChange}
            />
          ) : null}
        </>
      )}
    </>
  );
};

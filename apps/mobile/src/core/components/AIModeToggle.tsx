/**
 * AIModeToggle - Shared AI mode selector for BYOAI vs Integrated AI
 *
 * Provides consistent UX across all AI dialogs:
 * - AI Budget Creation
 * - AI Transaction Matching
 * - AI Color Generation
 *
 * Features:
 * - Toggle between BYOAI (Free) and Integrated AI (Premium)
 * - Privacy hints for each mode
 * - Optional premium gate integration (shows SubscriptionView when needed)
 */

import { IonItem, IonList } from '@ionic/react';
import { EBToggle } from '@/core/components/EBToggle';
import { Icon } from '@/core/components/Icon';
import { shieldCheckmarkOutline, warningOutline } from 'ionicons/icons';
import { SubscriptionView } from '@/core/features/subscription/components/SubscriptionView';

interface AIModeToggleProps {
  /** Whether the user has premium subscription */
  isPremium: boolean;
  /** Current toggle state (true = Integrated AI, false = BYOAI) */
  useIntegratedAI: boolean;
  /** Called when the toggle changes */
  onToggle: (checked: boolean) => void;
  /** Called when user cancels the premium gate (optional - if not provided, toggle is always shown) */
  onCancelPremiumGate?: () => void;
  /** Whether to show the premium gate when non-premium user toggles ON (default: true) */
  showPremiumGate?: boolean;
  /** Optional label to show above the toggle (e.g., "AI Mode") */
  label?: string;
}

export function AIModeToggle({
  isPremium,
  useIntegratedAI,
  onToggle,
  onCancelPremiumGate,
  showPremiumGate = true,
  label: sectionLabel,
}: AIModeToggleProps) {
  const modeLabel = useIntegratedAI
    ? 'Integrated AI (Premium)'
    : 'Bring Your Own AI (Free)';

  // Show premium gate if user toggled ON but isn't premium
  const shouldShowPremiumGate =
    showPremiumGate && useIntegratedAI && !isPremium;
  if (shouldShowPremiumGate && onCancelPremiumGate) {
    return (
      <>
        <AIModeToggleCore
          modeLabel={modeLabel}
          sectionLabel={sectionLabel}
          useIntegratedAI={useIntegratedAI}
          onToggle={onToggle}
        />
        <SubscriptionView onClose={onCancelPremiumGate} />
      </>
    );
  }

  return (
    <AIModeToggleCore
      modeLabel={modeLabel}
      sectionLabel={sectionLabel}
      useIntegratedAI={useIntegratedAI}
      onToggle={onToggle}
    />
  );
}

/** Core toggle UI without premium gate logic */
function AIModeToggleCore({
  modeLabel,
  sectionLabel,
  useIntegratedAI,
  onToggle,
}: {
  modeLabel: string;
  sectionLabel?: string;
  useIntegratedAI: boolean;
  onToggle: (checked: boolean) => void;
}) {
  return (
    <IonList lines="none" style={{ marginBottom: '16px' }}>
      <IonItem style={{ '--padding-start': '0', '--padding-end': '0' }}>
        <div style={{ width: '100%', paddingTop: '8px', paddingBottom: '8px' }}>
          {sectionLabel && (
            <div
              style={{
                marginBottom: '8px',
                fontWeight: 600,
                fontSize: '0.9rem',
              }}
            >
              {sectionLabel}
            </div>
          )}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <span style={{ fontWeight: 500, marginRight: '16px' }}>
              {modeLabel}
            </span>
            <EBToggle
              checked={useIntegratedAI}
              onIonChange={(e) => onToggle(e.detail.checked)}
              color="primary"
            />
          </div>
          {useIntegratedAI ? (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                marginTop: '8px',
                fontSize: '0.85em',
              }}
            >
              <Icon
                ionIcon={shieldCheckmarkOutline}
                size="1.125rem"
              />
              <span>Your data is never sold or used for AI training</span>
            </div>
          ) : (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                marginTop: '8px',
                fontSize: '0.85em',
              }}
            >
              <Icon ionIcon={warningOutline} size="1.125rem" />
              <span>
                You are responsible for reviewing your AI provider's privacy
                policy
              </span>
            </div>
          )}
        </div>
      </IonItem>
    </IonList>
  );
}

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

import { EBToggle } from '@/core/components/EBToggle';
import { Icon } from '@/core/components/Icon';
import { LegalText } from '@/core/components/LegalText';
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
    <div style={{ marginBottom: '8px', padding: '8px 0' }}>
      {/* Section label with toggle on same row */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <span
          style={{
            fontFamily:
              'var(--eb-theme-font-heading, var(--ion-font-family, system-ui, sans-serif))',
            fontWeight: 600,
            fontSize: '0.9rem',
            color: 'var(--ion-color-primary)',
            alignSelf: 'center',
          }}
        >
          {sectionLabel || 'AI Mode'}
        </span>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            position: 'relative',
            top: '14px',
          }}
        >
          <EBToggle
            className="eb-toggle"
            checked={useIntegratedAI}
            onIonChange={(e) => onToggle(e.detail.checked)}
            color="primary"
          />
        </div>
      </div>
      {/* Mode description below */}
      <div style={{ fontWeight: 500, marginBottom: '8px' }}>{modeLabel}</div>
      {/* Privacy hint */}
      {useIntegratedAI ? (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            fontSize: '0.85em',
          }}
        >
          <Icon ionIcon={shieldCheckmarkOutline} size="1.125rem" />
          <LegalText>Your data is never sold or used for AI training</LegalText>
        </div>
      ) : (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            fontSize: '0.85em',
          }}
        >
          <Icon ionIcon={warningOutline} size="1.125rem" />
          <LegalText>
            You are responsible for reviewing your AI provider's privacy policy
          </LegalText>
        </div>
      )}
    </div>
  );
}

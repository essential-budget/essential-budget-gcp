/**
 * BatchGenerateDialog - Confirmation dialog for batch icon generation
 *
 * Shows:
 * - AI Generation Quality selector (Fast/Standard/High)
 * - Credit cost breakdown
 * - Info about replacing existing icons
 */

import React, { useState, useEffect } from 'react';
import {
  IonList,
  IonItem,
  IonLabel,
  IonSelect,
  IonSelectOption,
  IonText,
  IonNote,
} from '@ionic/react';
import { informationCircleOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { useAIQuota } from '@/core/hooks/useAIQuota';
import type { ImagenQuality } from '@my-eb-app/shared/schemas/budget-tracker';
import type { IconRowData } from '../utils/icon-row-utils';

// Credit costs per quality level (user-facing abstraction)
const QUALITY_CREDITS: Record<ImagenQuality, number> = {
  fast: 5,
  standard: 10,
  high: 15,
};

/**
 * Convert cents to credits for user display.
 * 1 credit = 0.5 cents (so 10 credits = 5 cents for standard quality icon)
 *
 * Actual costs per icon (image + text mod + vision combined):
 * - Fast: ~2.6 cents ≈ 5 credits
 * - Standard: ~4.6 cents ≈ 10 credits (rounded for UX)
 * - High: ~6.6 cents ≈ 13 credits (shown as 15 for margin)
 */
const CENTS_PER_CREDIT = 0.5;
const centsToCredits = (cents: number): number => Math.floor(cents / CENTS_PER_CREDIT);

interface BatchGenerateDialogProps {
  isOpen: boolean;
  selectedIcons: IconRowData[];
  initialQuality: ImagenQuality;
  onClose: () => void;
  onConfirm: (quality: ImagenQuality) => void;
  onQualityChange: (quality: ImagenQuality) => void;
}

export const BatchGenerateDialog: React.FC<BatchGenerateDialogProps> = ({
  isOpen,
  selectedIcons,
  initialQuality,
  onClose,
  onConfirm,
  onQualityChange,
}) => {
  const [quality, setQuality] = useState<ImagenQuality>(initialQuality);
  const { quota, loading: quotaLoading } = useAIQuota();

  // Sync quality with parent when dialog opens
  useEffect(() => {
    if (isOpen) {
      setQuality(initialQuality);
    }
  }, [isOpen, initialQuality]);

  // Calculate credit costs
  const creditCostPerIcon = QUALITY_CREDITS[quality];
  const totalCreditsNeeded = selectedIcons.length * creditCostPerIcon;
  const availableCredits = quota ? centsToCredits(quota.remainingCents) : 0;
  const remainingAfterGeneration = availableCredits - totalCreditsNeeded;
  const hasEnoughCredits = remainingAfterGeneration >= 0;

  // Handle quality change
  const handleQualityChange = (newQuality: ImagenQuality) => {
    setQuality(newQuality);
    onQualityChange(newQuality);
  };

  // Handle confirm
  const handleConfirm = () => {
    onConfirm(quality);
  };

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title="Generate Icons"
      onSave={handleConfirm}
      saveDisabled={!hasEnoughCredits || selectedIcons.length === 0}
    >
      <IonList>
        {/* Info about batch generation */}
        <IonItem lines="none">
          <Icon
            ionIcon={informationCircleOutline}
            slot="start"
            size="1.25rem"
            style={{ marginRight: '8px' }}
          />
          <IonLabel className="ion-text-wrap">
            <p style={{ fontSize: '0.875rem', margin: '0' }}>
              This will replace existing icons without a preview. To preview
              generated icons before replacing, cancel and edit icons one at a
              time.
            </p>
          </IonLabel>
        </IonItem>

        {/* Quality Selection */}
        <IonItem>
          <IonLabel>AI Generation Quality</IonLabel>
          <IonSelect
            slot="end"
            value={quality}
            onIonChange={(e) =>
              handleQualityChange(e.detail.value as ImagenQuality)
            }
            interface="alert"
            interfaceOptions={{ header: 'Generation Quality' }}
          >
            <IonSelectOption value="fast">Fast</IonSelectOption>
            <IonSelectOption value="standard">Standard</IonSelectOption>
            <IonSelectOption value="high">High</IonSelectOption>
          </IonSelect>
        </IonItem>

        {/* Credit Summary */}
        <IonItem lines="none">
          <IonLabel>
            <h2>Credit Summary</h2>
          </IonLabel>
        </IonItem>

        <IonItem>
          <IonLabel>Available Credits</IonLabel>
          <IonNote slot="end">
            {quotaLoading ? '...' : availableCredits}
          </IonNote>
        </IonItem>

        <IonItem>
          <IonLabel>Cost per Icon</IonLabel>
          <IonNote slot="end">{creditCostPerIcon}</IonNote>
        </IonItem>

        <IonItem>
          <IonLabel>Selected Icons</IonLabel>
          <IonNote slot="end">{selectedIcons.length}</IonNote>
        </IonItem>

        <IonItem>
          <IonLabel>Total for Generation</IonLabel>
          <IonNote slot="end" color={hasEnoughCredits ? undefined : 'danger'}>
            -{totalCreditsNeeded}
          </IonNote>
        </IonItem>

        <IonItem>
          <IonLabel>
            <strong>Remaining After</strong>
          </IonLabel>
          <IonNote slot="end" color={hasEnoughCredits ? 'success' : 'danger'}>
            <strong>{remainingAfterGeneration}</strong>
          </IonNote>
        </IonItem>

        {!hasEnoughCredits && (
          <IonItem lines="none">
            <IonText color="danger">
              <p style={{ fontSize: '0.875rem', margin: '8px 0' }}>
                Not enough credits. Reduce the number of icons
                {quality !== 'fast' && ' or use a lower quality setting'}.
              </p>
            </IonText>
          </IonItem>
        )}
      </IonList>
    </StandardModalLayout>
  );
};

export default BatchGenerateDialog;

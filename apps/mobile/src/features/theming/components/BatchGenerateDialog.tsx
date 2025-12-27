/**
 * BatchGenerateDialog - Confirmation dialog for batch icon generation
 *
 * Shows:
 * - AI Generation Quality selector (Fast/Standard/High)
 * - List of selected icon names
 * - Credit cost breakdown
 * - Warning about replacing existing icons
 */

import React, { useState, useEffect, useMemo } from 'react';
import {
  IonList,
  IonItem,
  IonLabel,
  IonSelect,
  IonSelectOption,
  IonText,
  IonNote,
} from '@ionic/react';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { useAIQuota, type AIQuota } from '@/core/hooks/useAIQuota';
import type { ImagenQuality } from '@my-eb-app/shared/schemas/budget-tracker';
import type { IconRowData } from '../utils/icon-row-utils';

// Credit costs per quality level
const QUALITY_CREDITS: Record<ImagenQuality, number> = {
  fast: 5,
  standard: 10,
  high: 15,
};

// Convert cents to credits (1 cent = 1 credit for display purposes)
const centsToCredits = (cents: number): number => cents;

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

  // Sort icons alphabetically for display
  const sortedIcons = useMemo(() => {
    return [...selectedIcons].sort((a, b) => a.nm.localeCompare(b.nm));
  }, [selectedIcons]);

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title="Generate Icons"
      onSave={handleConfirm}
      saveDisabled={!hasEnoughCredits || selectedIcons.length === 0}
    >
      <IonList>
        {/* Quality Selection */}
        <IonItem>
          <IonLabel>AI Generation Quality</IonLabel>
          <IonSelect
            value={quality}
            onIonChange={(e) =>
              handleQualityChange(e.detail.value as ImagenQuality)
            }
            interface="alert"
            interfaceOptions={{ header: 'Generation Quality' }}
          >
            <IonSelectOption value="fast">
              Fast (5 credits/icon)
            </IonSelectOption>
            <IonSelectOption value="standard">
              Standard (10 credits/icon)
            </IonSelectOption>
            <IonSelectOption value="high">
              High (15 credits/icon)
            </IonSelectOption>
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
          <IonLabel>
            Total for Generation ({selectedIcons.length}{' '}
            {selectedIcons.length === 1 ? 'icon' : 'icons'})
          </IonLabel>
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
                Not enough credits. Reduce the number of icons or use a lower
                quality setting.
              </p>
            </IonText>
          </IonItem>
        )}

        {/* Warning about replacing icons */}
        <IonItem lines="none" style={{ marginTop: '16px' }}>
          <IonLabel className="ion-text-wrap">
            <IonText color="warning">
              <p style={{ fontSize: '0.875rem', margin: '0' }}>
                <strong>Note:</strong> This will replace existing icons without
                a preview. To preview generated icons before replacing, cancel
                and edit icons one at a time.
              </p>
            </IonText>
          </IonLabel>
        </IonItem>

        {/* Selected Icons List */}
        <IonItem lines="none" style={{ marginTop: '16px' }}>
          <IonLabel>
            <h2>Selected Icons ({selectedIcons.length})</h2>
          </IonLabel>
        </IonItem>

        <div
          style={{
            maxHeight: '200px',
            overflowY: 'auto',
            padding: '0 16px 16px',
          }}
        >
          {sortedIcons.map((icon) => (
            <IonItem key={icon.key} lines="inset">
              <IonLabel>
                <p>{icon.nm}</p>
              </IonLabel>
            </IonItem>
          ))}
        </div>
      </IonList>
    </StandardModalLayout>
  );
};

export default BatchGenerateDialog;

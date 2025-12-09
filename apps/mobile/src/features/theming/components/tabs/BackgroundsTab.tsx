/**
 * BackgroundsTab - Theme background image management
 *
 * Features:
 * - Light/Dark mode toggle
 * - Header and Footer background images
 * - AI generation (premium) with description input
 * - Image preview with status indicators
 */

import { useState, useCallback } from 'react';
import {
  IonSegment,
  IonSegmentButton,
  IonLabel,
  IonButton,
  IonIcon,
  IonSpinner,
  IonTextarea,
  IonItem,
  IonCard,
  IonCardHeader,
  IonCardTitle,
  IonCardContent,
} from '@ionic/react';
import { sparklesOutline, trashOutline, imageOutline } from 'ionicons/icons';
import type { ThemeBackgrounds, BackgroundImage } from '@my-eb-app/shared/schemas/budget-tracker';
import './BackgroundsTab.scss';

interface BackgroundsTabProps {
  themeId: string | null;
  backgrounds: ThemeBackgrounds | undefined;
  onGenerateBackground: (
    variant: 'lt' | 'dk',
    imageType: 'hdr' | 'ftr',
    description: string,
  ) => Promise<void>;
  onRemoveBackground: (variant: 'lt' | 'dk', imageType: 'hdr' | 'ftr') => void;
  isOwner: boolean;
  isPremium: boolean;
  generatingKey: string | null;
}

type VariantMode = 'lt' | 'dk';

const BACKGROUND_SECTIONS = [
  { key: 'hdr' as const, label: 'Header Background', placeholder: 'Abstract gradient with soft waves...' },
  { key: 'ftr' as const, label: 'Footer Background', placeholder: 'Subtle pattern with geometric shapes...' },
];

function BackgroundCard({
  label,
  imageType: _imageType,
  variant: _variant,
  background,
  description,
  onDescriptionChange,
  onGenerate,
  onRemove,
  isOwner,
  isPremium,
  isGenerating,
}: {
  label: string;
  imageType: 'hdr' | 'ftr';
  variant: VariantMode;
  background: BackgroundImage | undefined;
  description: string;
  onDescriptionChange: (value: string) => void;
  onGenerate: () => void;
  onRemove: () => void;
  isOwner: boolean;
  isPremium: boolean;
  isGenerating: boolean;
}) {
  const hasImage = background?.data && background?.sts === 'generated';
  const isFailed = background?.sts === 'failed';

  return (
    <IonCard className="background-card">
      <IonCardHeader>
        <IonCardTitle>{label}</IonCardTitle>
      </IonCardHeader>
      <IonCardContent>
        {/* Image preview */}
        <div className="background-preview">
          {isGenerating ? (
            <div className="preview-loading">
              <IonSpinner name="crescent" />
              <span>Generating...</span>
            </div>
          ) : hasImage ? (
            <img
              src={`data:image/webp;base64,${background.data}`}
              alt={`${label} preview`}
              className="preview-image"
            />
          ) : (
            <div className="preview-empty">
              <IonIcon icon={imageOutline} />
              <span>{isFailed ? 'Generation failed' : 'No background set'}</span>
              {isFailed && background?.err && (
                <span className="error-message">{background.err}</span>
              )}
            </div>
          )}
        </div>

        {/* Description input for AI generation */}
        {isOwner && isPremium && (
          <IonItem className="description-input" lines="none">
            <IonTextarea
              value={description}
              onIonInput={(e) => onDescriptionChange(e.detail.value || '')}
              placeholder="Describe the background image you want..."
              rows={2}
              disabled={isGenerating}
            />
          </IonItem>
        )}

        {/* Action buttons */}
        {isOwner && (
          <div className="background-actions">
            {isPremium && (
              <IonButton
                fill="outline"
                size="small"
                onClick={onGenerate}
                disabled={isGenerating || !description.trim()}
              >
                {isGenerating ? (
                  <IonSpinner name="crescent" />
                ) : (
                  <>
                    <IonIcon slot="start" icon={sparklesOutline} />
                    {hasImage ? 'Regenerate' : 'Generate'}
                  </>
                )}
              </IonButton>
            )}
            {hasImage && (
              <IonButton
                fill="clear"
                color="danger"
                size="small"
                onClick={onRemove}
                disabled={isGenerating}
              >
                <IonIcon slot="start" icon={trashOutline} />
                Remove
              </IonButton>
            )}
          </div>
        )}
      </IonCardContent>
    </IonCard>
  );
}

export function BackgroundsTab({
  themeId,
  backgrounds,
  onGenerateBackground,
  onRemoveBackground,
  isOwner,
  isPremium,
  generatingKey,
}: BackgroundsTabProps) {
  const [variantMode, setVariantMode] = useState<VariantMode>('lt');
  const [descriptions, setDescriptions] = useState<Record<string, string>>({});

  const currentVariant = backgrounds?.[variantMode];

  const getDescriptionKey = (imageType: 'hdr' | 'ftr') => `${variantMode}-${imageType}`;

  const handleDescriptionChange = useCallback(
    (imageType: 'hdr' | 'ftr', value: string) => {
      setDescriptions((prev) => ({
        ...prev,
        [getDescriptionKey(imageType)]: value,
      }));
    },
    [variantMode],
  );

  const handleGenerate = useCallback(
    async (imageType: 'hdr' | 'ftr') => {
      const description = descriptions[getDescriptionKey(imageType)] || '';
      if (description.trim()) {
        await onGenerateBackground(variantMode, imageType, description);
      }
    },
    [variantMode, descriptions, onGenerateBackground],
  );

  const handleRemove = useCallback(
    (imageType: 'hdr' | 'ftr') => {
      onRemoveBackground(variantMode, imageType);
    },
    [variantMode, onRemoveBackground],
  );

  if (!themeId) {
    return (
      <div className="backgrounds-tab-empty">
        <p>Save the theme first to customize backgrounds.</p>
      </div>
    );
  }

  return (
    <div className="backgrounds-tab">
      {/* Light/Dark mode toggle */}
      <div className="variant-toggle">
        <IonSegment
          value={variantMode}
          onIonChange={(e) => setVariantMode(e.detail.value as VariantMode)}
        >
          <IonSegmentButton value="lt">
            <IonLabel>Light</IonLabel>
          </IonSegmentButton>
          <IonSegmentButton value="dk">
            <IonLabel>Dark</IonLabel>
          </IonSegmentButton>
        </IonSegment>
      </div>

      {/* Premium notice for free users */}
      {!isPremium && isOwner && (
        <div className="premium-notice">
          <p>AI background generation is a premium feature.</p>
        </div>
      )}

      {/* Background cards */}
      <div className="background-cards">
        {BACKGROUND_SECTIONS.map(({ key, label, placeholder }) => (
          <BackgroundCard
            key={key}
            label={label}
            imageType={key}
            variant={variantMode}
            background={currentVariant?.[key]}
            description={descriptions[getDescriptionKey(key)] || placeholder}
            onDescriptionChange={(value) => handleDescriptionChange(key, value)}
            onGenerate={() => handleGenerate(key)}
            onRemove={() => handleRemove(key)}
            isOwner={isOwner}
            isPremium={isPremium}
            isGenerating={generatingKey === `${variantMode}-${key}`}
          />
        ))}
      </div>
    </div>
  );
}

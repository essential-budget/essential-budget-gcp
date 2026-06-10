/**
 * IconGapDialog - Alerts users about missing icons when applying a theme
 *
 * When a user selects a theme for a budget, this dialog checks if the
 * theme's icon set contains all the icons used by the budget's categories.
 * If icons are missing (a "gap"), the user is offered options to:
 * - Generate missing icons using AI
 * - Continue without the missing icons (fallback to default)
 * - Cancel and choose a different theme
 */

import { useState, useCallback } from 'react';
import {
  IonButton,
  IonList,
  IonItem,
  IonLabel,
  IonSpinner,
  IonNote,
} from '@ionic/react';
import {
  warningOutline,
  sparklesOutline,
  checkmarkCircleOutline,
  alertCircleOutline,
} from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import type { EffectiveIcon } from '@my-eb-app/shared/schemas/budget-tracker';
import { IconSetApiService } from '@/services/api/entities/IconSetApiService';
import './IconGapDialog.scss';

interface IconGap {
  key: string;
  name: string;
  usedByCategories: string[];
}

interface IconGapDialogProps {
  isOpen: boolean;
  iconSetId: string;
  iconSetName: string;
  missingIcons: IconGap[];
  onClose: () => void;
  onContinue: () => void;
  onGenerate: (iconKeys: string[]) => Promise<void>;
}

export function IconGapDialog({
  isOpen,
  iconSetId,
  iconSetName,
  missingIcons,
  onClose,
  onContinue,
  onGenerate,
}: IconGapDialogProps) {
  const [generating, setGenerating] = useState(false);
  const [generated, setGenerated] = useState<Set<string>>(new Set());
  const [errors, setErrors] = useState<Map<string, string>>(new Map());

  const handleGenerateAll = useCallback(async () => {
    if (generating) return;

    setGenerating(true);
    setErrors(new Map());

    const iconSetApi = IconSetApiService.getInstance();
    const keysToGenerate = missingIcons
      .filter((icon) => !generated.has(icon.key))
      .map((icon) => icon.key);

    try {
      // Generate icons one by one with progress tracking
      for (const icon of missingIcons) {
        if (generated.has(icon.key)) continue;

        try {
          await iconSetApi.generateIcon(
            iconSetId,
            icon.key,
            icon.name, // Use the name as the description
            { noPadding: true },
          );
          setGenerated((prev) => new Set([...prev, icon.key]));
        } catch (err) {
          setErrors(
            (prev) =>
              new Map([
                ...prev,
                [icon.key, err instanceof Error ? err.message : 'Failed'],
              ]),
          );
        }
      }

      // Call onGenerate with all keys that were generated
      await onGenerate(keysToGenerate.filter((key) => !errors.has(key)));
    } finally {
      setGenerating(false);
    }
  }, [generating, missingIcons, generated, iconSetId, errors, onGenerate]);

  const handleGenerateSingle = useCallback(
    async (iconKey: string, description: string) => {
      if (generating) return;

      setGenerating(true);
      setErrors((prev) => {
        const next = new Map(prev);
        next.delete(iconKey);
        return next;
      });

      try {
        const iconSetApi = IconSetApiService.getInstance();
        await iconSetApi.generateIcon(iconSetId, iconKey, description, {
          noPadding: true,
        });
        setGenerated((prev) => new Set([...prev, iconKey]));
      } catch (err) {
        setErrors(
          (prev) =>
            new Map([
              ...prev,
              [iconKey, err instanceof Error ? err.message : 'Failed'],
            ]),
        );
      } finally {
        setGenerating(false);
      }
    },
    [generating, iconSetId],
  );

  const remainingCount = missingIcons.length - generated.size;
  const allGenerated = remainingCount === 0;

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title="Missing Icons"
      className="icon-gap-dialog"
      useReadableFonts
    >
      <div className="icon-gap-dialog-content">
        {/* Warning header */}
        <div className="gap-warning">
          <Icon ionIcon={warningOutline} color="var(--ion-color-warning)" />
          <div className="warning-text">
            <h3>Icon Set Missing Icons</h3>
            <p>
              The icon set &quot;{iconSetName}&quot; is missing{' '}
              {missingIcons.length} icon{missingIcons.length > 1 ? 's' : ''}{' '}
              used by your categories.
            </p>
          </div>
        </div>

        {/* Missing icons list */}
        <IonList className="missing-icons-list">
          {missingIcons.map((icon) => {
            const isGenerated = generated.has(icon.key);
            const error = errors.get(icon.key);

            return (
              <IonItem key={icon.key} className="missing-icon-item">
                <div className="icon-status" slot="start">
                  {isGenerated ? (
                    <Icon
                      ionIcon={checkmarkCircleOutline}
                      color="var(--ion-color-success)"
                    />
                  ) : error ? (
                    <Icon
                      ionIcon={alertCircleOutline}
                      color="var(--ion-color-danger)"
                    />
                  ) : (
                    <div className="icon-placeholder" />
                  )}
                </div>

                <IonLabel>
                  <h2>{icon.name}</h2>
                  <p>
                    Used by:{' '}
                    {icon.usedByCategories.length > 2
                      ? `${icon.usedByCategories.slice(0, 2).join(', ')} +${icon.usedByCategories.length - 2} more`
                      : icon.usedByCategories.join(', ')}
                  </p>
                  {error && <IonNote color="danger">{error}</IonNote>}
                </IonLabel>

                {!isGenerated && !generating && (
                  <IonButton
                    slot="end"
                    fill="outline"
                    size="small"
                    onClick={() => handleGenerateSingle(icon.key, icon.name)}
                  >
                    <Icon ionIcon={sparklesOutline} slot="start" />
                    Generate
                  </IonButton>
                )}
              </IonItem>
            );
          })}
        </IonList>

        {/* Action buttons */}
        <div className="gap-actions">
          {!allGenerated && (
            <IonButton
              expand="block"
              onClick={handleGenerateAll}
              disabled={generating}
            >
              {generating ? (
                <>
                  <IonSpinner slot="start" name="crescent" />
                  Generating...
                </>
              ) : (
                <>
                  <Icon ionIcon={sparklesOutline} slot="start" />
                  Generate All Missing Icons ({remainingCount})
                </>
              )}
            </IonButton>
          )}

          <IonButton
            expand="block"
            fill={allGenerated ? 'solid' : 'outline'}
            color={allGenerated ? 'primary' : 'medium'}
            onClick={onContinue}
            disabled={generating}
          >
            {allGenerated ? (
              <>
                <Icon ionIcon={checkmarkCircleOutline} slot="start" />
                Continue
              </>
            ) : (
              'Continue Without Missing Icons'
            )}
          </IonButton>
        </div>

        {!allGenerated && (
          <IonNote className="fallback-note">
            Missing icons will use default system icons as fallback.
          </IonNote>
        )}
      </div>
    </StandardModalLayout>
  );
}

/**
 * Utility function to detect icon gaps between categories and an icon set
 */
export function detectIconGaps(
  categoryIcons: Array<{ key: string; name: string; categories: string[] }>,
  availableIcons: EffectiveIcon[],
): IconGap[] {
  const availableKeys = new Set(availableIcons.map((icon) => icon.key));

  return categoryIcons
    .filter((cat) => !availableKeys.has(cat.key))
    .map((cat) => ({
      key: cat.key,
      name: cat.name,
      usedByCategories: cat.categories,
    }));
}

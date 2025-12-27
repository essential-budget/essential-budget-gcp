/**
 * IconEditDialog - Dialog for adding or editing an icon in an icon set
 *
 * Features:
 * - Name and description fields
 * - AI icon generation with preview
 * - Auto-generate key from name (add mode only)
 * - Handles both create and edit operations
 */

import { useState, useCallback, useEffect, useRef } from 'react';
import {
  IonButton,
  IonIcon,
  IonItem,
  IonInput,
  IonTextarea,
  IonSpinner,
  IonSelect,
  IonSelectOption,
  IonChip,
  IonLabel,
  useIonAlert,
} from '@ionic/react';
import { useAppToast } from '@/core/hooks/useAppToast';
import {
  checkmarkCircle,
  closeCircle,
  sparklesOutline,
  arrowForwardOutline,
  closeOutline,
  addOutline,
} from 'ionicons/icons';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import FieldLabel from '@/core/components/FieldLabel';
import { Icon } from '@/core/components/Icon/Icon';
import { useAIQuota } from '@/core/hooks/useAIQuota';
import {
  useIconGeneration,
  type GenerationStep,
  type GenerationProgress,
  type GenerationError,
  GENERATION_STEP_ORDER,
} from '../hooks/useIconGeneration';
import type { IconRowData } from '../utils/icon-row-utils';
import {
  ICON_CATEGORY_NAMES,
  type ImagenQuality,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { StorageUtils } from '@/core/utils/StorageUtils';
import './AddIconDialog.scss';

/** Step labels for the progress workflow */
const STEP_LABELS: Record<GenerationStep, string> = {
  'text-moderation': 'Moderating description',
  'image-generation': 'Generating image',
  'image-moderation': 'Moderating image',
  'svg-conversion': 'Creating SVG',
};

/** Progress workflow step display */
function ProgressStep({
  step,
  progress,
}: {
  step: GenerationStep;
  progress: GenerationProgress;
}) {
  const isComplete = progress.completedSteps.has(step);
  const isCurrent = progress.currentStep === step;
  const isFailed = progress.failedStep === step;

  const classNames = ['progress-step'];
  if (isComplete) classNames.push('complete');
  if (isCurrent) classNames.push('current');
  if (isFailed) classNames.push('failed');

  return (
    <div className={classNames.join(' ')}>
      <div className="progress-step-indicator">
        {isFailed ? (
          <IonIcon icon={closeCircle} className="progress-step-failed" />
        ) : isComplete ? (
          <IonIcon icon={checkmarkCircle} className="progress-step-check" />
        ) : isCurrent ? (
          <IonSpinner name="crescent" className="progress-step-spinner" />
        ) : (
          <div className="progress-step-pending" />
        )}
      </div>
      <span className="progress-step-label">{STEP_LABELS[step]}</span>
    </div>
  );
}

/** Generation progress workflow display */
function GenerationProgressDisplay({
  progress,
}: {
  progress: GenerationProgress;
}) {
  if (!progress.visible) return null;

  const allComplete =
    progress.completedSteps.size === GENERATION_STEP_ORDER.length;

  const classNames = ['generation-progress'];
  if (allComplete) classNames.push('complete');
  if (progress.failedStep) classNames.push('failed');

  return (
    <div className={classNames.join(' ')}>
      {GENERATION_STEP_ORDER.map((step) => (
        <ProgressStep key={step} step={step} progress={progress} />
      ))}
    </div>
  );
}

/** Error display for generation failures */
function GenerationErrorDisplay({
  error,
  onDismiss,
}: {
  error: GenerationError | null;
  onDismiss: () => void;
}) {
  if (!error) return null;

  return (
    <div
      className={`generation-error ${error.isContentFilter ? 'content-filter' : ''}`}
    >
      <IonButton
        fill="clear"
        size="small"
        className="error-close-button"
        onClick={onDismiss}
        aria-label="Dismiss error"
      >
        <IonIcon slot="icon-only" icon={closeOutline} />
      </IonButton>
      <div className="generation-error-message">{error.message}</div>
    </div>
  );
}

/** Moderation data for AI-generated icons */
interface IconModerationData {
  textModeratedAt?: string;
  moderatedAt?: string;
  moderatedAiPrompt?: string;
}

interface IconEditDialogProps {
  isOpen: boolean;
  iconSetId: string | null;
  iconStyle?: string;
  /** Icon to edit, or null for creating a new icon */
  icon: IconRowData | null;
  /** If true, dialog is read-only (e.g., revoked icon set) */
  readOnly?: boolean;
  onClose: () => void;
  onSave: (icon: {
    key: string;
    nm: string;
    desc: string;
    svg?: string;
    moderation?: IconModerationData;
    category?: string;
    tags?: string[];
  }) => Promise<void>;
  /** Called when quality preference changes, so parent can update batch operations */
  onQualityChange?: (quality: ImagenQuality) => void;
}

export function IconEditDialog({
  isOpen,
  iconSetId,
  iconStyle,
  icon,
  readOnly = false,
  onClose,
  onSave,
  onQualityChange,
}: IconEditDialogProps) {
  const [presentAlert] = useIonAlert();
  const { present: presentToast } = useAppToast();

  // Capture icon at open time to prevent stale comparisons during close animation
  const [originalIcon, setOriginalIcon] = useState<IconRowData | null>(null);
  const isEditing = originalIcon !== null;

  // Ref to track if modal is closing (prevents validation flash during close)
  const isClosingRef = useRef(false);
  // Ref to track if save was successful this session (bypasses dirty check)
  const didSaveRef = useRef(false);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [generatedSvg, setGeneratedSvg] = useState<string | null>(null);
  const [generatedModeration, setGeneratedModeration] = useState<
    IconModerationData | undefined
  >(undefined);
  const [category, setCategory] = useState<string>('Uncategorized');
  const [tags, setTags] = useState<string[]>([]);
  const [newTag, setNewTag] = useState('');
  const [saving, setSaving] = useState(false);
  const [quality, setQuality] = useState<ImagenQuality>('standard');
  // Track if user confirmed discard to prevent infinite alert loop
  const [discardConfirmed, setDiscardConfirmed] = useState(false);

  const {
    generateSingleIcon,
    isGenerating,
    generationProgress,
    lastError,
    clearError,
  } = useIconGeneration(iconSetId, quality);

  const { hasCredits } = useAIQuota();

  // Initialize/reset form state when dialog opens or closes
  useEffect(() => {
    if (isOpen) {
      // Reset refs for new session
      isClosingRef.current = false;
      didSaveRef.current = false;

      // Capture the icon prop at open time
      setOriginalIcon(icon);

      // Initialize form fields
      clearError();
      setDiscardConfirmed(false);

      if (icon) {
        setName(icon.nm);
        setDescription(icon.desc);
        setGeneratedSvg(icon.svg);
        setCategory(icon.category || 'Uncategorized');
        setTags(icon.tags || []);
      } else {
        setName('');
        setDescription('');
        setGeneratedSvg(null);
        setCategory('Uncategorized');
        setTags([]);
      }
      setGeneratedModeration(undefined);
      setNewTag('');

      // Load quality preference
      StorageUtils.getImagenQuality().then(setQuality);
    } else {
      // Reset state when dialog closes
      setDiscardConfirmed(false);
    }
  }, [isOpen, icon, clearError]);

  // Derive key from name (only for new icons): "Coffee Shop" -> "CoffeeShop"
  // Keys use PascalCase to match Lucide icon names
  const derivedKey = isEditing
    ? originalIcon!.key
    : name
        .trim()
        .split(/\s+/)
        .map(
          (word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase(),
        )
        .join('')
        .replace(/[^a-zA-Z0-9]/g, '');

  // Check if form has unsaved changes (compare against captured original, not live prop)
  const isDirty = isEditing
    ? name !== originalIcon!.nm ||
      description !== originalIcon!.desc ||
      generatedSvg !== originalIcon!.svg ||
      category !== (originalIcon!.category || 'Uncategorized') ||
      JSON.stringify(tags) !== JSON.stringify(originalIcon!.tags || [])
    : name !== '' ||
      description !== '' ||
      generatedSvg !== null ||
      tags.length > 0;

  // Confirm discard changes before closing
  const confirmDiscard = useCallback(async (): Promise<boolean> => {
    if (didSaveRef.current) return true;
    if (!isDirty) return true;
    // Already confirmed discard - allow dismiss without prompting again
    if (discardConfirmed) return true;

    return new Promise((resolve) => {
      presentAlert({
        header: 'Discard Changes?',
        message:
          'You have unsaved changes. Are you sure you want to discard them?',
        buttons: [
          { text: 'Cancel', role: 'cancel', handler: () => resolve(false) },
          {
            text: 'Discard',
            role: 'destructive',
            handler: () => {
              setDiscardConfirmed(true);
              resolve(true);
            },
          },
        ],
      });
    });
  }, [isDirty, discardConfirmed, presentAlert]);

  // Handle quality change - save to storage and notify parent
  const handleQualityChange = useCallback(
    (newQuality: ImagenQuality) => {
      setQuality(newQuality);
      StorageUtils.saveImagenQuality(newQuality);
      onQualityChange?.(newQuality);
    },
    [onQualityChange],
  );

  const handleGenerate = useCallback(async () => {
    if (!description.trim()) return;

    // Check if user has enough credits
    if (!hasCredits) {
      await presentToast({
        message: "You've used all your AI credits.",
        color: 'warning',
        duration: 3000,
      });
      return;
    }

    const result = await generateSingleIcon(description, iconStyle);
    if (result) {
      setGeneratedSvg(result.svg);
      setGeneratedModeration(result.moderation);
      // Update category and tags from AI suggestion
      if (result.metadata) {
        setCategory(result.metadata.category || 'Uncategorized');
        setTags(result.metadata.tags || []);
      }
    }
  }, [description, iconStyle, generateSingleIcon, hasCredits, presentToast]);

  const handleSave = useCallback(async () => {
    if (!name.trim() || !derivedKey) return;

    isClosingRef.current = true;
    setSaving(true);

    try {
      await onSave({
        key: derivedKey,
        nm: name.trim(),
        desc: description.trim(),
        svg: generatedSvg || undefined,
        moderation: generatedModeration,
        category: category !== 'Uncategorized' ? category : undefined,
        tags: tags.length > 0 ? tags : undefined,
      });

      didSaveRef.current = true;
      onClose();
    } catch (error) {
      console.error('Error saving icon:', error);
      isClosingRef.current = false;
    } finally {
      setSaving(false);
    }
  }, [
    name,
    derivedKey,
    description,
    generatedSvg,
    generatedModeration,
    category,
    tags,
    onSave,
    onClose,
  ]);

  // Handle adding a new tag
  const handleAddTag = useCallback(() => {
    const trimmedTag = newTag.trim().toLowerCase();
    if (trimmedTag && !tags.includes(trimmedTag) && tags.length < 20) {
      setTags([...tags, trimmedTag]);
      setNewTag('');
    }
  }, [newTag, tags]);

  // Handle removing a tag
  const handleRemoveTag = useCallback(
    (tagToRemove: string) => {
      setTags(tags.filter((t) => t !== tagToRemove));
    },
    [tags],
  );

  // Handle Enter key in tag input
  const handleTagKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        handleAddTag();
      }
    },
    [handleAddTag],
  );

  // Don't reset state here - let the initialization useEffect handle it when dialog reopens
  // This prevents the form from visibly clearing during the close animation
  const handleClose = useCallback(() => {
    onClose();
  }, [onClose]);

  const canSave = name.trim().length > 0 && derivedKey.length > 0;

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={handleClose}
      title={isEditing ? (readOnly ? 'View Icon' : 'Edit Icon') : 'Add Icon'}
      onSave={readOnly ? undefined : handleSave}
      saveDisabled={!canSave || saving}
      canDismiss={confirmDiscard}
    >
      <div className="add-icon-dialog-content">
        <IonItem>
          <div style={{ width: '100%' }}>
            <FieldLabel
              label="Name"
              required
              info="A short name for this icon. Used as a unique identifier within the icon set."
              infoTriggerId="icon-name-info"
            />
            <IonInput
              value={name}
              onIonInput={(e) => setName(e.detail.value || '')}
              placeholder="e.g., Coffee Shop"
              maxlength={50}
              readonly={isEditing || readOnly}
            />
          </div>
        </IonItem>

        <IonItem>
          <div style={{ width: '100%' }}>
            <FieldLabel
              label="Description"
              info="Describe what the icon should look like. AI uses this along with your Icon Set's style and line thickness to generate the icon."
              infoTriggerId="icon-description-info"
            />
            <IonTextarea
              value={description}
              onIonInput={(e) => setDescription(e.detail.value || '')}
              placeholder="e.g., A coffee cup with steam rising from it"
              rows={3}
              maxlength={300}
              readonly={readOnly}
            />
            <div className="character-count">{description.length}/300</div>
          </div>
        </IonItem>

        {!readOnly && (
          <IonItem>
            <div style={{ width: '100%' }}>
              <FieldLabel
                label="Quality"
                info="Higher quality produces more detailed icons but uses more credits. Fast is good for testing, High for final icons."
                infoTriggerId="icon-quality-info"
              />
              <IonSelect
                value={quality}
                onIonChange={(e) =>
                  handleQualityChange(e.detail.value as ImagenQuality)
                }
                interface="alert"
                interfaceOptions={{ header: 'Generation Quality' }}
              >
                <IonSelectOption value="fast">Fast (5 credits)</IonSelectOption>
                <IonSelectOption value="standard">
                  Standard (10 credits)
                </IonSelectOption>
                <IonSelectOption value="high">
                  High (15 credits)
                </IonSelectOption>
              </IonSelect>
            </div>
          </IonItem>
        )}

        {/* Category - editable in edit mode */}
        <IonItem>
          <div style={{ width: '100%' }}>
            <FieldLabel
              label="Category"
              info="Category helps organize icons in the picker. AI suggests a category when generating, but you can change it."
              infoTriggerId="icon-category-info"
            />
            <IonSelect
              value={category}
              onIonChange={(e) => setCategory(e.detail.value)}
              interface="alert"
              interfaceOptions={{ header: 'Icon Category' }}
              disabled={readOnly}
            >
              <IonSelectOption value="Uncategorized">
                Uncategorized
              </IonSelectOption>
              {ICON_CATEGORY_NAMES.map((cat) => (
                <IonSelectOption key={cat} value={cat}>
                  {cat}
                </IonSelectOption>
              ))}
            </IonSelect>
          </div>
        </IonItem>

        {/* Tags/Synonyms - editable */}
        <IonItem>
          <div style={{ width: '100%' }}>
            <FieldLabel
              label="Search Tags"
              info="Tags help users find this icon when searching. AI suggests tags when generating, but you can add or remove them."
              infoTriggerId="icon-tags-info"
            />
            {!readOnly && (
              <div className="tag-input-row">
                <IonInput
                  value={newTag}
                  onIonInput={(e) => setNewTag(e.detail.value || '')}
                  onKeyDown={handleTagKeyDown}
                  placeholder="Add a tag..."
                  maxlength={30}
                />
                <IonButton
                  fill="clear"
                  onClick={handleAddTag}
                  disabled={!newTag.trim() || tags.length >= 20}
                >
                  <IonIcon slot="icon-only" icon={addOutline} />
                </IonButton>
              </div>
            )}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }}>
              {tags.map((tag) => (
                <IonChip key={tag} outline>
                  <IonLabel>{tag}</IonLabel>
                  {!readOnly && (
                    <IonIcon
                      icon={closeOutline}
                      onClick={() => handleRemoveTag(tag)}
                    />
                  )}
                </IonChip>
              ))}
              {tags.length === 0 && (
                <span
                  style={{ color: 'var(--ion-color-medium)', fontSize: '14px' }}
                >
                  No tags yet
                </span>
              )}
            </div>
            <div className="character-count">{tags.length}/20 tags</div>
          </div>
        </IonItem>

        {/* Read-only mode: just show the icon preview */}
        {readOnly ? (
          generatedSvg && (
            <div className="icon-preview-container icon-preview-container--readonly">
              <div className="icon-preview-box">
                <span className="icon-preview-label">Icon</span>
                <div className="icon-preview-frame">
                  <div
                    dangerouslySetInnerHTML={{
                      __html: generatedSvg.includes('width="100%"')
                        ? generatedSvg
                        : generatedSvg.replace(
                            '<svg',
                            '<svg width="100%" height="100%"',
                          ),
                    }}
                  />
                </div>
              </div>
            </div>
          )
        ) : (
          <>
            {/* Error display */}
            <GenerationErrorDisplay error={lastError} onDismiss={clearError} />

            {/* Preview area */}
            <div className="icon-preview-container">
              <div className="preview-area">
                {/* Default icon */}
                {originalIcon?.lucideIcon && (
                  <div className="icon-preview-box">
                    <span className="icon-preview-label">Default</span>
                    <div className="icon-preview-frame">
                      <Icon
                        icon={originalIcon.lucideIcon}
                        width="100%"
                        border={false}
                      />
                    </div>
                  </div>
                )}

                {/* Arrow */}
                {originalIcon?.lucideIcon && (
                  <div
                    style={{
                      fontSize: '32px',
                      color: 'var(--ion-text-color)',
                      display: 'flex',
                      alignItems: 'center',
                    }}
                  >
                    <IonIcon icon={arrowForwardOutline} />
                  </div>
                )}

                {/* Custom SVG */}
                <div className="icon-preview-box">
                  <span className="icon-preview-label">CUSTOM</span>
                  <div className="icon-preview-frame">
                    {isGenerating &&
                    generationProgress.completedSteps.size <
                      GENERATION_STEP_ORDER.length ? (
                      <IonSpinner
                        name="crescent"
                        className="icon-preview-spinner"
                      />
                    ) : generatedSvg ? (
                      <div
                        dangerouslySetInnerHTML={{
                          __html: generatedSvg.includes('width="100%"')
                            ? generatedSvg
                            : generatedSvg.replace(
                                '<svg',
                                '<svg width="100%" height="100%"',
                              ),
                        }}
                      />
                    ) : (
                      <span className="icon-preview-placeholder">—</span>
                    )}
                  </div>
                </div>
              </div>

              {/* Generation progress workflow */}
              <GenerationProgressDisplay progress={generationProgress} />

              <div className="generate-button-container">
                <IonButton
                  fill="solid"
                  onClick={handleGenerate}
                  disabled={!description.trim() || isGenerating}
                >
                  {isGenerating ? (
                    <IonSpinner slot="start" name="crescent" />
                  ) : (
                    <IonIcon slot="start" icon={sparklesOutline} />
                  )}
                  {generatedSvg ? 'Regenerate' : 'Generate'}
                </IonButton>
              </div>
            </div>
          </>
        )}
      </div>
    </StandardModalLayout>
  );
}

// Keep the old export name for backwards compatibility
export { IconEditDialog as AddIconDialog };

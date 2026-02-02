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
  IonItem,
  IonInput,
  IonTextarea,
  IonSelect,
  IonSelectOption,
  IonLabel,
  IonRange,
  useIonAlert,
} from '@ionic/react';
import { useAppToast } from '@/core/hooks/useAppToast';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import FieldLabel from '@/core/components/FieldLabel';
import { useCreditBalance, PurchaseCreditsModal } from '@/features/credits';
import { useIconGeneration } from '../../hooks/useIconGeneration';
import {
  DEFAULT_CORNER_SMOOTHING,
  type ImagenQuality,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { StorageUtils } from '@/core/utils/StorageUtils';
import { IconPreviewSection } from './IconPreviewSection';
import { IconMetadataSection } from './IconMetadataSection';
import type { IconEditDialogProps, IconModerationData } from './types';
import type { IconRowData } from '../../utils/icon-row-utils';
import '../AddIconDialog.scss';

export function IconEditDialog({
  isOpen,
  iconSetId,
  iconStyle,
  iconSetCornerSmoothing = DEFAULT_CORNER_SMOOTHING,
  icon,
  readOnly = false,
  showDefaultPreview = true,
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

  // Form state
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [generatedSvg, setGeneratedSvg] = useState<string | null>(null);
  const [generatedModeration, setGeneratedModeration] = useState<
    IconModerationData | undefined
  >(undefined);
  const [category, setCategory] = useState<string>('Uncategorized');
  const [tags, setTags] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [quality, setQuality] = useState<ImagenQuality>('fast');
  const [cornerSmoothingOverride, setCornerSmoothingOverride] = useState<
    number | null
  >(null);
  const [discardConfirmed, setDiscardConfirmed] = useState(false);
  const [expandedDescription, setExpandedDescription] = useState<string | null>(
    null,
  );

  const {
    generateSingleIcon,
    isGenerating,
    generationProgress,
    lastError,
    clearError,
  } = useIconGeneration(iconSetId, quality);

  // Icon generation credits
  const {
    balance: creditBalance,
    refresh: refreshCredits,
    decrementCredits,
    isLowBalance,
  } = useCreditBalance();
  const [showPurchaseModal, setShowPurchaseModal] = useState(false);
  // Warning message shown in banner (null = show default low balance message)
  const [creditsWarningMessage, setCreditsWarningMessage] = useState<
    string | null
  >(null);

  // Update warning reactively as balance changes (e.g. after generation or purchase via SSE)
  useEffect(() => {
    if (!creditBalance) return;
    if (creditBalance.total <= 0) {
      setCreditsWarningMessage("You've used all your icon credits.");
    } else if (isLowBalance) {
      setCreditsWarningMessage(null); // null = use default low-balance message in banner
    } else {
      setCreditsWarningMessage(null);
    }
  }, [creditBalance, isLowBalance]);

  // Track if we've checked initial balance when dialog opens
  const hasCheckedInitialBalanceRef = useRef(false);

  // Auto-open purchase modal when dialog opens with no credits
  useEffect(() => {
    if (
      isOpen &&
      creditBalance !== null &&
      !hasCheckedInitialBalanceRef.current
    ) {
      hasCheckedInitialBalanceRef.current = true;
      if (creditBalance.total <= 0) {
        setShowPurchaseModal(true);
      }
    }
    // Reset the flag when dialog closes
    if (!isOpen) {
      hasCheckedInitialBalanceRef.current = false;
    }
  }, [isOpen, creditBalance]);

  // Initialize/reset form state when dialog opens
  useEffect(() => {
    if (isOpen) {
      isClosingRef.current = false;
      didSaveRef.current = false;
      setOriginalIcon(icon);
      clearError();
      setDiscardConfirmed(false);

      if (icon) {
        setName(icon.nm);
        setDescription(icon.desc);
        setGeneratedSvg(icon.svg);
        setCategory(icon.category || 'Uncategorized');
        setTags(icon.tags || []);
        setExpandedDescription(icon.expDesc || null);
        setCornerSmoothingOverride(icon.cornerSmoothing ?? null);
      } else {
        setName('');
        setDescription('');
        setGeneratedSvg(null);
        setCategory('Uncategorized');
        setTags([]);
        setExpandedDescription(null);
        setCornerSmoothingOverride(null);
      }
      setGeneratedModeration(undefined);
      setCreditsWarningMessage(null);
      StorageUtils.getImagenQuality().then(setQuality);
    } else {
      setDiscardConfirmed(false);
    }
  }, [isOpen, icon, clearError]);

  // Derive key from name (only for new icons)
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

  // Check if form has unsaved changes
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

  const confirmDiscard = useCallback(async (): Promise<boolean> => {
    if (didSaveRef.current) return true;
    if (!isDirty) return true;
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

    // Check icon generation credits (UI check - backend enforces this too)
    const qualityCost = quality === 'high' ? 3 : quality === 'standard' ? 2 : 1;
    if (!creditBalance || creditBalance.total < qualityCost) {
      setCreditsWarningMessage(
        `You need ${qualityCost} credit${qualityCost !== 1 ? 's' : ''} for ${quality} quality. You have ${creditBalance?.total ?? 0}.`,
      );
      return;
    }

    // Note: Credit consumption now happens server-side in /api/generate/icon-set-icon
    // This prevents users from gaming the system by closing their browser
    // The backend also refunds credits automatically on technical failures

    setGeneratedSvg(null);
    const effectiveCornerSmoothing =
      cornerSmoothingOverride ?? iconSetCornerSmoothing;

    const result = await generateSingleIcon(
      description,
      iconStyle,
      effectiveCornerSmoothing,
    );

    // Always refresh credits after generation attempt (balance changed server-side)
    refreshCredits();

    if (result) {
      setGeneratedSvg(result.svg);
      setGeneratedModeration(result.moderation);
      if (result.metadata) {
        // Only use AI-suggested category for new icons or icons without an existing category.
        // When mapping a default BudgetIcon to a new visual, preserve the original category.
        const existingCategory = originalIcon?.category;
        if (!existingCategory || existingCategory === 'Uncategorized') {
          setCategory(result.metadata.category || 'Uncategorized');
        }
        setTags(result.metadata.tags || []);
        if (result.metadata.expandedDescription) {
          setExpandedDescription(result.metadata.expandedDescription);
        }
      }

      // Optimistically update local balance; triggers isLowBalance recomputation
      decrementCredits(qualityCost);
    } else if (lastError?.isInsufficientCredits) {
      // Generation failed due to insufficient credits
      setCreditsWarningMessage(
        "You don't have enough credits to generate icons. Purchase more to continue.",
      );
    }
  }, [
    description,
    iconStyle,
    iconSetId,
    derivedKey,
    iconSetCornerSmoothing,
    cornerSmoothingOverride,
    generateSingleIcon,
    quality,
    creditBalance,
    lastError,
    refreshCredits,
    decrementCredits,
    presentToast,
    originalIcon,
  ]);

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
        expandedDescription: expandedDescription || undefined,
        cornerSmoothing: cornerSmoothingOverride ?? undefined,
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
    expandedDescription,
    cornerSmoothingOverride,
    onSave,
    onClose,
  ]);

  const canSave = name.trim().length > 0 && derivedKey.length > 0;

  /**
   * Handle closing the purchase modal
   * User should be able to close it and continue working
   * Note: Don't clear creditsWarningMessage here - let the effect handle it
   * based on the new balance to avoid flicker from multiple state updates
   */
  const handlePurchaseModalClose = useCallback(() => {
    setShowPurchaseModal(false);
    refreshCredits();
  }, [refreshCredits]);

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title={isEditing ? (readOnly ? 'View Icon' : 'Edit Icon') : 'Add Icon'}
      onSave={readOnly ? undefined : handleSave}
      saveDisabled={!canSave || saving}
      canDismiss={confirmDiscard}
    >
      <div className="add-icon-dialog-content">
        {/* Low credits / insufficient credits banner */}
        {!readOnly && (isLowBalance || creditsWarningMessage) && (
          <div className="low-credits-banner">
            <span className="low-credits-message">
              {creditsWarningMessage ??
                `You have ${creditBalance!.total} icon credit${creditBalance!.total !== 1 ? 's' : ''} remaining`}
            </span>
            <IonButton
              size="small"
              fill="clear"
              onClick={() => setShowPurchaseModal(true)}
            >
              Buy More
            </IonButton>
          </div>
        )}

        {/* Name field */}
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

        {/* Description field */}
        <IonItem>
          <div style={{ width: '100%' }}>
            <FieldLabel
              label="Description"
              required
              info="Describe what the icon should look like. AI uses this along with your Icon Set's style and line thickness to generate the icon."
              infoTriggerId="icon-description-info"
            />
            <IonTextarea
              value={description}
              onIonInput={(e) => setDescription(e.detail.value || '')}
              placeholder="e.g., A coffee cup with steam rising from it"
              rows={2}
              maxlength={300}
              readonly={readOnly}
            />
            <div className="character-count">{description.length}/300</div>
          </div>
        </IonItem>

        {/* Quality and Corner Smoothing - edit mode only */}
        {!readOnly && (
          <>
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
                  <IonSelectOption value="fast">
                    Fast (1 credit)
                  </IonSelectOption>
                  <IonSelectOption value="standard">
                    Standard (2 credits)
                  </IonSelectOption>
                  <IonSelectOption value="high">
                    High (3 credits)
                  </IonSelectOption>
                </IonSelect>
              </div>
            </IonItem>

            <IonItem>
              <div style={{ width: '100%' }}>
                <FieldLabel
                  label="Corner Smoothing"
                  info={`Controls how corners appear. ${cornerSmoothingOverride === null ? `Using icon set default (${iconSetCornerSmoothing}%).` : 'Custom value for this icon.'} 0% = sharp corners, 100% = smooth curves.`}
                  infoTriggerId="icon-corner-smoothing-info"
                />
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'flex-end',
                    gap: '8px',
                    marginTop: '-16px',
                    marginBottom: '8px',
                  }}
                >
                  <IonRange
                    min={0}
                    max={100}
                    step={1}
                    value={cornerSmoothingOverride ?? iconSetCornerSmoothing}
                    onIonChange={(e) =>
                      setCornerSmoothingOverride(e.detail.value as number)
                    }
                    pin
                    pinFormatter={(value) => `${value}%`}
                    style={{ flex: 1 }}
                  >
                    <IonLabel slot="start">Sharp</IonLabel>
                    <IonLabel slot="end">Smooth</IonLabel>
                  </IonRange>
                  <IonButton
                    fill="clear"
                    size="small"
                    style={{ marginBottom: '6px' }}
                    onClick={() => setCornerSmoothingOverride(null)}
                    disabled={cornerSmoothingOverride === null}
                  >
                    Reset
                  </IonButton>
                </div>
              </div>
            </IonItem>
          </>
        )}

        {/* Read-only mode: show icon preview and metadata */}
        {readOnly ? (
          <>
            {generatedSvg && (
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
            )}

            <IconMetadataSection
              readOnly
              category={category}
              onCategoryChange={setCategory}
              tags={tags}
              onTagsChange={setTags}
              expandedDescription={expandedDescription}
            />
          </>
        ) : (
          <>
            <IconPreviewSection
              originalIcon={originalIcon}
              generatedSvg={generatedSvg}
              isGenerating={isGenerating}
              generationProgress={generationProgress}
              lastError={lastError}
              description={description}
              showDefaultPreview={showDefaultPreview}
              onGenerate={handleGenerate}
              onClearError={clearError}
            />

            <IconMetadataSection
              readOnly={false}
              category={category}
              onCategoryChange={setCategory}
              tags={tags}
              onTagsChange={setTags}
              expandedDescription={expandedDescription}
              showRegenerateNote
            />
          </>
        )}
      </div>

      {/* Purchase credits modal - shown when user clicks Buy More */}
      <PurchaseCreditsModal
        isOpen={showPurchaseModal}
        onClose={handlePurchaseModalClose}
      />
    </StandardModalLayout>
  );
}

// Keep the old export name for backwards compatibility
export { IconEditDialog as AddIconDialog };

/**
 * ThemeCreateDialog - Unified theme creation dialog
 *
 * Replaces the 3-card ThemeMethodSelector with a single dialog that has two modes:
 * - Manual: Name, Description, full color palette editor
 * - AI Generated: Integrated AI or BYOAI with style presets
 */

import React, {
  useState,
  useCallback,
  useEffect,
  useMemo,
  useRef,
} from 'react';
import {
  IonItem,
  IonLabel,
  IonInput,
  IonTextarea,
  IonContent,
  IonSelect,
  IonSelectOption,
  IonButton,
  IonText,
  IonSegment,
  IonSegmentButton,
  useIonAlert,
} from '@ionic/react';
import { useAppToast } from '@/core/hooks/useAppToast';
import { useApiRequest } from '@/core/hooks/useApiRequest';
import { copyOutline, checkmarkCircleOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import { PromptCopySection } from '@/features/ai/transaction-analysis/components/PromptCopySection';
import FormError from '@/core/components/FormError';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import FieldLabel from '@/core/components/FieldLabel';
import { AIModeToggle } from '@/core/components/AIModeToggle';
import { subscriptionService } from '@/core/features/subscription/services/SubscriptionService';
import { useAIMode } from '@/features/ai/transaction-analysis/hooks/useAIMode';
import { ThemeApiService } from '@/services/api/entities/ThemeApiService';
import { PromptGenerationService } from '@my-eb-app/shared';
import { ThemeDataSchema } from '@my-eb-app/shared/schemas/budget-tracker';
import { ThemeColorsEditor } from './ThemeColorsEditor';
import { getDefaultThemeData } from '../utils/theme-defaults';
import type {
  ThemeData,
  StylePreset,
} from '@my-eb-app/shared/schemas/budget-tracker';
import './ThemeCreateDialog.scss';

// Style presets for AI mode
const STYLE_PRESETS: {
  value: StylePreset;
  label: string;
  description: string;
}[] = [
  {
    value: 'americana',
    label: 'Americana',
    description: 'Red, white, and blue, stars and stripes, bold and patriotic',
  },
  {
    value: 'candyPink',
    label: 'Candy Pink',
    description: 'Hot pink accents, glamorous, bold and fun with high energy',
  },
  {
    value: 'christmas',
    label: 'Christmas',
    description: 'Festive red and green, candy cane stripes, warm and cheerful',
  },
  {
    value: 'classic',
    label: 'Classic',
    description:
      'Traditional look with warm colors, softer edges, and a timeless feel',
  },
  {
    value: 'easter',
    label: 'Easter',
    description:
      'Soft pastels, spring greens, lavender and pink, light and fresh',
  },
  {
    value: 'fuchsia',
    label: 'Fuchsia',
    description:
      'Fuchsia and pastels, soft pinks, playful and whimsical aesthetic',
  },
  {
    value: 'halloween',
    label: 'Halloween',
    description:
      'Orange and black, spooky purples, eerie greens, dark and mysterious',
  },
  {
    value: 'mechanic',
    label: 'Mechanic',
    description:
      'Industrial grays, oil black, metallic accents, rugged and tough',
  },
  {
    value: 'minimal',
    label: 'Minimal',
    description:
      'Monochromatic or near-monochromatic, lots of whitespace, ultra-clean',
  },
  {
    value: 'modern',
    label: 'Modern',
    description:
      'Clean, minimal design with sharp edges, subtle shadows, and a professional color palette',
  },
  {
    value: 'neon',
    label: 'Neon',
    description:
      'Electric neon colors, glowing accents, dark backgrounds, retro 80s vibes',
  },
  {
    value: 'newyears',
    label: 'New Years',
    description:
      'Midnight black, champagne gold, silver sparkles, elegant and celebratory',
  },
  {
    value: 'playful',
    label: 'Playful',
    description:
      'Vibrant colors, rounded corners, and a fun, energetic appearance',
  },
  {
    value: 'primary',
    label: 'Primary',
    description:
      'Bold red, blue, and yellow, simple and striking, classic color theory',
  },
  {
    value: 'professional',
    label: 'Professional',
    description:
      'Corporate feel with muted colors, clean lines, and business-like aesthetics',
  },
  {
    value: 'rustic',
    label: 'Rustic',
    description:
      'Earthy browns and greens, natural wood tones, warm and organic',
  },
  {
    value: 'thanksgiving',
    label: 'Thanksgiving',
    description:
      'Harvest oranges, deep reds, golden yellows, warm autumn browns',
  },
  {
    value: 'tropical',
    label: 'Tropical',
    description:
      'Turquoise waters, palm greens, beige sands, warm sunset hues, bright and breezy',
  },
  {
    value: 'tuxedo',
    label: 'Tuxedo',
    description:
      'Black and white elegance, high contrast, sophisticated and formal',
  },
  {
    value: 'vibrant',
    label: 'Vibrant',
    description: 'Bold, saturated colors with high contrast and visual impact',
  },
];

type CreationMode = 'manual' | 'ai';
type WorkflowStep = 'input' | 'prompt' | 'paste';
type VariantMode = 'light' | 'dark';

interface ThemeCreateDialogProps {
  isOpen: boolean;
  onClose: () => void;
  /** Called when manual theme is saved - parent handles API call */
  onSave: (data: {
    nm: string;
    desc?: string;
    data: ThemeData;
  }) => Promise<void>;
  /** Callback when AI theme is successfully created */
  onSuccess?: (themeId: string, themeName: string) => void;
}

export function ThemeCreateDialog({
  isOpen,
  onClose,
  onSave,
  onSuccess,
}: ThemeCreateDialogProps) {
  const themeApi = ThemeApiService.getInstance();
  const userIsPremium = subscriptionService.isPremium();
  const [presentAlert] = useIonAlert();
  const { presentApiError } = useAppToast();
  const { request } = useApiRequest();

  // Track when intentionally saving to skip discard confirmation
  const isSavingRef = useRef(false);

  // Creation mode - default to AI for premium users
  const [creationMode, setCreationMode] = useState<CreationMode>(
    userIsPremium ? 'ai' : 'manual',
  );

  // AI mode management
  const aiMode = useAIMode(userIsPremium);
  const [localUseIntegratedAI, setLocalUseIntegratedAI] = useState<
    boolean | null
  >(null);
  const useIntegratedAI = localUseIntegratedAI ?? aiMode.useIntegratedAI;
  const effectiveUseIntegratedAI = userIsPremium ? useIntegratedAI : false;

  // Form state (shared between modes)
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');

  // Manual mode state
  const [themeData, setThemeData] = useState<ThemeData>(getDefaultThemeData());
  const [variantMode, setVariantMode] = useState<VariantMode>('light');

  // AI mode state
  const [selectedPreset, setSelectedPreset] = useState<StylePreset | ''>('');
  const [step, setStep] = useState<WorkflowStep>('input');
  const [generatedPrompt, setGeneratedPrompt] = useState('');
  const [copied, setCopied] = useState(false);
  const [aiResponse, setAiResponse] = useState('');
  const [parseError, setParseError] = useState<string | null>(null);
  const [validationErrors, setValidationErrors] = useState<string[]>([]);
  const [isGenerating, setIsGenerating] = useState(false);
  const [loadingMessage, setLoadingMessage] = useState('');
  const [copiedErrors, setCopiedErrors] = useState(false);

  // Duplicate name validation
  const [existingThemeNames, setExistingThemeNames] = useState<string[]>([]);
  const [isDuplicateName, setIsDuplicateName] = useState(false);
  const [nameTouched, setNameTouched] = useState(false);

  // Reset form when modal opens/closes
  useEffect(() => {
    if (isOpen) {
      setCreationMode(userIsPremium ? 'ai' : 'manual');
      setName('');
      setDescription('');
      setThemeData(getDefaultThemeData());
      setVariantMode('light');
      setSelectedPreset('');
      setStep('input');
      setGeneratedPrompt('');
      setCopied(false);
      setAiResponse('');
      setParseError(null);
      setValidationErrors([]);
      setLocalUseIntegratedAI(null);
      setIsGenerating(false);
      setLoadingMessage('');
      setCopiedErrors(false);
      setNameTouched(false);
      setIsDuplicateName(false);
      isSavingRef.current = false;

      // Fetch existing theme names for duplicate checking
      themeApi
        .list()
        .then((response) => {
          setExistingThemeNames(response.themes.map((t) => t.nm.toLowerCase()));
        })
        .catch(() => {
          // Ignore errors - duplicate checking is optional
        });
    }
  }, [isOpen, userIsPremium, themeApi]);

  // Check for duplicate name
  useEffect(() => {
    if (nameTouched && name.trim()) {
      const duplicate = existingThemeNames.includes(name.trim().toLowerCase());
      setIsDuplicateName(duplicate);
    } else {
      setIsDuplicateName(false);
    }
  }, [name, existingThemeNames, nameTouched]);

  // Handle AI mode toggle
  const handleAIModeToggle = useCallback(
    async (checked: boolean) => {
      setLocalUseIntegratedAI(checked);
      await aiMode.handleToggle(checked);
    },
    [aiMode],
  );

  // Check if form is valid
  const canSaveManual = name.trim().length > 0 && !isDuplicateName;
  const canGenerateAI =
    name.trim().length > 0 &&
    !isDuplicateName &&
    (selectedPreset || description.trim());

  // Generate BYOAI prompt
  const byoaiPrompt = useMemo(() => {
    return PromptGenerationService.generateThemePromptWithContext(
      description,
      selectedPreset || undefined,
    );
  }, [description, selectedPreset]);

  // Save theme helper for AI mode
  const saveAITheme = useCallback(
    async (aiThemeData: ThemeData): Promise<string | null> => {
      setLoadingMessage('Saving your theme...');

      const result = await request(
        (opts) =>
          themeApi.create(
            {
              nm: name.trim(),
              desc: description.trim() || undefined,
              stylePreset: selectedPreset || null,
              data: aiThemeData,
              ai: true,
            },
            opts,
          ),
        {
          context: 'save theme',
          awaitSSEConfirmation: true,
          sseRequiresBudget: false,
        },
      );

      return result.ok ? result.data.theme.id : null;
    },
    [name, description, selectedPreset, themeApi, request],
  );

  // Handle manual save - await parent API call, then close
  const handleManualSave = useCallback(async () => {
    if (!canSaveManual) return;
    isSavingRef.current = true;
    await onSave({
      nm: name.trim(),
      desc: description.trim() || undefined,
      data: themeData,
    });
    onClose();
  }, [canSaveManual, name, description, themeData, onClose, onSave]);

  // Handle integrated AI generation (uses built-in loading indicator)
  // This handler manages its own timeout to guarantee isGenerating is always reset
  const handleIntegratedGenerate = useCallback(async () => {
    if (!canGenerateAI) return;

    setIsGenerating(true);
    setLoadingMessage('Generating your theme colors...');

    // Timeout for AI operations (2 minutes) - we manage this ourselves to guarantee cleanup
    const AI_TIMEOUT_MS = 120000;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    let timedOut = false;

    const timeoutPromise = new Promise<never>((_, reject) => {
      timeoutId = setTimeout(() => {
        timedOut = true;
        reject(new Error('Theme generation timed out. Please try again.'));
      }, AI_TIMEOUT_MS);
    });

    try {
      // Race the API call against our timeout
      const result = await Promise.race([
        themeApi.generateColors(
          description.trim(),
          selectedPreset || undefined,
        ),
        timeoutPromise,
      ]);

      if (timeoutId) clearTimeout(timeoutId);

      if (result.error) {
        if (result.moderationRejection) {
          await presentAlert({
            header: 'Content Filter',
            message: `We weren't able to generate this theme.\n\nOur AI content filter (required for Apple App Store and Google Play compliance) flagged this request.\n\nTry rephrasing your description with different words.`,
            buttons: ['OK'],
          });
        } else {
          await presentAlert({
            header: 'Generation Failed',
            message: result.error,
            buttons: ['OK'],
          });
        }
        return;
      }

      if (!result.data) {
        await presentAlert({
          header: 'Generation Failed',
          message: 'No theme data was returned. Please try again.',
          buttons: ['OK'],
        });
        return;
      }

      // Auto-save the theme
      setLoadingMessage('Saving your theme...');
      const themeId = await saveAITheme(result.data);
      if (themeId) {
        isSavingRef.current = true;
        onSuccess?.(themeId, name.trim());
        onClose();
      }
    } catch (err) {
      if (timeoutId) clearTimeout(timeoutId);
      console.error('Error generating theme:', err);

      // Only show toast if we haven't already (timeout shows its own message)
      if (!timedOut) {
        presentApiError(err, 'generate theme colors');
      } else {
        presentApiError(
          new Error('Theme generation timed out'),
          'generate theme',
        );
      }
    } finally {
      // ALWAYS reset loading state - guarantees spinner never gets stuck
      setIsGenerating(false);
    }
  }, [
    canGenerateAI,
    themeApi,
    description,
    selectedPreset,
    presentApiError,
    saveAITheme,
    onSuccess,
    name,
    onClose,
    presentAlert,
  ]);

  // Handle BYOAI prompt generation
  const handleGeneratePrompt = useCallback(() => {
    if (!canGenerateAI) return;
    setGeneratedPrompt(byoaiPrompt);
    setStep('prompt');
  }, [canGenerateAI, byoaiPrompt]);

  // Handle copy prompt
  const handleCopyPrompt = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(generatedPrompt);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
      // Auto-advance to paste step after a brief delay
      setTimeout(() => setStep('paste'), 1000);
    } catch {
      console.error('Failed to copy prompt');
    }
  }, [generatedPrompt]);

  // Handle copy validation errors
  const handleCopyErrors = useCallback(async () => {
    const errorText = `Please fix the following validation errors in the theme JSON:\n\n${validationErrors.map((e) => `• ${e}`).join('\n')}\n\nPlease provide the corrected JSON response.`;
    try {
      await navigator.clipboard.writeText(errorText);
      setCopiedErrors(true);
      setTimeout(() => setCopiedErrors(false), 2000);
    } catch {
      console.error('Failed to copy errors');
    }
  }, [validationErrors]);

  // Handle AI response paste
  const handleAIResponseChange = useCallback((value: string) => {
    setAiResponse(value);
    setParseError(null);
    setValidationErrors([]);

    if (!value.trim()) return;

    try {
      const jsonMatch = value.match(/\{[\s\S]*\}/);
      if (!jsonMatch) {
        setParseError(
          'No valid JSON found in the response. Make sure you paste the complete JSON object.',
        );
        return;
      }

      const parsed = JSON.parse(jsonMatch[0]);
      const validated = ThemeDataSchema.safeParse(parsed);

      if (!validated.success) {
        const errors = validated.error.issues.map(
          (issue) => `${issue.path.join('.')}: ${issue.message}`,
        );
        setValidationErrors(errors.slice(0, 5));
        return;
      }

      setAiResponse(JSON.stringify(validated.data, null, 2));
      setValidationErrors([]);
    } catch {
      setParseError(
        'Invalid JSON format. Make sure the AI response is valid JSON.',
      );
    }
  }, []);

  // Handle apply BYOAI response
  const handleApplyResponse = useCallback(async () => {
    if (!aiResponse.trim()) return;

    try {
      const jsonMatch = aiResponse.match(/\{[\s\S]*\}/);
      if (!jsonMatch) {
        setParseError('No valid JSON found.');
        return;
      }

      const parsed = JSON.parse(jsonMatch[0]);
      const validated = ThemeDataSchema.safeParse(parsed);

      if (!validated.success) {
        const errors = validated.error.issues.map(
          (issue) => `${issue.path.join('.')}: ${issue.message}`,
        );
        setValidationErrors(errors.slice(0, 5));
        return;
      }

      // Show loading indicator during save
      setIsGenerating(true);
      setLoadingMessage('Saving your theme...');
      try {
        const themeId = await saveAITheme(validated.data);
        if (themeId) {
          isSavingRef.current = true;
          onSuccess?.(themeId, name.trim());
          onClose();
        }
      } finally {
        setIsGenerating(false);
      }
    } catch {
      setParseError('Invalid JSON format.');
    }
  }, [aiResponse, saveAITheme, onSuccess, name, onClose]);

  // Handle back navigation (BYOAI)
  const handleBack = useCallback(() => {
    if (step === 'paste') {
      setStep('prompt');
      setAiResponse('');
      setParseError(null);
      setValidationErrors([]);
    } else if (step === 'prompt') {
      setStep('input');
      setCopied(false);
    }
  }, [step]);

  // Handle next for BYOAI
  const handleNext = useCallback(() => {
    if (step === 'input') {
      handleGeneratePrompt();
    } else if (step === 'prompt') {
      setStep('paste');
    } else if (step === 'paste') {
      handleApplyResponse();
    }
  }, [step, handleGeneratePrompt, handleApplyResponse]);

  // Confirm discard changes
  const confirmDiscard = useCallback(async (): Promise<boolean> => {
    if (isSavingRef.current) {
      return true;
    }

    const hasDirtyManual = creationMode === 'manual' && name.trim().length > 0;
    const hasDirtyAI =
      creationMode === 'ai' &&
      (name.trim().length > 0 || aiResponse.trim().length > 0);

    if (!hasDirtyManual && !hasDirtyAI) return true;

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
            handler: () => resolve(true),
          },
        ],
      });
    });
  }, [creationMode, name, aiResponse, presentAlert]);

  // Determine button states for AI mode
  const showBackButton = creationMode === 'ai' && step !== 'input';
  const showNextButton = creationMode === 'ai' && !effectiveUseIntegratedAI;
  const nextDisabled =
    (step === 'input' && !canGenerateAI) ||
    (step === 'paste' &&
      (!aiResponse.trim() || validationErrors.length > 0 || !!parseError));

  const showPremiumGate =
    creationMode === 'ai' && useIntegratedAI && !userIsPremium;

  // Determine loading indicator type - use ai-pig when in AI mode with integrated AI
  const useAIPigIndicator = creationMode === 'ai' && effectiveUseIntegratedAI;

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title="New Theme"
      canDismiss={confirmDiscard}
      onSave={
        creationMode === 'manual'
          ? handleManualSave
          : effectiveUseIntegratedAI
            ? handleIntegratedGenerate
            : undefined
      }
      saveDisabled={creationMode === 'manual' ? !canSaveManual : !canGenerateAI}
      hideSave={creationMode === 'ai' && !effectiveUseIntegratedAI}
      onNext={showNextButton ? handleNext : undefined}
      nextDisabled={nextDisabled}
      onBack={showBackButton ? handleBack : undefined}
      isLoading={isGenerating}
      loadingIndicator={useAIPigIndicator ? 'ai-pig' : 'spinner'}
      loadingMessage={useAIPigIndicator ? loadingMessage : undefined}
      loadingSubtext={
        useAIPigIndicator ? 'Usually takes 1-2 minutes' : undefined
      }
      // For AI mode, we manage timeout ourselves (2 min) so set StandardModalLayout's
      // timeout higher to prevent double timeout handling. For manual mode, use 5s default.
      asyncTimeout={useAIPigIndicator ? 150000 : 5000}
    >
      <IonContent className="theme-create-dialog-content">
        {/* Mode Selector */}
        <IonSegment
          value={creationMode}
          onIonChange={(e) => setCreationMode(e.detail.value as CreationMode)}
          className="mode-segment"
        >
          <IonSegmentButton value="manual">
            <IonLabel>Manual</IonLabel>
          </IonSegmentButton>
          <IonSegmentButton value="ai">
            <IonLabel>AI Generated</IonLabel>
          </IonSegmentButton>
        </IonSegment>

        {/* Manual Mode */}
        {creationMode === 'manual' && (
          <div className="manual-mode-content">
            {/* <IonList> */}
            <IonItem>
              <div style={{ width: '100%' }}>
                <FieldLabel label="Name" required />
                <IonInput
                  value={name}
                  onIonInput={(e) => {
                    setName(e.detail.value || '');
                    setNameTouched(true);
                  }}
                  placeholder="My Theme"
                  maxlength={50}
                />
                <FormError
                  message={
                    !name.trim()
                      ? 'Required'
                      : isDuplicateName
                        ? `A theme named "${name.trim()}" already exists`
                        : ''
                  }
                  show={nameTouched && (!name.trim() || isDuplicateName)}
                />
              </div>
            </IonItem>

            <IonItem>
              <div style={{ width: '100%' }}>
                <FieldLabel label="Description" />
                <IonTextarea
                  value={description}
                  onIonInput={(e) => setDescription(e.detail.value || '')}
                  placeholder="A brief description of your theme..."
                  maxlength={200}
                  rows={2}
                />
              </div>
            </IonItem>
            {/* </IonList> */}

            {/* Theme Colors Editor */}
            <ThemeColorsEditor
              themeData={themeData}
              onThemeDataChange={setThemeData}
              variantMode={variantMode}
              onVariantModeChange={setVariantMode}
              disabled={false}
            />
          </div>
        )}

        {/* AI Mode */}
        {creationMode === 'ai' && (
          <div className="ai-mode-content">
            {/* Input Step */}
            {step === 'input' && (
              <>
                {/* AI Mode Toggle */}
                <div className="ai-mode-section">
                  <AIModeToggle
                    isPremium={userIsPremium}
                    useIntegratedAI={useIntegratedAI}
                    onToggle={handleAIModeToggle}
                    onCancelPremiumGate={() => setLocalUseIntegratedAI(false)}
                  />
                </div>

                {/* Form fields (hidden when premium gate is shown) */}
                {!showPremiumGate && (
                  <>
                    <div className="ai-fields-divider" />
                    <IonItem>
                      <div style={{ width: '100%' }}>
                        <FieldLabel label="Theme Name" required />
                        <IonInput
                          value={name}
                          onIonInput={(e) => {
                            setName(e.detail.value || '');
                            setNameTouched(true);
                          }}
                          placeholder="My Custom Theme"
                          maxlength={50}
                        />
                        <FormError
                          message={
                            !name.trim()
                              ? 'Required'
                              : isDuplicateName
                                ? `A theme named "${name.trim()}" already exists`
                                : ''
                          }
                          show={
                            nameTouched && (!name.trim() || isDuplicateName)
                          }
                        />
                      </div>
                    </IonItem>

                    <IonItem>
                      <div style={{ width: '100%' }}>
                        <FieldLabel label="Style Preset" />
                        <IonSelect
                          value={selectedPreset}
                          onIonChange={(e) =>
                            setSelectedPreset(
                              e.detail.value as StylePreset | '',
                            )
                          }
                          placeholder="Select a style preset..."
                          interface="alert"
                          interfaceOptions={{ header: 'Style Preset' }}
                        >
                          <IonSelectOption value="">
                            Custom (use description)
                          </IonSelectOption>
                          {STYLE_PRESETS.map((preset) => (
                            <IonSelectOption
                              key={preset.value}
                              value={preset.value}
                            >
                              {preset.label}
                            </IonSelectOption>
                          ))}
                        </IonSelect>
                      </div>
                    </IonItem>

                    {selectedPreset && (
                      <IonItem lines="none" className="preset-description-item">
                        <p className="preset-description">
                          {
                            STYLE_PRESETS.find(
                              (p) => p.value === selectedPreset,
                            )?.description
                          }
                        </p>
                      </IonItem>
                    )}

                    <IonItem>
                      <div style={{ width: '100%' }}>
                        <FieldLabel
                          label={
                            selectedPreset
                              ? 'Additional Description'
                              : 'Description'
                          }
                          required={!selectedPreset}
                        />
                        <IonTextarea
                          value={description}
                          onIonInput={(e) =>
                            setDescription(e.detail.value || '')
                          }
                          placeholder={
                            selectedPreset
                              ? 'Add any extra details to customize the preset...'
                              : 'e.g., Tropical island with teal and coral accents...'
                          }
                          maxlength={200}
                          rows={3}
                        />
                      </div>
                    </IonItem>
                  </>
                )}
              </>
            )}

            {/* BYOAI Prompt Step */}
            {step === 'prompt' && (
              <div className="ion-padding">
                <PromptCopySection
                  generatedPrompt={generatedPrompt}
                  copied={copied}
                  onCopy={handleCopyPrompt}
                />
              </div>
            )}

            {/* BYOAI Paste Step */}
            {step === 'paste' && (
              <div className="ion-padding">
                <h2 style={{ marginBottom: '16px' }}>Paste AI Response</h2>
                <IonText>
                  <p>
                    Paste the complete response from your AI assistant below:
                  </p>
                </IonText>

                <div
                  className="ion-margin-vertical ion-padding"
                  style={{
                    background: 'var(--ion-color-light)',
                    borderRadius: '8px',
                  }}
                >
                  <IonTextarea
                    className="theme-response-textarea"
                    placeholder={`{
  "light": { ... },
  "dark": { ... }
}`}
                    value={aiResponse}
                    onIonInput={(e) =>
                      handleAIResponseChange(e.detail.value || '')
                    }
                    rows={10}
                    style={{
                      fontSize: '0.9em',
                      fontFamily: 'monospace',
                    }}
                  />
                </div>

                {/* Show validation errors with copy button */}
                {validationErrors.length > 0 && (
                  <div className="validation-feedback">
                    <IonText color="warning">
                      <h4>
                        Almost there! The AI response needs a few adjustments:
                      </h4>
                    </IonText>
                    <div className="error-list">
                      {validationErrors.slice(0, 5).map((err, index) => (
                        <IonText key={index} className="error-item">
                          <p>• {err}</p>
                        </IonText>
                      ))}
                      {validationErrors.length > 5 && (
                        <IonText color="medium">
                          <p>
                            ...and {validationErrors.length - 5} more issues
                          </p>
                        </IonText>
                      )}
                    </div>
                    <IonText color="medium" className="help-text">
                      <p>
                        <strong>How to fix this:</strong>
                      </p>
                      <ol>
                        <li>Click "Copy All Errors" below</li>
                        <li>Go back to your AI chat</li>
                        <li>Paste the copied text as a new message</li>
                        <li>Copy the AI's corrected response</li>
                        <li>Paste it in the box above and try again</li>
                      </ol>
                    </IonText>
                    <IonButton
                      size="small"
                      fill="outline"
                      onClick={handleCopyErrors}
                      className="copy-errors-button"
                    >
                      <Icon
                        ionIcon={
                          copiedErrors ? checkmarkCircleOutline : copyOutline
                        }
                        slot="start"
                      />
                      {copiedErrors
                        ? 'Copied! Now paste this to your AI'
                        : 'Copy All Errors'}
                    </IonButton>
                  </div>
                )}

                {/* Show general error inline */}
                {parseError && !validationErrors.length && (
                  <div className="error-feedback">
                    <IonText color="warning">
                      <p>{parseError}</p>
                    </IonText>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </IonContent>
    </StandardModalLayout>
  );
}

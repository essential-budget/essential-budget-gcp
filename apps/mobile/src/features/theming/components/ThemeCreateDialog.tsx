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
import { clipboardOutline, checkmarkCircleOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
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
  onSave: (data: { nm: string; desc?: string; data: ThemeData }) => Promise<void>;
  /** Callback when loading state changes (for parent to show AILoadingModal) */
  onLoadingChange?: (
    isLoading: boolean,
    stage?: string,
    message?: string,
  ) => void;
  /** Callback when AI theme is successfully created */
  onSuccess?: (themeId: string, themeName: string) => void;
}

export function ThemeCreateDialog({
  isOpen,
  onClose,
  onSave,
  onLoadingChange,
  onSuccess,
}: ThemeCreateDialogProps) {
  const themeApi = ThemeApiService.getInstance();
  const userIsPremium = subscriptionService.isPremium();
  const [presentAlert] = useIonAlert();
  const { present: presentToast } = useAppToast();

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
      isSavingRef.current = false;
    }
  }, [isOpen, userIsPremium]);

  // Handle AI mode toggle
  const handleAIModeToggle = useCallback(
    async (checked: boolean) => {
      setLocalUseIntegratedAI(checked);
      await aiMode.handleToggle(checked);
    },
    [aiMode],
  );

  // Check if form is valid
  const canSaveManual = name.trim().length > 0;
  const canGenerateAI =
    name.trim().length > 0 && (selectedPreset || description.trim());

  // Generate BYOAI prompt
  const byoaiPrompt = useMemo(() => {
    return PromptGenerationService.generateThemePromptWithContext(
      description,
      selectedPreset || undefined,
    );
  }, [description, selectedPreset]);

  // Save theme helper for AI mode
  const saveAITheme = useCallback(
    async (
      aiThemeData: ThemeData,
      useBuiltInIndicator: boolean,
    ): Promise<string | null> => {
      setLoadingMessage('Saving your theme...');
      // Only notify parent if not using built-in indicator (BYOAI mode)
      if (!useBuiltInIndicator) {
        onLoadingChange?.(true, 'finalizing', 'Saving your theme...');
      }

      try {
        const response = await themeApi.create({
          nm: name.trim(),
          desc: description.trim() || undefined,
          stylePreset: selectedPreset || null,
          data: aiThemeData,
          ai: true,
        });

        setIsGenerating(false);
        if (!useBuiltInIndicator) {
          onLoadingChange?.(false);
        }
        return response.theme.id;
      } catch (err) {
        console.error('Error saving theme:', err);
        setIsGenerating(false);
        if (!useBuiltInIndicator) {
          onLoadingChange?.(false);
        }
        presentToast({
          message: 'Failed to save your theme. Please try again.',
          duration: 4000,
          color: 'danger',
        });
        return null;
      }
    },
    [
      name,
      description,
      selectedPreset,
      themeApi,
      onLoadingChange,
      presentToast,
    ],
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

      // Auto-save the theme (useBuiltInIndicator = true)
      setLoadingMessage('Saving your theme...');
      const themeId = await saveAITheme(result.data, true);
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
        presentToast({
          message: 'Failed to generate theme colors. Please try again.',
          duration: 4000,
          color: 'danger',
        });
      } else {
        presentToast({
          message: 'Theme generation timed out. Please try again.',
          duration: 4000,
          color: 'danger',
        });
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
    presentToast,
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
      setTimeout(() => setStep('paste'), 1500);
    } catch {
      console.error('Failed to copy prompt');
    }
  }, [generatedPrompt]);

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

  // Handle apply BYOAI response (uses external loading modal via onLoadingChange)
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

      // BYOAI mode - use external loading modal (useBuiltInIndicator = false)
      const themeId = await saveAITheme(validated.data, false);
      if (themeId) {
        isSavingRef.current = true;
        onSuccess?.(themeId, name.trim());
        onClose();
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
                <FieldLabel label="Name" />
                <IonInput
                  value={name}
                  onIonInput={(e) => setName(e.detail.value || '')}
                  placeholder="My Theme"
                  maxlength={50}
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
                          onIonInput={(e) => setName(e.detail.value || '')}
                          placeholder="My Custom Theme"
                          maxlength={50}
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
              <div className="byoai-step">
                <div className={`step-card ${copied ? 'copied' : ''}`}>
                  <div className="step-header">
                    <div className={`step-number ${copied ? 'success' : ''}`}>
                      {copied ? <Icon ionIcon={checkmarkCircleOutline} /> : '1'}
                    </div>
                    <div className="step-content">
                      <h3>Copy the AI Prompt</h3>
                      <IonText color="medium">
                        <p>
                          Copy this prompt and paste it into ChatGPT, Claude, or
                          any AI assistant.
                        </p>
                      </IonText>
                      <IonButton
                        fill={copied ? 'solid' : 'outline'}
                        size="small"
                        onClick={handleCopyPrompt}
                        color={copied ? 'success' : 'primary'}
                      >
                        <Icon
                          ionIcon={
                            copied ? checkmarkCircleOutline : clipboardOutline
                          }
                          slot="start"
                        />
                        {copied ? 'Copied!' : 'Copy Prompt'}
                      </IonButton>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* BYOAI Paste Step */}
            {step === 'paste' && (
              <div className="byoai-step">
                <div
                  className={`step-card ${aiResponse.trim() && !parseError && validationErrors.length === 0 ? 'active' : ''}`}
                >
                  <div className="step-header">
                    <div
                      className={`step-number ${aiResponse.trim() ? 'active' : ''}`}
                    >
                      2
                    </div>
                    <div className="step-content">
                      <h3>Paste the AI Response</h3>
                      <IonText color="medium">
                        <p>
                          After the AI generates your theme, paste the JSON
                          response below.
                        </p>
                      </IonText>
                      <textarea
                        className="ai-response-input"
                        placeholder="Paste the JSON response here..."
                        value={aiResponse}
                        onChange={(e) => handleAIResponseChange(e.target.value)}
                        rows={12}
                      />

                      {parseError && (
                        <IonText color="danger">
                          <p className="error-text">{parseError}</p>
                        </IonText>
                      )}

                      {validationErrors.length > 0 && (
                        <div className="validation-errors">
                          <IonText color="warning">
                            <p className="error-title">
                              Almost there! A few adjustments needed:
                            </p>
                          </IonText>
                          {validationErrors.map((err, index) => (
                            <IonText key={index} color="warning">
                              <p className="error-item">• {err}</p>
                            </IonText>
                          ))}
                          <IonText color="medium">
                            <p className="error-hint">
                              Ask your AI to fix these issues and paste the
                              corrected response.
                            </p>
                          </IonText>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </IonContent>
    </StandardModalLayout>
  );
}

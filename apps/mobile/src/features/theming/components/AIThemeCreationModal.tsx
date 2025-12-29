/**
 * AIThemeCreationModal - AI-assisted theme creation dialog
 *
 * Features:
 * - AI Mode toggle at top (Integrated AI vs BYOAI)
 * - Name, Style Preset, Description fields
 * - Check button in header triggers generation
 * - Auto-saves theme after successful AI generation
 * - Uses AILoadingModal for processing feedback
 */

import React, { useState, useCallback, useEffect, useMemo } from 'react';
import {
  IonItem,
  IonLabel,
  IonInput,
  IonTextarea,
  IonContent,
  IonList,
  IonSelect,
  IonSelectOption,
  IonButton,
  IonText,
  useIonAlert,
} from '@ionic/react';
import { useAppToast } from '@/core/hooks/useAppToast';
import { clipboardOutline, checkmarkCircle } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { AIModeToggle } from '@/core/components/AIModeToggle';
import { subscriptionService } from '@/core/features/subscription/services/SubscriptionService';
import { useAIMode } from '@/features/ai/transaction-analysis/hooks/useAIMode';
import { ThemeApiService } from '@/services/api/entities/ThemeApiService';
import { PromptGenerationService } from '@my-eb-app/shared';
import { ThemeDataSchema } from '@my-eb-app/shared/schemas/budget-tracker';
import type { ThemeData, StylePreset } from '@my-eb-app/shared/schemas/budget-tracker';
import './AIThemeCreationModal.scss';

// Style presets
const STYLE_PRESETS: { value: StylePreset; label: string; description: string }[] = [
  { value: 'americana', label: 'Americana', description: 'Red, white, and blue, stars and stripes, bold and patriotic' },
  { value: 'candyPink', label: 'Candy Pink', description: 'Hot pink accents, glamorous, bold and fun with high energy' },
  { value: 'christmas', label: 'Christmas', description: 'Festive red and green, candy cane stripes, warm and cheerful' },
  { value: 'classic', label: 'Classic', description: 'Traditional look with warm colors, softer edges, and a timeless feel' },
  { value: 'easter', label: 'Easter', description: 'Soft pastels, spring greens, lavender and pink, light and fresh' },
  { value: 'fuchsia', label: 'Fuchsia', description: 'Fuchsia and pastels, soft pinks, playful and whimsical aesthetic' },
  { value: 'halloween', label: 'Halloween', description: 'Orange and black, spooky purples, eerie greens, dark and mysterious' },
  { value: 'mechanic', label: 'Mechanic', description: 'Industrial grays, oil black, metallic accents, rugged and tough' },
  { value: 'minimal', label: 'Minimal', description: 'Monochromatic or near-monochromatic, lots of whitespace, ultra-clean' },
  { value: 'modern', label: 'Modern', description: 'Clean, minimal design with sharp edges, subtle shadows, and a professional color palette' },
  { value: 'neon', label: 'Neon', description: 'Electric neon colors, glowing accents, dark backgrounds, retro 80s vibes' },
  { value: 'newyears', label: 'New Years', description: 'Midnight black, champagne gold, silver sparkles, elegant and celebratory' },
  { value: 'playful', label: 'Playful', description: 'Vibrant colors, rounded corners, and a fun, energetic appearance' },
  { value: 'primary', label: 'Primary', description: 'Bold red, blue, and yellow, simple and striking, classic color theory' },
  { value: 'professional', label: 'Professional', description: 'Corporate feel with muted colors, clean lines, and business-like aesthetics' },
  { value: 'rustic', label: 'Rustic', description: 'Earthy browns and greens, natural wood tones, warm and organic' },
  { value: 'thanksgiving', label: 'Thanksgiving', description: 'Harvest oranges, deep reds, golden yellows, warm autumn browns' },
  { value: 'tropical', label: 'Tropical', description: 'Turquoise waters, palm greens, beige sands, warm sunset hues, bright and breezy' },
  { value: 'tuxedo', label: 'Tuxedo', description: 'Black and white elegance, high contrast, sophisticated and formal' },
  { value: 'vibrant', label: 'Vibrant', description: 'Bold, saturated colors with high contrast and visual impact' },
];

type WorkflowStep = 'input' | 'prompt' | 'paste';

interface AIThemeCreationModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** Initial AI mode - true for integrated, false for BYOAI */
  initialUseIntegratedAI?: boolean;
  /** Callback when loading state changes (for parent to show AILoadingModal) */
  onLoadingChange?: (isLoading: boolean, stage?: string, message?: string) => void;
  /** Callback when theme is successfully created */
  onSuccess?: (themeId: string, themeName: string) => void;
}

export function AIThemeCreationModal({
  isOpen,
  onClose,
  initialUseIntegratedAI,
  onLoadingChange,
  onSuccess,
}: AIThemeCreationModalProps) {
  const themeApi = ThemeApiService.getInstance();
  const userIsPremium = subscriptionService.isPremium();
  const [presentAlert] = useIonAlert();
  const { present: presentToast } = useAppToast();

  // AI mode management
  const aiMode = useAIMode(userIsPremium);
  const [localUseIntegratedAI, setLocalUseIntegratedAI] = useState<boolean | null>(null);
  const useIntegratedAI = localUseIntegratedAI ?? aiMode.useIntegratedAI;
  const effectiveUseIntegratedAI = userIsPremium ? useIntegratedAI : false;

  // Form state
  const [name, setName] = useState('');
  const [selectedPreset, setSelectedPreset] = useState<StylePreset | ''>('');
  const [description, setDescription] = useState('');

  // BYOAI workflow state
  const [step, setStep] = useState<WorkflowStep>('input');
  const [generatedPrompt, setGeneratedPrompt] = useState('');
  const [copied, setCopied] = useState(false);
  const [aiResponse, setAiResponse] = useState('');
  const [parseError, setParseError] = useState<string | null>(null);
  const [validationErrors, setValidationErrors] = useState<string[]>([]);

  // Initialize with initialUseIntegratedAI when dialog opens
  useEffect(() => {
    if (isOpen) {
      if (initialUseIntegratedAI !== undefined) {
        setLocalUseIntegratedAI(initialUseIntegratedAI);
      }
    } else {
      // Reset all state when dialog closes
      setLocalUseIntegratedAI(null);
      setName('');
      setSelectedPreset('');
      setDescription('');
      setStep('input');
      setGeneratedPrompt('');
      setCopied(false);
      setAiResponse('');
      setParseError(null);
      setValidationErrors([]);
    }
  }, [isOpen, initialUseIntegratedAI]);

  const handleAIModeToggle = useCallback(
    async (checked: boolean) => {
      setLocalUseIntegratedAI(checked);
      await aiMode.handleToggle(checked);
    },
    [aiMode],
  );

  // Check if form is valid for generation
  const canGenerate = name.trim().length > 0 && (selectedPreset || description.trim());

  // Generate BYOAI prompt
  const byoaiPrompt = useMemo(() => {
    return PromptGenerationService.generateThemePromptWithContext(
      description,
      selectedPreset || undefined,
    );
  }, [description, selectedPreset]);

  // Save theme helper
  const saveTheme = useCallback(async (themeData: ThemeData): Promise<string | null> => {
    onLoadingChange?.(true, 'finalizing', 'Saving your theme...');

    try {
      const response = await themeApi.create({
        nm: name.trim(),
        desc: description.trim() || undefined,
        stylePreset: selectedPreset || null,
        data: themeData,
        ai: true,
      });

      onLoadingChange?.(false);
      return response.theme.id;
    } catch (err) {
      console.error('Error saving theme:', err);
      onLoadingChange?.(false);
      presentToast({
        message: 'Failed to save your theme. Please try again.',
        duration: 4000,
        color: 'danger',
      });
      return null;
    }
  }, [name, description, selectedPreset, themeApi, onLoadingChange, presentToast]);

  // Handle integrated AI generation - generates AND saves
  const handleIntegratedGenerate = useCallback(async () => {
    if (!canGenerate) return;

    onLoadingChange?.(true, 'analyzing', 'Generating your theme colors...');

    try {
      const result = await themeApi.generateColors(description.trim(), selectedPreset || undefined);

      if (result.error) {
        onLoadingChange?.(false);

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
        onLoadingChange?.(false);
        await presentAlert({
          header: 'Generation Failed',
          message: 'No theme data was returned. Please try again.',
          buttons: ['OK'],
        });
        return;
      }

      // Auto-save the theme
      const themeId = await saveTheme(result.data);
      if (themeId) {
        onSuccess?.(themeId, name.trim());
        onClose();
      }
    } catch (err) {
      console.error('Error generating theme:', err);
      onLoadingChange?.(false);
      presentToast({
        message: 'Failed to generate theme colors. Please try again.',
        duration: 4000,
        color: 'danger',
      });
    }
  }, [canGenerate, themeApi, description, selectedPreset, onLoadingChange, presentToast, saveTheme, onSuccess, name, onClose]);

  // Handle BYOAI prompt generation
  const handleGeneratePrompt = useCallback(() => {
    if (!canGenerate) return;
    setGeneratedPrompt(byoaiPrompt);
    setStep('prompt');
  }, [canGenerate, byoaiPrompt]);

  // Handle copy prompt
  const handleCopyPrompt = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(generatedPrompt);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
      // Auto-advance to paste step after delay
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
      // Extract JSON from the response
      const jsonMatch = value.match(/\{[\s\S]*\}/);
      if (!jsonMatch) {
        setParseError('No valid JSON found in the response. Make sure you paste the complete JSON object.');
        return;
      }

      const parsed = JSON.parse(jsonMatch[0]);

      // Validate with Zod schema
      const validated = ThemeDataSchema.safeParse(parsed);

      if (!validated.success) {
        const errors = validated.error.issues.map((issue) =>
          `${issue.path.join('.')}: ${issue.message}`
        );
        setValidationErrors(errors.slice(0, 5));
        return;
      }

      // Valid - update the response with cleaned JSON
      setAiResponse(JSON.stringify(validated.data, null, 2));
      setValidationErrors([]);
    } catch {
      setParseError('Invalid JSON format. Make sure the AI response is valid JSON.');
    }
  }, []);

  // Handle apply BYOAI response - validates, saves, and closes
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
        const errors = validated.error.issues.map((issue) =>
          `${issue.path.join('.')}: ${issue.message}`
        );
        setValidationErrors(errors.slice(0, 5));
        return;
      }

      // Auto-save the theme
      const themeId = await saveTheme(validated.data);
      if (themeId) {
        onSuccess?.(themeId, name.trim());
        onClose();
      }
    } catch {
      setParseError('Invalid JSON format.');
    }
  }, [aiResponse, saveTheme, onSuccess, name, onClose]);

  // Handle back navigation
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

  // Determine button states
  const showBackButton = step !== 'input';
  const showNextButton = !effectiveUseIntegratedAI;
  const nextDisabled =
    (step === 'input' && !canGenerate) ||
    (step === 'paste' && (!aiResponse.trim() || validationErrors.length > 0 || !!parseError));

  // Premium gate check
  const showPremiumGate = useIntegratedAI && !userIsPremium;

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title="AI Theme Creation"
      breakpoints={[0, 1]}
      initialBreakpoint={1}
      onSave={effectiveUseIntegratedAI ? handleIntegratedGenerate : undefined}
      saveDisabled={!canGenerate}
      hideSave={!effectiveUseIntegratedAI}
      onNext={showNextButton ? handleNext : undefined}
      nextDisabled={nextDisabled}
      onBack={showBackButton ? handleBack : undefined}
    >
      <IonContent className="ai-theme-creation-content">
        {/* Input Step */}
        {step === 'input' && (
          <div className="ai-theme-creation-form">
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
              <IonList>
                <IonItem>
                  <IonLabel position="stacked">Theme Name *</IonLabel>
                  <IonInput
                    value={name}
                    onIonInput={(e) => setName(e.detail.value || '')}
                    placeholder="My Custom Theme"
                    maxlength={50}
                  />
                </IonItem>

                <IonItem>
                  <IonLabel position="stacked">Style Preset</IonLabel>
                  <IonSelect
                    value={selectedPreset}
                    onIonChange={(e) => setSelectedPreset(e.detail.value as StylePreset | '')}
                    placeholder="Select a style preset..."
                    interface="alert"
                    interfaceOptions={{ header: 'Style Preset' }}
                  >
                    <IonSelectOption value="">Custom (use description)</IonSelectOption>
                    {STYLE_PRESETS.map((preset) => (
                      <IonSelectOption key={preset.value} value={preset.value}>
                        {preset.label}
                      </IonSelectOption>
                    ))}
                  </IonSelect>
                </IonItem>

                {/* Preset Description */}
                {selectedPreset && (
                  <IonItem lines="none" className="preset-description-item">
                    <p className="preset-description">
                      {STYLE_PRESETS.find(p => p.value === selectedPreset)?.description}
                    </p>
                  </IonItem>
                )}

                <IonItem>
                  <IonLabel position="stacked">
                    {selectedPreset ? 'Additional Description (optional)' : 'Description *'}
                  </IonLabel>
                  <IonTextarea
                    value={description}
                    onIonInput={(e) => setDescription(e.detail.value || '')}
                    placeholder={selectedPreset
                      ? 'Add any extra details to customize the preset...'
                      : 'e.g., Tropical island with teal and coral accents...'}
                    maxlength={200}
                    rows={3}
                  />
                </IonItem>
              </IonList>
            )}
          </div>
        )}

        {/* BYOAI Prompt Step */}
        {step === 'prompt' && (
          <div className="byoai-step">
            <div className={`step-card ${copied ? 'copied' : ''}`}>
              <div className="step-header">
                <div className={`step-number ${copied ? 'success' : ''}`}>
                  {copied ? <Icon ionIcon={checkmarkCircle} /> : '1'}
                </div>
                <div className="step-content">
                  <h3>Copy the AI Prompt</h3>
                  <IonText color="medium">
                    <p>Copy this prompt and paste it into ChatGPT, Claude, or any AI assistant.</p>
                  </IonText>
                  <IonButton
                    fill={copied ? 'solid' : 'outline'}
                    size="small"
                    onClick={handleCopyPrompt}
                    color={copied ? 'success' : 'primary'}
                  >
                    <Icon ionIcon={copied ? checkmarkCircle : clipboardOutline} slot="start" />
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
            <div className={`step-card ${aiResponse.trim() && !parseError && validationErrors.length === 0 ? 'active' : ''}`}>
              <div className="step-header">
                <div className={`step-number ${aiResponse.trim() ? 'active' : ''}`}>2</div>
                <div className="step-content">
                  <h3>Paste the AI Response</h3>
                  <IonText color="medium">
                    <p>After the AI generates your theme, paste the JSON response below.</p>
                  </IonText>
                  <textarea
                    className="ai-response-input"
                    placeholder='Paste the JSON response here...'
                    value={aiResponse}
                    onChange={(e) => handleAIResponseChange(e.target.value)}
                    rows={12}
                  />

                  {/* Parse Error */}
                  {parseError && (
                    <IonText color="danger">
                      <p className="error-text">{parseError}</p>
                    </IonText>
                  )}

                  {/* Validation Errors */}
                  {validationErrors.length > 0 && (
                    <div className="validation-errors">
                      <IonText color="warning">
                        <p className="error-title">Almost there! A few adjustments needed:</p>
                      </IonText>
                      {validationErrors.map((err, index) => (
                        <IonText key={index} color="warning">
                          <p className="error-item">• {err}</p>
                        </IonText>
                      ))}
                      <IonText color="medium">
                        <p className="error-hint">Ask your AI to fix these issues and paste the corrected response.</p>
                      </IonText>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      </IonContent>
    </StandardModalLayout>
  );
}

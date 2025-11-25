/**
 * AIIconGeneratorDialog - Modal for creating custom icons with AI
 *
 * Two modes:
 * 1. Integrated AI: Uses backend AI service to generate SVG icons
 * 2. BYOAI (Bring Your Own AI): Generates prompts users copy to ChatGPT/Claude
 *
 * Single Responsibility: AI icon generation UI and workflow management
 */

import React, { useState, useMemo, useCallback } from 'react';
import {
  IonItem,
  IonTextarea,
  IonButton,
  IonIcon,
  IonText,
  IonSpinner,
  IonInput,
  IonNote,
  IonCard,
  IonCardContent,
  IonList,
  IonToggle,
  IonAlert,
} from '@ionic/react';
import {
  sparkles,
  copyOutline,
  checkmarkCircle,
  alertCircle,
  refreshOutline,
  flashOutline,
  chatbubbleOutline,
} from 'ionicons/icons';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import FieldLabel from '@/core/components/FieldLabel';
import { CustomIcon } from '@/core/components/Icon';
import {
  generateByoaiPrompt,
  generateRefinementPrompt,
  parseByoaiResponse,
  generateErrorCorrectionPrompt,
} from '@/core/utils/ByoaiPrompt';
import { validateAndSanitizeSvg } from '@/core/utils/SvgValidation';
import {
  generateCustomIcon,
  createCustomIcon,
  RateLimitError,
  AIGenerationError,
  IconLimitReachedError,
} from '@/api/custom-icons.api';
import { ICON_CATEGORY_NAMES } from '@/core/features/icons/config/BudgetIcons';
import { subscriptionService } from '@/core/features/subscription/services/SubscriptionService';
import { SubscriptionView } from '@/core/features/subscription/components/SubscriptionView';
import type { AIIconGenerateRequest } from '@my-eb-app/shared';
import './AIIconGeneratorDialog.scss';

type GeneratorMode = 'integrated' | 'byoai';
type ByoaiStep = 'describe' | 'copy' | 'paste';

interface AIIconGeneratorDialogProps {
  isOpen: boolean;
  onClose: () => void;
  budgetId: string;
  /** Color to preview icon with */
  previewColor: string;
  /** Background color to preview icon with */
  previewBackgroundColor: string;
  /** Callback when icon is successfully created - receives key from backend (not frontend-generated) */
  onIconCreated: (
    iconKey: string,
    svg: string,
    name: string,
    category?: string | null,
  ) => void;
  /** Whether user has AI generation available (premium feature) */
  hasIntegratedAI?: boolean;
}

interface ConversationMessage {
  role: 'user' | 'assistant';
  content: string;
  svg?: string;
}

const AIIconGeneratorDialog: React.FC<AIIconGeneratorDialogProps> = ({
  isOpen,
  onClose,
  budgetId,
  previewColor,
  previewBackgroundColor,
  onIconCreated,
  hasIntegratedAI = false,
}) => {
  // Mode selection (default to BYOAI if no integrated AI access)
  const [mode, setMode] = useState<GeneratorMode>(
    hasIntegratedAI ? 'integrated' : 'byoai',
  );

  // Check premium status from subscription service (single source of truth)
  const isPremium = subscriptionService.isPremium();

  // Shared state
  const [description, setDescription] = useState('');
  const [iconName, setIconName] = useState('');
  const [generatedSvg, setGeneratedSvg] = useState<string | null>(null);
  const [suggestedCategory, setSuggestedCategory] = useState<string | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const [validationWarnings, setValidationWarnings] = useState<string[]>([]);

  // Integrated AI state
  const [isGenerating, setIsGenerating] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [conversation, setConversation] = useState<ConversationMessage[]>([]);
  const [refinementInput, setRefinementInput] = useState('');

  // BYOAI state
  const [byoaiStep, setByoaiStep] = useState<ByoaiStep>('describe');
  const [generatedPrompt, setGeneratedPrompt] = useState('');
  const [pastedSvg, setPastedSvg] = useState('');
  const [promptCopied, setPromptCopied] = useState(false);
  const [errorCorrectionPrompt, setErrorCorrectionPrompt] = useState('');
  const [fixPromptCopied, setFixPromptCopied] = useState(false);

  // Confirmation dialog state
  const [showDiscardAlert, setShowDiscardAlert] = useState(false);

  // Check if there are unsaved changes
  const hasUnsavedChanges = useMemo(() => {
    return !!generatedSvg || !!description.trim() || !!pastedSvg.trim();
  }, [generatedSvg, description, pastedSvg]);

  // Reset state when dialog opens/closes
  const resetState = useCallback(() => {
    setDescription('');
    setIconName('');
    setGeneratedSvg(null);
    setSuggestedCategory(null);
    setError(null);
    setValidationWarnings([]);
    setIsGenerating(false);
    setIsSaving(false);
    setConversation([]);
    setRefinementInput('');
    setByoaiStep('describe');
    setGeneratedPrompt('');
    setPastedSvg('');
    setPromptCopied(false);
    setErrorCorrectionPrompt('');
    setFixPromptCopied(false);
  }, []);

  // Attempt to close - shows confirmation if there are unsaved changes
  const handleCloseAttempt = useCallback(() => {
    if (hasUnsavedChanges) {
      setShowDiscardAlert(true);
    } else {
      resetState();
      onClose();
    }
  }, [hasUnsavedChanges, onClose, resetState]);

  // Force close without checking for changes (used after confirmation)
  const handleForceClose = useCallback(() => {
    setShowDiscardAlert(false);
    resetState();
    onClose();
  }, [onClose, resetState]);

  // Generate icon name from description
  const suggestedName = useMemo(() => {
    if (!description) return '';
    // Take first few words and capitalize
    const words = description.split(' ').slice(0, 3);
    return words
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
      .join(' ')
      .substring(0, 30);
  }, [description]);

  // Use suggested name if user hasn't provided one
  const effectiveName = iconName || suggestedName;

  // =====================================================
  // INTEGRATED AI MODE HANDLERS
  // =====================================================

  const handleIntegratedGenerate = async () => {
    if (!description.trim()) {
      setError('Please describe the icon you want');
      return;
    }

    setIsGenerating(true);
    setError(null);
    setValidationWarnings([]);

    try {
      const request: AIIconGenerateRequest = {
        description,
        style: { variant: 'outline' },
        conversationHistory:
          conversation.length > 0
            ? conversation.map((msg) => ({
                role: msg.role,
                content: msg.content,
              }))
            : undefined,
        iconCategories: ICON_CATEGORY_NAMES,
      };

      const result = await generateCustomIcon(budgetId, request);

      // Add to conversation
      const newMessage: ConversationMessage = {
        role: 'assistant',
        content: result.svg,
        svg: result.svg,
      };

      setConversation((prev) => [
        ...prev,
        { role: 'user', content: description },
        newMessage,
      ]);

      // Validate and sanitize
      const validation = validateAndSanitizeSvg(result.svg);
      if (validation.valid) {
        setGeneratedSvg(validation.svg);
        setSuggestedCategory(result.suggestedIconCategory ?? null);
        setValidationWarnings(validation.warnings);
      } else {
        setError(`Generated SVG is invalid: ${validation.errors.join(', ')}`);
      }
    } catch (err) {
      if (err instanceof RateLimitError) {
        setError('Rate limit reached. Please wait a minute and try again.');
      } else if (err instanceof AIGenerationError) {
        setError(err.message);
      } else {
        setError(
          err instanceof Error ? err.message : 'Failed to generate icon',
        );
      }
    } finally {
      setIsGenerating(false);
    }
  };

  const handleRefine = async () => {
    if (!refinementInput.trim() || !generatedSvg) return;

    setIsGenerating(true);
    setError(null);

    try {
      // Add refinement to conversation and send full history
      const updatedConversation = [
        ...conversation,
        { role: 'user' as const, content: refinementInput },
      ];

      const request: AIIconGenerateRequest = {
        description,
        style: { variant: 'outline' },
        conversationHistory: updatedConversation.map((msg) => ({
          role: msg.role,
          content: msg.content,
        })),
        iconCategories: ICON_CATEGORY_NAMES,
      };

      const result = await generateCustomIcon(budgetId, request);

      // Add to conversation
      setConversation((prev) => [
        ...prev,
        { role: 'user', content: refinementInput },
        { role: 'assistant', content: result.svg, svg: result.svg },
      ]);

      // Validate and update
      const validation = validateAndSanitizeSvg(result.svg);
      if (validation.valid) {
        setGeneratedSvg(validation.svg);
        setSuggestedCategory(result.suggestedIconCategory ?? null);
        setValidationWarnings(validation.warnings);
        setRefinementInput('');
      } else {
        setError(`Refined SVG is invalid: ${validation.errors.join(', ')}`);
      }
    } catch (err) {
      if (err instanceof RateLimitError) {
        setError('Rate limit reached. Please wait a minute and try again.');
      } else {
        setError(err instanceof Error ? err.message : 'Failed to refine icon');
      }
    } finally {
      setIsGenerating(false);
    }
  };

  // =====================================================
  // BYOAI MODE HANDLERS
  // =====================================================

  const handleGeneratePrompt = () => {
    if (!description.trim()) {
      setError('Please describe the icon you want');
      return;
    }

    const prompt = generateByoaiPrompt(
      description,
      { variant: 'outline', strokeWidth: '1.5' },
      ICON_CATEGORY_NAMES,
    );
    setGeneratedPrompt(prompt);
    setByoaiStep('copy');
    setError(null);
  };

  const handleCopyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(generatedPrompt);
      setPromptCopied(true);
      setTimeout(() => setPromptCopied(false), 2000);
    } catch (err) {
      setError('Failed to copy prompt to clipboard');
    }
  };

  const handleCopyFixPrompt = async () => {
    try {
      await navigator.clipboard.writeText(errorCorrectionPrompt);
      setFixPromptCopied(true);
      setTimeout(() => setFixPromptCopied(false), 2000);
    } catch (err) {
      setError('Failed to copy fix prompt to clipboard');
    }
  };

  const handlePasteSvg = () => {
    // Clear previous error correction prompt
    setErrorCorrectionPrompt('');
    setFixPromptCopied(false);

    // Parse JSON response from AI
    const parseResult = parseByoaiResponse(pastedSvg);

    if (!parseResult.success) {
      // If there's a fallback SVG (raw SVG detected), we can still use it
      if (parseResult.fallbackSvg) {
        const validation = validateAndSanitizeSvg(parseResult.fallbackSvg);
        if (validation.valid) {
          setGeneratedSvg(validation.svg);
          setValidationWarnings([parseResult.error, ...validation.warnings]);
          setError(null);
          setByoaiStep('paste');
          return;
        }
        // Fallback SVG failed validation - generate fix prompt
        const fixPrompt = generateErrorCorrectionPrompt(
          description,
          pastedSvg,
          [parseResult.error, ...validation.errors],
          ICON_CATEGORY_NAMES,
        );
        setErrorCorrectionPrompt(fixPrompt);
        setError(validation.errors.join('\n'));
        return;
      }
      // JSON parsing failed - generate fix prompt
      const fixPrompt = generateErrorCorrectionPrompt(
        description,
        pastedSvg,
        [parseResult.error],
        ICON_CATEGORY_NAMES,
      );
      setErrorCorrectionPrompt(fixPrompt);
      setError(parseResult.error);
      return;
    }

    // Full validation and sanitization of the SVG
    const validation = validateAndSanitizeSvg(parseResult.data.svg);
    if (!validation.valid) {
      // SVG validation failed - generate fix prompt with specific errors
      const fixPrompt = generateErrorCorrectionPrompt(
        description,
        pastedSvg,
        validation.errors,
        ICON_CATEGORY_NAMES,
      );
      setErrorCorrectionPrompt(fixPrompt);
      setError(validation.errors.join('\n'));
      return;
    }

    // Set the parsed values
    setGeneratedSvg(validation.svg);
    setIconName(parseResult.data.suggestedName);
    setSuggestedCategory(parseResult.data.suggestedIconCategory ?? null);
    setValidationWarnings(validation.warnings);
    setError(null);
    setByoaiStep('paste');
  };

  const handleByoaiRefine = () => {
    // Generate refinement prompt
    const refinementPrompt = generateRefinementPrompt(
      description,
      generatedSvg!,
      refinementInput,
      effectiveName,
      ICON_CATEGORY_NAMES,
    );
    setGeneratedPrompt(refinementPrompt);
    setPastedSvg('');
    setByoaiStep('copy');
    setRefinementInput('');
  };

  // =====================================================
  // SAVE HANDLER
  // =====================================================

  const handleSave = async () => {
    if (!generatedSvg || !effectiveName) {
      setError('Please generate an icon and provide a name');
      return;
    }

    setIsSaving(true);
    setError(null);

    try {
      // Save the icon to the database
      const savedIcon = await createCustomIcon(budgetId, {
        nm: effectiveName,
        svg: generatedSvg,
        ai: mode === 'integrated',
        cat: suggestedCategory,
      });

      // Pass the saved icon info back (use key from database - not frontend-generated)
      onIconCreated(savedIcon.key, savedIcon.svg, savedIcon.nm, savedIcon.cat);
      handleForceClose();
    } catch (err) {
      if (err instanceof IconLimitReachedError) {
        setError(
          err.isPremium
            ? `You've reached the maximum of ${err.limit} custom icons.`
            : `You've reached the free limit of ${err.limit} icons. Upgrade to Premium for more!`,
        );
      } else {
        setError(err instanceof Error ? err.message : 'Failed to save icon');
      }
    } finally {
      setIsSaving(false);
    }
  };

  // Get current step number for progress indicator
  const currentStepNumber = useMemo(() => {
    if (byoaiStep === 'describe') return 1;
    if (byoaiStep === 'copy') return 2;
    return 3;
  }, [byoaiStep]);

  // =====================================================
  // RENDER
  // =====================================================

  const canSave = !!generatedSvg && !!effectiveName && !isSaving;

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={handleCloseAttempt}
      title={isSaving ? 'Saving...' : 'Create Custom Icon'}
      onSave={handleSave}
      saveDisabled={!canSave}
      hideSave={!generatedSvg}
    >
      <div className="ai-icon-generator">
        {/* AI Mode Toggle - only show if user has both options */}
        {hasIntegratedAI && (
          <div className="mode-toggle-section">
            <div className="mode-toggle-header">
              <div className="mode-info">
                <IonIcon
                  icon={
                    mode === 'integrated' ? flashOutline : chatbubbleOutline
                  }
                  className="mode-icon"
                />
                <div className="mode-text">
                  <span className="mode-label">
                    {mode === 'integrated'
                      ? 'Instant AI Generation'
                      : 'Bring Your Own AI'}
                    {mode === 'integrated' && (
                      <span className="premium-indicator">Premium</span>
                    )}
                  </span>
                  <span className="mode-description">
                    {mode === 'integrated'
                      ? 'One-click icon creation'
                      : 'Use any AI'}
                  </span>
                </div>
              </div>
              <IonToggle
                checked={mode === 'integrated'}
                onIonChange={(e) => {
                  setMode(e.detail.checked ? 'integrated' : 'byoai');
                  setGeneratedSvg(null);
                  setError(null);
                }}
                color="primary"
              />
            </div>
          </div>
        )}

        {/* Error Display */}
        {error && (
          <IonCard color="danger" className="error-card">
            <IonCardContent>
              <div className="error-header">
                <IonIcon icon={alertCircle} />
                <span className="error-title">Validation Error</span>
              </div>
              <div className="error-messages">
                {error.split('\n').map((line, i) => (
                  <div key={i} className="error-line">{line}</div>
                ))}
              </div>
              {errorCorrectionPrompt && (
                <div className="error-fix-section">
                  <p className="error-fix-hint">
                    Copy this prompt and paste it back to your AI to fix the errors:
                  </p>
                  <IonButton
                    fill="outline"
                    size="small"
                    onClick={handleCopyFixPrompt}
                    className="copy-fix-btn"
                  >
                    <IonIcon
                      slot="start"
                      icon={fixPromptCopied ? checkmarkCircle : copyOutline}
                    />
                    {fixPromptCopied ? 'Copied!' : 'Copy Fix Prompt'}
                  </IonButton>
                </div>
              )}
            </IonCardContent>
          </IonCard>
        )}

        {/* Show SubscriptionView if free user has Integrated AI toggled ON */}
        {mode === 'integrated' && !isPremium && (
          <SubscriptionView onClose={() => setMode('byoai')} />
        )}

        {/* ============================================= */}
        {/* INTEGRATED AI MODE */}
        {/* ============================================= */}
        {mode === 'integrated' && isPremium && (
          <div className="integrated-mode">
            {/* Description Input */}
            {!generatedSvg && (
              <>
                <div className="step-header">
                  <h3>Describe Your Icon</h3>
                  <p>Tell us what icon you want, and we'll create it for you.</p>
                </div>

                <div className="description-field">
                  <IonTextarea
                    className="bordered-textarea"
                    placeholder="e.g., A piggy bank with a coin being dropped in"
                    value={description}
                    onIonInput={(e) => setDescription(e.detail.value || '')}
                    rows={3}
                    autoGrow
                  />
                </div>

                <IonButton
                  expand="block"
                  className="generate-btn"
                  onClick={handleIntegratedGenerate}
                  disabled={isGenerating || !description.trim()}
                >
                  {isGenerating ? (
                    <>
                      <IonSpinner name="crescent" />
                      <span>Generating...</span>
                    </>
                  ) : (
                    <>
                      <IonIcon icon={sparkles} />
                      Generate Icon
                    </>
                  )}
                </IonButton>
              </>
            )}

            {/* Generated Icon Preview */}
            {generatedSvg && (
              <div className="preview-section">
                <div className="preview-container">
                  <span className="preview-label">Your Icon</span>
                  <CustomIcon
                    svg={generatedSvg}
                    color={previewColor}
                    backgroundColor={previewBackgroundColor}
                    width="5rem"
                    border={true}
                  />
                </div>

                {/* Warnings */}
                {validationWarnings.length > 0 && (
                  <IonNote color="warning" className="warnings">
                    {validationWarnings.map((w, i) => (
                      <div key={i}>{w}</div>
                    ))}
                  </IonNote>
                )}

                {/* Icon Name */}
                <IonList inset={true}>
                  <IonItem>
                    <div style={{ width: '100%' }}>
                      <FieldLabel label="Icon Name" />
                      <IonInput
                        className="no-underline"
                        placeholder={suggestedName || 'My Custom Icon'}
                        value={iconName}
                        onIonInput={(e) => setIconName(e.detail.value || '')}
                        maxlength={30}
                      />
                    </div>
                  </IonItem>

                  {/* Refinement */}
                  <IonItem>
                    <div style={{ width: '100%' }}>
                      <FieldLabel label="Want changes? Describe them" />
                      <IonTextarea
                        className="no-underline"
                        placeholder="e.g., Make the coin larger, add a smile"
                        value={refinementInput}
                        onIonInput={(e) =>
                          setRefinementInput(e.detail.value || '')
                        }
                        rows={2}
                        autoGrow
                      />
                    </div>
                  </IonItem>
                </IonList>

                <div className="refinement-actions">
                  <IonButton
                    fill="outline"
                    onClick={handleRefine}
                    disabled={isGenerating || !refinementInput.trim()}
                  >
                    {isGenerating ? (
                      <IonSpinner name="crescent" slot="start" />
                    ) : (
                      <IonIcon slot="start" icon={sparkles} />
                    )}
                    Refine
                  </IonButton>
                  <IonButton
                    fill="clear"
                    onClick={() => {
                      setGeneratedSvg(null);
                      setConversation([]);
                    }}
                  >
                    <IonIcon slot="start" icon={refreshOutline} />
                    Start Over
                  </IonButton>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ============================================= */}
        {/* BYOAI MODE */}
        {/* ============================================= */}
        {(mode === 'byoai' || !hasIntegratedAI) && (
          <div className="byoai-mode">
            {/* Step Progress Indicator */}
            <div className="step-progress">
              <div
                className={`step-item ${currentStepNumber >= 1 ? (currentStepNumber > 1 ? 'completed' : 'active') : ''}`}
              >
                <div className="step-circle">
                  {currentStepNumber > 1 ? (
                    <IonIcon icon={checkmarkCircle} />
                  ) : (
                    '1'
                  )}
                </div>
              </div>
              <div
                className={`step-line ${currentStepNumber > 1 ? 'completed' : ''}`}
              />
              <div
                className={`step-item ${currentStepNumber >= 2 ? (currentStepNumber > 2 ? 'completed' : 'active') : ''}`}
              >
                <div className="step-circle">
                  {currentStepNumber > 2 ? (
                    <IonIcon icon={checkmarkCircle} />
                  ) : (
                    '2'
                  )}
                </div>
              </div>
              <div
                className={`step-line ${currentStepNumber > 2 ? 'completed' : ''}`}
              />
              <div
                className={`step-item ${currentStepNumber === 3 ? 'active' : ''}`}
              >
                <div className="step-circle">3</div>
              </div>
            </div>

            {/* Step 1: Describe */}
            {byoaiStep === 'describe' && (
              <>
                <div className="step-header">
                  <IonText color="medium">
                    <h3>Step 1: Describe Your Icon</h3>
                    <p>
                      Tell us what icon you want, and we'll create a prompt for
                      you to use with any AI.
                    </p>
                  </IonText>
                </div>

                <div className="description-field">
                  <IonTextarea
                    className="bordered-textarea"
                    placeholder="e.g., A shopping cart with groceries"
                    value={description}
                    onIonInput={(e) => setDescription(e.detail.value || '')}
                    rows={3}
                    autoGrow
                  />
                </div>

                <IonButton
                  expand="block"
                  className="generate-btn"
                  onClick={handleGeneratePrompt}
                  disabled={!description.trim()}
                >
                  <IonIcon icon={sparkles} />
                  Generate Prompt
                </IonButton>
              </>
            )}

            {/* Step 2: Copy Prompt */}
            {byoaiStep === 'copy' && (
              <>
                <div className="step-header">
                  <IonText color="medium">
                    <h3>Step 2: Copy & Use This Prompt</h3>
                    <p>
                      Copy this prompt and paste it into ChatGPT, Claude, or
                      your preferred AI tool.
                    </p>
                  </IonText>
                </div>

                <div className="prompt-container">
                  <pre className="generated-prompt">{generatedPrompt}</pre>
                  <IonButton
                    fill="outline"
                    onClick={handleCopyPrompt}
                    className="copy-btn"
                  >
                    <IonIcon
                      slot="start"
                      icon={promptCopied ? checkmarkCircle : copyOutline}
                    />
                    {promptCopied ? 'Copied!' : 'Copy Prompt'}
                  </IonButton>
                </div>

                <div className="step-header">
                  <IonText color="medium">
                    <h3>Step 3: Paste the Response</h3>
                    <p>
                      After the AI generates the JSON response, paste it below.
                    </p>
                  </IonText>
                </div>

                <div className="paste-response-field">
                  <IonTextarea
                    className="bordered-textarea"
                    placeholder='{"svg": "<svg...", "suggestedName": "..."}'
                    value={pastedSvg}
                    onIonInput={(e) => setPastedSvg(e.detail.value || '')}
                    rows={6}
                    autoGrow
                  />
                </div>

                <IonButton
                  expand="block"
                  onClick={handlePasteSvg}
                  disabled={!pastedSvg.trim()}
                >
                  Validate & Preview
                </IonButton>
              </>
            )}

            {/* Step 3: Preview & Save */}
            {byoaiStep === 'paste' && generatedSvg && (
              <>
                <div className="step-header">
                  <IonText color="medium">
                    <h3>Preview Your Icon</h3>
                    <p>
                      Here's how your icon will look. Give it a name and save!
                    </p>
                  </IonText>
                </div>

                <div className="preview-section">
                  <div className="preview-container">
                    <span className="preview-label">Your Icon</span>
                    <CustomIcon
                      svg={generatedSvg}
                      color={previewColor}
                      backgroundColor={previewBackgroundColor}
                      width="5rem"
                      border={true}
                    />
                  </div>

                  {/* Warnings */}
                  {validationWarnings.length > 0 && (
                    <IonNote color="warning" className="warnings">
                      {validationWarnings.map((w, i) => (
                        <div key={i}>{w}</div>
                      ))}
                    </IonNote>
                  )}

                  {/* Icon Name */}
                  <IonList inset={true}>
                    <IonItem>
                      <div style={{ width: '100%' }}>
                        <FieldLabel label="Icon Name" />
                        <IonInput
                          className="no-underline"
                          placeholder={suggestedName || 'My Custom Icon'}
                          value={iconName}
                          onIonInput={(e) => setIconName(e.detail.value || '')}
                          maxlength={30}
                        />
                      </div>
                    </IonItem>

                    {/* Refinement for BYOAI */}
                    <IonItem>
                      <div style={{ width: '100%' }}>
                        <FieldLabel label="Want changes? Describe them" />
                        <IonTextarea
                          className="no-underline"
                          placeholder="e.g., Make it simpler, change the style"
                          value={refinementInput}
                          onIonInput={(e) =>
                            setRefinementInput(e.detail.value || '')
                          }
                          rows={2}
                          autoGrow
                        />
                      </div>
                    </IonItem>
                  </IonList>

                  <div className="refinement-actions">
                    <IonButton
                      fill="outline"
                      onClick={handleByoaiRefine}
                      disabled={!refinementInput.trim()}
                    >
                      Get Refinement Prompt
                    </IonButton>
                    <IonButton
                      fill="clear"
                      onClick={() => {
                        setGeneratedSvg(null);
                        setPastedSvg('');
                        setByoaiStep('describe');
                      }}
                    >
                      <IonIcon slot="start" icon={refreshOutline} />
                      Start Over
                    </IonButton>
                  </div>
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {/* Discard changes confirmation */}
      <IonAlert
        isOpen={showDiscardAlert}
        onDidDismiss={() => setShowDiscardAlert(false)}
        header="Discard Changes?"
        message="Your custom icon has not been saved. Are you sure you want to discard it?"
        buttons={[
          {
            text: 'Cancel',
            role: 'cancel',
          },
          {
            text: 'Discard',
            role: 'destructive',
            handler: handleForceClose,
          },
        ]}
      />
    </StandardModalLayout>
  );
};

export default AIIconGeneratorDialog;

/**
 * IconPreviewSection - Preview frames, generate button, and progress display
 */

import { useRef } from 'react';
import { IonButton, IonSpinner } from '@ionic/react';
import {
  checkmarkCircleOutline,
  closeCircleOutline,
  sparklesOutline,
  arrowForwardOutline,
  closeOutline,
  expandOutline,
} from 'ionicons/icons';
import { IconButton } from '@/core/components/IconButton';
import { Icon } from '@/core/components/Icon';
import { useFullscreenOverlay } from '@/core/contexts/FullscreenOverlayContext';
import {
  type GenerationStep,
  type GenerationProgress,
  type GenerationError,
  GENERATION_STEP_ORDER,
} from '../../hooks/useIconGeneration';
import type { IconPreviewSectionProps } from './types';

/** Step labels for the progress workflow */
const STEP_LABELS: Record<GenerationStep, string> = {
  'text-moderation': 'Moderating description',
  'image-generation': 'Generating image',
  'image-moderation': 'Moderating image',
  'svg-conversion': 'Creating SVG',
  'metadata-suggestion': 'Generating description',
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
          <Icon ionIcon={closeCircleOutline} className="progress-step-failed" />
        ) : isComplete ? (
          <Icon ionIcon={checkmarkCircleOutline} className="progress-step-check" />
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
      <IconButton
        ionIcon={closeOutline}
        onClick={onDismiss}
        ariaLabel="Dismiss error"
        className="error-close-button"
      />
      <div className="generation-error-message">{error.message}</div>
    </div>
  );
}

export function IconPreviewSection({
  originalIcon,
  generatedSvg,
  isGenerating,
  generationProgress,
  lastError,
  description,
  showDefaultPreview = true,
  onGenerate,
  onClearError,
}: IconPreviewSectionProps) {
  const { showFullscreen } = useFullscreenOverlay();
  const defaultPreviewRef = useRef<HTMLDivElement>(null);
  const customPreviewRef = useRef<HTMLDivElement>(null);

  const renderSvg = (svg: string) => {
    const fullSizeSvg = svg.includes('width="100%"')
      ? svg
      : svg.replace('<svg', '<svg width="100%" height="100%"');
    return <div dangerouslySetInnerHTML={{ __html: fullSizeSvg }} />;
  };

  return (
    <>
      {/* Error display */}
      <GenerationErrorDisplay error={lastError} onDismiss={onClearError} />

      {/* Preview area */}
      <div className="icon-preview-container">
        <div className="preview-area">
          {/* Default icon from icon set */}
          {showDefaultPreview && originalIcon?.lucideIcon && (
            <>
              <div className="icon-preview-box">
                <div className="icon-preview-label-row">
                  <span className="icon-preview-label">Default</span>
                  <IconButton
                    ionIcon={expandOutline}
                    onClick={() =>
                      showFullscreen(
                        <Icon
                          icon={originalIcon.lucideIcon!}
                          size="100%"
                          border={false}
                          color="currentColor"
                        />,
                        defaultPreviewRef.current,
                      )
                    }
                    ariaLabel="View default icon fullscreen"
                  />
                </div>
                <div ref={defaultPreviewRef} className="icon-preview-frame">
                  <Icon
                    icon={originalIcon.lucideIcon}
                    size="100%"
                    border={false}
                    color="currentColor"
                  />
                </div>
              </div>

              {/* Arrow between default and custom */}
              <div className="icon-preview-arrow">
                <Icon ionIcon={arrowForwardOutline} />
              </div>
            </>
          )}

          {/* Icon preview */}
          <div className="icon-preview-box">
            <div className="icon-preview-label-row">
              <span className="icon-preview-label">Icon</span>
              {generatedSvg && !isGenerating && (
                <IconButton
                  ionIcon={expandOutline}
                  onClick={() =>
                    showFullscreen(
                      renderSvg(generatedSvg),
                      customPreviewRef.current,
                    )
                  }
                  ariaLabel="View custom icon fullscreen"
                />
              )}
            </div>
            <div ref={customPreviewRef} className="icon-preview-frame">
              {isGenerating ? (
                <IonSpinner name="crescent" className="icon-preview-spinner" />
              ) : generatedSvg ? (
                renderSvg(generatedSvg)
              ) : (
                <span className="icon-preview-placeholder">—</span>
              )}
            </div>
          </div>

          {/* Generation progress workflow - overlaid on preview */}
          <GenerationProgressDisplay progress={generationProgress} />
        </div>

        <div className="generate-button-container">
          <IonButton
            fill="solid"
            onClick={onGenerate}
            disabled={!description.trim() || isGenerating}
          >
            {isGenerating ? (
              <IonSpinner slot="start" name="crescent" />
            ) : (
              <Icon ionIcon={sparklesOutline} slot="start" />
            )}
            {generatedSvg ? 'Regenerate' : 'Generate'}
          </IonButton>
        </div>
      </div>
    </>
  );
}

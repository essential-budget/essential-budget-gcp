/**
 * IconGenerationProgressManager
 *
 * Simple progress state for icon generation.
 * Shows which step is active, which completed, which failed.
 */

export type GenerationStep =
  | 'text-moderation'
  | 'image-generation'
  | 'image-moderation'
  | 'svg-conversion'
  | 'metadata-suggestion';

export interface ProgressState {
  currentStep: GenerationStep | null;
  completedSteps: Set<GenerationStep>;
  failedStep: GenerationStep | null;
  visible: boolean;
}

export const GENERATION_STEPS: GenerationStep[] = [
  'text-moderation',
  'image-generation',
  'image-moderation',
  'svg-conversion',
  'metadata-suggestion',
];

const HIDE_DELAY_SUCCESS = 500;
const HIDE_DELAY_FAILURE = 2000;

type StateCallback = (state: ProgressState) => void;

export function createProgressManager(onStateChange: StateCallback) {
  let hideTimer: ReturnType<typeof setTimeout> | null = null;

  function clearHideTimer() {
    if (hideTimer) {
      clearTimeout(hideTimer);
      hideTimer = null;
    }
  }

  return {
    /** Show progress with first step active */
    start() {
      clearHideTimer();
      onStateChange({
        currentStep: 'text-moderation',
        completedSteps: new Set(),
        failedStep: null,
        visible: true,
      });
    },

    /** Mark a step as complete and move to next step */
    markStepComplete(step: GenerationStep) {
      // Get the current state by finding completed steps from the sequence
      const completedSteps = new Set<GenerationStep>();
      let nextStep: GenerationStep | null = null;
      let foundStep = false;

      for (let i = 0; i < GENERATION_STEPS.length; i++) {
        const currentStep = GENERATION_STEPS[i];
        if (currentStep === step) {
          foundStep = true;
          completedSteps.add(currentStep);
          // Also add all previous steps (in case events arrive out of order)
          for (let j = 0; j < i; j++) {
            completedSteps.add(GENERATION_STEPS[j]);
          }
          // Next step is the one after this
          if (i < GENERATION_STEPS.length - 1) {
            nextStep = GENERATION_STEPS[i + 1];
          }
          break;
        }
      }

      if (!foundStep) return;

      onStateChange({
        currentStep: nextStep,
        completedSteps,
        failedStep: null,
        visible: true,
      });
    },

    /** Restart from a step (used when retry is needed, e.g., text detected in image) */
    restartFromStep(step: GenerationStep) {
      // Find the step index and mark all steps before it as complete
      const completedSteps = new Set<GenerationStep>();
      for (let i = 0; i < GENERATION_STEPS.length; i++) {
        if (GENERATION_STEPS[i] === step) break;
        completedSteps.add(GENERATION_STEPS[i]);
      }

      onStateChange({
        currentStep: step,
        completedSteps,
        failedStep: null,
        visible: true,
      });
    },

    /** All steps completed successfully */
    complete() {
      clearHideTimer();
      onStateChange({
        currentStep: null,
        completedSteps: new Set(GENERATION_STEPS),
        failedStep: null,
        visible: true,
      });
      hideTimer = setTimeout(() => {
        onStateChange({
          currentStep: null,
          completedSteps: new Set(GENERATION_STEPS),
          failedStep: null,
          visible: false,
        });
      }, HIDE_DELAY_SUCCESS);
    },

    /** Step failed - show red X on that step, checkmarks on prior steps */
    fail(failedStep: GenerationStep) {
      clearHideTimer();
      const completedSteps = new Set<GenerationStep>();
      for (const step of GENERATION_STEPS) {
        if (step === failedStep) break;
        completedSteps.add(step);
      }
      onStateChange({
        currentStep: null,
        completedSteps,
        failedStep,
        visible: true,
      });
      hideTimer = setTimeout(() => {
        onStateChange({
          currentStep: null,
          completedSteps,
          failedStep,
          visible: false,
        });
      }, HIDE_DELAY_FAILURE);
    },

    /** Reset state */
    reset() {
      clearHideTimer();
      onStateChange({
        currentStep: null,
        completedSteps: new Set(),
        failedStep: null,
        visible: false,
      });
    },
  };
}


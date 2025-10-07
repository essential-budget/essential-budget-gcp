import { useState } from 'react';

export type WorkflowStep = 'input' | 'prompt' | 'paste';

export interface WorkflowStateResult {
  step: WorkflowStep;
  setStep: (step: WorkflowStep) => void;
  generatedPrompt: string;
  setGeneratedPrompt: (prompt: string) => void;
  aiResponse: string;
  setAiResponse: (response: string) => void;
  copied: boolean;
  setCopied: (copied: boolean) => void;
  validationErrors: string[];
  setValidationErrors: (errors: string[]) => void;
  error: string;
  setError: (error: string) => void;
  successMessage: string;
  setSuccessMessage: (message: string) => void;
  resetWorkflow: () => void;
  goToPromptStep: (prompt: string) => void;
  goToPasteStep: () => void;
  goBackToInput: () => void;
}

/**
 * Hook for managing the 3-step workflow (input → prompt → paste) for Copy Prompt mode.
 * Tracks current step, generated prompts, AI responses, and validation states.
 */
export function useWorkflowState(): WorkflowStateResult {
  const [step, setStep] = useState<WorkflowStep>('input');
  const [generatedPrompt, setGeneratedPrompt] = useState('');
  const [aiResponse, setAiResponse] = useState('');
  const [copied, setCopied] = useState(false);
  const [validationErrors, setValidationErrors] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');

  const resetWorkflow = () => {
    setStep('input');
    setGeneratedPrompt('');
    setAiResponse('');
    setCopied(false);
    setValidationErrors([]);
    setError('');
    setSuccessMessage('');
  };

  const goToPromptStep = (prompt: string) => {
    setGeneratedPrompt(prompt);
    setError('');
    setStep('prompt');
    setCopied(false);
  };

  const goToPasteStep = () => {
    setStep('paste');
  };

  const goBackToInput = () => {
    setStep('input');
    setError('');
    setValidationErrors([]);
  };

  return {
    step,
    setStep,
    generatedPrompt,
    setGeneratedPrompt,
    aiResponse,
    setAiResponse,
    copied,
    setCopied,
    validationErrors,
    setValidationErrors,
    error,
    setError,
    successMessage,
    setSuccessMessage,
    resetWorkflow,
    goToPromptStep,
    goToPasteStep,
    goBackToInput,
  };
}

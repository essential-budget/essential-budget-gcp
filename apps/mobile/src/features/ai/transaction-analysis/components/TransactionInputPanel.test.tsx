import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import React from 'react';

// Mock sub-components to isolate TransactionInputPanel
vi.mock('@/core/components/AIModeToggle', () => ({
  AIModeToggle: ({ label }: any) => (
    <div data-testid="ai-mode-toggle">{label}</div>
  ),
}));

vi.mock('./PromptCopySection', () => ({
  PromptCopySection: ({ generatedPrompt }: any) => (
    <div data-testid="prompt-copy">{generatedPrompt}</div>
  ),
}));

vi.mock('./PasteResponseSection', () => ({
  PasteResponseSection: ({ aiResponse }: any) => (
    <div data-testid="paste-response">{aiResponse}</div>
  ),
}));

import { TransactionInputPanel } from './TransactionInputPanel';

const defaultProps = {
  step: 'input' as const,
  isPremium: true,
  useIntegratedAI: true,
  effectiveUseIntegratedAI: true,
  onToggleAI: vi.fn(),
  onCancelPremiumGate: vi.fn(),
  transactionSource: 'file' as const,
  onSourceChange: vi.fn(),
  showSourceToggle: true,
  generatedPrompt: '',
  copied: false,
  onCopy: vi.fn(),
  aiResponse: '',
  validationErrors: [],
  error: '',
  onCopyErrors: vi.fn(),
  onResponseChange: vi.fn(),
  inputContent: <div data-testid="input-content">File upload area</div>,
};

describe('TransactionInputPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should render AI mode toggle on input step', () => {
    render(<TransactionInputPanel {...defaultProps} />);
    expect(screen.getByTestId('ai-mode-toggle')).toBeTruthy();
  });

  it('should not render AI mode toggle on prompt step', () => {
    render(
      <TransactionInputPanel
        {...defaultProps}
        step="prompt"
        generatedPrompt="test prompt"
      />,
    );
    expect(screen.queryByTestId('ai-mode-toggle')).toBeNull();
  });

  it('should render source toggle when showSourceToggle and integrated AI', () => {
    render(<TransactionInputPanel {...defaultProps} />);
    expect(screen.getByText('Connect Bank')).toBeTruthy();
    expect(screen.getByText('Upload File')).toBeTruthy();
  });

  it('should hide source toggle when showSourceToggle is false', () => {
    render(
      <TransactionInputPanel {...defaultProps} showSourceToggle={false} />,
    );
    expect(screen.queryByText('Connect Bank')).toBeNull();
  });

  it('should hide source toggle when not using integrated AI', () => {
    render(
      <TransactionInputPanel
        {...defaultProps}
        effectiveUseIntegratedAI={false}
      />,
    );
    expect(screen.queryByText('Connect Bank')).toBeNull();
  });

  it('should render inputContent on input step', () => {
    render(<TransactionInputPanel {...defaultProps} />);
    expect(screen.getByTestId('input-content')).toBeTruthy();
  });

  it('should render PromptCopySection on prompt step', () => {
    render(
      <TransactionInputPanel
        {...defaultProps}
        step="prompt"
        generatedPrompt="Copy this prompt"
      />,
    );
    expect(screen.getByTestId('prompt-copy')).toBeTruthy();
    expect(screen.getByText('Copy this prompt')).toBeTruthy();
  });

  it('should render PasteResponseSection on paste step', () => {
    render(<TransactionInputPanel {...defaultProps} step="paste" />);
    expect(screen.getByTestId('paste-response')).toBeTruthy();
  });

  it('should show premium gate (hide content) when useIntegratedAI but not premium', () => {
    render(
      <TransactionInputPanel
        {...defaultProps}
        useIntegratedAI={true}
        isPremium={false}
        effectiveUseIntegratedAI={false}
      />,
    );

    // inputContent should NOT render (premium gate blocks)
    expect(screen.queryByTestId('input-content')).toBeNull();
    // AI mode toggle should still render (it's outside the gate)
    expect(screen.getByTestId('ai-mode-toggle')).toBeTruthy();
  });

  it('should show content for BYOAI (non-premium, non-integrated) on input step', () => {
    render(
      <TransactionInputPanel
        {...defaultProps}
        useIntegratedAI={false}
        isPremium={false}
        effectiveUseIntegratedAI={false}
      />,
    );

    // Not behind premium gate because useIntegratedAI is false
    expect(screen.getByTestId('input-content')).toBeTruthy();
  });
});

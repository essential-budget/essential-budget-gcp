/**
 * The combined 600KB cap is enforced only when Integrated AI is actually in
 * use, which needs the AI toggle AND Premium. The remaining-budget line was
 * gated on the toggle alone, so a free user with AI Mode on was shown a
 * budget that is never applied to them.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { FileUploadArea } from './FileUploadArea';

const baseProps = {
  fileNames: ['statement.csv'],
  fileSizes: { 'statement.csv': 1024 },
  accountNames: { 'statement.csv': 'Checking' },
  budgetAccounts: undefined,
  mode: 'budget' as const,
  isDragging: false,
  onFileSelect: vi.fn(),
  onRemoveFile: vi.fn(),
  onAccountNameChange: vi.fn(),
  onDragOver: vi.fn(),
  onDragLeave: vi.fn(),
  onDrop: vi.fn(),
};

describe('FileUploadArea combined-size budget', () => {
  it('shows the remaining budget on Premium with Integrated AI on', () => {
    render(
      <FileUploadArea {...baseProps} useIntegratedAI userIsPremium />, //
    );

    expect(screen.getByText(/KB remaining/)).toBeInTheDocument();
  });

  it('hides it for a free user with the AI toggle on', () => {
    render(
      <FileUploadArea {...baseProps} useIntegratedAI userIsPremium={false} />,
    );

    expect(screen.queryByText(/KB remaining/)).not.toBeInTheDocument();
  });

  it('hides it for a Premium user with the AI toggle off', () => {
    render(
      <FileUploadArea {...baseProps} useIntegratedAI={false} userIsPremium />,
    );

    expect(screen.queryByText(/KB remaining/)).not.toBeInTheDocument();
  });

  it('always states the per-file cap, which applies on every plan', () => {
    render(
      <FileUploadArea
        {...baseProps}
        fileNames={[]}
        fileSizes={{}}
        accountNames={{}}
        useIntegratedAI={false}
        userIsPremium={false}
      />,
    );

    expect(screen.getByText('Max 200KB per file')).toBeInTheDocument();
  });
});

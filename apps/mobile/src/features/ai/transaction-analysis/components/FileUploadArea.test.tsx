/**
 * The combined 600KB cap is enforced only on the AI path, which is Premium.
 * The remaining-budget line follows the plan, so a free user is never shown
 * a budget that is not applied to them.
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
  it('shows the remaining budget on Premium', () => {
    render(<FileUploadArea {...baseProps} userIsPremium />);

    expect(screen.getByText(/KB remaining/)).toBeInTheDocument();
  });

  it('hides it for a free user', () => {
    render(<FileUploadArea {...baseProps} userIsPremium={false} />);

    expect(screen.queryByText(/KB remaining/)).not.toBeInTheDocument();
  });

  it('always states the per-file cap, which applies on every plan', () => {
    render(
      <FileUploadArea
        {...baseProps}
        fileNames={[]}
        fileSizes={{}}
        accountNames={{}}
        userIsPremium={false}
      />,
    );

    expect(screen.getByText('Max 200KB per file')).toBeInTheDocument();
  });
});

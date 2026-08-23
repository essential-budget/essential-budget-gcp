/**
 * IconEditDialog's discard guard (presentation pass, slice 6.2): a dirty
 * form asks through the shared discard dialog once, latches the answer, and
 * a clean one closes at once.
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';

const { layoutProps, mockAskDiscard } = vi.hoisted(() => ({
  layoutProps: {} as Record<string, any>,
  mockAskDiscard: vi.fn().mockResolvedValue(true),
}));
vi.mock('@/core/contexts/DiscardDialogContext', () => ({
  useConfirmDiscard: () => mockAskDiscard,
}));
vi.mock('@/core/components/StandardModalLayout', () => ({
  default: (props: any) => {
    Object.assign(layoutProps, props);
    return props.isOpen ? (
      <div data-testid="dialog">{props.children}</div>
    ) : null;
  },
}));
vi.mock('@/core/components/FieldLabel', () => ({
  default: ({ label }: any) => <span>{label}</span>,
}));
vi.mock('@ionic/react', () => {
  const Pass = ({ children }: any) => <div>{children}</div>;
  const Input = ({ onIonInput, value, placeholder }: any) => (
    <input
      placeholder={placeholder}
      value={value ?? ''}
      onChange={(e) => onIonInput?.({ detail: { value: e.target.value } })}
    />
  );
  return {
    IonContent: Pass,
    IonList: Pass,
    IonItem: Pass,
    IonLabel: Pass,
    IonNote: Pass,
    IonSpinner: () => <span data-testid="spinner" />,
    IonButton: ({ children, onClick }: any) => (
      <button onClick={onClick}>{children}</button>
    ),
    IonInput: Input,
    IonTextarea: Input,
    IonSelect: ({ children }: any) => <select>{children}</select>,
    IonSelectOption: ({ children, value }: any) => (
      <option value={value}>{children}</option>
    ),
    IonRange: () => <input type="range" />,
    IonToggle: () => <input type="checkbox" />,
  };
});
vi.mock('@/core/components/SafeSvg', () => ({
  SafeSvg: () => <span data-testid="svg" />,
}));
vi.mock('@/core/hooks/useAppToast', () => ({
  useAppToast: () => ({ present: vi.fn() }),
}));
// Stable hook results: effects in the dialog depend on these identities, so
// fresh objects per render would re-run them forever.
const { credits, generation } = vi.hoisted(() => ({
  credits: {
    balance: 100,
    refresh: vi.fn(),
    decrementCredits: vi.fn(),
    isLowBalance: false,
  },
  generation: {
    generateSingleIcon: vi.fn(),
    isGenerating: false,
    generationProgress: {},
    lastError: null,
    clearError: vi.fn(),
  },
}));
vi.mock('@/features/credits', () => ({
  useCreditBalance: () => credits,
  PurchaseCreditsModal: () => null,
}));
vi.mock('../../hooks/useIconGeneration', () => ({
  useIconGeneration: () => generation,
}));
vi.mock('@/core/utils/StorageUtils', () => ({
  StorageUtils: {
    getImagenQuality: vi.fn().mockResolvedValue('standard'),
    saveImagenQuality: vi.fn(),
  },
}));
vi.mock('./IconPreviewSection', () => ({ IconPreviewSection: () => null }));
vi.mock('./IconMetadataSection', () => ({ IconMetadataSection: () => null }));

import { IconEditDialog } from './IconEditDialog';

describe('IconEditDialog: discard guard', () => {
  it('asks before discarding a dirty icon, and not a clean one', async () => {
    render(
      <IconEditDialog
        isOpen
        iconSetId="set-1"
        icon={null}
        onClose={vi.fn()}
        onSave={vi.fn()}
      />,
    );
    await act(async () => {});
    await expect(layoutProps.canDismiss()).resolves.toBe(true);
    expect(mockAskDiscard).not.toHaveBeenCalled();
    fireEvent.change(screen.getByPlaceholderText('e.g., Coffee Shop'), {
      target: { value: 'Coffee' },
    });
    // "Keep editing" comes back as false and nothing is latched.
    mockAskDiscard.mockResolvedValueOnce(false);
    await expect(layoutProps.canDismiss()).resolves.toBe(false);
    expect(mockAskDiscard).toHaveBeenCalledTimes(1);
    await expect(layoutProps.canDismiss()).resolves.toBe(true);
    expect(mockAskDiscard).toHaveBeenCalledTimes(2);
    // The "discard" answer is latched: once the re-render with it has flushed,
    // a further dismissal does not ask again.
    await act(async () => {});
    await expect(layoutProps.canDismiss()).resolves.toBe(true);
    expect(mockAskDiscard).toHaveBeenCalledTimes(2);
  });
});

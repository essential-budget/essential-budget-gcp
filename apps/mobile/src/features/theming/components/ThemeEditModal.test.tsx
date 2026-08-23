/**
 * ThemeEditModal's discard guard (presentation pass, slice 6.2): a dirty
 * form asks through the shared discard dialog; a clean one closes at once.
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
// One stable instance: the modal's load effect depends on the service
// identity, so a fresh object per render would re-run it forever.
const themeApi = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('@/services/api/entities/ThemeApiService', () => ({
  ThemeApiService: { getInstance: () => themeApi },
}));
vi.mock('./ThemeColorsEditor', () => ({
  ThemeColorsEditor: () => <div data-testid="colors-editor" />,
}));

import { ThemeEditModal } from './ThemeEditModal';

describe('ThemeEditModal: discard guard', () => {
  it('asks before discarding a dirty theme, and not a clean one', async () => {
    render(
      <ThemeEditModal
        isOpen
        themeId={null}
        isOwner
        onClose={vi.fn()}
        onSave={vi.fn()}
      />,
    );
    await act(async () => {});
    await expect(layoutProps.canDismiss()).resolves.toBe(true);
    expect(mockAskDiscard).not.toHaveBeenCalled();
    fireEvent.change(screen.getByPlaceholderText('My Theme'), {
      target: { value: 'Dusk' },
    });
    // "Keep editing" comes back as false, so the modal stays open and asks again.
    mockAskDiscard.mockResolvedValueOnce(false);
    await expect(layoutProps.canDismiss()).resolves.toBe(false);
    expect(mockAskDiscard).toHaveBeenCalledTimes(1);
    await expect(layoutProps.canDismiss()).resolves.toBe(true);
    expect(mockAskDiscard).toHaveBeenCalledTimes(2);
  });
});

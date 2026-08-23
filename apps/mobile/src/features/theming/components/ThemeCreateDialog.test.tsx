/**
 * ThemeCreateDialog: the AI Generated segment has one path.
 *
 * - Premium users get the preset + description form and Save runs the
 *   built-in generation;
 * - free users see the upgrade panel with no form and no Save;
 * - there is no mode toggle, prompt step or paste step;
 * - the discard confirmation still guards a dirty name.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';

const {
  layoutProps,
  segmentHandlers,
  isPremiumMock,
  presentAlert,
  generateColors,
  listThemes,
  requestMock,
  themeApiInstance,
} = vi.hoisted(() => {
  const generateColors = vi.fn();
  const listThemes = vi.fn(async () => ({ themes: [] }));
  return {
    layoutProps: {} as Record<string, any>,
    segmentHandlers: { onChange: (_v: string) => {} },
    isPremiumMock: vi.fn(() => false),
    presentAlert: vi.fn(),
    generateColors,
    listThemes,
    requestMock: vi.fn(),
    // One stable instance, like the real singleton: the dialog keys its reset
    // effect on it, so a fresh object per render would loop forever.
    themeApiInstance: { generateColors, list: listThemes, create: vi.fn() },
  };
});

vi.mock('@/core/features/subscription/services/SubscriptionService', () => ({
  subscriptionService: { isPremium: isPremiumMock },
}));
vi.mock('@/core/features/subscription/components/SubscriptionView', () => ({
  SubscriptionView: () => <div data-testid="subscription-view" />,
}));
vi.mock('@/core/hooks/useAppToast', () => ({
  useAppToast: () => ({ presentApiError: vi.fn() }),
}));
vi.mock('@/core/hooks/useApiRequest', () => ({
  useApiRequest: () => ({ request: requestMock }),
}));
vi.mock('@/services/api/entities/ThemeApiService', () => ({
  ThemeApiService: { getInstance: () => themeApiInstance },
}));
vi.mock('./ThemeColorsEditor', () => ({
  ThemeColorsEditor: () => <div data-testid="theme-colors-editor" />,
}));
vi.mock('@/core/components/FieldLabel', () => ({
  default: ({ label }: any) => <label>{label}</label>,
}));
vi.mock('@/core/components/FormError', () => ({
  default: ({ message, show }: any) => (show ? <span>{message}</span> : null),
}));
vi.mock('@/core/components/StandardModalLayout', () => ({
  default: (props: any) => {
    Object.assign(layoutProps, props);
    return props.isOpen ? (
      <div data-testid="dialog">{props.children}</div>
    ) : null;
  },
}));
vi.mock('@ionic/react', () => ({
  useIonAlert: () => [presentAlert],
  IonContent: ({ children }: any) => <div>{children}</div>,
  IonItem: ({ children }: any) => <div>{children}</div>,
  IonLabel: ({ children }: any) => <span>{children}</span>,
  IonSelect: ({ children }: any) => <div>{children}</div>,
  IonSelectOption: ({ children }: any) => <span>{children}</span>,
  IonTextarea: ({ value, onIonInput, placeholder }: any) => (
    <textarea
      data-testid="description"
      placeholder={placeholder}
      value={value ?? ''}
      onChange={(e) =>
        onIonInput?.({
          detail: { value: (e.target as HTMLTextAreaElement).value },
        })
      }
    />
  ),
  IonSegment: ({ children, onIonChange }: any) => {
    segmentHandlers.onChange = (value: string) =>
      onIonChange?.({ detail: { value } });
    return <div data-testid="mode-segment">{children}</div>;
  },
  IonSegmentButton: ({ children, value }: any) => (
    <button
      data-testid={`segment-${value}`}
      onClick={() => segmentHandlers.onChange(value)}
    >
      {children}
    </button>
  ),
  IonInput: ({ value, onIonInput, placeholder }: any) => (
    <input
      data-testid="theme-name"
      placeholder={placeholder}
      value={value ?? ''}
      onChange={(e) =>
        onIonInput?.({
          detail: { value: (e.target as HTMLInputElement).value },
        })
      }
    />
  ),
}));

import { ThemeCreateDialog } from './ThemeCreateDialog';
const { mockAskDiscard } = vi.hoisted(() => ({
  mockAskDiscard: vi.fn().mockResolvedValue(true),
}));
vi.mock('@/core/contexts/DiscardDialogContext', () => ({
  useConfirmDiscard: () => mockAskDiscard,
}));

const renderDialog = () =>
  render(
    <ThemeCreateDialog
      isOpen
      onClose={vi.fn()}
      onSave={vi.fn(async () => undefined)}
      onSuccess={vi.fn()}
    />,
  );

beforeEach(() => {
  mockAskDiscard.mockClear();
  vi.clearAllMocks();
  isPremiumMock.mockReturnValue(false);
  listThemes.mockResolvedValue({ themes: [] });
  for (const key of Object.keys(layoutProps)) delete layoutProps[key];
});

describe('ThemeCreateDialog AI Generated segment', () => {
  it('shows a free user the upgrade panel with no form and no Save', async () => {
    renderDialog();
    fireEvent.click(screen.getByTestId('segment-ai'));
    await act(async () => {});
    expect(screen.getByTestId('subscription-view')).toBeInTheDocument();
    expect(screen.queryByPlaceholderText('My Custom Theme')).toBeNull();
    expect(layoutProps.hideSave).toBe(true);
    // One path: no toggle, no prompt or paste step.
    expect(screen.queryByText(/Bring Your Own AI/)).toBeNull();
    expect(screen.queryByText(/Copy AI Prompt/)).toBeNull();
    expect(screen.queryByText(/Paste AI Response/)).toBeNull();
    expect(layoutProps.onNext).toBeUndefined();
    expect(layoutProps.onBack).toBeUndefined();
  });

  it('lands a premium user on the form and runs the built-in generation on Save', async () => {
    isPremiumMock.mockReturnValue(true);
    generateColors.mockResolvedValue({ error: 'nope' });
    renderDialog();
    await act(async () => {});
    // Premium opens on AI Generated already.
    expect(screen.queryByTestId('subscription-view')).toBeNull();
    expect(screen.getByPlaceholderText('My Custom Theme')).toBeInTheDocument();
    expect(screen.getByText('Style Preset')).toBeInTheDocument();
    expect(layoutProps.hideSave).toBe(false);
    // Save is disabled until the form is valid, then calls the AI.
    expect(layoutProps.saveDisabled).toBe(true);
    fireEvent.change(screen.getByPlaceholderText('My Custom Theme'), {
      target: { value: 'Harvest Table' },
    });
    fireEvent.change(screen.getByTestId('description'), {
      target: { value: 'Earthy browns and greens' },
    });
    await act(async () => {});
    expect(layoutProps.saveDisabled).toBe(false);
    await act(async () => {
      await layoutProps.onSave();
    });
    expect(generateColors).toHaveBeenCalledWith(
      'Earthy browns and greens',
      undefined,
    );
  });

  it('keeps the manual path: Save calls onSave with the edited palette', async () => {
    const onSave = vi.fn(async () => undefined);
    render(<ThemeCreateDialog isOpen onClose={vi.fn()} onSave={onSave} />);
    await act(async () => {});
    // Free users land on Manual.
    expect(screen.getByTestId('theme-colors-editor')).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('My Theme'), {
      target: { value: 'Plain' },
    });
    await act(async () => {
      await layoutProps.onSave();
    });
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ nm: 'Plain' }),
    );
  });

  it('still asks before discarding a dirty name', async () => {
    isPremiumMock.mockReturnValue(true);
    renderDialog();
    await act(async () => {});
    fireEvent.change(screen.getByPlaceholderText('My Custom Theme'), {
      target: { value: 'Draft' },
    });
    // "Keep editing" comes back as false, so the dialog stays open.
    mockAskDiscard.mockResolvedValueOnce(false);
    await expect(layoutProps.canDismiss()).resolves.toBe(false);
    expect(mockAskDiscard).toHaveBeenCalledTimes(1);
    const pending = layoutProps.canDismiss();
    // The shared dialog is asked again (it resolves "discard" in this harness).
    expect(mockAskDiscard).toHaveBeenCalledTimes(2);
    await expect(pending).resolves.toBe(true);
  });

  it('dismisses without asking when nothing was typed', async () => {
    renderDialog();
    await act(async () => {});
    await expect(layoutProps.canDismiss()).resolves.toBe(true);
    expect(mockAskDiscard).not.toHaveBeenCalled();
  });
});

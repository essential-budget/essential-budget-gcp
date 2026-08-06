import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

// Capture the canDismiss prop handed to IonModal so tests can replay Ionic's
// dismissal gate (Ionic re-checks canDismiss for EVERY dismissal, including
// the programmatic isOpen=false that follows a confirmed toolbar close).
const { captured } = vi.hoisted(() => ({
  captured: {
    canDismiss: undefined as
      | ((data?: unknown, role?: string) => Promise<boolean>)
      | boolean
      | undefined,
    onDidDismiss: undefined as (() => void) | undefined,
  },
}));

vi.mock('@ionic/react', () => ({
  IonModal: ({ isOpen, children, canDismiss, onDidDismiss }: any) => {
    captured.canDismiss = canDismiss;
    captured.onDidDismiss = onDidDismiss;
    return isOpen ? <div data-testid="ion-modal">{children}</div> : null;
  },
  IonContent: ({ children }: any) => <div>{children}</div>,
  IonSpinner: () => <span data-testid="spinner" />,
  IonIcon: () => <span data-testid="icon" />,
}));

vi.mock('@/core/components/EBToolbar', () => ({
  EBToolbar: ({ rightItems }: any) => (
    <div>
      {rightItems?.map(
        (item: {
          id: string;
          label: string;
          onClick: () => void;
          disabled?: boolean;
        }) => (
          <button key={item.id} onClick={item.onClick} disabled={item.disabled}>
            {item.label}
          </button>
        ),
      )}
    </div>
  ),
}));

vi.mock('@/core/contexts/ThemeContext', () => ({
  useTheme: () => ({ palette: { pal: ['#123456'] } }),
}));

vi.mock('@/core/hooks/useAppToast', () => ({
  useAppToast: () => ({ present: vi.fn() }),
}));

import StandardModalLayout from './StandardModalLayout';

function renderModal(
  props: Partial<React.ComponentProps<typeof StandardModalLayout>> = {},
) {
  const defaults = {
    isOpen: true,
    onClose: vi.fn(),
    title: 'Test Modal',
    children: <p>Body</p>,
  };
  const merged = { ...defaults, ...props };
  const utils = render(<StandardModalLayout {...merged} />);
  return { ...utils, props: merged };
}

/** Invoke the canDismiss IonModal received, as Ionic's dismissal gate does */
async function invokeIonicGate(): Promise<boolean> {
  const gate = captured.canDismiss;
  if (typeof gate === 'function') return gate();
  return gate !== false;
}

describe('StandardModalLayout canDismiss gating', () => {
  beforeEach(() => {
    captured.canDismiss = undefined;
    captured.onDidDismiss = undefined;
  });

  /**
   * Regression test for the stuck Create Budget dialog: clicking the toolbar
   * close ran the consumer's confirm (alert shown, user picks Discard), then
   * IonModal's own canDismiss gate re-invoked the SAME confirm during the
   * isOpen=false teardown, presenting a duplicate alert or hanging the modal.
   * After a confirmed close, the gate must short-circuit to true without
   * calling the consumer's confirm again.
   */
  it('runs the discard confirm exactly once for a confirmed toolbar close', async () => {
    const confirmDiscard = vi.fn().mockResolvedValue(true);
    const { props } = renderModal({ canDismiss: confirmDiscard });

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));

    await waitFor(() => expect(props.onClose).toHaveBeenCalledTimes(1));
    expect(confirmDiscard).toHaveBeenCalledTimes(1);

    // Ionic now re-checks canDismiss for the programmatic dismissal
    await expect(invokeIonicGate()).resolves.toBe(true);
    // The consumer confirm must NOT run a second time
    expect(confirmDiscard).toHaveBeenCalledTimes(1);
  });

  it('does not close when the confirm resolves false (Cancel)', async () => {
    const confirmDiscard = vi.fn().mockResolvedValue(false);
    const { props } = renderModal({ canDismiss: confirmDiscard });

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));

    await waitFor(() => expect(confirmDiscard).toHaveBeenCalledTimes(1));
    expect(props.onClose).not.toHaveBeenCalled();

    // A later gesture dismissal must still prompt (flag must not be set)
    confirmDiscard.mockResolvedValueOnce(false);
    await expect(invokeIonicGate()).resolves.toBe(false);
    expect(confirmDiscard).toHaveBeenCalledTimes(2);
  });

  it('gesture dismissals (no toolbar close) still go through the confirm', async () => {
    const confirmDiscard = vi.fn().mockResolvedValue(true);
    renderModal({ canDismiss: confirmDiscard });

    await expect(invokeIonicGate()).resolves.toBe(true);
    expect(confirmDiscard).toHaveBeenCalledTimes(1);
  });

  /**
   * Regression test for the double "Discard Changes?" prompt: dismissing via
   * Escape, backdrop, or swipe runs the consumer confirm through Ionic's gate
   * (not handleClose), the modal dismisses, and the parent then flips
   * isOpen=false. Ionic's isOpen watcher calls dismiss() again, which re-runs
   * canDismiss BEFORE noticing the modal is no longer presented. After a real
   * dismissal (didDismiss fired), the gate must short-circuit so the confirm
   * does not present a second alert over the already-closed page.
   */
  it('does not re-prompt after an internally initiated dismissal (Escape/backdrop/swipe)', async () => {
    const confirmDiscard = vi.fn().mockResolvedValue(true);
    const { props } = renderModal({ canDismiss: confirmDiscard });

    // Ionic's gate runs the confirm once for the gesture dismissal
    await expect(invokeIonicGate()).resolves.toBe(true);
    expect(confirmDiscard).toHaveBeenCalledTimes(1);

    // The modal finishes dismissing; Ionic fires didDismiss
    captured.onDidDismiss?.();
    expect(props.onClose).toHaveBeenCalledTimes(1);

    // Parent sets isOpen=false; Ionic's watcher calls dismiss() again
    await expect(invokeIonicGate()).resolves.toBe(true);
    // The consumer confirm must NOT run a second time
    expect(confirmDiscard).toHaveBeenCalledTimes(1);
  });

  it('re-arms the confirm when the modal is reopened', async () => {
    const confirmDiscard = vi.fn().mockResolvedValue(true);
    const onClose = vi.fn();
    const { rerender } = renderModal({ canDismiss: confirmDiscard, onClose });

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));

    // Parent closes, then reopens the modal
    rerender(
      <StandardModalLayout
        isOpen={false}
        onClose={onClose}
        title="Test Modal"
        canDismiss={confirmDiscard}
      >
        <p>Body</p>
      </StandardModalLayout>,
    );
    rerender(
      <StandardModalLayout
        isOpen={true}
        onClose={onClose}
        title="Test Modal"
        canDismiss={confirmDiscard}
      >
        <p>Body</p>
      </StandardModalLayout>,
    );

    // Fresh session: the gate must consult the consumer confirm again
    await expect(invokeIonicGate()).resolves.toBe(true);
    expect(confirmDiscard).toHaveBeenCalledTimes(2);
  });

  it('passes boolean canDismiss through unchanged', async () => {
    const { props } = renderModal({ canDismiss: false });

    await expect(invokeIonicGate()).resolves.toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    // canDismiss=false blocks the toolbar close as before
    await new Promise((r) => setTimeout(r, 0));
    expect(props.onClose).not.toHaveBeenCalled();
  });
});

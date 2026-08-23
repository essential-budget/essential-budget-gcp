import React, {
  createContext,
  useCallback,
  useContext,
  useRef,
  useState,
} from 'react';
import ConfirmDiscardDialog, {
  DISCARD_CHANGES_MESSAGE,
} from '@/core/components/ConfirmDiscardDialog';

type ConfirmDiscard = () => Promise<boolean>;

/**
 * Outside the provider (an isolated render, a story, a test that does not
 * mount the app root) the question still gets asked, through the browser's
 * own confirm, rather than thrown or silently answered. The app root mounts
 * the provider, so production never takes this path.
 */
const nativeConfirmDiscard: ConfirmDiscard = () =>
  Promise.resolve(
    typeof window !== 'undefined' && typeof window.confirm === 'function'
      ? Boolean(window.confirm(DISCARD_CHANGES_MESSAGE))
      : true,
  );

const DiscardDialogContext =
  createContext<ConfirmDiscard>(nativeConfirmDiscard);

/**
 * Mounts the one ConfirmDiscardDialog and hands editors a promise-returning
 * `confirmDiscard()`: resolves true when the person discards, false when they
 * keep editing. The shape is the one StandardModalLayout's `canDismiss`
 * already awaits, so the ten editors that asked through a hand-rolled
 * ion-alert changed one line each and their double-prompt guard is untouched.
 *
 * One question at a time: a second call while the dialog is up answers the
 * first one with "keep editing" and takes its place, so a pending promise
 * can never be left hanging.
 *
 * Known edge (run-state D24): StandardModalLayout reports the dialog's own
 * dismissal through `onClose`, so a question asked again inside the ~300ms
 * dismiss animation of the previous one can be answered "keep editing" by
 * that trailing report. The safe answer, and a second tap asks again; the
 * fixes tried (a per-question generation, a keyed remount, consuming one
 * trailing report) either cannot tell the stale report apart or swallow a
 * real Close after an Escape, so it is left as is.
 */
export const DiscardDialogProvider: React.FC<React.PropsWithChildren> = ({
  children,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const resolver = useRef<((discard: boolean) => void) | null>(null);

  const settle = useCallback((discard: boolean) => {
    setIsOpen(false);
    const resolve = resolver.current;
    resolver.current = null;
    resolve?.(discard);
  }, []);

  const confirmDiscard = useCallback<ConfirmDiscard>(
    () =>
      new Promise<boolean>((resolve) => {
        resolver.current?.(false);
        resolver.current = resolve;
        setIsOpen(true);
      }),
    [],
  );

  return (
    <DiscardDialogContext.Provider value={confirmDiscard}>
      {children}
      <ConfirmDiscardDialog
        isOpen={isOpen}
        onCancel={() => settle(false)}
        onConfirm={() => settle(true)}
      />
    </DiscardDialogContext.Provider>
  );
};

/** Ask the person whether to discard unsaved changes; see DiscardDialogProvider. */
export function useConfirmDiscard(): ConfirmDiscard {
  return useContext(DiscardDialogContext);
}

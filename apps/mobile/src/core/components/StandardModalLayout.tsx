import React, {
  useMemo,
  useState,
  useCallback,
  useEffect,
  useRef,
} from 'react';
import { IonContent, IonModal, IonSpinner, IonIcon } from '@ionic/react';
import {
  closeOutline,
  saveOutline,
  arrowForwardOutline,
  arrowBackOutline,
  expandOutline,
} from 'ionicons/icons';
import { EBToolbar, type EBToolbarItem } from '@/core/components/EBToolbar';
import { useTheme } from '@/core/contexts/ThemeContext';
import { useAppToast } from '@/core/hooks/useAppToast';
import './StandardModalLayout.scss';

/** Default timeout for async operations (5 seconds) */
const DEFAULT_ASYNC_TIMEOUT = 5000;

/** Type of loading indicator to show during async operations */
export type LoadingIndicatorType = 'spinner' | 'ai-pig';

interface StandardModalLayoutProps {
  isOpen: boolean;
  onClose: () => void;
  title: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  breakpoints?: number[];
  initialBreakpoint?: number;
  canDismiss?: ((data?: any, role?: string) => Promise<boolean>) | boolean;
  onSave?: () => void | Promise<void>;
  saveDisabled?: boolean;
  hideSave?: boolean;
  onNext?: () => void | Promise<void>;
  nextDisabled?: boolean;
  onBack?: () => void | Promise<void>;
  /** Expand button handler - shows expand icon to the left of close button */
  onExpand?: () => void;
  highlightNext?: boolean;
  highlightSave?: boolean;
  /** Extra buttons to render before the standard header buttons */
  extraHeaderButtons?: React.ReactNode;
  /** Additional CSS class name for the modal */
  className?: string;
  /** Shows a loading overlay and disables all buttons (external control) */
  isLoading?: boolean;
  /** Timeout for async save/next operations in ms (default: 5000) */
  asyncTimeout?: number;
  /** Type of loading indicator: 'spinner' (default) or 'ai-pig' for AI operations */
  loadingIndicator?: LoadingIndicatorType;
  /** Message to display below the loading indicator (only shown with 'ai-pig') */
  loadingMessage?: string;
  /** Subtext to display below the loading message in smaller font */
  loadingSubtext?: string;
  /**
   * Use readable system fonts instead of theme fonts.
   * Required for legal compliance on consent, payment, and warning dialogs.
   */
  useReadableFonts?: boolean;
}

export default function StandardModalLayout({
  isOpen,
  onClose,
  title,
  children,
  footer,
  breakpoints = [0, 1],
  initialBreakpoint = 1,
  canDismiss = true,
  onSave,
  saveDisabled = false,
  hideSave = false,
  onNext,
  nextDisabled = false,
  onBack,
  onExpand,
  // These props are accepted for API compatibility but not currently used
  highlightNext: _highlightNext = false,
  highlightSave: _highlightSave = false,
  extraHeaderButtons: _extraHeaderButtons,
  className,
  isLoading: externalIsLoading = false,
  asyncTimeout = DEFAULT_ASYNC_TIMEOUT,
  loadingIndicator = 'spinner',
  loadingMessage,
  loadingSubtext,
  useReadableFonts = false,
}: StandardModalLayoutProps) {
  const { present: presentToast } = useAppToast();
  const [internalIsLoading, setInternalIsLoading] = useState(false);
  const { palette } = useTheme();
  const primaryColor = palette.pal[0];

  // Combined loading state: external prop OR internal async operation
  const isLoading = externalIsLoading || internalIsLoading;

  /**
   * Wraps an async handler with timeout protection and error handling.
   * Shows spinner during operation, displays toast on error, and guarantees
   * the spinner is dismissed even if the operation hangs.
   */
  const wrapAsyncHandler = useCallback(
    (handler: (() => void | Promise<void>) | undefined) => {
      if (!handler) return undefined;

      return async () => {
        setInternalIsLoading(true);
        try {
          const result = handler();
          // Only apply timeout if handler returns a promise
          if (result instanceof Promise) {
            const timeoutPromise = new Promise<never>((_, reject) =>
              setTimeout(
                () => reject(new Error('Operation timed out')),
                asyncTimeout,
              ),
            );
            await Promise.race([result, timeoutPromise]);
          }
        } catch (error) {
          console.error('StandardModalLayout async operation error:', error);
          await presentToast({
            message:
              error instanceof Error ? error.message : 'Operation failed',
            color: 'danger',
            duration: 4000,
          });
        } finally {
          setInternalIsLoading(false);
        }
      };
    },
    [asyncTimeout, presentToast],
  );

  // The discard confirmation must run exactly once per close. handleClose
  // pre-gates with canDismiss() so a Cancel never desyncs the parent's isOpen
  // state, but IonModal ALSO gates every dismissal (including the programmatic
  // isOpen=false that follows) through its own canDismiss prop. Without this
  // flag, confirming "Discard" re-invoked the consumer's confirm function a
  // second time mid-teardown: the duplicate alert either reappeared or failed
  // to present, leaving the modal stuck open.
  const dismissConfirmedRef = useRef(false);

  useEffect(() => {
    if (isOpen) {
      dismissConfirmedRef.current = false;
    }
  }, [isOpen]);

  const handleClose = useCallback(async () => {
    // Always allow closing during loading - the user clicked close intentionally
    // Only check canDismiss for "discard unsaved changes?" prompts when NOT loading
    if (isLoading) {
      dismissConfirmedRef.current = true;
      onClose();
      return;
    }
    const canClose =
      typeof canDismiss === 'function' ? await canDismiss() : canDismiss;
    if (canClose) {
      dismissConfirmedRef.current = true;
      onClose();
    }
  }, [isLoading, canDismiss, onClose]);

  // Single gate for IonModal's dismissal pipeline: short-circuits when the
  // close was already confirmed via handleClose; otherwise defers to the
  // consumer's canDismiss (covers swipe-down and backdrop dismissals).
  const modalCanDismiss = useCallback(
    async (data?: unknown, role?: string) => {
      if (dismissConfirmedRef.current) return true;
      return typeof canDismiss === 'function'
        ? canDismiss(data, role)
        : canDismiss;
    },
    [canDismiss],
  );

  // Wrap async handlers
  const wrappedOnSave = wrapAsyncHandler(onSave);
  const wrappedOnNext = wrapAsyncHandler(onNext);
  const wrappedOnBack = wrapAsyncHandler(onBack);

  const rightItems = useMemo((): EBToolbarItem[] => {
    const items: EBToolbarItem[] = [];

    if (wrappedOnBack) {
      items.push({
        id: 'back',
        icon: arrowBackOutline,
        label: 'Back',
        onClick: wrappedOnBack,
        disabled: isLoading,
      });
    }

    if (wrappedOnNext) {
      items.push({
        id: 'next',
        icon: arrowForwardOutline,
        label: 'Next',
        onClick: wrappedOnNext,
        disabled: nextDisabled || isLoading,
      });
    }

    if (wrappedOnSave && !hideSave) {
      items.push({
        id: 'save',
        icon: saveOutline,
        label: 'Save',
        onClick: wrappedOnSave,
        disabled: saveDisabled || isLoading,
      });
    }

    if (onExpand) {
      items.push({
        id: 'expand',
        icon: expandOutline,
        label: 'Open in full page',
        onClick: onExpand,
        disabled: isLoading,
      });
    }

    // For AI operations (ai-pig), disable close button during loading since
    // these are long-running and canDismiss is blocked anyway.
    // For regular operations (spinner), allow closing since they complete quickly.
    const blockClose = isLoading && loadingIndicator === 'ai-pig';
    items.push({
      id: 'close',
      icon: closeOutline,
      label: 'Close',
      onClick: handleClose,
      disabled: blockClose,
    });

    return items;
  }, [
    wrappedOnBack,
    wrappedOnNext,
    nextDisabled,
    wrappedOnSave,
    hideSave,
    saveDisabled,
    onExpand,
    isLoading,
    loadingIndicator,
    handleClose,
  ]);

  // canDismiss: For AI operations (ai-pig indicator), block dismissal during loading.
  // For regular operations (spinner), allow dismissal since they complete quickly.
  // This fixes an issue where setIsModalOpen(false) during loading would not
  // actually close the modal when canDismiss was false.
  const shouldBlockDismiss = isLoading && loadingIndicator === 'ai-pig';

  // Safety net: remove Ionic's backdrop-no-scroll class if it gets stuck after
  // all modals are dismissed (iOS PWA bug where rapid open/close or interrupted
  // swipe-to-close gestures can leave overflow:hidden on document.body).
  const handleDidDismiss = useCallback(() => {
    requestAnimationFrame(() => {
      const hasVisibleOverlay = document.querySelector(
        'ion-modal.show-modal, ion-alert.show-alert, ion-action-sheet.show-action-sheet',
      );
      if (!hasVisibleOverlay) {
        document.body.classList.remove('backdrop-no-scroll');
      }
    });
    onClose();
  }, [onClose]);

  // Also clean up on unmount in case the component is removed while the class is stuck
  useEffect(() => {
    return () => {
      requestAnimationFrame(() => {
        const hasVisibleOverlay = document.querySelector(
          'ion-modal.show-modal, ion-alert.show-alert, ion-action-sheet.show-action-sheet',
        );
        if (!hasVisibleOverlay) {
          document.body.classList.remove('backdrop-no-scroll');
        }
      });
    };
  }, []);

  return (
    <IonModal
      isOpen={isOpen}
      onDidDismiss={handleDidDismiss}
      canDismiss={shouldBlockDismiss ? false : modalCanDismiss}
      breakpoints={breakpoints}
      initialBreakpoint={initialBreakpoint}
      className={`standard-modal-layout ${useReadableFonts ? 'readable-fonts' : ''} ${className || ''}`}
    >
      <EBToolbar
        title={typeof title === 'string' ? title : undefined}
        titleAlign="left"
        leftContent={
          typeof title !== 'string' ? (
            <span className="eb-toolbar-title">{title}</span>
          ) : undefined
        }
        rightItems={rightItems}
        disableOverflow
      />
      <IonContent>
        {children}
        {isLoading && (
          <div className="standard-modal-layout__loading-overlay">
            {loadingIndicator === 'ai-pig' ? (
              <div className="standard-modal-layout__ai-loading">
                <div className="standard-modal-layout__ai-pig-container">
                  <IonIcon
                    src="/eb-pig-animated.svg?v=1"
                    style={{
                      width: '120px',
                      height: '105px',
                      margin: '22px',
                      color: primaryColor,
                    }}
                  />
                  <div
                    className="standard-modal-layout__ai-spinner"
                    style={{
                      border: `5px solid ${primaryColor}30`,
                      borderTopColor: primaryColor,
                    }}
                  />
                </div>
                {loadingMessage && (
                  <p className="standard-modal-layout__ai-message">
                    {loadingMessage}
                  </p>
                )}
                {loadingSubtext && (
                  <p className="standard-modal-layout__ai-subtext">
                    {loadingSubtext}
                  </p>
                )}
              </div>
            ) : (
              <IonSpinner name="crescent" />
            )}
          </div>
        )}
      </IonContent>
      {footer}
    </IonModal>
  );
}

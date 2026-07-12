import { useCallback, useRef, useState } from 'react';
import type { FlowEvent } from '@my-eb-app/shared/types/budget-tracker';
import { useTransactionResolver } from '@/features/budget-tracker/planner/hooks/useTransactionResolver';
import type { ReconciliationMode } from './useReconciliation';

interface UseReconciliationLauncherOptions {
  /**
   * Non-header, non-resolved planner flow events. Used by auto-resolve to apply
   * the AI's suggested matches via `resolveFlowEvents`. Pages should pass an
   * already-filtered list (no headers, no resolved events). The hook tracks the
   * latest reference via a ref so confirmation always uses up-to-date events
   * without re-creating the callback on every render.
   */
  plannerFlowEvents: FlowEvent[];

  /** Default mode to pre-select on first open if `open()` is called without a mode. Defaults to 'auto-resolve'. */
  initialDefaultMode?: ReconciliationMode;
}

export interface UseReconciliationLauncherReturn {
  /** Whether the dialog should be rendered. True when user opened it OR AI is still loading. */
  isOpen: boolean;
  /** Mode to pre-select when the dialog opens. */
  defaultMode: ReconciliationMode;
  /** True while AI matching/analysis is running. */
  aiLoading: boolean;
  /** Latest AI loading stage label (default: 'analyzing'). */
  aiLoadingStage: string;
  /** Latest AI loading message. */
  aiLoadingMessage: string;
  /** Open the dialog. If `mode` is provided it replaces the default. */
  open: (mode?: ReconciliationMode) => void;
  /** User-triggered close. Dialog stays mounted while `aiLoading` is true. */
  close: () => void;
  /** Pass-through for `ReconciliationDialog`'s `onLoadingChange` prop. */
  onLoadingChange: (
    isLoading: boolean,
    stage?: string,
    message?: string,
  ) => void;
  /** Pass-through for `ReconciliationDialog`'s `onConfirm` prop. Calls `resolveFlowEvents` with the latest planner events. */
  onConfirm: (resolutions: any[]) => Promise<{
    successCount: number;
    errorCount: number;
    errors: string[];
    transactionsAdded: number;
  }>;
}

/**
 * Centralizes ReconciliationDialog launch state and callbacks so any page can
 * mount the dialog with identical behavior. Owns: open/close, default-mode
 * selection, AI loading state propagation, and confirmation-via-`resolveFlowEvents`.
 *
 * Used by PlannerPage and ChartsPage.
 */
export function useReconciliationLauncher(
  options: UseReconciliationLauncherOptions,
): UseReconciliationLauncherReturn {
  const initialDefaultMode = options.initialDefaultMode ?? 'auto-resolve';

  const [isOpenedByUser, setIsOpenedByUser] = useState(false);
  const [defaultMode, setDefaultMode] =
    useState<ReconciliationMode>(initialDefaultMode);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiLoadingStage, setAiLoadingStage] = useState('analyzing');
  const [aiLoadingMessage, setAiLoadingMessage] = useState('');

  const { resolveFlowEvents } = useTransactionResolver();

  // Track latest events via ref so onConfirm doesn't change identity on every events update.
  const plannerFlowEventsRef = useRef(options.plannerFlowEvents);
  plannerFlowEventsRef.current = options.plannerFlowEvents;

  const open = useCallback((mode?: ReconciliationMode) => {
    if (mode) setDefaultMode(mode);
    setIsOpenedByUser(true);
  }, []);

  const close = useCallback(() => {
    setIsOpenedByUser(false);
  }, []);

  const onLoadingChange = useCallback(
    (isLoading: boolean, stage?: string, message?: string) => {
      setAiLoading(isLoading);
      if (stage) setAiLoadingStage(stage);
      if (message) setAiLoadingMessage(message);
    },
    [],
  );

  const onConfirm = useCallback(
    async (resolutions: any[]) => {
      return await resolveFlowEvents(resolutions, plannerFlowEventsRef.current);
    },
    [resolveFlowEvents],
  );

  return {
    isOpen: isOpenedByUser || aiLoading,
    defaultMode,
    aiLoading,
    aiLoadingStage,
    aiLoadingMessage,
    open,
    close,
    onLoadingChange,
    onConfirm,
  };
}

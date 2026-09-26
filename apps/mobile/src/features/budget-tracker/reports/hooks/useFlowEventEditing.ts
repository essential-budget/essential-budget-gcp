import { useCallback, useState } from 'react';
import type { Flow, FlowEvent } from '@my-eb-app/shared/types/budget-tracker';
import { IBudgetTrackerService } from '@/features/budget-tracker/services/IBudgetTrackerService';
import type {
  FlowEventEditIntent,
  FlowEventEditOptions,
} from '@/features/budget-tracker/planner/components/FlowEventEditModal';

/**
 * The single editing controller every chart (and ChartsPage) uses to open the
 * "Edit Flow Event" and "Edit Flow" dialogs.
 *
 * Before this hook, the modal pair + the "Go to parent flow" bridge + the
 * selectFlowEvent call + the fullFlows hydration were hand-copied into four
 * chart components and the host page. Two of those copies dropped the bridge,
 * so "Go to parent flow" was a silent no-op on Account Balances and Unresolved
 * Transactions. Centralizing the wiring here (rendered through
 * FlowEventEditModals) makes that bug structurally impossible: the bridge is
 * internal to the unit, so no caller can forget it.
 */
export interface FlowEventEditingController {
  /** The event currently open in FlowEventEditModal, or null. */
  editingFlowEvent: FlowEvent | null;
  /**
   * Why the open event editor was opened (`addTransaction` opens it with the
   * transaction form expanded and prefilled), or undefined for a plain edit.
   * Set by every editFlowEvent call and cleared by closeFlowEvent.
   */
  editingFlowEventIntent: FlowEventEditIntent | undefined;
  /** The flow currently open in FlowEditModal, or null. */
  editingFlow: Flow | null;
  /**
   * Open the raw event in FlowEventEditModal. Selects the event in the service
   * first (resolve/pay act on the selected event), then opens it UNCHANGED - no
   * item hydration and no schId guard. The event modal treats `event.item` as
   * the pristine original when diffing save overrides, so it must not be swapped
   * for a fullFlows reference. This is byte-for-byte what every chart did before.
   * `opts.intent` is optional, so every existing one-argument caller still
   * opens a plain editor.
   */
  editFlowEvent: (event: FlowEvent, opts?: FlowEventEditOptions) => void;
  /**
   * Open the parent flow in FlowEditModal. Hydrates from `fullFlows` by id
   * (falling back to the raw item) so the editor opens schedule-bearing - this is
   * the "Go to parent flow" fix. No-ops on a falsy flow so the bridge can never
   * open an empty add-mode editor.
   */
  editFlow: (flow: Flow) => void;
  closeFlowEvent: () => void;
  closeFlow: () => void;
}

/**
 * Owns the flow-event / flow edit dialog state for a chart or ChartsPage.
 * Pair it with <FlowEventEditModals controller={...} /> - rendering that
 * component is the only supported way to open these dialogs from a chart.
 */
export function useFlowEventEditing(opts: {
  budgetTrackerService: IBudgetTrackerService;
  fullFlows: Flow[];
}): FlowEventEditingController {
  const { budgetTrackerService, fullFlows } = opts;
  const [editingFlowEvent, setEditingFlowEvent] = useState<FlowEvent | null>(
    null,
  );
  const [editingFlowEventIntent, setEditingFlowEventIntent] = useState<
    FlowEventEditIntent | undefined
  >(undefined);
  const [editingFlow, setEditingFlow] = useState<Flow | null>(null);

  const editFlowEvent = useCallback(
    (event: FlowEvent, editOpts?: FlowEventEditOptions) => {
      // Select first: resolve/pay operate on the service's selected event.
      budgetTrackerService.selectFlowEvent(event);
      setEditingFlowEventIntent(editOpts?.intent);
      setEditingFlowEvent(event);
    },
    [budgetTrackerService],
  );

  const editFlow = useCallback(
    (flow: Flow) => {
      if (!flow) {
        return;
      }
      // Hydrate from the full items list (which carries schedules) so the parent
      // editor opens populated; fall back to the raw flow if it is not found.
      const hydrated = fullFlows.find((i) => i.id === flow.id) ?? flow;
      setEditingFlow(hydrated);
    },
    [fullFlows],
  );

  const closeFlowEvent = useCallback(() => {
    setEditingFlowEvent(null);
    setEditingFlowEventIntent(undefined);
  }, []);
  const closeFlow = useCallback(() => setEditingFlow(null), []);

  return {
    editingFlowEvent,
    editingFlowEventIntent,
    editingFlow,
    editFlowEvent,
    editFlow,
    closeFlowEvent,
    closeFlow,
  };
}

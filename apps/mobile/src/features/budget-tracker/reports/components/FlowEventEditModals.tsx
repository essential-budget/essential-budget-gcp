import React from 'react';
import type { Account, Category } from '@my-eb-app/shared/types/budget-tracker';
import FlowEditModal from '@/features/budget-tracker/items-mgmt/components/FlowEditModal';
import FlowEventEditModal from '@/features/budget-tracker/planner/components/FlowEventEditModal';
import type { FlowEventEditingController } from '../hooks/useFlowEventEditing';

interface FlowEventEditModalsProps {
  controller: FlowEventEditingController;
  accounts: Account[];
  categories: Category[];
  /**
   * Called after a successful save on EITHER inner modal. Used by the sunburst
   * to bump its refreshKey so the chart redraws. Forwarded to BOTH modals - if
   * it reached only one, a save on the other path would not redraw the chart.
   */
  onSaved?: () => void;
}

/**
 * The single rendering of the "Edit Flow Event" + "Edit Flow" dialog pair.
 *
 * The "Go to parent flow" bridge lives HERE, internal to the component, so a
 * chart cannot render the dialogs without it: opening the event modal's "Go to
 * parent flow" link always closes the event modal and opens the (hydrated)
 * parent flow editor. This is the structural guarantee against the duplicated,
 * sometimes-missing wiring that caused the original bug.
 *
 * Pair with useFlowEventEditing(); never render FlowEventEditModal or an edit
 * FlowEditModal directly in a chart.
 */
const FlowEventEditModals: React.FC<FlowEventEditModalsProps> = ({
  controller,
  accounts,
  categories,
  onSaved,
}) => {
  return (
    <>
      <FlowEditModal
        isOpen={controller.editingFlow !== null}
        onClose={controller.closeFlow}
        flow={controller.editingFlow || undefined}
        accounts={accounts}
        categories={categories}
        onSaved={onSaved}
      />
      <FlowEventEditModal
        isOpen={controller.editingFlowEvent !== null}
        onClose={controller.closeFlowEvent}
        flowEvent={controller.editingFlowEvent || undefined}
        initialAction={controller.editingFlowEventIntent}
        accounts={accounts}
        categories={categories}
        onEditFlow={(flow) => {
          controller.closeFlowEvent();
          controller.editFlow(flow);
        }}
        onSaved={onSaved}
      />
    </>
  );
};

export default FlowEventEditModals;

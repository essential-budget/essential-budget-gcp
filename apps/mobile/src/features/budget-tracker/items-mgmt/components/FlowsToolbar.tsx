import React, { useState, useMemo } from 'react';
import { useIonAlert } from '@ionic/react';
import { addOutline, settingsOutline } from 'ionicons/icons';
import { EBToolbar, type EBToolbarItem } from '@/core/components/EBToolbar';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { useAppToast } from '@/core/hooks/useAppToast';
import { useApiRequest } from '@/core/hooks/useApiRequest';
import {
  Flow,
  Account,
  Category,
} from '@my-eb-app/shared/types/budget-tracker';
import { RESOURCE_LIMITS } from '@my-eb-app/shared';
import FlowEditModal from '@/features/budget-tracker/items-mgmt/components/FlowEditModal';
import FlowDeleteConfirmDialog from '@/features/budget-tracker/items-mgmt/components/FlowDeleteConfirmDialog';
import { useBudgetPermission } from '@/features/budget-tracker/hooks';

interface FlowsToolbarProps {
  selectedFlow?: Flow;
  accounts?: Account[];
  categories?: Category[];
  flows?: Flow[];
  onOpenGridSettings?: () => void;
  /** Number of rows displayed in the grid (for disabling settings when empty) */
  rowCount?: number;
}

const FlowsToolbar: React.FC<FlowsToolbarProps> = ({
  selectedFlow = undefined,
  accounts = [],
  categories = [],
  flows = [],
  onOpenGridSettings,
  rowCount = 0,
}) => {
  const { budgetTrackerService } = useApp();
  const { canEditContent } = useBudgetPermission();
  const { presentWarning } = useAppToast();
  const { requestOrThrow } = useApiRequest();
  const [presentAlert] = useIonAlert();
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [showDeleteConfirmDialog, setShowDeleteConfirmDialog] = useState(false);
  // Snapshot of the flow a modal is acting on. The live selectedFlow prop can
  // become undefined while a modal is open (AG Grid drops its selection when
  // rowData re-emits, e.g. on an SSE update), which crashed the edit modal's
  // save (flow!.id on undefined) and unmounted the delete dialog mid-confirm.
  const [actionFlow, setActionFlow] = useState<Flow | undefined>(undefined);

  const handleAdd = () => {
    if (flows.length >= RESOURCE_LIMITS.ITEMS_PER_BUDGET) {
      presentWarning(
        `Flow limit reached (${flows.length}/${RESOURCE_LIMITS.ITEMS_PER_BUDGET} per budget).`,
      );
      return;
    }
    budgetTrackerService.selectFlow(null);
    setActionFlow(undefined);
    setIsModalOpen(true);
  };

  const handleEdit = async () => {
    if (!selectedFlow) {
      await presentAlert({
        message: 'Please select a flow to edit',
        buttons: ['OK'],
      });
      return;
    }
    setActionFlow(selectedFlow);
    setIsModalOpen(true);
  };

  const handleDelete = async () => {
    if (!selectedFlow) {
      await presentAlert({
        message: 'Please select a flow to delete',
        buttons: ['OK'],
      });
      return;
    }

    setActionFlow(selectedFlow);
    setShowDeleteConfirmDialog(true);
  };

  const handleDeleteConfirmDialogClose = () => {
    setShowDeleteConfirmDialog(false);
  };

  const handleDeleteConfirm = async () => {
    if (!actionFlow) return;

    const flowName = actionFlow.nm;
    // requestOrThrow so FlowDeleteConfirmDialog's catch resets its "Deleting…"
    // spinner on failure (otherwise request() resolves normally on errors and
    // the button stays loading forever — issue #2b).
    await requestOrThrow(
      (opts) => budgetTrackerService.deleteFlow(actionFlow.id, opts),
      {
        context: 'delete flow',
        optimistic: true,
        awaitSSEConfirmation: true,
        successMessage: `Flow "${flowName}" deleted`,
        onSuccess: () => setShowDeleteConfirmDialog(false),
      },
    );
  };

  const leftItems = useMemo(
    (): EBToolbarItem[] => [
      {
        id: 'grid-settings',
        icon: settingsOutline,
        label: 'Grid Settings',
        onClick: () => onOpenGridSettings?.(),
        disabled: rowCount === 0,
      },
    ],
    [onOpenGridSettings, rowCount],
  );

  const rightItems = useMemo(
    (): EBToolbarItem[] => [
      {
        id: 'add',
        icon: addOutline,
        label: 'Add Flow',
        onClick: handleAdd,
        disabled: !canEditContent,
        testId: 'add-item',
      },
      {
        id: 'edit',
        icon: '/assets/icons/pencil.svg',
        label: 'Edit Flow',
        onClick: handleEdit,
        disabled: !canEditContent || !selectedFlow,
        testId: 'edit-item',
      },
      {
        id: 'delete',
        icon: 'Trash',
        isLucideIcon: true,
        label: 'Delete Flow',
        onClick: handleDelete,
        disabled: !canEditContent || !selectedFlow,
        testId: 'delete-item',
      },
    ],
    [canEditContent, selectedFlow, flows],
  );

  return (
    <>
      <EBToolbar
        leftItems={leftItems}
        rightItems={rightItems}
        testId="items-toolbar"
      />

      <FlowEditModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        flow={actionFlow}
        accounts={accounts}
        categories={categories}
        flows={flows}
      />

      {/* Flow Delete Confirmation Dialog */}
      {showDeleteConfirmDialog && actionFlow && (
        <FlowDeleteConfirmDialog
          isOpen={showDeleteConfirmDialog}
          onClose={handleDeleteConfirmDialogClose}
          onConfirm={handleDeleteConfirm}
          flow={actionFlow}
        />
      )}
    </>
  );
};

export default FlowsToolbar;

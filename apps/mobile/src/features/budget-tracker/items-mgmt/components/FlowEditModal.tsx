import React, {
  useState,
  useRef,
  useEffect,
  useMemo,
  useCallback,
} from 'react';
import {
  IonButton,
  IonContent,
  IonList,
  IonItem,
  IonLabel,
  IonInput,
  IonTextarea,
  IonAccordionGroup,
  IonAccordion,
  IonButtons,
  useIonAlert,
} from '@ionic/react';
import { EBToggle } from '@/core/components/EBToggle';
import { useApiRequest } from '@/core/hooks/useApiRequest';
import { isVersionConflictError } from '@eb-app/sse-client';
import { VersionConflictModal } from '@/core/components/VersionConflictModal';
import { conflictVersion } from '@/features/budget-tracker/utils/conflictVersion';
import {
  addOutline,
  alertCircleOutline,
  chevronDownOutline,
  chevronExpandOutline,
} from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import { IconButton } from '@/core/components/IconButton';
import { BudgetIcon } from '@/core/components/BudgetIcon';
import FieldLabel from '@/core/components/FieldLabel';
import { useApp } from '@/core/features/app/contexts/AppContext';
import {
  Flow,
  Account,
  Category,
} from '@my-eb-app/shared/types/budget-tracker';
import { getCategoryColor, getAccountColor } from '@my-eb-app/shared';
import { formatScheduleSummary } from '@/features/budget-tracker/utils/ScheduleUtils';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import ScheduleForm from '@/features/budget-tracker/items-mgmt/components/ScheduleForm';
import FlowDeleteConfirmDialog from '@/features/budget-tracker/items-mgmt/components/FlowDeleteConfirmDialog';
import ScheduleDeleteConfirmDialog from '@/features/budget-tracker/items-mgmt/components/ScheduleDeleteConfirmDialog';
import FormError from '@/core/components/FormError';
import {
  SelectionModal,
  type SelectionOption,
} from '@/core/components/SelectionModal';
import { productMappingApiService } from '@/features/shopping/services/ProductMappingApiService';
import CategoryEditModal from '@/features/budget-tracker/categories-mgmt/components/CategoryEditModal';
import AccountEditModal from '@/features/budget-tracker/accounts-mgmt/components/AccountEditModal';
import './FlowEditModal.scss';
import { useBudgetPermission } from '@/features/budget-tracker/hooks/useBudgetPermission';
import { useFlowForm } from '../hooks/useFlowForm';
import { useTheme } from '@/core/contexts/ThemeContext';
import { useDateFormatPreference } from '@/core/contexts/DateFormatContext';

interface FlowEditModalProps {
  isOpen: boolean;
  onClose: () => void;
  flow?: Flow;
  accounts: Account[];
  categories: Category[];
  flows?: Flow[];
  /** Called after a flow is successfully saved */
  onSaved?: () => void;
}

const FlowEditModal: React.FC<FlowEditModalProps> = ({
  isOpen,
  onClose,
  flow,
  accounts,
  categories,
  flows = [],
  onSaved,
}) => {
  const { budgetTrackerService, currency } = useApp();
  const { isReadOnly } = useBudgetPermission();
  const { palette, backgroundColor } = useTheme();
  const { requestOrThrow } = useApiRequest();
  const dateFormat = useDateFormatPreference();
  const [presentAlert] = useIonAlert();
  const [isSaving, setIsSaving] = useState(false);
  const [loadedFlows, setLoadedFlows] = useState<Flow[]>([]);

  // Selection modal states
  const [showCategorySelect, setShowCategorySelect] = useState(false);
  const [showAccountSelect, setShowAccountSelect] = useState(false);
  const [showFromAccountSelect, setShowFromAccountSelect] = useState(false);
  const [showToAccountSelect, setShowToAccountSelect] = useState(false);

  // Create modal states
  const [showCreateCategory, setShowCreateCategory] = useState(false);
  const [showCreateAccount, setShowCreateAccount] = useState(false);

  // Subscribe to categories/accounts from service for live updates after creation
  const [liveCategories, setLiveCategories] = useState<Category[]>(categories);
  const [liveAccounts, setLiveAccounts] = useState<Account[]>(accounts);

  useEffect(() => {
    const catSub = budgetTrackerService.categories$.subscribe((cats) => {
      setLiveCategories(cats || []);
    });
    const accSub = budgetTrackerService.accounts$.subscribe((accs) => {
      setLiveAccounts(accs || []);
    });
    return () => {
      catSub.unsubscribe();
      accSub.unsubscribe();
    };
  }, [budgetTrackerService]);

  // Subscribe to flows directly from service
  useEffect(() => {
    const subscription = budgetTrackerService.flows$.subscribe((flowList) => {
      setLoadedFlows(flowList || []);
    });
    return () => subscription.unsubscribe();
  }, [budgetTrackerService]);

  // Use loadedFlows if flows prop is empty
  const flowsToCheck = flows.length > 0 ? flows : loadedFlows;

  // Use the form hook for state management
  const {
    formData,
    touched,
    hasAttemptedSave,
    isClosingRef,
    isEditing,
    isDuplicateName,
    isFormValid,
    isTransferType,
    setFormData,
    markTouched,
    markAllTouched,
    setHasAttemptedSave,
    markAsClosing,
    resetTouched,
    handleScheduleChange,
    handleScheduleValidationChange,
    handleAddSchedule,
    handleDeleteSchedule,
    scheduleHasErrors,
    isDirty,
    scheduleKeys,
  } = useFlowForm({
    flow,
    flows: flowsToCheck,
    categories,
    isOpen,
  });

  // Refs for DOM elements
  const contentRef = useRef<HTMLIonContentElement>(null);
  const accordionGroup = useRef<HTMLIonAccordionGroupElement>(null);
  const firstInputRef = useRef<HTMLIonInputElement>(null);

  // Dialog states
  const [showDeleteConfirmDialog, setShowDeleteConfirmDialog] = useState(false);
  // M10: how many shopping products map to this Flow (null = not yet loaded),
  // and the reassign-target picker shown before deleting to keep those mappings.
  const [mappedProductCount, setMappedProductCount] = useState<number | null>(
    null,
  );
  const [showReassignPicker, setShowReassignPicker] = useState(false);
  // Index of the schedule row awaiting delete confirmation, or null.
  const [scheduleDeleteIndex, setScheduleDeleteIndex] = useState<number | null>(
    null,
  );
  // Set when a save loses a race with a collaborator's save.
  const [versionConflict, setVersionConflict] = useState<{
    version: number;
    data: Flow;
  } | null>(null);

  // Helper to check if category is top-level (handles both undefined and empty string)
  const isTopLevel = (c: Category) => !c.par || c.par === '';

  // Memoized selection options (nested by parent, sorted alphabetically)
  const categoryOptions: SelectionOption[] = useMemo(() => {
    const categoriesForColor = liveCategories.map((c) => ({
      typ: c.typ,
      sort: c.sort,
      par: c.par,
      id: c.id,
    }));
    const context = { palette, backgroundColor };

    // Get top-level categories sorted alphabetically
    const topLevel = liveCategories
      .filter(isTopLevel)
      .sort((a, b) => a.nm.localeCompare(b.nm));

    const result: SelectionOption[] = [];

    for (const parent of topLevel) {
      const categoryForColor = categoriesForColor.find(
        (cf) => cf.id === parent.id,
      )!;
      result.push({
        id: parent.id,
        label: parent.nm,
        icon: parent.icn || 'FolderKanban',
        color: getCategoryColor(categoryForColor, categoriesForColor, context),
      });

      // Add subcategories nested under parent, sorted alphabetically
      const children = liveCategories
        .filter((c) => c.par === parent.id)
        .sort((a, b) => a.nm.localeCompare(b.nm));

      for (const child of children) {
        const childForColor = categoriesForColor.find(
          (cf) => cf.id === child.id,
        )!;
        result.push({
          id: child.id,
          label: child.nm,
          sublabel: parent.nm,
          icon: child.icn || 'FolderKanban',
          color: getCategoryColor(childForColor, categoriesForColor, context),
          indent: true,
        });
      }
    }

    return result;
  }, [liveCategories, palette, backgroundColor]);

  const accountOptions: SelectionOption[] = useMemo(() => {
    const sortedAccounts = [...liveAccounts].sort((a, b) => a.sort - b.sort);
    const context = { palette, backgroundColor };

    return [...liveAccounts]
      .sort((a, b) => a.nm.localeCompare(b.nm))
      .map((a) => {
        const accountIndex = sortedAccounts.findIndex((acc) => acc.id === a.id);
        return {
          id: a.id,
          label: a.nm,
          icon: a.icn || 'Wallet',
          color: getAccountColor(accountIndex >= 0 ? accountIndex : 0, context),
        };
      });
  }, [liveAccounts, palette, backgroundColor]);

  const fromAccountOptions: SelectionOption[] = useMemo(
    () => accountOptions.filter((a) => !formData.xfr || a.id !== formData.xfr),
    [accountOptions, formData.xfr],
  );

  const toAccountOptions: SelectionOption[] = useMemo(
    () => accountOptions.filter((a) => !formData.act || a.id !== formData.act),
    [accountOptions, formData.act],
  );

  // Helper to get the color for the currently selected category
  const selectedCategoryColor = useMemo(() => {
    if (!formData.cat) return palette.pal[0];
    const option = categoryOptions.find((o) => o.id === formData.cat);
    return option?.color || palette.pal[0];
  }, [formData.cat, categoryOptions, palette.pal]);

  // Helper to get the color for the currently selected account
  const selectedAccountColor = useMemo(() => {
    if (!formData.act) return palette.pal[0];
    const option = accountOptions.find((o) => o.id === formData.act);
    return option?.color || palette.pal[0];
  }, [formData.act, accountOptions, palette.pal]);

  // Helper to get the color for the transfer destination account
  const selectedTransferAccountColor = useMemo(() => {
    if (!formData.xfr) return palette.pal[0];
    const option = accountOptions.find((o) => o.id === formData.xfr);
    return option?.color || palette.pal[0];
  }, [formData.xfr, accountOptions, palette.pal]);

  // Focus name input when modal opens
  useEffect(() => {
    if (isOpen && !isReadOnly) {
      const timer = setTimeout(() => {
        firstInputRef.current?.setFocus();
      }, 300);
      return () => clearTimeout(timer);
    }
  }, [isOpen, isReadOnly]);

  // Expand first schedule accordion for new flows
  useEffect(() => {
    if (isOpen && !flow && scheduleKeys.length > 0) {
      setTimeout(() => {
        if (accordionGroup.current) {
          accordionGroup.current.value = `schedule-${scheduleKeys[0].key}`;
        }
      }, 100);
    }
  }, [isOpen, flow, scheduleKeys]);

  // Reset isSaving when modal opens
  useEffect(() => {
    if (isOpen) {
      setIsSaving(false);
    }
  }, [isOpen]);

  const scrollToAccordion = (id: string) => {
    setTimeout(() => {
      const element = document.getElementById(id);
      if (element) {
        element.scrollIntoView({ behavior: 'smooth' });
      }
    }, 100);
  };

  const onAddSchedule = () => {
    const newAccordionId = handleAddSchedule();
    setTimeout(() => {
      if (accordionGroup.current) {
        accordionGroup.current.value = newAccordionId;
      }
      scrollToAccordion(newAccordionId);
    }, 50);
  };

  const validateForm = async (): Promise<boolean> => {
    setHasAttemptedSave(true);
    markAllTouched();
    await new Promise((resolve) => setTimeout(resolve, 150));
    return isFormValid;
  };

  const handleFormSave = async () => {
    if (!(await validateForm())) {
      return;
    }
    await performSave();
  };

  /** "Retry My Changes" on a conflict: save again against the server's version. */
  const handleConflictRetry = async (serverVersion: number) => {
    setVersionConflict(null);
    setIsSaving(true);
    try {
      await performSave(serverVersion);
    } finally {
      setIsSaving(false);
    }
  };

  /** "Use Server Version": drop this edit and close. The service's flow stream
   * already carries the collaborator's version. */
  const handleConflictUseServer = () => {
    setVersionConflict(null);
    markAsClosing();
    onClose();
  };

  /**
   * @param versionOverride the server's current version, passed when the user
   *   picks "Retry My Changes" on a conflict so the retry is not stale too.
   */
  const performSave = async (versionOverride?: number) => {
    const account = liveAccounts.find((a) => a.id === formData.act);
    const category = liveCategories.find((c) => c.id === formData.cat);

    if (!account || !category) {
      throw new Error('Invalid account or category selected');
    }

    const baseFlow: Flow = {
      id: isEditing ? flow!.id : '',
      bgt: isEditing ? flow!.bgt : '',
      // Sending the version is what turns a concurrent edit into a rejection
      // instead of a silent overwrite: flow.repository.update only checks when
      // `ver` is present. New flows have nothing to conflict with, and legacy
      // rows can carry ver 0, which UpdateFlowSchema rejects as non-positive
      // (see the note in BudgetTrackerService.updateFlow) - those keep the old
      // last-write-wins behaviour rather than failing to save at all.
      ...(isEditing && conflictVersion(versionOverride ?? flow?.ver)),
      nm: formData.nm.trim(),
      des: formData.des.trim(),
      act: formData.act,
      cat: formData.cat,
      xfr: formData.xfr,
      auto: formData.auto,
      sort:
        isEditing && flow!.id
          ? flow!.sort
          : flowsToCheck.length > 0
            ? Math.max(...flowsToCheck.map((i) => i.sort)) + 1
            : 100,
      bnk: formData.bnk?.trim() || undefined,
      prg: formData.prg || false,
      rng: formData.rng || false,
      sch: formData.sch as Flow['sch'],
      account,
      category,
      upd: new Date().toISOString(),
    };

    resetTouched();
    markAsClosing();

    // Find removed schedules that had IDs (i.e., existed in DB)
    // We need to clean up their customizations
    const originalSchedules = flow?.sch || [];
    const currentScheduleIds = new Set(
      baseFlow.sch.map((s) => s.id).filter(Boolean),
    );
    const removedScheduleIds = originalSchedules
      .filter((s) => s.id && !currentScheduleIds.has(s.id))
      .map((s) => s.id!);

    // Save flow with SSE confirmation tracking
    try {
      await requestOrThrow(
        (opts) => budgetTrackerService.saveFlow(baseFlow, true, opts),
        {
          context: 'save flow',
          awaitSSEConfirmation: true,
          showErrorToast: false,
        },
      );
    } catch (error) {
      // A collaborator saved first. Keep the form open with the user's edits
      // and let them choose, rather than letting StandardModalLayout turn this
      // into a plain error toast.
      if (isVersionConflictError(error)) {
        isClosingRef.current = false;
        setVersionConflict({
          version: error.currentVersion,
          data: error.currentData as Flow,
        });
        return;
      }
      throw error;
    }

    // Clean up customizations for deleted schedules (fire-and-forget;
    // allSettled never rejects, so per-schedule failures are absorbed).
    if (removedScheduleIds.length > 0) {
      void Promise.allSettled(
        removedScheduleIds.map((id) =>
          budgetTrackerService.deleteChangesForSchedule(id),
        ),
      );
    }

    onSaved?.();
    onClose();
  };

  // StandardModalLayout handles timeout, spinner, and error toasts for async onSave.
  // We track isSaving locally to disable form inputs during save.
  const handleSave = async () => {
    setIsSaving(true);
    try {
      await handleFormSave();
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeleteFlow = () => {
    setShowDeleteConfirmDialog(true);
    // Count the shopping products mapped to this Flow so we can offer to
    // reassign them before the delete cascade-unmaps them (M10). A failed/empty
    // read leaves the count null, which simply hides the offer (delete still
    // unmaps, the existing safe behavior).
    if (flow?.id && flow.bgt) {
      void productMappingApiService
        .getMappings(flow.bgt)
        .then((mappings) =>
          setMappedProductCount(
            mappings.filter((m) => m.flowId === flow.id).length,
          ),
        )
        .catch(() => setMappedProductCount(null));
    }
  };

  const handleDeleteConfirmDialogClose = () => {
    setShowDeleteConfirmDialog(false);
    setMappedProductCount(null);
  };

  // Reassign every product mapped to this Flow over to another Flow, then leave
  // the delete dialog open with a cleared count so the user can finish deleting
  // (M10). The mappings now point at the target, so the cascade unmaps nothing.
  const handleReassignTo = async (targetFlowId: string) => {
    setShowReassignPicker(false);
    await requestOrThrow(
      (opts) =>
        productMappingApiService.reassignMappings(
          flow!.bgt,
          flow!.id,
          targetFlowId,
          opts,
        ),
      {
        context: 'reassign product mappings',
        successMessage: 'Products moved to the other flow',
      },
    );
    setMappedProductCount(0);
  };

  // Other budget Flows the user can reassign this Flow's products to.
  const reassignTargetOptions: SelectionOption[] = flowsToCheck
    .filter((it) => it.id !== flow?.id)
    .map((it) => ({
      id: it.id,
      label: it.nm,
      sublabel: liveCategories.find((c) => c.id === it.cat)?.nm,
    }));

  const handleDeleteConfirm = async () => {
    setIsSaving(true);
    const flowName = flow!.nm;
    // requestOrThrow propagates failures so FlowDeleteConfirmDialog's own
    // try/catch can reset its inline "Deleting…" spinner. With request() the
    // error toast fires but the promise resolves normally, so the dialog's
    // catch never runs and the button stays in the loading state forever
    // (issue #2b in the 2026-05-01 production incident).
    await requestOrThrow(
      (opts) => budgetTrackerService.deleteFlow(flow!.id, opts),
      {
        context: 'delete flow',
        optimistic: true,
        awaitSSEConfirmation: true,
        successMessage: `Flow "${flowName}" deleted`,
        onSuccess: () => {
          setShowDeleteConfirmDialog(false);
          markAsClosing();
          onClose();
        },
        onSettled: () => setIsSaving(false),
      },
    );
  };

  /** The saved schedule behind a form row, or undefined for an unsaved one. */
  const originalScheduleAt = (index: number) => {
    const originalIndex = scheduleKeys[index]?.originalIndex;
    return originalIndex !== null && originalIndex !== undefined
      ? flow?.sch?.[originalIndex]
      : undefined;
  };

  /** What deleting the schedule at `index` costs the user. */
  const scheduleDeleteImpact = (index: number) => {
    const original = originalScheduleAt(index);
    if (!original?.id) return null;

    const changes = budgetTrackerService.getChangesForSchedule(original.id);
    const transactions = changes.flatMap((c) => c.txs ?? []);
    return {
      scheduleId: original.id,
      analysis: {
        requiresClearing: true,
        affectedChanges: changes,
        transactionCount: transactions.length,
        transactionTotal: transactions.reduce(
          (sum, tx) => sum + Math.abs(tx.amount),
          0,
        ),
        reason: 'Schedule deleted',
      },
      // Resolved and deleted events keep their History rows, but the delete
      // trigger nulls history.schedule_id, so canUndoHistoryItem refuses them
      // from then on. Worth saying out loud before the user confirms.
      historyEventCount:
        (original.res?.length || 0) + (original.del?.length || 0),
    };
  };

  // Schedule deletion. A schedule that has never been saved, and one with
  // nothing attached, goes straight away; anything with customizations,
  // transactions, or history warns first.
  const handleScheduleDeleteClick = (index: number) => {
    const impact = scheduleDeleteImpact(index);
    if (
      !impact ||
      (impact.analysis.affectedChanges.length === 0 &&
        impact.historyEventCount === 0)
    ) {
      handleDeleteSchedule(index);
      return;
    }
    setScheduleDeleteIndex(index);
  };

  const handleScheduleDeleteConfirm = () => {
    if (scheduleDeleteIndex === null) return;
    handleDeleteSchedule(scheduleDeleteIndex);
    setScheduleDeleteIndex(null);
  };

  const handleModalClose = () => {
    markAsClosing();
    resetTouched();
    onClose();
  };

  // Handle adding new category
  const handleAddCategory = () => {
    setShowCreateCategory(true);
  };

  const handleSaveCategory = async (category: Category) => {
    // Set sort for new categories
    if (!category.id) {
      category.sort =
        liveCategories.length > 0
          ? Math.max(...liveCategories.map((c) => c.sort ?? 100)) + 1
          : 100;
    }
    await requestOrThrow(
      (opts) => budgetTrackerService.saveCategory(category, true, opts),
      {
        context: 'save category',
        awaitSSEConfirmation: true,
        showErrorToast: false,
      },
    );
    // Close create modal but keep selection modal open so user can select the new category
    setShowCreateCategory(false);
  };

  // Handle adding new account
  const handleAddAccount = () => {
    setShowCreateAccount(true);
  };

  const handleSaveAccount = async (account: Account) => {
    await requestOrThrow(
      (opts) => budgetTrackerService.saveAccount(account, true, opts),
      {
        context: 'save account',
        awaitSSEConfirmation: true,
        showErrorToast: false,
      },
    );
    // Close create modal but keep selection modal open so user can select the new account
    setShowCreateAccount(false);
  };

  // Confirm discard changes before closing
  const confirmDiscard = useCallback(async (): Promise<boolean> => {
    if (isClosingRef.current || !isDirty) return true;

    return new Promise((resolve) => {
      presentAlert({
        header: 'Discard Changes?',
        message:
          'You have unsaved changes. Are you sure you want to discard them?',
        buttons: [
          { text: 'Cancel', role: 'cancel', handler: () => resolve(false) },
          {
            text: 'Discard',
            role: 'destructive',
            handler: () => resolve(true),
          },
        ],
      });
    });
  }, [isDirty, presentAlert, isClosingRef]);

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={handleModalClose}
      title={isEditing ? (isReadOnly ? 'View Flow' : 'Edit Flow') : 'Add Flow'}
      onSave={!isReadOnly ? handleSave : undefined}
      saveDisabled={isSaving || !isFormValid}
      canDismiss={confirmDiscard}
      isLoading={isSaving}
    >
      <IonContent ref={contentRef} className="item-edit-modal">
        <IonList className="eb-form" inset={true}>
          <IonItem lines="full">
            <div style={{ width: '100%' }}>
              <FieldLabel
                label="Flow Name"
                required={!isReadOnly}
                info="Name displayed in planner grid/calendar, history, charts, etc."
                infoTriggerId="flow-name-info"
              />
              <IonInput
                ref={firstInputRef}
                className="no-underline"
                value={formData.nm}
                onIonInput={(e) => {
                  setFormData((prev) => ({ ...prev, nm: e.detail.value! }));
                  markTouched('nm');
                }}
                placeholder="Enter flow name"
                maxlength={50}
                counterFormatter={(inputLength, maxLength) =>
                  `${inputLength} / ${maxLength}`
                }
                required={true}
                disabled={isSaving}
                readonly={isReadOnly}
                autocorrect="off"
                autocapitalize="off"
              />
              <FormError
                message={
                  !formData.nm.trim()
                    ? 'Required'
                    : isDuplicateName
                      ? `A flow named "${formData.nm.trim()}" already exists`
                      : ''
                }
                show={
                  !isClosingRef.current &&
                  isOpen &&
                  touched.nm &&
                  (!formData.nm.trim() || isDuplicateName)
                }
              />
            </div>
          </IonItem>

          <IonItem lines="full">
            <div style={{ width: '100%' }}>
              <FieldLabel
                label="Bank Transaction Merchant Name"
                required={false}
                info="The merchant name as it appears on your bank statement. Used to match bank and uploaded transactions to this flow's scheduled payments."
                infoTriggerId="bank-merchant-info"
              />
              {isReadOnly || liveAccounts.some((a) => a.plaidAccountId) ? (
                <div style={{ padding: '10px 0', fontSize: '1rem' }}>
                  {formData.bnk || '\u00A0'}
                </div>
              ) : (
                <IonInput
                  type="text"
                  value={formData.bnk || ''}
                  onIonInput={(e) =>
                    setFormData((prev) => ({
                      ...prev,
                      bnk: e.detail.value || undefined,
                    }))
                  }
                  placeholder="e.g., ONLINE SHOP, MUSIC SERVICE"
                  maxlength={50}
                  disabled={isSaving}
                />
              )}
            </div>
          </IonItem>

          <IonItem lines="full">
            <div style={{ width: '100%' }}>
              <FieldLabel label="Category" required={!isReadOnly} />
              <div
                className="selection-trigger"
                onClick={() =>
                  !isReadOnly && !isSaving && setShowCategorySelect(true)
                }
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  padding: '10px 0',
                  cursor: isReadOnly || isSaving ? 'default' : 'pointer',
                }}
              >
                {formData.cat &&
                  liveCategories.find((c) => c.id === formData.cat) && (
                    <BudgetIcon
                      icon={
                        liveCategories.find((c) => c.id === formData.cat)
                          ?.icn || 'FolderKanban'
                      }
                      color={selectedCategoryColor}
                    />
                  )}
                <span style={{ fontSize: '1rem', flex: 1 }}>
                  {liveCategories.find((c) => c.id === formData.cat)?.nm ||
                    (isReadOnly ? 'N/A' : 'Select category')}
                </span>
                {!isReadOnly && (
                  <Icon
                    ionIcon={chevronExpandOutline}
                    color="var(--ion-color-medium)"
                  />
                )}
              </div>
              {!isReadOnly && (
                <FormError
                  message="Required"
                  show={
                    !isClosingRef.current &&
                    isOpen &&
                    touched.cat &&
                    !formData.cat
                  }
                />
              )}
            </div>
          </IonItem>

          {/* Conditional Account Fields: Show 1 field for Income/Expense, 2 fields for Transfer */}
          {isTransferType ? (
            <>
              <IonItem lines="full">
                <div style={{ width: '100%' }}>
                  <FieldLabel label="From Account" required={!isReadOnly} />
                  <div
                    className="selection-trigger"
                    onClick={() =>
                      !isReadOnly && !isSaving && setShowFromAccountSelect(true)
                    }
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                      padding: '10px 0',
                      cursor: isReadOnly || isSaving ? 'default' : 'pointer',
                    }}
                  >
                    {formData.act &&
                      liveAccounts.find((a) => a.id === formData.act) && (
                        <BudgetIcon
                          icon={
                            liveAccounts.find((a) => a.id === formData.act)
                              ?.icn || 'Wallet'
                          }
                          color={selectedAccountColor}
                        />
                      )}
                    <span style={{ fontSize: '1rem', flex: 1 }}>
                      {liveAccounts.find((a) => a.id === formData.act)?.nm ||
                        (isReadOnly ? 'N/A' : 'Select source account')}
                    </span>
                    {!isReadOnly && (
                      <Icon
                        ionIcon={chevronExpandOutline}
                        color="var(--ion-color-medium)"
                      />
                    )}
                  </div>
                  {!isReadOnly && (
                    <FormError
                      message="Required"
                      show={
                        !isClosingRef.current &&
                        isOpen &&
                        touched.act &&
                        !formData.act
                      }
                    />
                  )}
                </div>
              </IonItem>

              <IonItem lines="full">
                <div style={{ width: '100%' }}>
                  <FieldLabel label="To Account" required={!isReadOnly} />
                  <div
                    className="selection-trigger"
                    onClick={() =>
                      !isReadOnly && !isSaving && setShowToAccountSelect(true)
                    }
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                      padding: '10px 0',
                      cursor: isReadOnly || isSaving ? 'default' : 'pointer',
                    }}
                  >
                    {formData.xfr &&
                      liveAccounts.find((a) => a.id === formData.xfr) && (
                        <BudgetIcon
                          icon={
                            liveAccounts.find((a) => a.id === formData.xfr)
                              ?.icn || 'Wallet'
                          }
                          color={selectedTransferAccountColor}
                        />
                      )}
                    <span style={{ fontSize: '1rem', flex: 1 }}>
                      {liveAccounts.find((a) => a.id === formData.xfr)?.nm ||
                        (isReadOnly ? 'N/A' : 'Select destination account')}
                    </span>
                    {!isReadOnly && (
                      <Icon
                        ionIcon={chevronExpandOutline}
                        color="var(--ion-color-medium)"
                      />
                    )}
                  </div>
                  {!isReadOnly && (
                    <>
                      <FormError
                        message="Required"
                        show={
                          !isClosingRef.current &&
                          isOpen &&
                          touched.xfr &&
                          !formData.xfr
                        }
                      />
                      {formData.act &&
                        formData.xfr &&
                        formData.act === formData.xfr && (
                          <FormError
                            message="Source and destination accounts must be different"
                            show={true}
                          />
                        )}
                    </>
                  )}
                </div>
              </IonItem>
            </>
          ) : (
            <IonItem lines="full">
              <div style={{ width: '100%' }}>
                <FieldLabel label="Account" required={!isReadOnly} />
                <div
                  className="selection-trigger"
                  onClick={() =>
                    !isReadOnly && !isSaving && setShowAccountSelect(true)
                  }
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    padding: '10px 0',
                    cursor: isReadOnly || isSaving ? 'default' : 'pointer',
                  }}
                >
                  {formData.act &&
                    liveAccounts.find((a) => a.id === formData.act) && (
                      <BudgetIcon
                        icon={
                          liveAccounts.find((a) => a.id === formData.act)
                            ?.icn || 'Wallet'
                        }
                        color={selectedAccountColor}
                      />
                    )}
                  <span style={{ fontSize: '1rem', flex: 1 }}>
                    {liveAccounts.find((a) => a.id === formData.act)?.nm ||
                      (isReadOnly ? 'N/A' : 'Select account')}
                  </span>
                  {!isReadOnly && (
                    <Icon
                      ionIcon={chevronExpandOutline}
                      color="var(--ion-color-medium)"
                    />
                  )}
                </div>
                {!isReadOnly && (
                  <FormError
                    message="Required"
                    show={
                      !isClosingRef.current &&
                      isOpen &&
                      touched.act &&
                      !formData.act
                    }
                  />
                )}
              </div>
            </IonItem>
          )}

          <IonItem lines="full">
            <IonLabel>
              <FieldLabel label="Auto Pay" required={false} stacked />
            </IonLabel>
            <EBToggle
              slot="end"
              checked={formData.auto}
              onIonChange={(e) =>
                setFormData((prev) => ({ ...prev, auto: e.detail.checked }))
              }
              disabled={isSaving || isReadOnly}
              aria-label="Auto Pay"
            />
          </IonItem>

          {!isTransferType && (
            <IonItem lines="full">
              <IonLabel>
                <FieldLabel
                  label="Show Spending Progress"
                  required={false}
                  info="Show a progress bar on this flow's planner rows as transactions are recorded against the planned amount."
                  infoTriggerId="show-progress-info"
                  stacked
                />
              </IonLabel>
              <EBToggle
                slot="end"
                checked={formData.prg || false}
                onIonChange={(e) =>
                  setFormData((prev) => ({ ...prev, prg: e.detail.checked }))
                }
                disabled={isSaving || isReadOnly}
                aria-label="Show Spending Progress"
              />
            </IonItem>
          )}

          {!isTransferType && (
            <IonItem lines="full">
              <IonLabel>
                <FieldLabel
                  label="Due Over a Date Range"
                  required={false}
                  info="The expense covers the stretch from each occurrence to the day before the next, like groceries across the month, instead of falling due on a single date. The event shows the date range and resolves once its recorded transactions reach the planned amount."
                  infoTriggerId="date-range-info"
                  stacked
                />
              </IonLabel>
              <EBToggle
                slot="end"
                checked={formData.rng || false}
                onIonChange={(e) =>
                  // Display only: the range each event covers is derived from
                  // the schedule's next occurrence at render time
                  // (calculateEventDateRange), so the schedule is never
                  // rewritten to fit it.
                  setFormData((prev) => ({ ...prev, rng: e.detail.checked }))
                }
                disabled={isSaving || isReadOnly}
                aria-label="Due Over a Date Range"
              />
            </IonItem>
          )}

          <IonItem lines="full">
            <div style={{ width: '100%' }}>
              <FieldLabel label="Notes (optional)" required={false} />
              {isReadOnly ? (
                <div style={{ padding: '10px 0', fontSize: '1rem' }}>
                  {formData.des || '\u00A0'}
                </div>
              ) : (
                <IonTextarea
                  value={formData.des}
                  onIonInput={(e) =>
                    setFormData((prev) => ({ ...prev, des: e.detail.value! }))
                  }
                  placeholder="Enter notes"
                  maxlength={1000}
                  disabled={isSaving}
                  autoGrow={true}
                  autocapitalize="off"
                />
              )}
            </div>
          </IonItem>
        </IonList>

        {/* Schedules Section */}
        <IonAccordionGroup ref={accordionGroup}>
          {formData.sch.map((schedule, index) => {
            const scheduleKeyInfo = scheduleKeys[index];
            // Fallback for safety, though keys should always match sch length
            const key = scheduleKeyInfo?.key || `schedule-${index}`;
            const originalIndex = scheduleKeyInfo?.originalIndex;
            const originalSchedule =
              originalIndex !== null && originalIndex !== undefined
                ? flow?.sch?.[originalIndex]
                : undefined;
            // Get count of event changes for this schedule (will be cleared if timing changes)
            const scheduleChanges = originalSchedule?.id
              ? budgetTrackerService.getChangesForSchedule(originalSchedule.id)
              : [];
            const eventChangesCount = scheduleChanges.length;
            // Active transactions live inside change.txs. A schedule
            // timing change wipes these via flow.repository.update, but
            // their insert-time balance impact stays applied to
            // accounts.balance. Surface the count so ScheduleForm can
            // warn the user about the manual balance fixup.
            const activeTransactionsCount = scheduleChanges.reduce(
              (sum, c) => sum + (c.txs?.length ?? 0),
              0,
            );

            return (
              <IonAccordion
                key={`schedule-${key}`}
                value={`schedule-${key}`}
                id={`schedule-${key}`}
              >
                <IonItem
                  slot="header"
                  className="schedule-header"
                  color="light"
                  style={{
                    borderLeft: '4px solid var(--ion-color-primary)',
                    marginBottom: '2px',
                  }}
                >
                  <Icon
                    ionIcon={chevronDownOutline}
                    slot="start"
                    className="ion-accordion-toggle-icon custom-chevron"
                  />
                  {scheduleHasErrors(index) && (
                    <Icon
                      ionIcon={alertCircleOutline}
                      color="var(--ion-color-danger)"
                      slot="start"
                      style={{ marginRight: '8px' }}
                    />
                  )}
                  <IonLabel>
                    {formatScheduleSummary(
                      schedule as any,
                      currency,
                      index,
                      dateFormat,
                    )}
                  </IonLabel>
                  {!isReadOnly && (
                    <IonButtons slot="end">
                      <IconButton
                        icon="Trash"
                        onClick={() => handleScheduleDeleteClick(index)}
                        ariaLabel="Delete schedule"
                        style={{ color: 'var(--ion-color-danger)' }}
                      />
                    </IonButtons>
                  )}
                </IonItem>

                <div slot="content" className="ion-padding">
                  <ScheduleForm
                    schedule={schedule}
                    originalSchedule={originalSchedule}
                    onChange={(updatedSchedule) =>
                      handleScheduleChange(index, updatedSchedule)
                    }
                    onValidationChange={(errors) =>
                      handleScheduleValidationChange(index, errors)
                    }
                    validateOnMount={
                      hasAttemptedSave || scheduleHasErrors(index)
                    }
                    disabled={isReadOnly}
                    isTracking={formData.rng || false}
                    eventChangesCount={eventChangesCount}
                    activeTransactionsCount={activeTransactionsCount}
                  />
                </div>
              </IonAccordion>
            );
          })}
        </IonAccordionGroup>

        {!isReadOnly && (
          <IonItem
            lines="none"
            button
            onClick={onAddSchedule}
            className="add-schedule-item"
          >
            <Icon ionIcon={addOutline} slot="start" />
            <IonLabel>Add Schedule</IonLabel>
          </IonItem>
        )}

        {/* Delete Button — only when editing a saved flow. The Compare Budget
            "Add" flow opens this dialog with a prefilled Flow that has id:''
            (CompareBudgetResults.tsx:108); rendering Delete there would fire
            DELETE /flows/ with no id and 404 (issue #2 in the 2026-05-01 incident). */}
        {isEditing && !!flow?.id && !isReadOnly && (
          <div className="modal-delete-button-container">
            <IonButton
              fill="clear"
              color="danger"
              onClick={handleDeleteFlow}
              disabled={isSaving}
            >
              <Icon slot="start" icon="Trash" color="var(--ion-color-danger)" />
              Delete Flow
            </IonButton>
          </div>
        )}
      </IonContent>

      {/* Someone else saved this flow first */}
      {versionConflict && (
        <VersionConflictModal
          isOpen={true}
          onClose={() => setVersionConflict(null)}
          serverData={versionConflict.data}
          serverVersion={versionConflict.version}
          entityType="flow"
          entityName={formData.nm}
          isRetrying={isSaving}
          onRetry={(serverVersion) => void handleConflictRetry(serverVersion)}
          onUseServerVersion={handleConflictUseServer}
        />
      )}

      {/* Schedule Delete Confirmation Dialog */}
      {scheduleDeleteIndex !== null &&
        (() => {
          const impact = scheduleDeleteImpact(scheduleDeleteIndex);
          if (!impact) return null;
          return (
            <ScheduleDeleteConfirmDialog
              isOpen={true}
              onClose={() => setScheduleDeleteIndex(null)}
              onConfirm={handleScheduleDeleteConfirm}
              analysis={impact.analysis}
              scheduleIndex={scheduleDeleteIndex}
              historyEventCount={impact.historyEventCount}
              budgetId={flow?.bgt}
              scheduleId={impact.scheduleId}
            />
          );
        })()}

      {/* Flow Delete Confirmation Dialog */}
      {showDeleteConfirmDialog && flow && (
        <FlowDeleteConfirmDialog
          isOpen={showDeleteConfirmDialog}
          onClose={handleDeleteConfirmDialogClose}
          onConfirm={handleDeleteConfirm}
          flow={flow}
          mappedProductCount={mappedProductCount}
          onReassign={
            reassignTargetOptions.length > 0
              ? () => setShowReassignPicker(true)
              : undefined
          }
        />
      )}

      {/* Reassign this Flow's mapped products to another Flow before delete (M10). */}
      <SelectionModal
        isOpen={showReassignPicker}
        onClose={() => setShowReassignPicker(false)}
        onSelect={(id) => void handleReassignTo(id)}
        title="Reassign products to"
        options={reassignTargetOptions}
        showSearch
        searchPlaceholder="Search flows..."
        emptyMessage="No other flows to reassign to"
      />

      {/* Category Selection Modal */}
      <SelectionModal
        isOpen={showCategorySelect}
        onClose={() => setShowCategorySelect(false)}
        onSelect={(id) => {
          const selectedCategory = liveCategories.find((c) => c.id === id);
          const isTransfer = selectedCategory?.typ === 'T';
          setFormData((prev) => ({
            ...prev,
            cat: id,
            xfr: isTransfer ? prev.xfr : undefined,
            // Transfers are dated moves between accounts: clear both settings.
            prg: isTransfer ? false : prev.prg,
            rng: isTransfer ? false : prev.rng,
          }));
          markTouched('cat');
        }}
        title="Select Category"
        options={categoryOptions}
        selectedId={formData.cat}
        iconColor={palette.pal[0]}
        searchPlaceholder="Search categories..."
        emptyMessage="No categories available"
        onAdd={!isReadOnly ? handleAddCategory : undefined}
      />

      {/* Account Selection Modal (non-transfer) */}
      <SelectionModal
        isOpen={showAccountSelect}
        onClose={() => setShowAccountSelect(false)}
        onSelect={(id) => {
          setFormData((prev) => ({ ...prev, act: id }));
          markTouched('act');
        }}
        title="Select Account"
        options={accountOptions}
        selectedId={formData.act}
        iconColor={palette.pal[0]}
        searchPlaceholder="Search accounts..."
        emptyMessage="No accounts available"
        onAdd={!isReadOnly ? handleAddAccount : undefined}
      />

      {/* From Account Selection Modal (transfer) */}
      <SelectionModal
        isOpen={showFromAccountSelect}
        onClose={() => setShowFromAccountSelect(false)}
        onSelect={(id) => {
          setFormData((prev) => ({ ...prev, act: id }));
          markTouched('act');
        }}
        title="Select Source Account"
        options={fromAccountOptions}
        selectedId={formData.act}
        iconColor={palette.pal[0]}
        searchPlaceholder="Search accounts..."
        emptyMessage="No accounts available"
        onAdd={!isReadOnly ? handleAddAccount : undefined}
      />

      {/* To Account Selection Modal (transfer) */}
      <SelectionModal
        isOpen={showToAccountSelect}
        onClose={() => setShowToAccountSelect(false)}
        onSelect={(id) => {
          setFormData((prev) => ({ ...prev, xfr: id }));
          markTouched('xfr');
        }}
        title="Select Destination Account"
        options={toAccountOptions}
        selectedId={formData.xfr}
        iconColor={palette.pal[0]}
        searchPlaceholder="Search accounts..."
        emptyMessage="No accounts available"
        onAdd={!isReadOnly ? handleAddAccount : undefined}
      />

      {/* Category Create Modal */}
      <CategoryEditModal
        isOpen={showCreateCategory}
        onClose={() => setShowCreateCategory(false)}
        onSave={handleSaveCategory}
        isEditing={false}
        isSaving={false}
        className="selection-modal"
      />

      {/* Account Create Modal */}
      <AccountEditModal
        isOpen={showCreateAccount}
        onClose={() => setShowCreateAccount(false)}
        onSave={handleSaveAccount}
        isEditing={false}
        isSaving={false}
        className="selection-modal"
      />
    </StandardModalLayout>
  );
};

export default FlowEditModal;

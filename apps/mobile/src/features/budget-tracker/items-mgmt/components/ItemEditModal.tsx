import React, { useState, useRef, useEffect, useMemo } from 'react';
import {
  IonContent,
  IonList,
  IonItem,
  IonLabel,
  IonInput,
  IonTextarea,
  IonAccordionGroup,
  IonAccordion,
  IonButtons,
  IonButton,
  IonIcon,
  IonToggle,
} from '@ionic/react';
import { useAppToast } from '@/core/hooks/useAppToast';
import { add, alertCircle, chevronDown, chevronExpand } from 'ionicons/icons';
import { BudgetIcon } from '@/core/components/BudgetIcon';
import FieldLabel from '@/core/components/FieldLabel';
import { useApp } from '@/core/features/app/contexts/AppContext';
import {
  Item,
  Account,
  Category,
} from '@my-eb-app/shared/types/budget-tracker';
import { getCategoryColor, getAccountColor } from '@my-eb-app/shared';
import { formatScheduleSummary } from '@/features/budget-tracker/utils/ScheduleUtils';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import ScheduleForm from '@/features/budget-tracker/items-mgmt/components/ScheduleForm';
import ScheduleChangeDialog from '@/features/budget-tracker/items-mgmt/components/ScheduleChangeDialog';
import ScheduleDeleteConfirmDialog from '@/features/budget-tracker/items-mgmt/components/ScheduleDeleteConfirmDialog';
import ItemDeleteConfirmDialog from '@/features/budget-tracker/items-mgmt/components/ItemDeleteConfirmDialog';
import FormError from '@/core/components/FormError';
import type { ScheduleChangeAnalysis } from '@my-eb-app/shared';
import {
  SelectionModal,
  type SelectionOption,
} from '@/core/components/SelectionModal';
import './ItemEditModal.scss';
import { useBudgetPermission } from '@/features/budget-tracker/hooks/useBudgetPermission';
import { useItemForm } from '../hooks/useItemForm';
import { useTheme } from '@/core/contexts/ThemeContext';

interface ItemEditModalProps {
  isOpen: boolean;
  onClose: () => void;
  item?: Item;
  accounts: Account[];
  categories: Category[];
  items?: Item[];
}

const ItemEditModal: React.FC<ItemEditModalProps> = ({
  isOpen,
  onClose,
  item,
  accounts,
  categories,
  items = [],
}) => {
  const { budgetTrackerService, currency } = useApp();
  const { isReadOnly } = useBudgetPermission();
  const { palette, backgroundColor } = useTheme();
  const { present: presentToast } = useAppToast();
  const [isSaving, setIsSaving] = useState(false);
  const [loadedItems, setLoadedItems] = useState<Item[]>([]);

  // Selection modal states
  const [showCategorySelect, setShowCategorySelect] = useState(false);
  const [showAccountSelect, setShowAccountSelect] = useState(false);
  const [showFromAccountSelect, setShowFromAccountSelect] = useState(false);
  const [showToAccountSelect, setShowToAccountSelect] = useState(false);

  // Subscribe to items directly from service
  useEffect(() => {
    const subscription = budgetTrackerService.items$.subscribe((itemList) => {
      setLoadedItems(itemList || []);
    });
    return () => subscription.unsubscribe();
  }, [budgetTrackerService]);

  // Use loadedItems if items prop is empty
  const itemsToCheck = items.length > 0 ? items : loadedItems;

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
  } = useItemForm({
    item,
    items: itemsToCheck,
    categories,
    isOpen,
  });

  // Refs for DOM elements
  const contentRef = useRef<HTMLIonContentElement>(null);
  const accordionGroup = useRef<HTMLIonAccordionGroupElement>(null);
  const firstInputRef = useRef<HTMLIonInputElement>(null);

  // Dialog states
  const [showScheduleChangeDialog, setShowScheduleChangeDialog] =
    useState(false);
  const [showDeleteConfirmDialog, setShowDeleteConfirmDialog] = useState(false);
  const [showScheduleDeleteConfirm, setShowScheduleDeleteConfirm] =
    useState(false);
  const [pendingScheduleDeleteIndex, setPendingScheduleDeleteIndex] = useState<
    number | null
  >(null);
  const [scheduleDeleteAnalysis, setScheduleDeleteAnalysis] =
    useState<ScheduleChangeAnalysis | null>(null);

  // Helper to check if category is top-level (handles both undefined and empty string)
  const isTopLevel = (c: Category) => !c.par || c.par === '';

  // Memoized selection options (nested by parent, sorted alphabetically)
  const categoryOptions: SelectionOption[] = useMemo(() => {
    const categoriesForColor = categories.map((c) => ({
      typ: c.typ,
      sort: c.sort,
      par: c.par,
      id: c.id,
    }));
    const context = { palette, backgroundColor };

    // Get top-level categories sorted alphabetically
    const topLevel = categories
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
      const children = categories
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
  }, [categories, palette, backgroundColor]);

  const accountOptions: SelectionOption[] = useMemo(() => {
    const sortedAccounts = [...accounts].sort((a, b) => a.sort - b.sort);
    const context = { palette, backgroundColor };

    return [...accounts]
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
  }, [accounts, palette, backgroundColor]);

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

  // Expand first schedule accordion for new items
  useEffect(() => {
    if (isOpen && !item) {
      setTimeout(() => {
        if (accordionGroup.current) {
          accordionGroup.current.value = 'schedule-0';
        }
      }, 100);
    }
  }, [isOpen, item]);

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

  const handleScheduleChangeDialogClose = () => {
    setShowScheduleChangeDialog(false);
  };

  const handleScheduleChangeApply = async (
    strategy: 'freshStart' | 'preserveSequence',
  ) => {
    try {
      await performSave(strategy);
      setShowScheduleChangeDialog(false);
    } catch (error) {
      console.error('Error saving item:', error);
      await presentToast({
        message: `Error ${isEditing ? 'updating' : 'creating'} item: ${error instanceof Error ? error.message : 'Unknown error'}`,
        color: 'danger',
        duration: 3000,
      });
    }
  };

  const validateForm = async (): Promise<boolean> => {
    setHasAttemptedSave(true);
    markAllTouched();
    await new Promise((resolve) => setTimeout(resolve, 150));
    return isFormValid;
  };

  const handleFormSave = async () => {
    try {
      if (!(await validateForm())) {
        return;
      }

      if (formData.hasSignificantScheduleChange && item) {
        setShowScheduleChangeDialog(true);
        return;
      }

      await performSave('freshStart');
    } catch (error) {
      console.error('Error saving item:', error);
      await presentToast({
        message: `Error ${isEditing ? 'updating' : 'creating'} item: ${error instanceof Error ? error.message : 'Unknown error'}`,
        color: 'danger',
        duration: 3000,
      });
    }
  };

  const performSave = async (strategy: 'freshStart' | 'preserveSequence') => {
    const account = accounts.find((a) => a.id === formData.act);
    const category = categories.find((c) => c.id === formData.cat);

    if (!account || !category) {
      throw new Error('Invalid account or category selected');
    }

    const baseItem: Item = {
      id: isEditing ? item!.id : '',
      bgt: isEditing ? item!.bgt : '',
      nm: formData.nm.trim(),
      des: formData.des.trim(),
      act: formData.act,
      cat: formData.cat,
      xfr: formData.xfr,
      auto: formData.auto,
      sort: isEditing
        ? item!.sort
        : itemsToCheck.length > 0
          ? Math.max(...itemsToCheck.map((i) => i.sort)) + 1
          : 100,
      bnk: formData.bnk?.trim() || undefined,
      trk: formData.trk || false,
      sch: formData.sch as Item['sch'],
      account,
      category,
      upd: new Date().toISOString(),
    };

    resetTouched();
    markAsClosing();
    onClose();

    setTimeout(async () => {
      try {
        // Delete customizations when schedule timing changes
        if (formData.hasSignificantScheduleChange && item?.sch) {
          // Delete customizations for all schedules that have IDs
          // (schedules being created won't have IDs yet)
          for (const schedule of item.sch) {
            if (schedule.id) {
              await budgetTrackerService.deleteChangesForSchedule(schedule.id);
            }
          }
        }

        if (
          strategy === 'freshStart' &&
          formData.hasSignificantScheduleChange
        ) {
          // Reset positions on all schedules for fresh start
          const itemToSave = {
            ...baseItem,
            sch: baseItem.sch.map((s) => ({ ...s, res: [], del: [] })),
          };
          await budgetTrackerService.saveItemWithScheduleReset(
            itemToSave,
            true,
          );
        } else if (strategy === 'preserveSequence') {
          // Schedules already have their res/del preserved from formData.sch
          await budgetTrackerService.saveItemWithScheduleReset(baseItem, true);
        } else {
          // Normal save - schedules keep their res/del from formData.sch
          await budgetTrackerService.saveItem(baseItem, true);
        }
      } catch (error) {
        console.error('Background save item failed:', error);
      }
    }, 50);
  };

  const handleSave = async () => {
    try {
      setIsSaving(true);
      await handleFormSave();
    } catch {
      setIsSaving(false);
    }
  };

  const handleDeleteItem = () => {
    setShowDeleteConfirmDialog(true);
  };

  const handleDeleteConfirmDialogClose = () => {
    setShowDeleteConfirmDialog(false);
  };

  const handleDeleteConfirm = async () => {
    try {
      setIsSaving(true);
      setShowDeleteConfirmDialog(false);
      markAsClosing();
      onClose();

      setTimeout(() => {
        budgetTrackerService.deleteItem(item!.id).catch((error) => {
          console.error('Background delete item failed:', error);
        });
      }, 50);
    } catch (error) {
      console.error('Error preparing delete item:', error);
      setIsSaving(false);
    }
  };

  // Schedule deletion with customization warning
  const handleScheduleDeleteClick = (index: number) => {
    // Check if this schedule has customizations
    // For existing schedules (with IDs), check against current changes
    if (item?.sch?.[index]?.id) {
      const scheduleId = item.sch[index].id;
      const changes = budgetTrackerService.getChangesForSchedule(scheduleId);

      if (changes.length > 0) {
        // Has customizations - show warning
        const transactionCount = changes.reduce(
          (sum, c) => sum + (c.txs?.length || 0),
          0,
        );
        const transactionTotal = changes.reduce((sum, c) => {
          if (!c.txs) return sum;
          return (
            sum + c.txs.reduce((txSum, tx) => txSum + Math.abs(tx.amount), 0)
          );
        }, 0);

        setScheduleDeleteAnalysis({
          requiresClearing: true,
          affectedChanges: changes,
          transactionCount,
          transactionTotal,
          reason: 'Schedule has customizations that will be deleted',
        });
        setPendingScheduleDeleteIndex(index);
        setShowScheduleDeleteConfirm(true);
        return;
      }
    }

    // No customizations - delete directly
    handleDeleteSchedule(index);
  };

  const handleScheduleDeleteConfirmClose = () => {
    setShowScheduleDeleteConfirm(false);
    setPendingScheduleDeleteIndex(null);
    setScheduleDeleteAnalysis(null);
  };

  const handleScheduleDeleteConfirm = async () => {
    if (pendingScheduleDeleteIndex === null) return;

    const schedule = item?.sch?.[pendingScheduleDeleteIndex];

    // Delete customizations for this schedule first
    if (schedule?.id) {
      await budgetTrackerService.deleteChangesForSchedule(schedule.id);
    }

    // Then remove the schedule from the form
    handleDeleteSchedule(pendingScheduleDeleteIndex);

    // Close the dialog
    handleScheduleDeleteConfirmClose();
  };

  const handleModalClose = () => {
    markAsClosing();
    resetTouched();
    onClose();
  };

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={handleModalClose}
      title={isEditing ? (isReadOnly ? 'View Item' : 'Edit Item') : 'Add Item'}
      onSave={!isReadOnly ? handleSave : undefined}
      saveDisabled={isSaving || !isFormValid}
    >
      <IonContent ref={contentRef} className="item-edit-modal">
        <IonList className="eb-form" inset={true}>
          <IonItem>
            <div style={{ width: '100%' }}>
              <FieldLabel
                label="Item Name"
                required={!isReadOnly}
                info="Name displayed in planner grid/calendar, history, charts, etc."
                infoTriggerId="item-name-info"
              />
              <IonInput
                ref={firstInputRef}
                className="no-underline"
                value={formData.nm}
                onIonInput={(e) => {
                  setFormData((prev) => ({ ...prev, nm: e.detail.value! }));
                  markTouched('nm');
                }}
                placeholder="Enter item name"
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
                      ? `An item named "${formData.nm.trim()}" already exists`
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

          <IonItem>
            <div style={{ width: '100%' }}>
              <FieldLabel
                label="Bank Transaction Merchant Name"
                required={false}
                info="The merchant name from your bank transactions. Used by AI to match transactions with scheduled payments to automatically resolve payments in your planner."
                infoTriggerId="bank-merchant-info"
              />
              {isReadOnly ? (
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

          <IonItem>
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
                  categories.find((c) => c.id === formData.cat) && (
                    <BudgetIcon
                      icon={
                        categories.find((c) => c.id === formData.cat)?.icn ||
                        'FolderKanban'
                      }
                      color={selectedCategoryColor}
                    />
                  )}
                <span style={{ fontSize: '1rem', flex: 1 }}>
                  {categories.find((c) => c.id === formData.cat)?.nm ||
                    (isReadOnly ? 'N/A' : 'Select category')}
                </span>
                {!isReadOnly && (
                  <IonIcon
                    icon={chevronExpand}
                    color="medium"
                    style={{ fontSize: '1.125rem' }}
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
              <IonItem>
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
                      accounts.find((a) => a.id === formData.act) && (
                        <BudgetIcon
                          icon={
                            accounts.find((a) => a.id === formData.act)?.icn ||
                            'Wallet'
                          }
                          color={selectedAccountColor}
                        />
                      )}
                    <span style={{ fontSize: '1rem', flex: 1 }}>
                      {accounts.find((a) => a.id === formData.act)?.nm ||
                        (isReadOnly ? 'N/A' : 'Select source account')}
                    </span>
                    {!isReadOnly && (
                      <IonIcon
                        icon={chevronExpand}
                        color="medium"
                        style={{ fontSize: '1.125rem' }}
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

              <IonItem>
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
                      accounts.find((a) => a.id === formData.xfr) && (
                        <BudgetIcon
                          icon={
                            accounts.find((a) => a.id === formData.xfr)?.icn ||
                            'Wallet'
                          }
                          color={selectedTransferAccountColor}
                        />
                      )}
                    <span style={{ fontSize: '1rem', flex: 1 }}>
                      {accounts.find((a) => a.id === formData.xfr)?.nm ||
                        (isReadOnly ? 'N/A' : 'Select destination account')}
                    </span>
                    {!isReadOnly && (
                      <IonIcon
                        icon={chevronExpand}
                        color="medium"
                        style={{ fontSize: '1.125rem' }}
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
            <IonItem>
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
                    accounts.find((a) => a.id === formData.act) && (
                      <BudgetIcon
                        icon={
                          accounts.find((a) => a.id === formData.act)?.icn ||
                          'Wallet'
                        }
                        color={selectedAccountColor}
                      />
                    )}
                  <span style={{ fontSize: '1rem', flex: 1 }}>
                    {accounts.find((a) => a.id === formData.act)?.nm ||
                      (isReadOnly ? 'N/A' : 'Select account')}
                  </span>
                  {!isReadOnly && (
                    <IonIcon
                      icon={chevronExpand}
                      color="medium"
                      style={{ fontSize: '1.125rem' }}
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

          <IonItem>
            <IonToggle
              checked={formData.auto}
              onIonChange={(e) =>
                setFormData((prev) => ({ ...prev, auto: e.detail.checked }))
              }
              disabled={isSaving || isReadOnly}
              aria-label="Auto Pay"
            >
              <FieldLabel label="Auto Pay" required={false} />
            </IonToggle>
          </IonItem>

          {!isTransferType && (
            <IonItem>
              <IonToggle
                checked={formData.trk || false}
                onIonChange={(e) => {
                  const isTracking = e.detail.checked;
                  setFormData((prev) => {
                    // When enabling tracking, trim recurring schedules to single day/date
                    const updatedSchedules = isTracking
                      ? prev.sch.map((schedule) => ({
                          ...schedule,
                          // Trim to first date only for recurring monthly schedules
                          dts:
                            schedule.dts && schedule.dts.length > 1
                              ? [schedule.dts[0]]
                              : schedule.dts,
                          // Trim to first day only for recurring weekly schedules
                          dys:
                            schedule.dys && schedule.dys.length > 1
                              ? [schedule.dys[0]]
                              : schedule.dys,
                        }))
                      : prev.sch;
                    return {
                      ...prev,
                      trk: isTracking,
                      sch: updatedSchedules,
                    };
                  });
                }}
                disabled={isSaving || isReadOnly}
                aria-label="Transaction Tracking"
              >
                <FieldLabel
                  label="Transaction Tracking"
                  required={false}
                  info="Add transactions manually or use AI to match from bank statements. Track actual amounts against your budget for expenses or variable income like tips and commissions."
                  infoTriggerId="track-spending-info"
                />
              </IonToggle>
            </IonItem>
          )}

          <IonItem>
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

        {/* Schedule validation error */}
        {touched.nm &&
          touched.cat &&
          touched.act &&
          formData.sch.length === 0 && (
            <div
              className="ion-padding-horizontal"
              style={{ marginLeft: '16px', marginBottom: '5px' }}
            >
              <FormError
                message="At least one schedule is required"
                show={true}
              />
            </div>
          )}

        {/* Schedules Section */}
        <IonAccordionGroup ref={accordionGroup}>
          {formData.sch.map((schedule, index) => (
            <IonAccordion
              key={`schedule-${index}`}
              value={`schedule-${index}`}
              id={`schedule-${index}`}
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
                <IonIcon
                  icon={chevronDown}
                  slot="start"
                  className="ion-accordion-toggle-icon custom-chevron"
                />
                {scheduleHasErrors(index) && hasAttemptedSave && (
                  <IonIcon
                    icon={alertCircle}
                    color="danger"
                    slot="start"
                    style={{ marginRight: '8px' }}
                  />
                )}
                <IonLabel>
                  {formatScheduleSummary(schedule as any, currency, index)}
                </IonLabel>
                {!isReadOnly && (
                  <IonButtons slot="end">
                    <IonButton
                      onClick={(e) => {
                        e.stopPropagation();
                        handleScheduleDeleteClick(index);
                      }}
                      fill="clear"
                      color="danger"
                    >
                      <IonIcon
                        className="lucide-icon"
                        src="/assets/icons/trash.svg"
                        slot="icon-only"
                      />
                    </IonButton>
                  </IonButtons>
                )}
              </IonItem>

              <div slot="content" className="ion-padding">
                <ScheduleForm
                  schedule={schedule}
                  onChange={(updatedSchedule) =>
                    handleScheduleChange(index, updatedSchedule)
                  }
                  onValidationChange={(errors) =>
                    handleScheduleValidationChange(index, errors)
                  }
                  validateOnMount={hasAttemptedSave}
                  disabled={isReadOnly}
                  isTracking={formData.trk || false}
                />
              </div>
            </IonAccordion>
          ))}
        </IonAccordionGroup>

        {!isReadOnly && (
          <IonItem
            lines="none"
            button
            onClick={onAddSchedule}
            className="add-schedule-item"
          >
            <IonIcon icon={add} slot="start" />
            <IonLabel>Add Schedule</IonLabel>
          </IonItem>
        )}

        {/* Delete Button */}
        {isEditing && !isReadOnly && (
          <div className="modal-delete-button-container">
            <IonButton
              fill="clear"
              color="danger"
              onClick={handleDeleteItem}
              disabled={isSaving}
            >
              <IonIcon
                className="lucide-icon"
                slot="start"
                src="/assets/icons/trash.svg"
              />
              Delete Item
            </IonButton>
          </div>
        )}
      </IonContent>

      {/* Schedule Change Dialog */}
      {showScheduleChangeDialog && item && (
        <ScheduleChangeDialog
          isOpen={showScheduleChangeDialog}
          onClose={handleScheduleChangeDialogClose}
          onApply={handleScheduleChangeApply}
          item={item}
        />
      )}

      {/* Item Delete Confirmation Dialog */}
      {showDeleteConfirmDialog && item && (
        <ItemDeleteConfirmDialog
          isOpen={showDeleteConfirmDialog}
          onClose={handleDeleteConfirmDialogClose}
          onConfirm={handleDeleteConfirm}
          item={item}
        />
      )}

      {/* Schedule Delete Confirmation Dialog */}
      {showScheduleDeleteConfirm &&
        scheduleDeleteAnalysis &&
        pendingScheduleDeleteIndex !== null && (
          <ScheduleDeleteConfirmDialog
            isOpen={showScheduleDeleteConfirm}
            onClose={handleScheduleDeleteConfirmClose}
            onConfirm={handleScheduleDeleteConfirm}
            analysis={scheduleDeleteAnalysis}
            scheduleIndex={pendingScheduleDeleteIndex}
          />
        )}

      {/* Category Selection Modal */}
      <SelectionModal
        isOpen={showCategorySelect}
        onClose={() => setShowCategorySelect(false)}
        onSelect={(id) => {
          const selectedCategory = categories.find((c) => c.id === id);
          const isTransfer = selectedCategory?.typ === 'T';
          setFormData((prev) => ({
            ...prev,
            cat: id,
            xfr: isTransfer ? prev.xfr : undefined,
            // Clear transaction tracking when switching to transfer (transfers don't support tracking)
            trk: isTransfer ? false : prev.trk,
          }));
          markTouched('cat');
        }}
        title="Select Category"
        options={categoryOptions}
        selectedId={formData.cat}
        iconColor={palette.pal[0]}
        searchPlaceholder="Search categories..."
        emptyMessage="No categories available"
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
      />

      {/* From Account Selection Modal (transfer) */}
      <SelectionModal
        isOpen={showFromAccountSelect}
        onClose={() => setShowFromAccountSelect(false)}
        onSelect={(id) => {
          setFormData((prev) => ({
            ...prev,
            act: id === '__none__' ? '' : id,
          }));
          markTouched('act');
        }}
        title="Select Source Account"
        options={fromAccountOptions}
        selectedId={formData.act}
        iconColor={palette.pal[0]}
        searchPlaceholder="Search accounts..."
        emptyMessage="No accounts available"
        clearOption={{ id: '__none__', label: 'None', icon: 'CircleSlash' }}
      />

      {/* To Account Selection Modal (transfer) */}
      <SelectionModal
        isOpen={showToAccountSelect}
        onClose={() => setShowToAccountSelect(false)}
        onSelect={(id) => {
          setFormData((prev) => ({
            ...prev,
            xfr: id === '__none__' ? undefined : id,
          }));
          markTouched('xfr');
        }}
        title="Select Destination Account"
        options={toAccountOptions}
        selectedId={formData.xfr}
        iconColor={palette.pal[0]}
        searchPlaceholder="Search accounts..."
        emptyMessage="No accounts available"
        clearOption={{ id: '__none__', label: 'None', icon: 'CircleSlash' }}
      />
    </StandardModalLayout>
  );
};

export default ItemEditModal;

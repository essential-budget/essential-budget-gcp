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
  Item,
  Account,
  Category,
} from '@my-eb-app/shared/types/budget-tracker';
import { getCategoryColor, getAccountColor } from '@my-eb-app/shared';
import { formatScheduleSummary } from '@/features/budget-tracker/utils/ScheduleUtils';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import ScheduleForm from '@/features/budget-tracker/items-mgmt/components/ScheduleForm';
import ItemDeleteConfirmDialog from '@/features/budget-tracker/items-mgmt/components/ItemDeleteConfirmDialog';
import FormError from '@/core/components/FormError';
import {
  SelectionModal,
  type SelectionOption,
} from '@/core/components/SelectionModal';
import { productMappingApiService } from '@/features/shopping/services/ProductMappingApiService';
import CategoryEditModal from '@/features/budget-tracker/categories-mgmt/components/CategoryEditModal';
import AccountEditModal from '@/features/budget-tracker/accounts-mgmt/components/AccountEditModal';
import './ItemEditModal.scss';
import { useBudgetPermission } from '@/features/budget-tracker/hooks/useBudgetPermission';
import { OnboardingAnalytics } from '@/services/onboarding-analytics.service';
import { useItemForm } from '../hooks/useItemForm';
import { useTheme } from '@/core/contexts/ThemeContext';

interface ItemEditModalProps {
  isOpen: boolean;
  onClose: () => void;
  item?: Item;
  accounts: Account[];
  categories: Category[];
  items?: Item[];
  /** Called after an item is successfully saved */
  onSaved?: () => void;
}

const ItemEditModal: React.FC<ItemEditModalProps> = ({
  isOpen,
  onClose,
  item,
  accounts,
  categories,
  items = [],
  onSaved,
}) => {
  const { budgetTrackerService, currency } = useApp();
  const { isReadOnly } = useBudgetPermission();
  const { palette, backgroundColor } = useTheme();
  const { requestOrThrow } = useApiRequest();
  const [presentAlert] = useIonAlert();
  const [isSaving, setIsSaving] = useState(false);
  const [loadedItems, setLoadedItems] = useState<Item[]>([]);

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
    isDirty,
    scheduleKeys,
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
  const [showDeleteConfirmDialog, setShowDeleteConfirmDialog] = useState(false);
  // M10: how many shopping products map to this Item (null = not yet loaded),
  // and the reassign-target picker shown before deleting to keep those mappings.
  const [mappedProductCount, setMappedProductCount] = useState<number | null>(
    null,
  );
  const [showReassignPicker, setShowReassignPicker] = useState(false);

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

  // Expand first schedule accordion for new items
  useEffect(() => {
    if (isOpen && !item && scheduleKeys.length > 0) {
      setTimeout(() => {
        if (accordionGroup.current) {
          accordionGroup.current.value = `schedule-${scheduleKeys[0].key}`;
        }
      }, 100);
    }
  }, [isOpen, item, scheduleKeys]);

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

  const performSave = async () => {
    const account = liveAccounts.find((a) => a.id === formData.act);
    const category = liveCategories.find((c) => c.id === formData.cat);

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
      sort:
        isEditing && item!.id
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

    // Find removed schedules that had IDs (i.e., existed in DB)
    // We need to clean up their customizations
    const originalSchedules = item?.sch || [];
    const currentScheduleIds = new Set(
      baseItem.sch.map((s) => s.id).filter(Boolean),
    );
    const removedScheduleIds = originalSchedules
      .filter((s) => s.id && !currentScheduleIds.has(s.id))
      .map((s) => s.id!);

    // Save item with SSE confirmation tracking
    await requestOrThrow(
      (opts) => budgetTrackerService.saveItem(baseItem, true, opts),
      {
        context: 'save item',
        awaitSSEConfirmation: true,
        showErrorToast: false,
      },
    );

    // Track item creation for onboarding analytics (only for new items)
    if (!isEditing) {
      OnboardingAnalytics.trackOnboardingStep('item_added', {
        itemId: baseItem.id,
      });
    }

    // Clean up customizations for deleted schedules (fire-and-forget)
    if (removedScheduleIds.length > 0) {
      Promise.allSettled(
        removedScheduleIds.map((id) =>
          budgetTrackerService.deleteChangesForSchedule(id),
        ),
      ).catch((err) =>
        console.error('Error cleaning up deleted schedule changes:', err),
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

  const handleDeleteItem = () => {
    setShowDeleteConfirmDialog(true);
    // Count the shopping products mapped to this Item so we can offer to
    // reassign them before the delete cascade-unmaps them (M10). A failed/empty
    // read leaves the count null, which simply hides the offer (delete still
    // unmaps, the existing safe behavior).
    if (item?.id && item.bgt) {
      void productMappingApiService
        .getMappings(item.bgt)
        .then((mappings) =>
          setMappedProductCount(
            mappings.filter((m) => m.itemId === item.id).length,
          ),
        )
        .catch(() => setMappedProductCount(null));
    }
  };

  const handleDeleteConfirmDialogClose = () => {
    setShowDeleteConfirmDialog(false);
    setMappedProductCount(null);
  };

  // Reassign every product mapped to this Item over to another Item, then leave
  // the delete dialog open with a cleared count so the user can finish deleting
  // (M10). The mappings now point at the target, so the cascade unmaps nothing.
  const handleReassignTo = async (targetItemId: string) => {
    setShowReassignPicker(false);
    await requestOrThrow(
      (opts) =>
        productMappingApiService.reassignMappings(
          item!.bgt,
          item!.id,
          targetItemId,
          opts,
        ),
      {
        context: 'reassign product mappings',
        successMessage: 'Products moved to the other item',
      },
    );
    setMappedProductCount(0);
  };

  // Other budget Items the user can reassign this Item's products to.
  const reassignTargetOptions: SelectionOption[] = itemsToCheck
    .filter((it) => it.id !== item?.id)
    .map((it) => ({
      id: it.id,
      label: it.nm,
      sublabel: liveCategories.find((c) => c.id === it.cat)?.nm,
    }));

  const handleDeleteConfirm = async () => {
    setIsSaving(true);
    const itemName = item!.nm;
    // requestOrThrow propagates failures so ItemDeleteConfirmDialog's own
    // try/catch can reset its inline "Deleting…" spinner. With request() the
    // error toast fires but the promise resolves normally, so the dialog's
    // catch never runs and the button stays in the loading state forever
    // (issue #2b in the 2026-05-01 production incident).
    await requestOrThrow(
      (opts) => budgetTrackerService.deleteItem(item!.id, opts),
      {
        context: 'delete item',
        optimistic: true,
        awaitSSEConfirmation: true,
        successMessage: `Item "${itemName}" deleted`,
        onSuccess: () => {
          setShowDeleteConfirmDialog(false);
          markAsClosing();
          onClose();
        },
        onSettled: () => setIsSaving(false),
      },
    );
  };

  // Schedule deletion with customization warning
  const handleScheduleDeleteClick = (index: number) => {
    // No customizations check - delete directly (customizations cleared on save)
    handleDeleteSchedule(index);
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
      title={isEditing ? (isReadOnly ? 'View Item' : 'Edit Item') : 'Add Item'}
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

          <IonItem lines="full">
            <div style={{ width: '100%' }}>
              <FieldLabel
                label="Bank Transaction Merchant Name"
                required={false}
                info="The merchant name from your bank transactions. Used by AI to match transactions with scheduled payments to automatically resolve payments in your planner."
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
                  label="Transaction Tracking"
                  required={false}
                  info="Add transactions manually or use AI to match from bank statements. Track actual amounts against your budget for expenses or variable income like tips and commissions."
                  infoTriggerId="track-spending-info"
                  stacked
                />
              </IonLabel>
              <EBToggle
                slot="end"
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
                ? item?.sch?.[originalIndex]
                : undefined;
            // Get count of event changes for this schedule (will be cleared if timing changes)
            const scheduleChanges = originalSchedule?.id
              ? budgetTrackerService.getChangesForSchedule(originalSchedule.id)
              : [];
            const eventChangesCount = scheduleChanges.length;
            // Active transactions live inside change.txs. A schedule
            // timing change wipes these via item.repository.update, but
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
                    {formatScheduleSummary(schedule as any, currency, index)}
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
                    isTracking={formData.trk || false}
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

        {/* Delete Button — only when editing a saved item. The Compare Budget
            "Add" flow opens this dialog with a prefilled Item that has id:''
            (CompareBudgetResults.tsx:108); rendering Delete there would fire
            DELETE /items/ with no id and 404 (issue #2 in the 2026-05-01 incident). */}
        {isEditing && !!item?.id && !isReadOnly && (
          <div className="modal-delete-button-container">
            <IonButton
              fill="clear"
              color="danger"
              onClick={handleDeleteItem}
              disabled={isSaving}
            >
              <Icon slot="start" icon="Trash" color="var(--ion-color-danger)" />
              Delete Item
            </IonButton>
          </div>
        )}
      </IonContent>

      {/* Item Delete Confirmation Dialog */}
      {showDeleteConfirmDialog && item && (
        <ItemDeleteConfirmDialog
          isOpen={showDeleteConfirmDialog}
          onClose={handleDeleteConfirmDialogClose}
          onConfirm={handleDeleteConfirm}
          item={item}
          mappedProductCount={mappedProductCount}
          onReassign={
            reassignTargetOptions.length > 0
              ? () => setShowReassignPicker(true)
              : undefined
          }
        />
      )}

      {/* Reassign this Item's mapped products to another Item before delete (M10). */}
      <SelectionModal
        isOpen={showReassignPicker}
        onClose={() => setShowReassignPicker(false)}
        onSelect={(id) => void handleReassignTo(id)}
        title="Reassign products to"
        options={reassignTargetOptions}
        showSearch
        searchPlaceholder="Search items..."
        emptyMessage="No other items to reassign to"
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

export default ItemEditModal;

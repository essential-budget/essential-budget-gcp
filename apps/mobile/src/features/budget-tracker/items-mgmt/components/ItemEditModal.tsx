import React, { useState, useRef, useEffect } from 'react';
import {
  IonContent,
  IonList,
  IonItem,
  IonLabel,
  IonInput,
  IonSelect,
  IonSelectOption,
  IonTextarea,
  IonAccordionGroup,
  IonAccordion,
  IonButtons,
  IonButton,
  IonIcon,
  useIonToast,
  IonText,
  IonCheckbox,
} from '@ionic/react';
import { trash, add, alertCircle, chevronDown } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import InfoPopover from '@/core/components/InfoPopover';
import FieldLabel from '@/core/components/FieldLabel';
import { useApp } from '@/core/features/app/contexts/AppContext';
import {
  Item,
  Account,
  Category,
  Schedule,
} from '@/features/budget-tracker/types';
import { formatScheduleSummary } from '@/features/budget-tracker/utils/ScheduleUtils';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import ScheduleForm from '@/features/budget-tracker/items-mgmt/components/ScheduleForm';
import ScheduleChangeDialog from '@/features/budget-tracker/items-mgmt/components/ScheduleChangeDialog';
import ItemDeleteConfirmDialog from '@/features/budget-tracker/items-mgmt/components/ItemDeleteConfirmDialog';
import FormError from '@/core/components/FormError';
import CheckboxSelector from '@/core/components/CheckboxSelector';
import './ItemEditModal.scss';

interface FormData {
  id: string;
  bgt: string;
  nm: string;
  des: string;
  act: string;
  cat: string;
  auto: boolean;
  sort: number;
  bnk?: string; // Premium feature - bank statement name
  trk?: boolean; // Track actual spending against budget
  sch: Schedule[];
  res?: number[];
  del?: number[];
  needsClearChanges?: boolean;
  hasSignificantScheduleChange?: boolean;
}

interface TouchedFields {
  nm: boolean;
  cat: boolean;
  act: boolean;
}

interface ScheduleValidationErrors {
  amount?: string;
  onDate?: string;
  startDate?: string;
  selectedDates?: string;
  selectedDays?: string;
  endDate?: string;
}

const defaultItem: FormData = {
  id: '',
  bgt: '',
  nm: '',
  des: '',
  act: '',
  cat: '',
  auto: false,
  trk: false,
  sort: 0,
  sch: [
    {
      amt: 0,
      rep: true,
      weekly: false,
      evy: 1,
    },
  ],
  res: [],
  del: [],
};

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
  const { budgetTrackerService, currency, preferences } = useApp();
  const [user, setUser] = useState<any>(null);
  const isPremium = user?.subscription?.status === 'premium';
  const [presentToast] = useIonToast();
  const [isEditing, setIsEditing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [formData, setFormData] = useState<FormData>(defaultItem);
  const [touched, setTouched] = useState<TouchedFields>({
    nm: false,
    cat: false,
    act: false,
  });
  const [scheduleValidationErrors, setScheduleValidationErrors] = useState<{
    [key: number]: ScheduleValidationErrors;
  }>({});
  const [hasAttemptedSave, setHasAttemptedSave] = useState(false);
  const contentRef = useRef<HTMLIonContentElement>(null);
  const accordionGroup = useRef<HTMLIonAccordionGroupElement>(null);
  const [isDuplicateName, setIsDuplicateName] = useState(false);
  const [loadedItems, setLoadedItems] = useState<Item[]>([]);
  const [justSaved, setJustSaved] = useState(false);

  // Subscribe to items directly from service
  useEffect(() => {
    console.log(
      JSON.stringify({
        event: 'ItemEditModal:subscription:setup',
        timestamp: new Date().toISOString(),
      }),
    );
    const subscription = budgetTrackerService.items$.subscribe((itemList) => {
      console.log(
        JSON.stringify({
          event: 'ItemEditModal:subscription:received',
          itemsCount: itemList?.length || 0,
          timestamp: new Date().toISOString(),
        }),
      );
      setLoadedItems(itemList || []);
    });
    return () => {
      console.log(
        JSON.stringify({
          event: 'ItemEditModal:subscription:unsubscribe',
          timestamp: new Date().toISOString(),
        }),
      );
      subscription.unsubscribe();
    };
  }, [budgetTrackerService]);

  // Subscribe to user for premium check
  useEffect(() => {
    const subscription = budgetTrackerService.user$.subscribe((u) => {
      setUser(u);
    });
    return () => subscription.unsubscribe();
  }, [budgetTrackerService]);

  // Use loadedItems if items prop is empty
  const itemsToCheck = items.length > 0 ? items : loadedItems;

  // Log render state
  console.log(
    JSON.stringify({
      event: 'ItemEditModal:render',
      propsItemsCount: items.length,
      loadedItemsCount: loadedItems.length,
      itemsToCheckCount: itemsToCheck.length,
      categoriesCount: categories.length,
      accountsCount: accounts.length,
      isOpen,
      timestamp: new Date().toISOString(),
    }),
  );

  // Schedule change dialog state
  const [showScheduleChangeDialog, setShowScheduleChangeDialog] =
    useState(false);

  // Item delete confirmation dialog state
  const [showDeleteConfirmDialog, setShowDeleteConfirmDialog] = useState(false);

  // Reset form when props change
  useEffect(() => {
    if (isOpen) {
      if (item) {
        setIsEditing(true);
        setFormData({
          id: item.id,
          bgt: item.bgt,
          nm: item.nm,
          des: item.des || '',
          act: item.act,
          cat: item.cat,
          auto: item.auto,
          sort: item.sort,
          bnk: item.bnk || '',
          trk: item.trk || false,
          sch: item.sch || [],
          res: item.res || [],
          del: item.del || [],
        });
      } else {
        setIsEditing(false);
        setFormData(defaultItem);

        // For new items, expand the first schedule accordion
        setTimeout(() => {
          if (accordionGroup.current) {
            accordionGroup.current.value = 'schedule-0';
          }
        }, 100);
      }
      setTouched({
        nm: false,
        cat: false,
        act: false,
      });
      setScheduleValidationErrors({});
      setHasAttemptedSave(false);
      setIsDuplicateName(false);
      setJustSaved(false);
    } else {
      // Modal is closing
      if (justSaved) {
        // Clear the flag when modal closes after a save
        setJustSaved(false);
      }
    }
  }, [item, isOpen, justSaved]);

  // Check for duplicate name across all items
  useEffect(() => {
    // Don't check for duplicates if we just saved or are currently saving
    if (justSaved || isSaving) {
      return;
    }

    // Only check for duplicates if we have a name
    if (!formData.nm?.trim()) {
      setIsDuplicateName(false);
      return;
    }

    console.log(
      JSON.stringify({
        event: 'ItemEditModal:duplicateCheck',
        itemsToCheckCount: itemsToCheck.length,
        name: formData.nm,
        allItems: itemsToCheck.map((i) => ({ id: i.id, name: i.nm })),
        timestamp: new Date().toISOString(),
      }),
    );

    const duplicate = itemsToCheck.some((i) => {
      // Skip if it's the same item we're editing
      if (isEditing && i.id === item?.id) return false;

      // Check if name matches (case-insensitive)
      return i.nm.toLowerCase() === formData.nm.trim().toLowerCase();
    });

    console.log(
      JSON.stringify({
        event: 'ItemEditModal:duplicateCheck:result',
        isDuplicate: duplicate,
        timestamp: new Date().toISOString(),
      }),
    );

    setIsDuplicateName(duplicate);
  }, [formData.nm, itemsToCheck, isEditing, item, justSaved, isSaving]);

  const scrollToAccordion = (id: string) => {
    setTimeout(() => {
      const element = document.getElementById(id);
      if (element) {
        element.scrollIntoView({ behavior: 'smooth' });
      }
    }, 100);
  };

  const handleAddSchedule = () => {
    const newSchedule: Schedule = {
      amt: 0,
      rep: true,
      weekly: false,
      evy: 1,
    };

    const newIndex = formData.sch.length;
    setFormData((prev) => ({
      ...prev,
      sch: [...prev.sch, newSchedule],
    }));

    // Open the new accordion after a delay to ensure it's rendered
    setTimeout(() => {
      if (accordionGroup.current) {
        accordionGroup.current.value = `schedule-${newIndex}`;
      }
      scrollToAccordion(`schedule-${newIndex}`);
    }, 50);
  };

  const handleScheduleChange = (index: number, schedule: Schedule) => {
    const oldSchedule = formData.sch[index];

    // Always apply the schedule change immediately
    setFormData((prev) => {
      const newFormData = {
        ...prev,
        sch: prev.sch.map((s, i) => (i === index ? schedule : s)),
      };

      // Mark if this is a significant change that will need user confirmation on save
      if (
        isEditing &&
        oldSchedule &&
        hasSignificantScheduleChange(oldSchedule, schedule)
      ) {
        newFormData.hasSignificantScheduleChange = true;
      }

      return newFormData;
    });
  };

  /**
   * Detect if a schedule change is significant enough to require clearing position arrays
   */
  const hasSignificantScheduleChange = (
    oldSchedule: Schedule,
    newSchedule: Schedule,
  ): boolean => {
    // Check if schedule type changed (weekly <-> monthly <-> one-time)
    if (oldSchedule.rep !== newSchedule.rep) return true;
    if (oldSchedule.weekly !== newSchedule.weekly) return true;

    // Check if timing patterns changed significantly
    if (oldSchedule.rep) {
      if (oldSchedule.weekly) {
        // Weekly schedule changes
        const oldDays = oldSchedule.dys?.join(',') || '';
        const newDays = newSchedule.dys?.join(',') || '';
        if (oldDays !== newDays) return true;
      } else {
        // Monthly schedule changes
        const oldDates = oldSchedule.dts?.join(',') || '';
        const newDates = newSchedule.dts?.join(',') || '';
        if (oldDates !== newDates) return true;
      }

      // Check interval changes
      if (oldSchedule.evy !== newSchedule.evy) return true;
    } else {
      // One-time schedule date changes
      const oldDate = oldSchedule.on?.toMillis() || 0;
      const newDate = newSchedule.on?.toMillis() || 0;
      if (oldDate !== newDate) return true;
    }

    return false;
  };

  const handleScheduleChangeDialogClose = () => {
    setShowScheduleChangeDialog(false);
    // Don't save - user cancelled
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

  const handleScheduleValidationChange = (
    index: number,
    errors: ScheduleValidationErrors,
  ) => {
    setScheduleValidationErrors((prev) => ({
      ...prev,
      [index]: errors,
    }));
  };

  const handleDeleteSchedule = (index: number) => {
    setFormData((prev) => ({
      ...prev,
      sch: prev.sch.filter((_, i) => i !== index),
    }));

    // Remove validation errors and reindex
    setScheduleValidationErrors((prev) => {
      const newErrors: { [key: number]: ScheduleValidationErrors } = {};
      Object.keys(prev).forEach((key) => {
        const keyNum = Number(key);
        if (keyNum < index) {
          newErrors[keyNum] = prev[keyNum];
        } else if (keyNum > index) {
          newErrors[keyNum - 1] = prev[keyNum];
        }
      });
      return newErrors;
    });
  };

  // Check if a schedule has validation errors
  const scheduleHasErrors = (index: number): boolean => {
    const errors = scheduleValidationErrors[index];
    if (!errors) return false;
    return Object.keys(errors).length > 0;
  };

  // Check if all schedules are valid
  const allSchedulesValid = (): boolean => {
    for (let i = 0; i < formData.sch.length; i++) {
      if (scheduleHasErrors(i)) {
        return false;
      }
    }
    return true;
  };

  // Compute form validity
  const isFormValid =
    !!formData.nm?.trim() &&
    !!formData.act &&
    !!formData.cat &&
    formData.sch.length > 0 &&
    !isDuplicateName &&
    allSchedulesValid();

  // Validate the form before saving
  const validateForm = async (): Promise<boolean> => {
    // Mark that we've attempted to save
    setHasAttemptedSave(true);

    // Mark all fields as touched when attempting to save
    setTouched({
      nm: true,
      cat: true,
      act: true,
    });

    // Wait for validation to complete
    await new Promise((resolve) => setTimeout(resolve, 150));

    return isFormValid;
  };

  // Handle save action
  const handleFormSave = async () => {
    try {
      // Validate the form before saving
      if (!(await validateForm())) {
        return;
      }

      // If there's a significant schedule change, show the confirmation dialog
      if (formData.hasSignificantScheduleChange && item) {
        setShowScheduleChangeDialog(true);
        return;
      }

      // Proceed with normal save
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

  // Perform the actual save operation
  const performSave = async (strategy: 'freshStart' | 'preserveSequence') => {
    const account = accounts.find((a) => a.id === formData.act);
    const category = categories.find((c) => c.id === formData.cat);

    if (!account || !category) {
      throw new Error('Invalid account or category selected');
    }

    // Create item with appropriate strategy
    const baseItem: Item = {
      id: isEditing ? item!.id : '',
      bgt: isEditing ? item!.bgt : '',
      nm: formData.nm.trim(),
      des: formData.des.trim(),
      act: formData.act,
      cat: formData.cat,
      auto: formData.auto,
      sort: isEditing ? item!.sort : 0,
      bnk: formData.bnk?.trim() || undefined, // Premium feature - bank statement name
      trk: formData.trk || false,
      sch: formData.sch,
      account,
      category,
    };

    // Apply the chosen strategy
    if (strategy === 'freshStart' && formData.hasSignificantScheduleChange) {
      // Clear res and del arrays for fresh start
      const itemToSave = { ...baseItem, res: [], del: [] };
      await budgetTrackerService.saveItemWithScheduleReset(itemToSave, true);
    } else if (strategy === 'preserveSequence') {
      // Keep existing res and del arrays but clear event changes
      const itemToSave = {
        ...baseItem,
        res: formData.res || [],
        del: formData.del || [],
      };
      await budgetTrackerService.saveItemWithScheduleReset(itemToSave, true);
    } else {
      // Normal save (no significant schedule change)
      const itemToSave = {
        ...baseItem,
        res: formData.res || [],
        del: formData.del || [],
      };
      await budgetTrackerService.saveItem(itemToSave, true);
    }

    // Mark that we just saved to prevent duplicate check false positives
    setJustSaved(true);

    onClose();
  };

  const handleSave = async () => {
    try {
      setIsSaving(true);
      // Clear any duplicate error immediately to prevent flash during save
      setIsDuplicateName(false);
      await handleFormSave();
    } finally {
      setIsSaving(false);
    }
  };

  // Handle delete item
  const handleDeleteItem = () => {
    setShowDeleteConfirmDialog(true);
  };

  const handleDeleteConfirmDialogClose = () => {
    setShowDeleteConfirmDialog(false);
  };

  const handleDeleteConfirm = async () => {
    try {
      setIsSaving(true);
      await budgetTrackerService.deleteItem(item!.id);
      setShowDeleteConfirmDialog(false);
      onClose();
    } catch (error) {
      console.error('Error deleting item:', error);
      await presentToast({
        message: `Error deleting item: ${error instanceof Error ? error.message : 'Unknown error'}`,
        color: 'danger',
        duration: 3000,
      });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      onSave={handleSave}
      title={`${isEditing ? 'Edit' : 'Add'} Item`}
      isSaving={isSaving}
      isValid={isFormValid}
    >
      <IonContent ref={contentRef} className="item-edit-modal">
        {/* Item Details Form */}
        <IonList className="eb-form" inset={true}>
          <IonItem>
            <div style={{ width: '100%' }}>
              <FieldLabel
                label="Item Name"
                required={true}
                info="Name displayed in planner grid/calendar, history, charts, etc."
                infoTriggerId="item-name-info"
              />
              <IonInput
              className="no-underline"
              value={formData.nm}
              onIonInput={(e) => {
                console.log(
                  JSON.stringify({
                    event: 'ItemEditModal:nameInput',
                    value: e.detail.value,
                    timestamp: new Date().toISOString(),
                  }),
                );
                setFormData((prev) => ({ ...prev, nm: e.detail.value! }));
                setTouched((prev) => ({ ...prev, nm: true }));
              }}
              onIonBlur={() => setTouched((prev) => ({ ...prev, nm: true }))}
              placeholder="Enter item name"
              maxlength={50}
              counterFormatter={(inputLength, maxLength) =>
                `${inputLength} / ${maxLength}`
              }
              required={true}
              disabled={isSaving}
              autofocus={true}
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
                show={touched.nm && (!formData.nm.trim() || isDuplicateName)}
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
            </div>
          </IonItem>

          <IonItem>
            <div style={{ width: '100%' }}>
              <FieldLabel
                label="Category"
                required={true}
              />
              <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                marginTop: '8px',
              }}
            >
              {formData.cat &&
                categories.find((c) => c.id === formData.cat) && (
                  <Icon
                    icon={
                      categories.find((c) => c.id === formData.cat)?.icn ||
                      'FolderKanban'
                    }
                    color={
                      categories.find((c) => c.id === formData.cat)?.clr ||
                      'white'
                    }
                    backgroundColor={
                      categories.find((c) => c.id === formData.cat)?.bg ||
                      'navy'
                    }
                    border={true}
                    useCssBorderColor={true}
                  />
                )}
              <IonSelect
                interface="popover"
                value={formData.cat}
                onIonChange={(e) => {
                  setFormData((prev) => ({ ...prev, cat: e.detail.value! }));
                  setTouched((prev) => ({ ...prev, cat: true, nm: true }));
                }}
                disabled={isSaving}
                placeholder="Select category"
                style={{ flex: 1 }}
              >
                {categories.map((category) => (
                  <IonSelectOption key={category.id} value={category.id}>
                    {category.nm}
                  </IonSelectOption>
                ))}
              </IonSelect>
            </div>
            <FormError message="Required" show={touched.cat && !formData.cat} />
            </div>
          </IonItem>

          <IonItem>
            <div style={{ width: '100%' }}>
              <FieldLabel
                label="Account"
                required={true}
              />
              <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                marginTop: '8px',
              }}
            >
              {formData.act && accounts.find((a) => a.id === formData.act) && (
                <Icon
                  icon={
                    accounts.find((a) => a.id === formData.act)?.icn || 'Wallet'
                  }
                  color={
                    accounts.find((a) => a.id === formData.act)?.clr || 'white'
                  }
                  backgroundColor={
                    accounts.find((a) => a.id === formData.act)?.bg || 'green'
                  }
                  border={true}
                  useCssBorderColor={true}
                />
              )}
              <IonSelect
                interface="popover"
                value={formData.act}
                onIonChange={(e) => {
                  setFormData((prev) => ({ ...prev, act: e.detail.value! }));
                  setTouched((prev) => ({ ...prev, act: true }));
                }}
                disabled={isSaving}
                placeholder="Select account"
                style={{ flex: 1 }}
              >
                {accounts.map((account) => (
                  <IonSelectOption key={account.id} value={account.id}>
                    {account.nm}
                  </IonSelectOption>
                ))}
              </IonSelect>
            </div>
            <FormError message="Required" show={touched.act && !formData.act} />
            </div>
          </IonItem>

          <CheckboxSelector
            label="Auto Pay"
            checked={formData.auto}
            onToggle={(checked) =>
              setFormData((prev) => ({ ...prev, auto: checked }))
            }
          />

          <IonItem
            lines="none"
            className="checkbox-selector"
            button={true}
            onClick={() =>
              setFormData((prev) => ({
                ...prev,
                trk: !prev.trk,
              }))
            }
          >
            <div className="checkbox-container">
              <IonLabel className="checkbox-label">
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '9px',
                  }}
                >
                  <span>Track actual spending</span>
                  <InfoPopover
                    content="Add transactions manually or use AI to match from bank statements. Track spending to see when you've met or exceeded your budgeted amount."
                    triggerId="track-spending-info"
                    iconSize={25}
                  />
                </div>
              </IonLabel>
              <IonCheckbox
                checked={formData.trk || false}
                onIonChange={(e) => {
                  e.stopPropagation();
                  setFormData((prev) => ({
                    ...prev,
                    trk: e.detail.checked,
                  }));
                }}
                onClick={(e) => e.stopPropagation()}
                disabled={isSaving}
              />
            </div>
          </IonItem>

          <IonItem>
            <div style={{ width: '100%' }}>
              <FieldLabel
                label="Notes (optional)"
                required={false}
              />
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
                  {formatScheduleSummary(schedule, currency, index)}
                </IonLabel>
                <IonButtons slot="end">
                  <IonButton
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDeleteSchedule(index);
                    }}
                    fill="clear"
                    color="danger"
                  >
                    <IonIcon icon={trash} slot="icon-only" />
                  </IonButton>
                </IonButtons>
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
                />
              </div>
            </IonAccordion>
          ))}
        </IonAccordionGroup>

        <IonItem
          lines="none"
          button
          onClick={handleAddSchedule}
          className="add-schedule-item"
        >
          <IonIcon icon={add} slot="start" />
          <IonLabel>Add Schedule</IonLabel>
        </IonItem>

        {/* Delete Item Button - only show when editing */}
        {isEditing && (
          <div className="ion-padding" style={{ marginTop: '16px' }}>
            <IonButton
              expand="block"
              fill="clear"
              color="danger"
              onClick={handleDeleteItem}
              disabled={isSaving}
            >
              <IonIcon icon={trash} slot="start" />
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
    </StandardModalLayout>
  );
};

export default ItemEditModal;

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
import { add, alertCircle, chevronDown } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import FieldLabel from '@/core/components/FieldLabel';
import { useApp } from '@/core/features/app/contexts/AppContext';
import {
  Item,
  Account,
  Category,
} from '@my-eb-app/shared/types/budget-tracker';
import type { ScheduleBase } from '@my-eb-app/shared/schemas';
import { formatScheduleSummary } from '@/features/budget-tracker/utils/ScheduleUtils';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import ScheduleForm from '@/features/budget-tracker/items-mgmt/components/ScheduleForm';
import ScheduleChangeDialog from '@/features/budget-tracker/items-mgmt/components/ScheduleChangeDialog';
import ItemDeleteConfirmDialog from '@/features/budget-tracker/items-mgmt/components/ItemDeleteConfirmDialog';
import FormError from '@/core/components/FormError';
import './ItemEditModal.scss';
import { DateUtils } from '@my-eb-app/shared';
import { useBudgetPermission } from '@/features/budget-tracker/hooks/useBudgetPermission';

interface FormData {
  id: string;
  bgt: string;
  nm: string;
  des: string;
  act: string;
  cat: string;
  xfr?: string; // Transfer destination account (only for Transfer-type items)
  auto: boolean;
  sort: number;
  bnk?: string; // Premium feature - bank statement name
  trk?: boolean; // Track actual spending against budget
  sch: ScheduleBase[];
  res?: number[];
  del?: number[];
  needsClearChanges?: boolean;
  hasSignificantScheduleChange?: boolean;
}

interface TouchedFields {
  nm: boolean;
  cat: boolean;
  act: boolean;
  xfr: boolean;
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
  xfr: undefined,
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
  const { isReadOnly } = useBudgetPermission();
  const [user, setUser] = useState<any>(null);
  const isPremium = user?.subscription?.status === 'premium';
  const [presentToast] = useIonToast();
  const [isEditing, setIsEditing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isFormInitialized, setIsFormInitialized] = useState(false);
  const [formData, setFormData] = useState<FormData>(defaultItem);
  const [touched, setTouched] = useState<TouchedFields>({
    nm: false,
    cat: false,
    act: false,
    xfr: false,
  });
  const [scheduleValidationErrors, setScheduleValidationErrors] = useState<{
    [key: number]: ScheduleValidationErrors;
  }>({});
  const [hasAttemptedSave, setHasAttemptedSave] = useState(false);
  const contentRef = useRef<HTMLIonContentElement>(null);
  const accordionGroup = useRef<HTMLIonAccordionGroupElement>(null);
  const firstInputRef = useRef<HTMLIonInputElement>(null);
  const isClosingRef = useRef(false);
  const [isDuplicateName, setIsDuplicateName] = useState(false);
  const [loadedItems, setLoadedItems] = useState<Item[]>([]);
  const [justSaved, setJustSaved] = useState(false);

  // Subscribe to items directly from service
  useEffect(() => {
    const subscription = budgetTrackerService.items$.subscribe((itemList) => {
      setLoadedItems(itemList || []);
    });
    return () => {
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

  // Focus name input when modal opens (with slight delay for modal animation)
  useEffect(() => {
    if (isOpen && !isReadOnly) {
      const timer = setTimeout(() => {
        firstInputRef.current?.setFocus();
      }, 300);
      return () => clearTimeout(timer);
    }
  }, [isOpen, isReadOnly]);

  // Use loadedItems if items prop is empty
  const itemsToCheck = items.length > 0 ? items : loadedItems;

  // Schedule change dialog state
  const [showScheduleChangeDialog, setShowScheduleChangeDialog] =
    useState(false);

  // Item delete confirmation dialog state
  const [showDeleteConfirmDialog, setShowDeleteConfirmDialog] = useState(false);

  // Reset form when props change
  useEffect(() => {
    if (isOpen) {
      isClosingRef.current = false; // Reset the closing flag when modal opens
      setIsFormInitialized(false); // Reset initialization flag
      setIsSaving(false); // Reset saving state
      if (item) {
        console.log('*** ItemEditModal: Opening modal with item:', {
          id: item.id,
          nm: item.nm,
          xfr: item.xfr,
          act: item.act,
          cat: item.cat,
        });
        setIsEditing(true);
        const initialFormData = {
          id: item.id,
          bgt: item.bgt,
          nm: item.nm,
          des: item.des || '',
          act: item.act,
          cat: item.cat,
          xfr: item.xfr,
          auto: item.auto,
          sort: item.sort,
          bnk: item.bnk || '',
          trk: item.trk || false,
          sch: item.sch ? [...item.sch] : [], // Make a shallow copy of the array
          res: item.res ? [...item.res] : [], // Make a shallow copy
          del: item.del ? [...item.del] : [], // Make a shallow copy
        };
        console.log('*** ItemEditModal: Initial form data set:', {
          xfr: initialFormData.xfr,
          act: initialFormData.act,
        });
        setFormData(initialFormData);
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
        xfr: false,
      });
      setScheduleValidationErrors({});
      setHasAttemptedSave(false);
      setIsDuplicateName(false);
      setJustSaved(false);
      // Mark form as initialized after a brief delay to ensure state updates are complete
      setTimeout(() => setIsFormInitialized(true), 50);
    } else {
      // Modal is closing - reset all validation state
      setTouched({
        nm: false,
        cat: false,
        act: false,
        xfr: false,
      });
      setIsDuplicateName(false);
      if (justSaved) {
        // Clear the flag when modal closes after a save
        setJustSaved(false);
      }
    }
  }, [item, item?.nm, isOpen, justSaved]);

  // Check for duplicate name across all items
  useEffect(() => {
    // Skip validation when modal is not open, just saved, or currently saving
    if (!isOpen || justSaved || isSaving) {
      return;
    }

    // Only check for duplicates if we have a name
    if (!formData.nm?.trim()) {
      setIsDuplicateName(false);
      return;
    }

    const duplicate = itemsToCheck.some((i) => {
      // Skip if it's the same item we're editing
      if (isEditing && i.id === item?.id) return false;

      // Skip optimistically-added items with temp IDs
      if (i.id.startsWith('temp-')) return false;

      // Check if name matches (case-insensitive)
      return i.nm.toLowerCase() === formData.nm.trim().toLowerCase();
    });

    setIsDuplicateName(duplicate);
  }, [formData.nm, itemsToCheck, isEditing, item, justSaved, isSaving, isOpen]);

  const scrollToAccordion = (id: string) => {
    setTimeout(() => {
      const element = document.getElementById(id);
      if (element) {
        element.scrollIntoView({ behavior: 'smooth' });
      }
    }, 100);
  };

  const handleAddSchedule = () => {
    const newSchedule: ScheduleBase = {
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

  const handleScheduleChange = (index: number, schedule: ScheduleBase) => {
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
    oldSchedule: ScheduleBase,
    newSchedule: ScheduleBase,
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
      const areEqual = DateUtils.compare(oldSchedule.on, newSchedule.on) === 0;
      if (!areEqual) return true;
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

  // Check if any fields have changed when editing
  const hasFieldChanges = (() => {
    // Don't check for changes until form is initialized
    if (!isFormInitialized) {
      return false;
    }

    if (!isEditing || !item) {
      // For new items, we don't need to check for changes
      return true;
    }

    // Normalize values for comparison to handle undefined/null vs empty string
    const normalizeString = (val: string | null | undefined): string => val || '';
    const normalizeBool = (val: boolean | null | undefined): boolean => val || false;

    // Check each field for changes
    const nameChanged = formData.nm.trim() !== item.nm.trim();
    const descChanged =
      normalizeString(formData.des).trim() !== normalizeString(item.des).trim();
    const accountChanged = formData.act !== item.act;
    const categoryChanged = formData.cat !== item.cat;
    const autoPayChanged = formData.auto !== item.auto;
    const trackSpendingChanged =
      normalizeBool(formData.trk) !== normalizeBool(item.trk);
    const bankNameChanged =
      normalizeString(formData.bnk).trim() !== normalizeString(item.bnk).trim();

    // Convert both to comparable strings, handling Timestamp objects and property ordering
    const serializeSchedule = (sch: any[]) => {
      if (!sch || !Array.isArray(sch)) return '[]';

      return JSON.stringify(
        sch.map((s) => {
          // Create a normalized object with consistent property order
          const normalized: any = {};

          // Add properties in a consistent order
          if (s.amt !== undefined) normalized.amt = s.amt;
          if (s.rep !== undefined) normalized.rep = s.rep;
          if (s.weekly !== undefined) normalized.weekly = s.weekly;
          if (s.evy !== undefined) normalized.evy = s.evy;

          // Handle Timestamp fields
          if (s.beg) {
            normalized.beg = s.beg.toMillis ? s.beg.toMillis() : s.beg;
          }
          if (s.end) {
            normalized.end = s.end.toMillis ? s.end.toMillis() : s.end;
          }

          // Handle arrays
          if (s.dts !== undefined) normalized.dts = s.dts;
          if (s.wks !== undefined) normalized.wks = s.wks;

          // Don't include hasEnd as it's computed, not stored
          // Skip any other undefined or computed properties

          return normalized;
        }),
      );
    };

    const schedulesChanged =
      serializeSchedule(formData.sch) !== serializeSchedule(item.sch);

    const hasChanges =
      nameChanged ||
      descChanged ||
      accountChanged ||
      categoryChanged ||
      autoPayChanged ||
      trackSpendingChanged ||
      bankNameChanged ||
      schedulesChanged;

    return hasChanges;
  })();

  // Compute form validity - only validate when form is initialized
  const selectedCategory = categories.find(c => c.id === formData.cat);
  const isTransferType = selectedCategory?.typ === 'T';

  const isFormValid = isFormInitialized
    ? !!formData.nm?.trim() &&
      !!formData.act &&
      !!formData.cat &&
      formData.sch.length > 0 &&
      !isDuplicateName &&
      allSchedulesValid() &&
      hasFieldChanges &&
      // Transfer validation: require xfr and ensure source ≠ destination
      (!isTransferType || (!!formData.xfr && formData.act !== formData.xfr))
    : false;

  // Validate the form before saving
  const validateForm = async (): Promise<boolean> => {
    // Mark that we've attempted to save
    setHasAttemptedSave(true);

    // Mark all fields as touched when attempting to save
    setTouched({
      nm: true,
      cat: true,
      act: true,
      xfr: true,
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
      xfr: formData.xfr,
      auto: formData.auto,
      sort: isEditing ? item!.sort : (itemsToCheck.length > 0 ? Math.max(...itemsToCheck.map(i => i.sort)) + 1 : 100),
      bnk: formData.bnk?.trim() || undefined, // Premium feature - bank statement name
      trk: formData.trk || false,
      sch: formData.sch as any, // Type cast: schedules without IDs will get IDs from the database
      account,
      category,
      upd: new Date().toISOString(),
    };

    // Mark that we just saved to prevent duplicate check false positives
    setJustSaved(true);

    // Reset validation state BEFORE closing to prevent errors from showing
    setTouched({
      nm: false,
      cat: false,
      act: false,
      xfr: false,
    });
    setIsDuplicateName(false);
    isClosingRef.current = true;

    onClose();

    // Defer heavy lifting to allow modal to close smoothly first
    setTimeout(async () => {
      try {
        // Apply the chosen strategy
        if (
          strategy === 'freshStart' &&
          formData.hasSignificantScheduleChange
        ) {
          // Clear res and del arrays for fresh start
          const itemToSave = { ...baseItem, res: [], del: [] };
          await budgetTrackerService.saveItemWithScheduleReset(
            itemToSave,
            true,
          );
        } else if (strategy === 'preserveSequence') {
          // Keep existing res and del arrays but clear event changes
          const itemToSave = {
            ...baseItem,
            res: formData.res || [],
            del: formData.del || [],
          };
          await budgetTrackerService.saveItemWithScheduleReset(
            itemToSave,
            true,
          );
        } else {
          // Normal save (no significant schedule change)
          const itemToSave = {
            ...baseItem,
            res: formData.res || [],
            del: formData.del || [],
          };
          await budgetTrackerService.saveItem(itemToSave, true);
        }
      } catch (error) {
        console.error('Background save item failed:', error);
      }
    }, 50);
  };

  const handleSave = async () => {
    try {
      setIsSaving(true);
      // Clear any duplicate error immediately to prevent flash during save
      setIsDuplicateName(false);
      await handleFormSave();
    } catch (error) {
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
      setShowDeleteConfirmDialog(false);
      isClosingRef.current = true;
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

  const handleModalClose = () => {
    // Set ref immediately (synchronous) to prevent validation errors during close
    isClosingRef.current = true;

    // Reset validation state
    setTouched({
      nm: false,
      cat: false,
      act: false,
      xfr: false,
    });
    setIsDuplicateName(false);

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
          {/* Item Details Form */}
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
                  setTouched((prev) => ({ ...prev, nm: true }));
                }}
                onIonBlur={() => {
                  // Don't mark as touched on blur - only on input
                  // This prevents validation errors when clicking close button causes blur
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
                show={!isClosingRef.current && isOpen && touched.nm && (!formData.nm.trim() || isDuplicateName)}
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
                <div style={{ padding: '10px 0', fontSize: '16px' }}>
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
              {isReadOnly ? (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    padding: '10px 0',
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
                  <span style={{ fontSize: '16px' }}>
                    {categories.find((c) => c.id === formData.cat)?.nm || 'N/A'}
                  </span>
                </div>
              ) : (
                <>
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
                      interface="alert"
                      value={formData.cat}
                      onIonChange={(e) => {
                        const selectedCategoryId = e.detail.value!;
                        const selectedCategory = categories.find(c => c.id === selectedCategoryId);

                        setFormData((prev) => ({
                          ...prev,
                          cat: selectedCategoryId,
                          // Clear transfer account if switching away from Transfer type
                          xfr: selectedCategory?.typ === 'T' ? prev.xfr : undefined,
                        }));
                        setTouched((prev) => ({ ...prev, cat: true }));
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
                  <FormError
                    message="Required"
                    show={!isClosingRef.current && isOpen && touched.cat && !formData.cat}
                  />
                </>
              )}
            </div>
          </IonItem>

          {/* Conditional Account Fields: Show 1 field for Income/Expense, 2 fields for Transfer */}
          {categories.find(c => c.id === formData.cat)?.typ === 'T' ? (
            // TRANSFER: Show "From Account" and "To Account"
            <>
              <IonItem>
                <div style={{ width: '100%' }}>
                  <FieldLabel label="From Account" required={!isReadOnly} />
                  {isReadOnly ? (
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '8px',
                        padding: '10px 0',
                      }}
                    >
                      {formData.act &&
                        accounts.find((a) => a.id === formData.act) && (
                          <Icon
                            icon={
                              accounts.find((a) => a.id === formData.act)?.icn ||
                              'Wallet'
                            }
                            color={
                              accounts.find((a) => a.id === formData.act)?.clr ||
                              'white'
                            }
                            backgroundColor={
                              accounts.find((a) => a.id === formData.act)?.bg ||
                              'green'
                            }
                            border={true}
                            useCssBorderColor={true}
                          />
                        )}
                      <span style={{ fontSize: '16px' }}>
                        {accounts.find((a) => a.id === formData.act)?.nm || 'N/A'}
                      </span>
                    </div>
                  ) : (
                    <>
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '8px',
                          marginTop: '8px',
                        }}
                      >
                        {formData.act &&
                          accounts.find((a) => a.id === formData.act) && (
                            <Icon
                              icon={
                                accounts.find((a) => a.id === formData.act)?.icn ||
                                'Wallet'
                              }
                              color={
                                accounts.find((a) => a.id === formData.act)?.clr ||
                                'white'
                              }
                              backgroundColor={
                                accounts.find((a) => a.id === formData.act)?.bg ||
                                'green'
                              }
                              border={true}
                              useCssBorderColor={true}
                            />
                          )}
                        <IonSelect
                          interface="alert"
                          value={formData.act}
                          onIonChange={(e) => {
                            setFormData((prev) => ({ ...prev, act: e.detail.value! }));
                            setTouched((prev) => ({ ...prev, act: true }));
                          }}
                          disabled={isSaving}
                          placeholder="Select source account"
                          style={{ flex: 1 }}
                        >
                          {accounts
                            .filter((account) => !formData.xfr || account.id !== formData.xfr)
                            .map((account) => (
                              <IonSelectOption key={account.id} value={account.id}>
                                {account.nm}
                              </IonSelectOption>
                            ))}
                        </IonSelect>
                      </div>
                      <FormError
                        message="Required"
                        show={!isClosingRef.current && isOpen && touched.act && !formData.act}
                      />
                    </>
                  )}
                </div>
              </IonItem>

              <IonItem>
                <div style={{ width: '100%' }}>
                  <FieldLabel label="To Account" required={!isReadOnly} />
                  {isReadOnly ? (
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '8px',
                        padding: '10px 0',
                      }}
                    >
                      {formData.xfr &&
                        accounts.find((a) => a.id === formData.xfr) && (
                          <Icon
                            icon={
                              accounts.find((a) => a.id === formData.xfr)?.icn ||
                              'Wallet'
                            }
                            color={
                              accounts.find((a) => a.id === formData.xfr)?.clr ||
                              'white'
                            }
                            backgroundColor={
                              accounts.find((a) => a.id === formData.xfr)?.bg ||
                              'green'
                            }
                            border={true}
                            useCssBorderColor={true}
                          />
                        )}
                      <span style={{ fontSize: '16px' }}>
                        {accounts.find((a) => a.id === formData.xfr)?.nm || 'N/A'}
                      </span>
                    </div>
                  ) : (
                    <>
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '8px',
                          marginTop: '8px',
                        }}
                      >
                        {formData.xfr &&
                          accounts.find((a) => a.id === formData.xfr) && (
                            <Icon
                              icon={
                                accounts.find((a) => a.id === formData.xfr)?.icn ||
                                'Wallet'
                              }
                              color={
                                accounts.find((a) => a.id === formData.xfr)?.clr ||
                                'white'
                              }
                              backgroundColor={
                                accounts.find((a) => a.id === formData.xfr)?.bg ||
                                'green'
                              }
                              border={true}
                              useCssBorderColor={true}
                            />
                          )}
                        <IonSelect
                          interface="alert"
                          value={formData.xfr}
                          onIonChange={(e) => {
                            setFormData((prev) => ({ ...prev, xfr: e.detail.value! }));
                            setTouched((prev) => ({ ...prev, xfr: true }));
                          }}
                          disabled={isSaving}
                          placeholder="Select destination account"
                          style={{ flex: 1 }}
                        >
                          {accounts
                            .filter((account) => !formData.act || account.id !== formData.act)
                            .map((account) => (
                              <IonSelectOption key={account.id} value={account.id}>
                                {account.nm}
                              </IonSelectOption>
                            ))}
                        </IonSelect>
                      </div>
                      <FormError
                        message="Required"
                        show={!isClosingRef.current && isOpen && touched.xfr && !formData.xfr}
                      />
                      {formData.act && formData.xfr && formData.act === formData.xfr && (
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
            // INCOME/EXPENSE: Show single "Account" field
            <IonItem>
              <div style={{ width: '100%' }}>
                <FieldLabel label="Account" required={!isReadOnly} />
                {isReadOnly ? (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                      padding: '10px 0',
                    }}
                  >
                    {formData.act &&
                      accounts.find((a) => a.id === formData.act) && (
                        <Icon
                          icon={
                            accounts.find((a) => a.id === formData.act)?.icn ||
                            'Wallet'
                          }
                          color={
                            accounts.find((a) => a.id === formData.act)?.clr ||
                            'white'
                          }
                          backgroundColor={
                            accounts.find((a) => a.id === formData.act)?.bg ||
                            'green'
                          }
                          border={true}
                          useCssBorderColor={true}
                        />
                      )}
                    <span style={{ fontSize: '16px' }}>
                      {accounts.find((a) => a.id === formData.act)?.nm || 'N/A'}
                    </span>
                  </div>
                ) : (
                  <>
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '8px',
                        marginTop: '8px',
                      }}
                    >
                      {formData.act &&
                        accounts.find((a) => a.id === formData.act) && (
                          <Icon
                            icon={
                              accounts.find((a) => a.id === formData.act)?.icn ||
                              'Wallet'
                            }
                            color={
                              accounts.find((a) => a.id === formData.act)?.clr ||
                              'white'
                            }
                            backgroundColor={
                              accounts.find((a) => a.id === formData.act)?.bg ||
                              'green'
                            }
                            border={true}
                            useCssBorderColor={true}
                          />
                        )}
                      <IonSelect
                        interface="alert"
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
                    <FormError
                      message="Required"
                      show={!isClosingRef.current && isOpen && touched.act && !formData.act}
                    />
                  </>
                )}
              </div>
            </IonItem>
          )}

          <IonItem>
            <div style={{ width: '100%' }}>
              <FieldLabel label="Auto Pay" required={false} />
              <IonCheckbox
                checked={formData.auto}
                onIonChange={(e) =>
                  setFormData((prev) => ({ ...prev, auto: e.detail.checked }))
                }
                disabled={isSaving || isReadOnly}
                aria-label="Auto Pay"
                style={
                  {
                    '--size': '32px',
                    '--border-radius': '8px',
                    '--border-width': '2px',
                    minWidth: '44px',
                    minHeight: '44px',
                  } as React.CSSProperties
                }
              />
            </div>
          </IonItem>

          <IonItem>
            <div style={{ width: '100%' }}>
              <FieldLabel
                label="Track actual spending"
                required={false}
                info="Add transactions manually or use AI to match from bank statements. Track spending to see when you've met or exceeded your budgeted amount."
                infoTriggerId="track-spending-info"
              />
              <IonCheckbox
                checked={formData.trk || false}
                onIonChange={(e) => {
                  setFormData((prev) => ({
                    ...prev,
                    trk: e.detail.checked,
                  }));
                }}
                disabled={isSaving || isReadOnly}
                aria-label="Track actual spending"
                style={
                  {
                    '--size': '32px',
                    '--border-radius': '8px',
                    '--border-width': '2px',
                    minWidth: '44px',
                    minHeight: '44px',
                  } as React.CSSProperties
                }
              />
            </div>
          </IonItem>

          <IonItem>
            <div style={{ width: '100%' }}>
              <FieldLabel label="Notes (optional)" required={false} />
              {isReadOnly ? (
                <div style={{ padding: '10px 0', fontSize: '16px' }}>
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
                        handleDeleteSchedule(index);
                      }}
                      fill="clear"
                      color="danger"
                    >
                      <IonIcon className="lucide-icon" src="/assets/icons/trash.svg" slot="icon-only" />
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
                />
              </div>
            </IonAccordion>
          ))}
        </IonAccordionGroup>

        {!isReadOnly && (
          <IonItem
            lines="none"
            button
            onClick={handleAddSchedule}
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
              <IonIcon className="lucide-icon" slot="start" src="/assets/icons/trash.svg" />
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

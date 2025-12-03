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
import { formatScheduleSummary } from '@/features/budget-tracker/utils/ScheduleUtils';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import ScheduleForm from '@/features/budget-tracker/items-mgmt/components/ScheduleForm';
import ScheduleChangeDialog from '@/features/budget-tracker/items-mgmt/components/ScheduleChangeDialog';
import ItemDeleteConfirmDialog from '@/features/budget-tracker/items-mgmt/components/ItemDeleteConfirmDialog';
import FormError from '@/core/components/FormError';
import './ItemEditModal.scss';
import { useBudgetPermission } from '@/features/budget-tracker/hooks/useBudgetPermission';
import { useItemForm } from '../hooks/useItemForm';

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
  const [presentToast] = useIonToast();
  const [isSaving, setIsSaving] = useState(false);
  const [loadedItems, setLoadedItems] = useState<Item[]>([]);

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
  const [showScheduleChangeDialog, setShowScheduleChangeDialog] = useState(false);
  const [showDeleteConfirmDialog, setShowDeleteConfirmDialog] = useState(false);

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
      sort: isEditing ? item!.sort : (itemsToCheck.length > 0 ? Math.max(...itemsToCheck.map(i => i.sort)) + 1 : 100),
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
        if (strategy === 'freshStart' && formData.hasSignificantScheduleChange) {
          const itemToSave = { ...baseItem, res: [], del: [] };
          await budgetTrackerService.saveItemWithScheduleReset(itemToSave, true);
        } else if (strategy === 'preserveSequence') {
          const itemToSave = {
            ...baseItem,
            res: formData.res || [],
            del: formData.del || [],
          };
          await budgetTrackerService.saveItemWithScheduleReset(itemToSave, true);
        } else {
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
                          xfr: selectedCategory?.typ === 'T' ? prev.xfr : undefined,
                        }));
                        markTouched('cat');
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
          {isTransferType ? (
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
                            markTouched('act');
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
                            markTouched('xfr');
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
                          markTouched('act');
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

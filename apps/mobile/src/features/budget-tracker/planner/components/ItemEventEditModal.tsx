import React, { useState, useEffect } from 'react';
import {
  IonContent,
  IonList,
  IonItem,
  IonLabel,
  IonInput,
  IonSelect,
  IonSelectOption,
  IonTextarea,
  IonDatetime,
  IonDatetimeButton,
  IonModal,
  IonButton,
  IonIcon,
  IonPopover,
  useIonToast,
  IonText,
} from '@ionic/react';
import { trash, informationCircle } from 'ionicons/icons';
import { Timestamp } from 'firebase/firestore';
import { useApp } from '@/core/features/app/contexts/AppContext';
import {
  ItemEvent,
  ItemEventStatus,
  Account,
  Category,
  ItemEventChange,
  Item,
} from '@/features/budget-tracker/types';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import FormError from '@/core/components/FormError';
import CurrencyInput from '@/core/components/CurrencyInput';
import RadioSelector from '@/core/components/RadioSelector';
import { NumberUtils } from '@/core/utils/NumberUtils';
import { DateUtils } from '@/core/utils/DateUtils';
import ItemEventDeleteConfirmDialog from './ItemEventDeleteConfirmDialog';
import './ItemEventEditModal.scss';

interface FormData {
  nm: string;
  amt: string; // Changed to string for CurrencyInput
  payOn: string; // ISO date string
  act: string;
  cat: string;
  sts: ItemEventStatus;
  des: string;
}

interface TouchedFields {
  nm: boolean;
  amt: boolean;
  payOn: boolean;
  act: boolean;
  cat: boolean;
}

interface ItemEventEditModalProps {
  isOpen: boolean;
  onClose: () => void;
  itemEvent?: ItemEvent;
  accounts: Account[];
  categories: Category[];
  onEditItem?: (item: Item) => void;
}

/**
 * Handles saving or deleting item event changes based on what overrides remain
 */
const handleItemEventChanges = async (
  change: Partial<ItemEventChange>,
  itemEvent: ItemEvent,
  budgetTrackerService: any,
): Promise<void> => {
  // Always add required fields to properly evaluate what remains
  change.budgetId = itemEvent.item.bgt;
  change.itemId = itemEvent.item.id;
  change.pos = itemEvent.pos;
  if (itemEvent.change?.id) {
    change.id = itemEvent.change.id;
  }

  // Check if change only contains required fields (no actual overrides)
  const requiredFields = ['budgetId', 'itemId', 'pos', 'id'];
  const hasActualChanges = Object.keys(change).some(
    (key) => !requiredFields.includes(key),
  );

  if (!hasActualChanges && itemEvent.change) {
    // Delete the change entirely since no overrides are needed
    await budgetTrackerService.deleteChangeForItemEvent(
      itemEvent.item.id,
      itemEvent.pos,
    );
  } else if (hasActualChanges) {
    // Save the change with overrides
    await budgetTrackerService.saveItemEventChange(itemEvent, change);
  }
  // If no actual changes and no existing change, do nothing
};

const ItemEventEditModal: React.FC<ItemEventEditModalProps> = ({
  isOpen,
  onClose,
  itemEvent,
  accounts,
  categories,
  onEditItem,
}) => {
  const { budgetTrackerService, currency } = useApp();
  const [presentToast] = useIonToast();
  const [isSaving, setIsSaving] = useState(false);
  const [showStatusPopover, setShowStatusPopover] = useState(false);
  const [formData, setFormData] = useState<FormData>({
    nm: '',
    amt: '',
    payOn: '',
    act: '',
    cat: '',
    sts: ItemEventStatus.Scheduled,
    des: '',
  });
  const [touched, setTouched] = useState<TouchedFields>({
    nm: false,
    amt: false,
    payOn: false,
    act: false,
    cat: false,
  });
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

  // Reset form when modal opens
  useEffect(() => {
    if (isOpen) {
      if (itemEvent) {
        const formattedAmt = NumberUtils.formatCurrency(
          itemEvent.amt,
          currency,
        ); // Use effective amount

        setFormData({
          nm: itemEvent.nm, // Use effective name (already has changes applied)
          amt: formattedAmt, // Use effective amount (already has changes applied)
          payOn: itemEvent.payOn.toDate().toISOString(), // Use effective payOn (already has changes applied)
          act: itemEvent.item.account.id, // Use effective account (already has changes applied)
          cat: itemEvent.item.category.id, // Use effective category (already has changes applied)
          sts: itemEvent.sts, // Use effective status (already has changes applied)
          des: itemEvent.des || '', // Use effective description (already has changes applied)
        });
      } else {
        // Reset to default form data when no itemEvent
        setFormData({
          nm: '',
          amt: '',
          payOn: '',
          act: '',
          cat: '',
          sts: ItemEventStatus.Scheduled,
          des: '',
        });
      }
      setTouched({
        nm: false,
        amt: false,
        payOn: false,
        act: false,
        cat: false,
      });
    }
  }, [itemEvent, isOpen, currency]);

  const validateForm = (): boolean => {
    setTouched({
      nm: true,
      amt: true,
      payOn: true,
      act: true,
      cat: true,
    });

    const isAmountValid =
      NumberUtils.validateCurrency(formData.amt, currency) === '';
    const amountValue = NumberUtils.currencyToMinorUnits(
      formData.amt,
      currency,
    );

    return (
      !!formData.nm.trim() &&
      isAmountValid &&
      amountValue > 0 &&
      !!formData.payOn &&
      !!formData.act &&
      !!formData.cat
    );
  };

  const handleSave = async () => {
    if (!itemEvent) {
      console.log('❌ SAVE FAILED: No itemEvent');
      return;
    }

    const isValid = validateForm();
    if (!isValid) {
      console.log('❌ SAVE FAILED: Form validation failed');
      return;
    }

    try {
      setIsSaving(true);

      const account = accounts.find((a) => a.id === formData.act);
      const category = categories.find((c) => c.id === formData.cat);

      if (!account || !category) {
        throw new Error('Invalid account or category selected');
      }

      // Check if user is resolving the item event
      const isResolving = formData.sts === ItemEventStatus.Resolved;

      // Start with existing change object to preserve fields like sort and payOn from dragging
      const change: Partial<ItemEventChange> = { ...itemEvent.change };

      // Compare form values against EFFECTIVE values to detect actual user changes
      // This preserves existing changes while only updating fields the user modified

      // Get original item values (without any changes applied)
      const originalItem = itemEvent.item;
      const originalSchedule = itemEvent.schedule;

      // Compare against effective item name
      // First check if user is reverting to original value
      const formName = (formData.nm || '').trim();
      const originalName = (originalItem.nm || '').trim();
      const effectiveName = (itemEvent.nm || '').trim();

      if (formName === originalName) {
        // User entered the original name - remove any existing override
        if (change.nm) {
          delete change.nm;
        }
      } else if (formName !== effectiveName) {
        // User entered a different name - add/update override
        change.nm = formName;
      }
      // If form matches effective and it's not the original, keep existing override

      // Compare against effective schedule amount
      const effectiveAmtFormatted = NumberUtils.formatCurrency(
        itemEvent.amt,
        currency,
      );
      const originalAmtFormatted = NumberUtils.formatCurrency(
        originalSchedule.amt,
        currency,
      );

      // First check if user is reverting to original value
      if (formData.amt === originalAmtFormatted) {
        // User entered the original amount - remove any existing override
        if (change.amt !== undefined) {
          delete change.amt;
        }
      } else if (formData.amt !== effectiveAmtFormatted) {
        // User entered a different amount - add/update override
        change.amt = NumberUtils.currencyToMinorUnits(formData.amt, currency);
      }
      // If form matches effective and it's not the original, keep existing override

      // Compare against current effective payOn date
      if (formData.payOn !== itemEvent.payOn.toDate().toISOString()) {
        // Check if user is actually reverting to the original date
        const formDateStartOfDay = DateUtils.getStartOfDaySeconds(
          Timestamp.fromDate(new Date(formData.payOn)),
        );
        const originalDateStartOfDay = DateUtils.getStartOfDaySeconds(
          itemEvent.dueOn,
        );

        if (formDateStartOfDay === originalDateStartOfDay) {
          // User changed back to original date, remove the payOn override
          if (change.payOn) {
            delete change.payOn;
          }
          // Also remove sort if it was set due to date change and we're back to original
          if (
            change.sort !== undefined &&
            change.sort !== itemEvent.item.sort
          ) {
            delete change.sort;
          }
        } else {
          // User is changing to a genuinely different date
          // Ensure the date is always normalized to noon UTC for consistency
          const payOnDate = new Date(formData.payOn);
          change.payOn = Timestamp.fromMillis(
            DateUtils.getStartOfDaySeconds(Timestamp.fromDate(payOnDate)) *
              1000,
          );

          // When date changes via form field, position item above first item on new date
          // This mimics dragging to the top of the new date group
          const currentEvents = budgetTrackerService.getCurrentItemEvents();

          // Find all events on the new date (excluding headers and the current event)
          const eventsOnNewDate = currentEvents.filter(
            (event) =>
              !event.header &&
              event.id !== itemEvent.id &&
              new Date((event as ItemEvent).payOn.toDate()).toDateString() ===
                payOnDate.toDateString(),
          ) as ItemEvent[];

          if (eventsOnNewDate.length > 0) {
            // Find the minimum sort value on the new date
            const minSort = Math.min(
              ...eventsOnNewDate.map((e) => e.sort || 0),
            );
            // Position this item above the first item (use small decrement like drag logic)
            change.sort = minSort - 0.5;
          } else {
            // If no events on new date, don't set sort override - let it use original item sort
            if (change.sort !== undefined) {
              delete change.sort;
            }
          }
        }
      }

      // Compare against effective item account ID
      // First check if user is reverting to original value
      if (formData.act === originalItem.act) {
        // User selected the original account - remove any existing override
        if (change.act) {
          delete change.act;
        }
      } else if (formData.act !== itemEvent.item.account.id) {
        // User selected a different account - add/update override
        change.act = formData.act;
      }
      // If form matches effective and it's not the original, keep existing override

      // Compare against effective item category ID
      // First check if user is reverting to original value
      if (formData.cat === originalItem.cat) {
        // User selected the original category - remove any existing override
        if (change.cat) {
          delete change.cat;
        }
      } else if (formData.cat !== itemEvent.item.category.id) {
        // User selected a different category - add/update override
        change.cat = formData.cat;
      }
      // If form matches effective and it's not the original, keep existing override

      // Compare against effective item description
      // First check if user is reverting to original value
      const formDescription = (formData.des || '').trim();
      const originalDescription = (originalItem.des || '').trim();
      const effectiveDescription = (itemEvent.des || '').trim();

      if (formDescription === originalDescription) {
        // User entered the original description - remove any existing override
        if (change.des !== undefined) {
          delete change.des;
        }
      } else if (formDescription !== effectiveDescription) {
        // User entered a different description - add/update override
        change.des = formDescription;
      }
      // If form matches effective and it's not the original, keep existing override

      // For non-resolving status changes, compare against original status (always Scheduled)
      if (!isResolving) {
        // First check if user is reverting to original value
        if (formData.sts === ItemEventStatus.Scheduled) {
          // User selected the original status - remove any existing override
          if (change.sts !== undefined) {
            delete change.sts;
          }
          // Also remove pdOn if it exists (was set when marking as Paid)
          if (change.pdOn !== undefined) {
            delete change.pdOn;
          }
        } else {
          // User selected a different status - add/update override
          change.sts = formData.sts;
        }
      }

      // Handle the save logic
      if (isResolving) {
        // If resolving, save any other field changes first, then resolve
        if (Object.keys(change).length > 0) {
          // Set required fields for the change
          change.budgetId = itemEvent.item.bgt;
          change.itemId = itemEvent.item.id;
          change.pos = itemEvent.pos;
          if (itemEvent.change?.id) {
            change.id = itemEvent.change.id;
          }

          // Save other changes first
          await budgetTrackerService.saveItemEventChange(itemEvent, change);
        }

        // Now resolve the item event
        await budgetTrackerService.resolveItemEvent();
      } else {
        // Standard save logic for non-resolving changes
        await handleItemEventChanges(change, itemEvent, budgetTrackerService);
      }

      // await presentToast({
      //   message: isResolving
      //     ? 'Item event resolved successfully'
      //     : 'Item event updated successfully',
      //   color: 'success',
      //   duration: 2000,
      // });

      onClose();
    } catch (error) {
      console.error('Error saving item event:', error);
      await presentToast({
        message: `Error updating item event: ${error instanceof Error ? error.message : 'Unknown error'}`,
        color: 'danger',
        duration: 3000,
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeleteEvent = async () => {
    if (!itemEvent) {
      return;
    }

    try {
      setIsSaving(true);
      await budgetTrackerService.deleteItemEvent(itemEvent);
      setShowDeleteConfirm(false);
      onClose();
    } catch (error) {
      console.error('Error deleting item event:', error);
      await presentToast({
        message: `Error deleting item event: ${error instanceof Error ? error.message : 'Unknown error'}`,
        color: 'danger',
        duration: 3000,
      });
    } finally {
      setIsSaving(false);
    }
  };

  const formatStatusLabel = (status: ItemEventStatus): string => {
    switch (status) {
      case ItemEventStatus.Scheduled:
        return 'Scheduled';
      case ItemEventStatus.Paid:
        return 'Paid/Spent';
      case ItemEventStatus.Resolved:
        return 'Resolved';
      default:
        return status;
    }
  };

  // Status options for RadioSelector
  const statusOptions = [
    {
      label: formatStatusLabel(ItemEventStatus.Scheduled),
      value: ItemEventStatus.Scheduled,
    },
    {
      label: formatStatusLabel(ItemEventStatus.Paid),
      value: ItemEventStatus.Paid,
    },
    {
      label: formatStatusLabel(ItemEventStatus.Resolved),
      value: ItemEventStatus.Resolved,
    },
  ];

  const handleStatusChange = (value: string) => {
    setFormData((prev) => ({ ...prev, sts: value as ItemEventStatus }));
  };

  const handleEditItem = () => {
    if (itemEvent && onEditItem) {
      onClose();
      onEditItem(itemEvent.item);
    }
  };

  if (!itemEvent) {
    return null;
  }

  return (
    <>
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      onSave={handleSave}
      title="Edit Item Event"
      isSaving={isSaving}
    >
      <IonContent>
        <IonList className="eb-form" inset={true}>
          <div className="top-row">
            <IonText
              color="success"
              className="ion-padding-horizontal occurrence-text"
              style={{ textAlign: 'center' }}
            >
              <span>Payment #{itemEvent.pos}</span>
            </IonText>

            <IonText
              color="primary"
              className="ion-padding-horizontal occurrence-text"
              style={{ textAlign: 'center' }}
            >
              <span
                style={{ textDecoration: 'underline', cursor: 'pointer' }}
                onClick={handleEditItem}
              >
                Edit parent item
              </span>
            </IonText>
          </div>
          <IonItem>
            <IonLabel position="stacked">
              Name <IonText color="danger">*</IonText>
            </IonLabel>
            <IonInput
              className="no-underline"
              value={formData.nm}
              onIonInput={(e) => {
                setFormData((prev) => ({ ...prev, nm: e.detail.value! }));
                setTouched((prev) => ({ ...prev, nm: true }));
              }}
              onIonBlur={() => setTouched((prev) => ({ ...prev, nm: true }))}
              placeholder="Enter name"
              maxlength={50}
              required={true}
              disabled={isSaving}
            />
            <FormError
              message="Required"
              show={touched.nm && !formData.nm.trim()}
            />
          </IonItem>

          <IonItem>
            <IonLabel position="stacked">
              Amount <IonText color="danger">*</IonText>
            </IonLabel>
            <CurrencyInput
              value={formData.amt}
              onIonChange={(e: CustomEvent<{ value: string }>) => {
                setFormData((prev) => ({ ...prev, amt: e.detail.value }));
              }}
              onIonBlur={() => setTouched((prev) => ({ ...prev, amt: true }))}
              required={true}
              disabled={isSaving}
              currency={currency}
              touched={touched.amt}
            />
          </IonItem>

          <IonItem className="datetime-field">
            <IonLabel position="stacked">
              Pay On <IonText color="danger">*</IonText>
            </IonLabel>
            <IonDatetimeButton
              datetime="payOn-datetime"
              onFocus={() => setTouched((prev) => ({ ...prev, payOn: true }))}
            />
            <FormError
              message="Required"
              show={touched.payOn && !formData.payOn}
            />
          </IonItem>

          <IonModal keepContentsMounted={true}>
            <IonDatetime
              id="payOn-datetime"
              presentation="date"
              value={formData.payOn}
              onIonChange={(e) =>
                setFormData((prev) => ({
                  ...prev,
                  payOn: e.detail.value?.toString() || '',
                }))
              }
            />
          </IonModal>

          <IonItem>
            <IonLabel position="stacked">
              Account <IonText color="danger">*</IonText>
            </IonLabel>
            <IonSelect
              interface="popover"
              value={formData.act}
              onIonChange={(e) => {
                setFormData((prev) => ({ ...prev, act: e.detail.value! }));
                setTouched((prev) => ({ ...prev, act: true }));
              }}
              disabled={isSaving}
              placeholder="Select account"
            >
              {accounts.map((account) => (
                <IonSelectOption key={account.id} value={account.id}>
                  {account.nm}
                </IonSelectOption>
              ))}
            </IonSelect>
            <FormError message="Required" show={touched.act && !formData.act} />
          </IonItem>

          <IonItem>
            <IonLabel position="stacked">
              Category <IonText color="danger">*</IonText>
            </IonLabel>
            <IonSelect
              interface="popover"
              value={formData.cat}
              onIonChange={(e) => {
                setFormData((prev) => ({ ...prev, cat: e.detail.value! }));
                setTouched((prev) => ({ ...prev, cat: true }));
              }}
              disabled={isSaving}
              placeholder="Select category"
            >
              {categories.map((category) => (
                <IonSelectOption key={category.id} value={category.id}>
                  {category.nm}
                </IonSelectOption>
              ))}
            </IonSelect>
            <FormError message="Required" show={touched.cat && !formData.cat} />
          </IonItem>

          <IonItem>
            <IonLabel position="stacked">
              Status
              <IonButton
                id="status-info-trigger"
                // fill="clear"
                // size="default"
                style={{
                  '--padding-start': '0',
                  '--padding-end': '0',
                  '--padding-top': '0',
                  '--padding-bottom': '0',
                  marginTop: '-16px',
                  height: '44px',
                  width: '44px',
                  '--border-radius': '50%',
                  '--ripple-color': 'transparent',
                  '--background': 'transparent',
                  '--background-hover': 'transparent',
                  '--background-activated': 'transparent',
                  '--background-focused': 'transparent',
                  '--box-shadow': 'none',
                }}
                onClick={() => setShowStatusPopover(true)}
              >
                <IonIcon
                  slot="icon-only"
                  icon={informationCircle}
                  color="medium"
                  style={{ fontSize: '30px' }}
                />
              </IonButton>
            </IonLabel>
            <div className="ion-padding-top ion-padding-bottom">
              <RadioSelector
                options={statusOptions}
                selectedValue={formData.sts}
                onSelectionChange={handleStatusChange}
                direction="vertical"
                align="left"
              />
            </div>
          </IonItem>

          <IonPopover
            isOpen={showStatusPopover}
            trigger="status-info-trigger"
            onDidDismiss={() => setShowStatusPopover(false)}
            showBackdrop={true}
          >
            <IonContent className="ion-padding">
              <IonText>
                <h4>Status Options</h4>

                <p>
                  <strong>Scheduled:</strong> A payment still needs to be made
                  on the scheduled due date (or after the due date if it's a
                  late payment).
                </p>

                <p>
                  <strong>Paid/Spent:</strong> A payment was made (or money was
                  spent) but the amount has not yet been deducted from your
                  actual account balance. When saved, this event will show a
                  checkmark in the <em>Paid</em> column of the <em>Planner</em>,
                  and the amount will continue to be included in the budget
                  calculations.
                </p>

                <p>
                  <strong>Resolved:</strong> The amount for this item has been
                  added or subtracted to/from your actual account balance. When
                  saved, this event will be removed from the <em>Planner</em> so
                  it is no longer included in the budget calculations, and then
                  added to your history report. The amount will also be added or
                  subtracted to/from your account balance in the accounts tab.
                </p>
              </IonText>
            </IonContent>
          </IonPopover>

          <IonItem lines="full">
            <IonLabel position="stacked">Notes (optional)</IonLabel>
            <IonTextarea
              value={formData.des}
              onIonInput={(e) =>
                setFormData((prev) => ({ ...prev, des: e.detail.value! }))
              }
              placeholder="Enter notes"
              maxlength={200}
              disabled={isSaving}
              autoGrow={true}
            />
          </IonItem>
        </IonList>

        {/* Delete Item Event Button */}
        <IonList inset={true} className="ion-padding">
          <IonButton
            expand="block"
            fill="clear"
            color="danger"
            onClick={() => setShowDeleteConfirm(true)}
            disabled={isSaving}
          >
            <IonIcon icon={trash} slot="start" />
            Delete Event
          </IonButton>
        </IonList>
      </IonContent>
    </StandardModalLayout>

    {/* Delete Confirmation Dialog */}
    <ItemEventDeleteConfirmDialog
      isOpen={showDeleteConfirm}
      onClose={() => setShowDeleteConfirm(false)}
      onConfirm={handleDeleteEvent}
      itemEvent={itemEvent}
    />
    </>
  );
};

export default ItemEventEditModal;

import React, { useState, useEffect, useRef } from 'react';
import {
  IonContent,
  IonList,
  IonItem,
  IonInput,
  IonSelect,
  IonSelectOption,
  IonTextarea,
  IonButton,
  useIonAlert,
  IonText,
} from '@ionic/react';
import { useAppToast } from '@/core/hooks/useAppToast';
import { useApiRequest, type ApiCallOptions } from '@/core/hooks/useApiRequest';
import { addOutline, lockClosedOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import { Pencil, Trash } from 'lucide-react';
import { useApp } from '@/core/features/app/contexts/AppContext';
import {
  ItemEvent,
  ItemEventStatus,
  Account,
  Category,
  ItemEventChange,
  Item,
} from '@my-eb-app/shared/types/budget-tracker';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import FormError from '@/core/components/FormError';
import FieldLabel from '@/core/components/FieldLabel';
import CurrencyInput from '@/core/components/CurrencyInput';
import ProgressBar from '@/core/components/ProgressBar';
import DatePicker from '@/core/components/DatePicker/DatePicker';
import { NumberUtils } from '@/core/utils/NumberUtils';
import { DateUtils } from '@my-eb-app/shared';
import { removeUndefined } from '@/core/utils/ObjectUtils';
import { formatPeriodLong } from '@/utils/itemNameUtils';
import ItemEventDeleteConfirmDialog from './ItemEventDeleteConfirmDialog';
import './ItemEventEditModal.scss';
import { useBudgetPermission } from '@/features/budget-tracker/hooks/useBudgetPermission';

interface FormData {
  nm: string;
  amt: string; // Changed to string for CurrencyInput
  payOn: string; // ISO date string
  act: string;
  cat: string;
  sts: ItemEventStatus;
  des: string;
  xfr?: string; // Transfer destination account
}

interface Transaction {
  id: string;
  amount: number;
  date: Date;
  description?: string;
}

interface TransactionFormData {
  amount: string;
  date: string;
  description: string;
}

interface TouchedFields {
  nm: boolean;
  amt: boolean;
  payOn: boolean;
  act: boolean;
  xfr: boolean;
}

interface ItemEventEditModalProps {
  isOpen: boolean;
  onClose: () => void;
  itemEvent?: ItemEvent;
  accounts: Account[];
  categories: Category[];
  onEditItem?: (item: Item) => void;
  /** Called after changes are successfully saved */
  onSaved?: () => void;
}

/**
 * Handles saving or deleting item event changes based on what overrides remain
 */
const handleItemEventChanges = async (
  change: Partial<ItemEventChange>,
  itemEvent: ItemEvent,
  budgetTrackerService: any,
  opts?: ApiCallOptions,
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
    (key) =>
      !requiredFields.includes(key) &&
      change[key as keyof typeof change] !== undefined,
  );

  if (!hasActualChanges && itemEvent.change) {
    // Delete the change entirely since no overrides are needed
    await budgetTrackerService.deleteChangeForItemEvent(
      itemEvent.item.id,
      itemEvent.pos,
      opts,
    );
  } else if (hasActualChanges) {
    // Save the change with overrides
    await budgetTrackerService.saveItemEventChange(itemEvent, change, opts);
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
  onSaved,
}) => {
  const { budgetTrackerService, currency } = useApp();
  const { isReadOnly } = useBudgetPermission();
  const { presentApiError } = useAppToast();
  const { request, requestOrThrow } = useApiRequest();
  const [presentAlert] = useIonAlert();
  const [isSaving, setIsSaving] = useState(false);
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
    xfr: false,
  });
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [isAddingTransaction, setIsAddingTransaction] = useState(false);
  const [editingTransactionId, setEditingTransactionId] = useState<
    string | null
  >(null);
  const [transactionFormData, setTransactionFormData] =
    useState<TransactionFormData>({
      amount: '',
      date: DateUtils.toDateAtNoon(new Date()).toISOString(),
      description: '',
    });
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [originalTransactions, setOriginalTransactions] = useState<
    Transaction[]
  >([]);
  const [originalFormData, setOriginalFormData] = useState<FormData | null>(
    null,
  );
  const isClosingRef = useRef(false);
  const [transactionTouched, setTransactionTouched] = useState({
    amount: false,
    date: false,
  });
  // Double-tap detection for iOS (native dblclick doesn't work reliably on iOS touch)
  const lastTapTime = useRef<number>(0);
  const lastTapTxId = useRef<string | null>(null);

  // Reset form when modal opens
  useEffect(() => {
    if (isOpen) {
      isClosingRef.current = false;
      setIsSaving(false); // Reset saving state on open
      if (itemEvent) {
        const formattedAmt = NumberUtils.formatCurrency(
          itemEvent.amt,
          currency,
        ); // Use effective amount

        const xfrValue = itemEvent.change?.xfr ?? itemEvent.item.xfr;

        const initialFormData: FormData = {
          nm: itemEvent.nm, // Use effective name (already has changes applied)
          amt: formattedAmt, // Use effective amount (already has changes applied)
          payOn: itemEvent.payOn.toISOString(), // Use effective payOn (already has changes applied)
          act: itemEvent.change?.act ?? itemEvent.item.act, // Use effective account (check override first)
          cat: itemEvent.change?.cat ?? itemEvent.item.cat, // Use effective category (check override first)
          sts: itemEvent.sts as any, // Use effective status (already has changes applied)
          des: itemEvent.change?.des ?? itemEvent.item.des ?? '', // Check override first to preserve empty strings
          xfr: xfrValue, // Transfer destination account
        };
        setFormData(initialFormData);
        setOriginalFormData(initialFormData);

        // Load transactions if tracking is enabled
        if (itemEvent.item.trk && itemEvent.change?.txs) {
          setTransactions(itemEvent.change.txs);
          setOriginalTransactions(itemEvent.change.txs);
        } else {
          setTransactions([]);
          setOriginalTransactions([]);
        }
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
          xfr: undefined,
        });
        setOriginalFormData(null);
        setTransactions([]);
        setOriginalTransactions([]);
      }
      setTouched({
        nm: false,
        amt: false,
        payOn: false,
        act: false,
        xfr: false,
      });
    } else {
      // Modal is closing - reset touched state to prevent validation errors from showing
      setTouched({
        nm: false,
        amt: false,
        payOn: false,
        act: false,
        xfr: false,
      });
    }
  }, [itemEvent, isOpen, currency]);

  const validateForm = (): boolean => {
    setTouched({
      nm: true,
      amt: true,
      payOn: true,
      act: true,
      xfr: true,
    });

    const isAmountValid =
      NumberUtils.validateCurrency(formData.amt, currency) === '';
    const amountValue = NumberUtils.currencyToMinorUnits(
      formData.amt,
      currency,
    );

    // Check if this is a Transfer category
    const category = categories.find((c) => c.id === formData.cat);
    const isTransfer = category?.typ === 'T';

    // For Transfer items, require destination account
    if (isTransfer && !formData.xfr) {
      return false;
    }

    // Prevent same-account transfers
    if (isTransfer && formData.xfr === formData.act) {
      return false;
    }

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
      return;
    }

    const isValid = validateForm();
    if (!isValid) {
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
          change.nm = undefined;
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
          change.amt = undefined;
        }
      } else if (formData.amt !== effectiveAmtFormatted) {
        // User entered a different amount - add/update override
        change.amt = NumberUtils.currencyToMinorUnits(formData.amt, currency);
      }
      // If form matches effective and it's not the original, keep existing override

      // Compare against current effective payOn date
      if (formData.payOn !== itemEvent.payOn.toISOString()) {
        // Check if user is actually reverting to the original date
        const formDateStartOfDay = DateUtils.getStartOfDaySeconds(
          new Date(formData.payOn),
        );
        const originalDateStartOfDay = DateUtils.getStartOfDaySeconds(
          itemEvent.dueOn,
        );

        if (formDateStartOfDay === originalDateStartOfDay) {
          // User changed back to original date, remove the payOn override
          if (change.payOn) {
            change.payOn = undefined;
          }
          // Also remove sort if it was set due to date change and we're back to original
          if (
            change.sort !== undefined &&
            change.sort !== itemEvent.item.sort
          ) {
            change.sort = undefined;
          }
        } else {
          // User is changing to a genuinely different date
          // Ensure the date is always normalized to noon UTC for consistency
          const payOnDate = DateUtils.toDateAtNoon(new Date(formData.payOn));
          change.payOn = payOnDate;

          // When date changes via form field, position item above first item on new date
          // This mimics dragging to the top of the new date group
          const currentEvents = budgetTrackerService.getCurrentItemEvents();

          // Find all events on the new date (excluding headers and the current event)
          const eventsOnNewDate = currentEvents.filter(
            (event) =>
              !event.header &&
              event.id !== itemEvent.id &&
              new Date((event as ItemEvent).payOn).toDateString() ===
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
              change.sort = undefined;
            }
          }
        }
      }

      // Compare against effective item account ID
      // First check if user is reverting to original value
      if (formData.act === originalItem.act) {
        // User selected the original account - remove any existing override
        if (change.act) {
          change.act = undefined;
        }
      } else if (formData.act !== itemEvent.item.account.id) {
        // User selected a different account - add/update override
        change.act = formData.act;
      }
      // If form matches effective and it's not the original, keep existing override

      // Note: Category is not editable in ItemEventEditModal, so no cat override logic needed

      // Compare against effective item transfer destination
      // First check if user is reverting to original value
      if (formData.xfr === originalItem.xfr) {
        // User selected the original transfer destination - remove any existing override
        if (change.xfr) {
          change.xfr = undefined;
        }
      } else if (formData.xfr !== itemEvent.item.xfr) {
        // User selected a different transfer destination - add/update override
        change.xfr = formData.xfr;
      }
      // If form matches effective and it's not the original, keep existing override

      // Compare against effective item description
      const formDescription = (formData.des || '').trim();
      const originalDescription = (originalItem.des || '').trim();
      const effectiveDescription = (itemEvent.des || '').trim();

      if (formDescription !== effectiveDescription) {
        // User changed the description - add/update override
        // This includes clearing a non-empty description to empty
        change.des = formDescription;
      } else if (formDescription === originalDescription) {
        // Form matches both effective and original - remove override
        if (change.des !== undefined) {
          change.des = undefined;
        }
      }
      // If form matches effective but not original, keep existing override

      // Compare against original status (always Scheduled) for non-resolving status changes
      if (!isResolving) {
        // First check if user is reverting to original value
        if (formData.sts === ItemEventStatus.Scheduled) {
          // User selected the original status - remove any existing override
          if (change.sts !== undefined) {
            change.sts = undefined;
          }
          // Also remove pdOn if it exists (was set when marking as Paid)
          if (change.pdOn !== undefined) {
            change.pdOn = undefined as any;
          }
        } else {
          // User selected a different status - add/update override
          change.sts = formData.sts;
        }
      }

      // Handle transactions if tracking is enabled
      // Note: We do NOT adjust the account balance here. The running totals in the planner
      // already use max(budgetedAmount, transactionTotal) to show the projected impact.
      // The actual account balance should only be updated when the item is resolved.
      if (itemEvent.item.trk) {
        if (transactions.length > 0) {
          change.txs = transactions;
        } else if (itemEvent.change?.txs && transactions.length === 0) {
          // User deleted all transactions - remove txs from change
          change.txs = [];
        }
      }

      // Update originalTransactions to match saved state so canDismiss doesn't warn
      setOriginalTransactions([...transactions]);
      isClosingRef.current = true;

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

          // Save other changes first (no SSE wait - the resolve below will confirm)
          await requestOrThrow(
            (opts) => budgetTrackerService.saveItemEventChange(itemEvent, change, opts),
            { context: 'save event change', showErrorToast: false }
          );
        }

        // Now resolve the item event with SSE confirmation tracking
        await requestOrThrow(
          (opts) => budgetTrackerService.resolveItemEvent(opts),
          {
            context: 'resolve',
            optimistic: true,
            awaitSSEConfirmation: true,
            showErrorToast: false,
          }
        );
      } else {
        // Standard save logic for non-resolving changes
        await requestOrThrow(
          (opts) => handleItemEventChanges(change, itemEvent, budgetTrackerService, opts),
          { context: 'save event change', awaitSSEConfirmation: true, showErrorToast: false }
        );
      }

      onSaved?.();
      onClose();
    } catch (error) {
      console.error('Error saving item event:', error);
      isClosingRef.current = false;
      setIsSaving(false);
      presentApiError(error, 'save item event');
    }
  };

  const handleDeleteEventClick = () => {
    setShowDeleteConfirm(true);
  };

  const handleDeleteEvent = async () => {
    if (!itemEvent) {
      return;
    }

    setIsSaving(true);
    const eventName = itemEvent.nm || itemEvent.item?.nm || 'Event';
    await request(
      (opts) => budgetTrackerService.deleteItemEvent(itemEvent, opts),
      {
        context: 'delete event',
        optimistic: true,
        awaitSSEConfirmation: true,
        successMessage: `Event "${eventName}" deleted`,
        onSuccess: () => {
          setShowDeleteConfirm(false);
          isClosingRef.current = true;
          onSaved?.();
          onClose();
        },
        onSettled: () => setIsSaving(false),
      }
    );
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

  const handleEditItem = () => {
    if (itemEvent && onEditItem) {
      onClose();
      onEditItem(itemEvent.item);
    }
  };

  // Check if form fields have changed
  const hasFormChanges = (): boolean => {
    if (!originalFormData) return false;

    return (
      formData.nm !== originalFormData.nm ||
      formData.amt !== originalFormData.amt ||
      formData.payOn !== originalFormData.payOn ||
      formData.act !== originalFormData.act ||
      formData.cat !== originalFormData.cat ||
      formData.sts !== originalFormData.sts ||
      formData.des !== originalFormData.des ||
      formData.xfr !== originalFormData.xfr
    );
  };

  // Check if transactions have changed
  const hasTransactionChanges = (): boolean => {
    // Check if transaction arrays are different
    if (transactions.length !== originalTransactions.length) {
      return true;
    }

    // Check if any transactions have been modified
    return !transactions.every((tx, index) => {
      const originalTx = originalTransactions[index];
      return (
        originalTx &&
        tx.id === originalTx.id &&
        tx.amount === originalTx.amount &&
        DateUtils.compare(tx.date, originalTx.date) === 0 &&
        tx.description === originalTx.description
      );
    });
  };

  // Check if modal can be dismissed (for unsaved changes warning)
  const canDismissModal = async () => {
    // If we are explicitly closing (saved or deleted), allow dismissal
    if (isClosingRef.current) {
      return true;
    }

    // Check if there are unsaved form or transaction changes
    const formChanged = hasFormChanges();
    const transactionsChanged = itemEvent?.item.trk && hasTransactionChanges();

    if (formChanged || transactionsChanged) {
      return new Promise<boolean>((resolve) => {
        presentAlert({
          header: 'Unsaved Changes',
          message:
            'You have unsaved changes. Are you sure you want to discard them?',
          buttons: [
            {
              text: 'Stay',
              role: 'cancel',
              handler: () => resolve(false),
            },
            {
              text: 'Discard',
              role: 'destructive',
              handler: () => {
                isClosingRef.current = true;
                resolve(true);
              },
            },
          ],
        });
      });
    }
    return true;
  };

  // Handle modal close
  const handleClose = () => {
    onClose();
  };

  // Transaction management functions
  const handleAddTransaction = () => {
    setIsAddingTransaction(true);
    setEditingTransactionId(null);
    setTransactionFormData({
      amount: '',
      date: DateUtils.toDateAtNoon(new Date()).toISOString(),
      description: '',
    });
    setTransactionTouched({ amount: false, date: false });
  };

  const handleEditTransaction = (transaction: Transaction) => {
    setEditingTransactionId(transaction.id);
    setIsAddingTransaction(false);
    setTransactionFormData({
      amount: NumberUtils.formatCurrency(transaction.amount, currency),
      date: DateUtils.toDateAtNoon(transaction.date).toISOString(),
      description: transaction.description || '',
    });
    setTransactionTouched({ amount: false, date: false });
  };

  const handleCancelTransaction = () => {
    setIsAddingTransaction(false);
    setEditingTransactionId(null);
    setTransactionFormData({
      amount: '',
      date: DateUtils.toDateAtNoon(new Date()).toISOString(),
      description: '',
    });
    setTransactionTouched({ amount: false, date: false });
  };

  const handleDeleteTransaction = (transactionId: string) => {
    setTransactions((prev) => prev.filter((t) => t.id !== transactionId));
  };

  const validateTransactionForm = (): boolean => {
    setTransactionTouched({ amount: true, date: true });

    const isAmountValid =
      NumberUtils.validateCurrency(transactionFormData.amount, currency) === '';
    const amountValue = NumberUtils.currencyToMinorUnits(
      transactionFormData.amount,
      currency,
    );

    return isAmountValid && amountValue > 0 && !!transactionFormData.date;
  };

  const handleSaveTransaction = () => {
    if (!validateTransactionForm()) {
      return;
    }

    const amount = NumberUtils.currencyToMinorUnits(
      transactionFormData.amount,
      currency,
    );

    if (editingTransactionId) {
      // Update existing transaction
      setTransactions((prev) =>
        prev.map((t) => {
          if (t.id === editingTransactionId) {
            const updated: Transaction = {
              ...t,
              amount,
              date: DateUtils.toDateAtNoon(new Date(transactionFormData.date)),
              description: transactionFormData.description.trim() || undefined,
            };
            // Remove undefined fields before saving
            removeUndefined(updated);
            return updated;
          }
          return t;
        }),
      );
    } else {
      // Add new transaction at the beginning of the array
      const newTransaction: Transaction = {
        id: `tx_${Date.now()}_${Math.random().toString(36).substring(2, 11)}`,
        amount,
        date: DateUtils.toDateAtNoon(new Date(transactionFormData.date)),
        description: transactionFormData.description.trim() || undefined,
      };
      // Remove undefined fields before saving
      removeUndefined(newTransaction);
      setTransactions((prev) => [newTransaction, ...prev]);
    }

    // Reset form state
    handleCancelTransaction();
  };

  // Calculate total from transactions
  const calculateTransactionTotal = (): number => {
    return transactions.reduce((sum, tx) => sum + tx.amount, 0);
  };

  // Calculate progress percentage
  const calculateProgress = (): number => {
    const total = calculateTransactionTotal();
    const budgetAmount = itemEvent ? itemEvent.amt : 0;
    if (budgetAmount === 0) return 0; // Handle division by zero
    // Return actual percentage, even if over 100. Use absolute values to avoid negative percentages.
    return (Math.abs(total) / Math.abs(budgetAmount)) * 100;
  };

  // Check if this is an income item (affects progress bar color logic)
  const isIncomeItem = itemEvent?.item?.category?.typ === 'I';

  // Thresholds differ by category type:
  // - Income: yellow until goal met, green at 100%+ (goal reached)
  // - Expense: green until limit, yellow at 100%, red when exceeded (over budget)
  const progressThresholds = isIncomeItem
    ? { success: 100, warning: 1 } // Income: green at 100%+, yellow below
    : { danger: 100.0001, warning: 100, success: 1 }; // Expense: red over 100%

  // Handle keyboard events for transaction form
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Only handle if transaction form is active
      if (!isAddingTransaction && !editingTransactionId) return;

      if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        handleSaveTransaction();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        handleCancelTransaction();
      }
    };

    // Use capture phase to intercept before modal handles it
    document.addEventListener('keydown', handleKeyDown, true);
    return () => document.removeEventListener('keydown', handleKeyDown, true);
  }, [isAddingTransaction, editingTransactionId, transactionFormData]);

  if (!itemEvent) {
    return null;
  }

  return (
    <>
      <StandardModalLayout
        isOpen={isOpen}
        onClose={handleClose}
        title={isReadOnly ? 'View Item Event' : 'Edit Item Event'}
        canDismiss={canDismissModal}
        onSave={!isReadOnly ? handleSave : undefined}
        saveDisabled={isSaving}
      >
        <IonContent>
          <IonList className="eb-form item-event-edit-form" inset={true}>
            <div className="top-row">
              <IonText
                className="ion-padding-horizontal occurrence-text"
                style={{ textAlign: 'center' }}
              >
                <span>
                  Payment #{itemEvent.pos}
                  {itemEvent.periodStart &&
                    itemEvent.periodEnd &&
                    (() => {
                      const startDate = DateUtils.toDateAtNoon(
                        new Date(itemEvent.periodStart),
                      );
                      const endDate = DateUtils.toDateAtNoon(
                        new Date(itemEvent.periodEnd),
                      );
                      const periodDays =
                        Math.round(
                          (endDate.getTime() - startDate.getTime()) /
                            (1000 * 60 * 60 * 24),
                        ) + 1;
                      return periodDays > 1
                        ? ` (${formatPeriodLong(periodDays)})`
                        : '';
                    })()}
                </span>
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
                  Go to parent item
                </span>
              </IonText>
            </div>
            <IonItem lines="full">
              <div style={{ width: '100%' }}>
                <FieldLabel label="Name" required={!isReadOnly} />
                <IonInput
                  className="no-underline"
                  value={formData.nm}
                  onIonInput={(e) => {
                    setFormData((prev) => ({ ...prev, nm: e.detail.value! }));
                    setTouched((prev) => ({ ...prev, nm: true }));
                  }}
                  onIonBlur={() =>
                    setTouched((prev) => ({ ...prev, nm: true }))
                  }
                  placeholder="Enter name"
                  maxlength={50}
                  required={true}
                  disabled={isSaving}
                  readonly={isReadOnly}
                />
                <FormError
                  message="Required"
                  show={
                    !isClosingRef.current && touched.nm && !formData.nm.trim()
                  }
                />
              </div>
            </IonItem>

            <IonItem lines="full">
              <div style={{ width: '100%' }}>
                <FieldLabel label="Amount" required={!isReadOnly} />
                {isReadOnly ? (
                  <div style={{ padding: '10px 0', fontSize: '1rem' }}>
                    {formData.amt}
                  </div>
                ) : (
                  <CurrencyInput
                    value={formData.amt}
                    onIonChange={(e: CustomEvent<{ value: string }>) => {
                      setFormData((prev) => ({ ...prev, amt: e.detail.value }));
                    }}
                    onIonBlur={() =>
                      setTouched((prev) => ({ ...prev, amt: true }))
                    }
                    required={true}
                    disabled={isSaving}
                    currency={currency}
                    touched={touched.amt}
                  />
                )}
              </div>
            </IonItem>

            <IonItem lines="full" className="datetime-field">
              <div style={{ width: '100%' }}>
                <FieldLabel label="Pay On" required={!isReadOnly} />
                {isReadOnly ? (
                  <div style={{ padding: '10px 0', fontSize: '1rem' }}>
                    {formData.payOn
                      ? DateUtils.formatDate(new Date(formData.payOn))
                      : 'N/A'}
                  </div>
                ) : (
                  <>
                    <DatePicker
                      value={formData.payOn}
                      onChange={(value) => {
                        setFormData((prev) => ({
                          ...prev,
                          payOn: value || '',
                        }));
                        setTouched((prev) => ({ ...prev, payOn: true }));
                      }}
                      onFocus={() =>
                        setTouched((prev) => ({ ...prev, payOn: true }))
                      }
                      presentation="date"
                    />
                    <FormError
                      message="Required"
                      show={
                        !isClosingRef.current &&
                        touched.payOn &&
                        !formData.payOn
                      }
                    />
                  </>
                )}
              </div>
            </IonItem>

            <IonItem lines="full">
              <div style={{ width: '100%' }}>
                <FieldLabel
                  label="Category"
                  required={false}
                  icon={lockClosedOutline}
                />
                <div
                  style={{
                    padding: '10px 0',
                    fontSize: '1rem',
                    color: 'var(--ion-color-medium)',
                  }}
                >
                  {categories.find((c) => c.id === formData.cat)?.nm || 'N/A'}
                </div>
              </div>
            </IonItem>

            {/* Account fields - conditional based on Transfer type */}
            {categories.find((c) => c.id === formData.cat)?.typ === 'T' ? (
              <>
                {/* From Account */}
                <IonItem lines="full">
                  <div style={{ width: '100%' }}>
                    <FieldLabel label="From Account" required={!isReadOnly} />
                    {isReadOnly ? (
                      <div style={{ padding: '10px 0', fontSize: '1rem' }}>
                        {accounts.find((a) => a.id === formData.act)?.nm ||
                          'N/A'}
                      </div>
                    ) : (
                      <>
                        <IonSelect
                          interface="alert"
                          interfaceOptions={{ header: 'From Account' }}
                          value={formData.act}
                          onIonChange={(e) => {
                            setFormData((prev) => ({
                              ...prev,
                              act: e.detail.value!,
                            }));
                            setTouched((prev) => ({ ...prev, act: true }));
                          }}
                          disabled={isSaving}
                          placeholder="Select from account"
                        >
                          {accounts.map((account) => (
                            <IonSelectOption
                              key={account.id}
                              value={account.id}
                            >
                              {account.nm}
                            </IonSelectOption>
                          ))}
                        </IonSelect>
                        <FormError
                          message="Required"
                          show={
                            !isClosingRef.current &&
                            touched.act &&
                            !formData.act
                          }
                        />
                      </>
                    )}
                  </div>
                </IonItem>

                {/* To Account */}
                <IonItem lines="full">
                  <div style={{ width: '100%' }}>
                    <FieldLabel label="To Account" required={!isReadOnly} />
                    {isReadOnly ? (
                      <div style={{ padding: '10px 0', fontSize: '1rem' }}>
                        {accounts.find((a) => a.id === formData.xfr)?.nm ||
                          'N/A'}
                      </div>
                    ) : (
                      <>
                        <IonSelect
                          interface="alert"
                          interfaceOptions={{ header: 'To Account' }}
                          value={formData.xfr}
                          onIonChange={(e) => {
                            setFormData((prev) => ({
                              ...prev,
                              xfr: e.detail.value!,
                            }));
                            setTouched((prev) => ({ ...prev, xfr: true }));
                          }}
                          disabled={isSaving}
                          placeholder="Select to account"
                        >
                          {accounts
                            .filter((account) => account.id !== formData.act)
                            .map((account) => (
                              <IonSelectOption
                                key={account.id}
                                value={account.id}
                              >
                                {account.nm}
                              </IonSelectOption>
                            ))}
                        </IonSelect>
                        <FormError
                          message={
                            !formData.xfr
                              ? 'Required'
                              : formData.xfr === formData.act
                                ? 'Cannot transfer to same account'
                                : ''
                          }
                          show={
                            !isClosingRef.current &&
                            touched.xfr &&
                            (!formData.xfr || formData.xfr === formData.act)
                          }
                        />
                      </>
                    )}
                  </div>
                </IonItem>
              </>
            ) : (
              /* Single Account field for Income/Expense */
              <IonItem lines="full">
                <div style={{ width: '100%' }}>
                  <FieldLabel label="Account" required={!isReadOnly} />
                  {isReadOnly ? (
                    <div style={{ padding: '10px 0', fontSize: '1rem' }}>
                      {accounts.find((a) => a.id === formData.act)?.nm || 'N/A'}
                    </div>
                  ) : (
                    <>
                      <IonSelect
                        interface="alert"
                        interfaceOptions={{ header: 'Account' }}
                        value={formData.act}
                        onIonChange={(e) => {
                          setFormData((prev) => ({
                            ...prev,
                            act: e.detail.value!,
                          }));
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
                      <FormError
                        message="Required"
                        show={
                          !isClosingRef.current && touched.act && !formData.act
                        }
                      />
                    </>
                  )}
                </div>
              </IonItem>
            )}

            <IonItem lines="full">
              <div style={{ width: '100%' }}>
                <FieldLabel
                  label="Status"
                  required={false}
                  info={
                    <>
                      <h4>Status Options</h4>
                      <p>
                        <strong>Scheduled:</strong> A payment still needs to be
                        made on the scheduled due date (or after the due date if
                        it's a late payment).
                      </p>
                      <p>
                        <strong>Paid/Spent:</strong> A payment was made (or
                        money was spent) but the amount has not yet been
                        deducted from your actual account balance. When saved,
                        this event will show a checkmark in the <em>Paid</em>{' '}
                        column of the <em>Planner</em>, and the amount will
                        continue to be included in the budget calculations.
                      </p>
                      <p>
                        <strong>Resolved:</strong> The amount for this item has
                        been added or subtracted to/from your actual account
                        balance. When saved, this event will be removed from the{' '}
                        <em>Planner</em> so it is no longer included in the
                        budget calculations, and then added to your history
                        report. The amount will also be added or subtracted
                        to/from your account balance in the accounts tab.
                      </p>
                    </>
                  }
                  infoTriggerId="status-info"
                />
                {isReadOnly ? (
                  <div style={{ padding: '10px 0', fontSize: '1rem' }}>
                    {formatStatusLabel(formData.sts)}
                  </div>
                ) : (
                  <IonSelect
                    interface="alert"
                    interfaceOptions={{ header: 'Status' }}
                    value={formData.sts}
                    onIonChange={(e) => {
                      setFormData((prev) => ({
                        ...prev,
                        sts: e.detail.value!,
                      }));
                    }}
                    disabled={isSaving}
                    placeholder="Select status"
                  >
                    <IonSelectOption value={ItemEventStatus.Scheduled}>
                      {formatStatusLabel(ItemEventStatus.Scheduled)}
                    </IonSelectOption>
                    <IonSelectOption value={ItemEventStatus.Paid}>
                      {formatStatusLabel(ItemEventStatus.Paid)}
                    </IonSelectOption>
                    <IonSelectOption value={ItemEventStatus.Resolved}>
                      {formatStatusLabel(ItemEventStatus.Resolved)}
                    </IonSelectOption>
                  </IonSelect>
                )}
              </div>
            </IonItem>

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
                    maxlength={200}
                    disabled={isSaving}
                    autoGrow={true}
                  />
                )}
              </div>
            </IonItem>

            {/* Transaction tracking section - only show if tracking is enabled and not a transfer */}
            {itemEvent?.item.trk && itemEvent?.item.category?.typ !== 'T' && (
              <>
                <IonItem lines="full">
                  <div style={{ width: '100%' }}>
                    <FieldLabel
                      label="Transaction Tracking"
                      required={false}
                      info={
                        <>
                          <h4>Transaction Tracking</h4>
                          <p>
                            Add transactions manually to track actual amounts
                            against this budgeted item.
                          </p>
                          <p>
                            Transactions accumulate until the total meets or
                            exceeds the budgeted amount.
                          </p>
                          <p>
                            You can also use the AI transaction importer to
                            automatically match bank transactions with this
                            item.
                          </p>
                        </>
                      }
                      infoTriggerId="transaction-tracking-info"
                    />

                    {/* Progress bar */}
                    <div className="ion-padding-vertical">
                      <ProgressBar
                        value={calculateProgress()}
                        height={6}
                        thresholds={progressThresholds}
                      />
                      <div
                        className="ion-padding-top"
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                        }}
                      >
                        <IonText color="medium">
                          <small>
                            {NumberUtils.formatCurrency(
                              calculateTransactionTotal(),
                              currency,
                            )}{' '}
                            of{' '}
                            {NumberUtils.formatCurrency(
                              itemEvent.amt,
                              currency,
                            )}
                            {calculateTransactionTotal() !== itemEvent.amt && (
                              <span
                                style={{
                                  color: isIncomeItem
                                    ? Math.abs(calculateTransactionTotal()) >=
                                      Math.abs(itemEvent.amt)
                                      ? 'var(--ion-color-success)' // Income: goal met = green
                                      : 'var(--ion-color-warning)' // Income: under goal = yellow
                                    : Math.abs(calculateTransactionTotal()) >
                                        Math.abs(itemEvent.amt)
                                      ? 'var(--ion-color-danger)' // Expense: over budget = red
                                      : 'var(--ion-color-success)', // Expense: under budget = green
                                }}
                              >
                                {' '}
                                (
                                {NumberUtils.formatCurrency(
                                  Math.abs(
                                    calculateTransactionTotal() - itemEvent.amt,
                                  ),
                                  currency,
                                )}{' '}
                                {Math.abs(calculateTransactionTotal()) >
                                Math.abs(itemEvent.amt)
                                  ? 'over'
                                  : 'under'}
                                )
                              </span>
                            )}
                          </small>
                        </IonText>
                        <IonText
                          color={
                            isIncomeItem
                              ? calculateProgress() >= 100
                                ? 'success'
                                : 'medium'
                              : calculateProgress() > 100
                                ? 'danger'
                                : calculateProgress() === 100
                                  ? 'warning'
                                  : 'medium'
                          }
                        >
                          <small>{Math.round(calculateProgress())}%</small>
                        </IonText>
                      </div>
                    </div>

                    {/* Add transaction section - only show when not read-only */}
                    {!isReadOnly && (
                      <div style={{ marginTop: '12px', marginBottom: '8px' }}>
                        {!isAddingTransaction ? (
                          /* Add transaction button as outlined area */
                          <div
                            onClick={() => {
                              if (!isSaving && transactions.length < 500) {
                                handleAddTransaction();
                              }
                            }}
                            style={{
                              height: '44px',
                              border: '2px dashed var(--ion-color-medium-tint)',
                              borderRadius: '8px',
                              marginBottom: '8px',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              backgroundColor: 'var(--ion-color-light-tint)',
                              opacity:
                                isSaving || transactions.length >= 500
                                  ? 0.3
                                  : 0.6,
                              cursor:
                                isSaving || transactions.length >= 500
                                  ? 'not-allowed'
                                  : 'pointer',
                              transition: 'opacity 0.2s ease',
                              gap: '8px',
                            }}
                            onMouseEnter={(e) => {
                              if (!isSaving && transactions.length < 500) {
                                e.currentTarget.style.opacity = '0.8';
                              }
                            }}
                            onMouseLeave={(e) => {
                              if (!isSaving && transactions.length < 500) {
                                e.currentTarget.style.opacity = '0.6';
                              }
                            }}
                          >
                            <Icon
                              ionIcon={addOutline}
                              style={{
                                fontSize: '20px',
                                color: 'var(--ion-color-medium)',
                              }}
                            />
                            <IonText color="medium">
                              <small>Add transaction</small>
                            </IonText>
                          </div>
                        ) : (
                          /* Inline add transaction form */
                          <div
                            style={{
                              padding: '12px',
                              border: '2px solid var(--ion-color-primary)',
                              borderRadius: '8px',
                              marginBottom: '8px',
                              backgroundColor: 'var(--ion-background-color)',
                            }}
                          >
                            <div
                              style={{
                                display: 'flex',
                                gap: '12px',
                                marginBottom: '12px',
                              }}
                            >
                              <div style={{ flex: 1 }}>
                                <FieldLabel label="Date" required={true} />
                                <DatePicker
                                  value={transactionFormData.date}
                                  onChange={(value) => {
                                    setTransactionFormData((prev) => ({
                                      ...prev,
                                      date: value || '',
                                    }));
                                    setTransactionTouched((prev) => ({
                                      ...prev,
                                      date: true,
                                    }));
                                  }}
                                  onFocus={() =>
                                    setTransactionTouched((prev) => ({
                                      ...prev,
                                      date: true,
                                    }))
                                  }
                                  presentation="date"
                                />
                                <FormError
                                  message="Required"
                                  show={
                                    transactionTouched.date &&
                                    !transactionFormData.date
                                  }
                                />
                              </div>

                              <div style={{ flex: 1 }}>
                                <FieldLabel label="Amount" required={true} />
                                <CurrencyInput
                                  value={transactionFormData.amount}
                                  onIonChange={(
                                    e: CustomEvent<{ value: string }>,
                                  ) => {
                                    setTransactionFormData((prev) => ({
                                      ...prev,
                                      amount: e.detail.value,
                                    }));
                                  }}
                                  onIonBlur={() =>
                                    setTransactionTouched((prev) => ({
                                      ...prev,
                                      amount: true,
                                    }))
                                  }
                                  required={true}
                                  disabled={false}
                                  currency={currency}
                                  touched={transactionTouched.amount}
                                />
                              </div>
                            </div>

                            <div style={{ marginBottom: '12px' }}>
                              <FieldLabel
                                label="Description (optional)"
                                required={false}
                              />
                              <IonInput
                                value={transactionFormData.description}
                                onIonInput={(e) =>
                                  setTransactionFormData((prev) => ({
                                    ...prev,
                                    description: e.detail.value!,
                                  }))
                                }
                                placeholder="e.g., SuperMart grocery purchase"
                                maxlength={100}
                                className="no-underline"
                                style={{
                                  '--background': 'var(--ion-color-light)',
                                  '--padding-start': '8px',
                                  '--padding-end': '8px',
                                  borderRadius: '4px',
                                }}
                              />
                            </div>

                            <div
                              style={{
                                display: 'flex',
                                gap: '8px',
                                justifyContent: 'flex-end',
                              }}
                            >
                              <IonButton
                                fill="clear"
                                size="small"
                                onClick={handleCancelTransaction}
                              >
                                Cancel
                              </IonButton>
                              <IonButton
                                fill="solid"
                                size="small"
                                onClick={handleSaveTransaction}
                              >
                                OK
                              </IonButton>
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Transaction list */}
                    {transactions.length > 0 ? (
                      <div>
                        {transactions.map((tx) => (
                          <div key={tx.id}>
                            {editingTransactionId === tx.id ? (
                              /* Inline edit form for existing transaction */
                              <div
                                style={{
                                  padding: '12px',
                                  border: '2px solid var(--ion-color-primary)',
                                  borderRadius: '8px',
                                  marginBottom: '8px',
                                  backgroundColor:
                                    'var(--ion-background-color)',
                                }}
                              >
                                <div
                                  style={{
                                    display: 'flex',
                                    gap: '12px',
                                    marginBottom: '12px',
                                  }}
                                >
                                  <div style={{ flex: 1 }}>
                                    <FieldLabel label="Date" required={true} />
                                    <DatePicker
                                      value={transactionFormData.date}
                                      onChange={(value) => {
                                        setTransactionFormData((prev) => ({
                                          ...prev,
                                          date: value || '',
                                        }));
                                        setTransactionTouched((prev) => ({
                                          ...prev,
                                          date: true,
                                        }));
                                      }}
                                      onFocus={() =>
                                        setTransactionTouched((prev) => ({
                                          ...prev,
                                          date: true,
                                        }))
                                      }
                                      presentation="date"
                                    />
                                    <FormError
                                      message="Required"
                                      show={
                                        transactionTouched.date &&
                                        !transactionFormData.date
                                      }
                                    />
                                  </div>

                                  <div style={{ flex: 1 }}>
                                    <FieldLabel
                                      label="Amount"
                                      required={true}
                                    />
                                    <CurrencyInput
                                      value={transactionFormData.amount}
                                      onIonChange={(
                                        e: CustomEvent<{ value: string }>,
                                      ) => {
                                        setTransactionFormData((prev) => ({
                                          ...prev,
                                          amount: e.detail.value,
                                        }));
                                      }}
                                      onIonBlur={() =>
                                        setTransactionTouched((prev) => ({
                                          ...prev,
                                          amount: true,
                                        }))
                                      }
                                      required={true}
                                      disabled={false}
                                      currency={currency}
                                      touched={transactionTouched.amount}
                                    />
                                  </div>
                                </div>

                                <div style={{ marginBottom: '12px' }}>
                                  <FieldLabel
                                    label="Description (optional)"
                                    required={false}
                                  />
                                  <IonInput
                                    value={transactionFormData.description}
                                    onIonInput={(e) =>
                                      setTransactionFormData((prev) => ({
                                        ...prev,
                                        description: e.detail.value!,
                                      }))
                                    }
                                    placeholder="e.g., SuperMart grocery purchase"
                                    maxlength={100}
                                    className="no-underline"
                                    style={{
                                      '--background': 'var(--ion-color-light)',
                                      '--padding-start': '8px',
                                      '--padding-end': '8px',
                                      borderRadius: '4px',
                                    }}
                                  />
                                </div>

                                <div
                                  style={{
                                    display: 'flex',
                                    gap: '8px',
                                    justifyContent: 'space-between',
                                  }}
                                >
                                  <IonButton
                                    fill="clear"
                                    size="small"
                                    color="danger"
                                    onClick={() => {
                                      handleDeleteTransaction(tx.id);
                                      handleCancelTransaction();
                                    }}
                                  >
                                    <Trash
                                      size={16}
                                      style={{ marginRight: '8px' }}
                                    />
                                    Delete
                                  </IonButton>
                                  <div style={{ display: 'flex', gap: '8px' }}>
                                    <IonButton
                                      fill="clear"
                                      size="small"
                                      onClick={handleCancelTransaction}
                                    >
                                      Cancel
                                    </IonButton>
                                    <IonButton
                                      fill="solid"
                                      size="small"
                                      onClick={handleSaveTransaction}
                                    >
                                      OK
                                    </IonButton>
                                  </div>
                                </div>
                              </div>
                            ) : (
                              /* Regular transaction display */
                              <div
                                onClick={() => {
                                  if (isSaving || isReadOnly) return;

                                  const now = Date.now();
                                  const timeSinceLastTap =
                                    now - lastTapTime.current;
                                  const isSameTx =
                                    lastTapTxId.current === tx.id;

                                  // Double-tap detection for iOS (300ms threshold)
                                  // Native dblclick doesn't work reliably on iOS touch devices
                                  if (isSameTx && timeSinceLastTap < 300) {
                                    // Double-tap detected
                                    handleEditTransaction(tx);
                                    // Reset to prevent triple-tap triggering another double-tap
                                    lastTapTime.current = 0;
                                    lastTapTxId.current = null;
                                  } else {
                                    // Single tap - record for potential double-tap
                                    lastTapTime.current = now;
                                    lastTapTxId.current = tx.id;
                                  }
                                }}
                                style={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'space-between',
                                  gap: '12px',
                                  padding: '12px',
                                  marginBottom: '8px',
                                  backgroundColor: 'var(--ion-color-light)',
                                  borderRadius: '8px',
                                  cursor: 'pointer',
                                  userSelect: 'none',
                                  transition: 'background-color 0.2s ease',
                                  // Prevent double-tap zoom on iOS Safari
                                  touchAction: 'manipulation',
                                }}
                                onMouseEnter={(e) => {
                                  if (!isSaving) {
                                    e.currentTarget.style.backgroundColor =
                                      'var(--ion-color-light-shade)';
                                  }
                                }}
                                onMouseLeave={(e) => {
                                  e.currentTarget.style.backgroundColor =
                                    'var(--ion-color-light)';
                                }}
                              >
                                <div style={{ flex: 1, minWidth: 0 }}>
                                  <IonText>
                                    <small>
                                      {DateUtils.formatDate(tx.date)}
                                    </small>
                                  </IonText>
                                  {tx.description && (
                                    <div
                                      style={{
                                        overflow: 'hidden',
                                        textOverflow: 'ellipsis',
                                        whiteSpace: 'nowrap',
                                      }}
                                    >
                                      <IonText color="medium-shade">
                                        <small>{tx.description}</small>
                                      </IonText>
                                    </div>
                                  )}
                                </div>
                                <div style={{ flexShrink: 0 }}>
                                  <IonText>
                                    <strong>
                                      {NumberUtils.formatCurrency(
                                        tx.amount,
                                        currency,
                                      )}
                                    </strong>
                                  </IonText>
                                </div>
                                {!isReadOnly && (
                                  <span
                                    className="transaction-edit-button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      if (!isSaving) {
                                        handleEditTransaction(tx);
                                      }
                                    }}
                                  >
                                    <Pencil size={20} />
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    ) : null}

                    {transactions.length >= 500 && (
                      <IonText color="warning" className="ion-padding-top">
                        <small>Maximum transaction limit reached (500)</small>
                      </IonText>
                    )}
                  </div>
                </IonItem>
              </>
            )}
          </IonList>

          {/* Delete Button */}
          {!isReadOnly && (
            <div className="modal-delete-button-container">
              <IonButton
                fill="clear"
                color="danger"
                onClick={handleDeleteEventClick}
                disabled={isSaving}
              >
                <Icon
                  icon="Trash"
                  slot="start"
                  color="var(--ion-color-danger)"
                />
                Delete Event
              </IonButton>
            </div>
          )}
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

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
  IonText,
} from '@ionic/react';
import { useConfirmDiscard } from '@/core/contexts/DiscardDialogContext';
import { useAppToast } from '@/core/hooks/useAppToast';
import { useApiRequest, type ApiCallOptions } from '@/core/hooks/useApiRequest';
import { lockClosedOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import EventReceiptsStrip from '@/features/receipts/components/EventReceiptsStrip';
import { useOpenReceiptDetail } from '@/features/receipts/hooks/useOpenReceiptDetail';
import { duplicateWarning } from '../utils/duplicateWarning';
import { DuplicateWarningNote } from './DuplicateWarningNote';
import { Pencil, Receipt, Trash } from 'lucide-react';
import { IconButton } from '@/core/components/IconButton';
import { useApp } from '@/core/features/app/contexts/AppContext';
import {
  FlowEvent,
  FlowEventStatus,
  Account,
  Category,
  FlowEventChange,
  Flow,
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
import FlowEventDeleteConfirmDialog from './FlowEventDeleteConfirmDialog';
import InlineTransactionForm from './InlineTransactionForm';
import './FlowEventEditModal.scss';
import { useBudgetPermission } from '@/features/budget-tracker/hooks/useBudgetPermission';
import { useDateFormatPreference } from '@/core/contexts/DateFormatContext';

interface FormData {
  nm: string;
  amt: string; // Changed to string for CurrencyInput
  payOn: string; // ISO date string
  act: string;
  cat: string;
  sts: FlowEventStatus;
  des: string;
  xfr?: string; // Transfer destination account
}

interface Transaction {
  id: string;
  amount: number;
  date: Date;
  description?: string;
  /**
   * Receipt this transaction was posted from, if any. Receipt-linked rows are
   * read-only here: their amounts come from the receipt's lines, so edits
   * belong on the receipt (the row links there instead). The server enforces
   * the same rule (updateTransactions never touches receipt-linked rows).
   */
  rcptId?: string;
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

/**
 * Why the editor is being opened. `addTransaction` (the resolve prompt's
 * "Add Transaction" button) opens it with the transaction form already
 * expanded and prefilled from the event. It only prepares a draft: nothing is
 * created until the user saves.
 */
export type FlowEventEditIntent = 'addTransaction';

/** Options every opener of the editor accepts (planner and charts alike). */
export interface FlowEventEditOptions {
  intent?: FlowEventEditIntent;
}

interface FlowEventEditModalProps {
  isOpen: boolean;
  onClose: () => void;
  flowEvent?: FlowEvent;
  accounts: Account[];
  categories: Category[];
  onEditFlow?: (flow: Flow) => void;
  /** Called after changes are successfully saved */
  onSaved?: () => void;
  /** Applied once, when the modal opens (see FlowEventEditIntent). */
  initialAction?: FlowEventEditIntent;
}

const emptyTransactionDraft = (): TransactionFormData => ({
  amount: '',
  date: DateUtils.toDateAtNoon(new Date()).toISOString(),
  description: '',
});

const newTransactionId = (): string =>
  `tx_${Date.now()}_${Math.random().toString(36).substring(2, 11)}`;

/**
 * Handles saving or deleting flow event changes based on what overrides remain
 */
const handleFlowEventChanges = async (
  change: Partial<FlowEventChange>,
  flowEvent: FlowEvent,
  budgetTrackerService: any,
  opts?: ApiCallOptions,
): Promise<void> => {
  // Always add required fields to properly evaluate what remains
  change.budgetId = flowEvent.item.bgt;
  change.itemId = flowEvent.item.id;
  change.pos = flowEvent.pos;
  if (flowEvent.change?.id) {
    change.id = flowEvent.change.id;
  }

  // Check if change only contains required fields (no actual overrides)
  const requiredFields = ['budgetId', 'itemId', 'pos', 'id'];
  const hasActualChanges = Object.keys(change).some(
    (key) =>
      !requiredFields.includes(key) &&
      change[key as keyof typeof change] !== undefined,
  );

  if (!hasActualChanges && flowEvent.change) {
    // Delete the change entirely since no overrides are needed
    await budgetTrackerService.deleteChangeForFlowEvent(
      flowEvent.item.id,
      flowEvent.pos,
      opts,
    );
  } else if (hasActualChanges) {
    // Save the change with overrides
    await budgetTrackerService.saveFlowEventChange(flowEvent, change, opts);
  }
  // If no actual changes and no existing change, do nothing
};

const FlowEventEditModal: React.FC<FlowEventEditModalProps> = ({
  isOpen,
  onClose,
  flowEvent,
  accounts,
  categories,
  onEditFlow,
  onSaved,
  initialAction,
}) => {
  const { budgetTrackerService, currency } = useApp();
  const { isReadOnly } = useBudgetPermission();
  const { presentApiError } = useAppToast();
  const { request, requestOrThrow } = useApiRequest();
  const dateFormat = useDateFormatPreference();
  const askDiscard = useConfirmDiscard();
  const [isSaving, setIsSaving] = useState(false);
  // True while the receipt strip has a scan/parse in flight: drives the
  // standard AI wait overlay (pig) and blocks the dialog from closing until
  // the receipt is read.
  const [receiptBusy, setReceiptBusy] = useState(false);
  const [formData, setFormData] = useState<FormData>({
    nm: '',
    amt: '',
    payOn: '',
    act: '',
    cat: '',
    sts: FlowEventStatus.Scheduled,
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
  // Tracks which row (if any) is currently showing the inline
  // delete-confirmation prompt instead of its normal display. The
  // actual delete only fires when the user confirms — Cancel clears
  // this back to null and the row reappears unchanged.
  const [pendingDeleteTransactionId, setPendingDeleteTransactionId] = useState<
    string | null
  >(null);
  const [transactionFormData, setTransactionFormData] =
    useState<TransactionFormData>(emptyTransactionDraft);
  // The open inline form's starting values, so an untouched draft (including
  // a prefilled one) never counts as unsaved work.
  const [transactionDraftBaseline, setTransactionDraftBaseline] =
    useState<TransactionFormData>(emptyTransactionDraft);
  // A new-transaction draft gets its id once, when it opens, so every path
  // that commits it (inline Save, header Save, a retried header Save) adds
  // the same transaction instead of a second one.
  const draftIdRef = useRef<string | null>(null);
  // Guards the header Save against a second activation before React has
  // re-rendered with isSaving (a fast double tap would send two requests).
  const saveInFlightRef = useRef(false);
  // Tracks the closed -> open transition so per-open setup (collapsing the
  // form, applying initialAction) runs once per open and never again when a
  // re-emitted flowEvent re-runs the effects while the modal stays open.
  const wasOpenRef = useRef(false);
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
      // Clear any in-flight per-row UI states from a previous open.
      setPendingDeleteTransactionId(null);
      if (flowEvent) {
        const formattedAmt = NumberUtils.formatCurrency(
          flowEvent.amt,
          currency,
        ); // Use effective amount

        const xfrValue = flowEvent.change?.xfr ?? flowEvent.item.xfr;

        const initialFormData: FormData = {
          nm: flowEvent.nm, // Use effective name (already has changes applied)
          amt: formattedAmt, // Use effective amount (already has changes applied)
          payOn: flowEvent.payOn.toISOString(), // Use effective payOn (already has changes applied)
          act: flowEvent.change?.act ?? flowEvent.item.act, // Use effective account (check override first)
          cat: flowEvent.change?.cat ?? flowEvent.item.cat, // Use effective category (check override first)
          sts: flowEvent.sts as any, // Use effective status (already has changes applied)
          des: flowEvent.change?.des ?? flowEvent.item.des ?? '', // Check override first to preserve empty strings
          xfr: xfrValue, // Transfer destination account
        };
        setFormData(initialFormData);
        setOriginalFormData(initialFormData);

        // Load any recorded transactions (every flow event holds them now)
        if (flowEvent.change?.txs) {
          setTransactions(flowEvent.change.txs);
          setOriginalTransactions(flowEvent.change.txs);
        } else {
          setTransactions([]);
          setOriginalTransactions([]);
        }
      } else {
        // Reset to default form data when no flowEvent
        setFormData({
          nm: '',
          amt: '',
          payOn: '',
          act: '',
          cat: '',
          sts: FlowEventStatus.Scheduled,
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
  }, [flowEvent, isOpen, currency]);

  // Per-open setup for the inline transaction form. Every open starts
  // collapsed with an empty draft, so a draft left open at the last close
  // never leaks into the next event. An `addTransaction` open instead starts
  // with the form expanded and prefilled from this event: the event's amount
  // as a positive value (transaction amounts are always positive), its pay
  // date, and no description. Read-only viewers and transfer events have no
  // transaction form, so the intent is ignored for them. This runs only on
  // the closed -> open transition (wasOpenRef), never on a flowEvent
  // re-emit, so the inline transaction form's draft fields and its expanded
  // state survive an SSE update. Nothing else does: the hydration effect
  // above keys on `flowEvent`, so a re-emit while open resets the event
  // fields (formData, touched) and the transactions list to the server's
  // copy, dropping unsaved list edits.
  //
  // The open -> closed transition collapses the form. Both hosts keep this
  // component mounted after close, and an expanded form is what arms the
  // document-level Enter/Escape handler below, so a form left open on a
  // hidden dialog would otherwise keep swallowing those keys app-wide.
  useEffect(() => {
    const opening = isOpen && !wasOpenRef.current;
    const closing = !isOpen && wasOpenRef.current;
    wasOpenRef.current = isOpen;
    if (closing) {
      draftIdRef.current = null;
      setIsAddingTransaction(false);
      setEditingTransactionId(null);
      return;
    }
    if (!opening) return;

    saveInFlightRef.current = false;
    setEditingTransactionId(null);
    setTransactionTouched({ amount: false, date: false });

    const prefill =
      initialAction === 'addTransaction' &&
      !!flowEvent &&
      !isReadOnly &&
      flowEvent.item.category?.typ !== 'T';
    const draft: TransactionFormData = prefill
      ? {
          amount: NumberUtils.formatCurrency(Math.abs(flowEvent.amt), currency),
          date: DateUtils.toDateAtNoon(flowEvent.payOn).toISOString(),
          description: '',
        }
      : emptyTransactionDraft();
    draftIdRef.current = prefill ? newTransactionId() : null;
    setIsAddingTransaction(prefill);
    setTransactionFormData(draft);
    setTransactionDraftBaseline(draft);
  }, [isOpen, flowEvent, initialAction, isReadOnly, currency]);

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

    // For Transfer flows, require destination account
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
    if (!flowEvent || saveInFlightRef.current) {
      return;
    }

    const isValid = validateForm();
    // A transaction form still open when the dialog is saved is part of the
    // save (L5): a valid one is committed exactly once, an invalid one blocks
    // the save and shows its errors, a blank one is ignored.
    const draft = pendingTransactionDraft();
    const isDraftValid = draft === 'invalid' ? validateTransactionForm() : true;
    if (!isValid || !isDraftValid) {
      return;
    }
    let transactionsToSave = transactions;
    if (draft === 'valid') {
      transactionsToSave = captureTransactionDraft()(transactions);
      setTransactions(transactionsToSave);
      handleCancelTransaction();
    }

    try {
      saveInFlightRef.current = true;
      setIsSaving(true);

      const account = accounts.find((a) => a.id === formData.act);
      const category = categories.find((c) => c.id === formData.cat);

      if (!account || !category) {
        throw new Error('Invalid account or category selected');
      }

      // Check if user is resolving the flow event
      const isResolving = formData.sts === FlowEventStatus.Resolved;

      // Start with existing change object to preserve fields like sort and payOn from dragging
      const change: Partial<FlowEventChange> = { ...flowEvent.change };

      // Compare form values against EFFECTIVE values to detect actual user changes
      // This preserves existing changes while only updating fields the user modified

      // Get original flow values (without any changes applied)
      const originalFlow = flowEvent.item;
      const originalSchedule = flowEvent.schedule;

      // Compare against effective flow name
      // First check if user is reverting to original value
      const formName = (formData.nm || '').trim();
      const originalName = (originalFlow.nm || '').trim();
      const effectiveName = (flowEvent.nm || '').trim();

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
        flowEvent.amt,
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
      if (formData.payOn !== flowEvent.payOn.toISOString()) {
        // Check if user is actually reverting to the original date
        const formDateStartOfDay = DateUtils.getStartOfDaySeconds(
          new Date(formData.payOn),
        );
        const originalDateStartOfDay = DateUtils.getStartOfDaySeconds(
          flowEvent.dueOn,
        );

        if (formDateStartOfDay === originalDateStartOfDay) {
          // User changed back to original date, remove the payOn override
          if (change.payOn) {
            change.payOn = undefined;
          }
          // Also remove sort if it was set due to date change and we're back to original
          if (
            change.sort !== undefined &&
            change.sort !== flowEvent.item.sort
          ) {
            change.sort = undefined;
          }
        } else {
          // User is changing to a genuinely different date
          // Ensure the date is always normalized to noon UTC for consistency
          const payOnDate = DateUtils.toDateAtNoon(new Date(formData.payOn));
          change.payOn = payOnDate;

          // When date changes via form field, position the event above the first event on the new date
          // This mimics dragging to the top of the new date group
          const currentEvents = budgetTrackerService.getCurrentFlowEvents();

          // Find all events on the new date (excluding headers and the current event)
          const eventsOnNewDate = currentEvents.filter(
            (event) =>
              !event.header &&
              event.id !== flowEvent.id &&
              new Date((event as FlowEvent).payOn).toDateString() ===
                payOnDate.toDateString(),
          ) as FlowEvent[];

          if (eventsOnNewDate.length > 0) {
            // Find the minimum sort value on the new date
            const minSort = Math.min(
              ...eventsOnNewDate.map((e) => e.sort || 0),
            );
            // Position this event above the first event (use small decrement like drag logic)
            change.sort = minSort - 0.5;
          } else {
            // If no events on new date, don't set sort override - let it use the original flow sort
            if (change.sort !== undefined) {
              change.sort = undefined;
            }
          }
        }
      }

      // Compare against effective flow account ID
      // First check if user is reverting to original value
      if (formData.act === originalFlow.act) {
        // User selected the original account - remove any existing override
        if (change.act) {
          change.act = undefined;
        }
      } else if (formData.act !== flowEvent.item.account.id) {
        // User selected a different account - add/update override
        change.act = formData.act;
      }
      // If form matches effective and it's not the original, keep existing override

      // Note: Category is not editable in FlowEventEditModal, so no cat override logic needed

      // Compare against effective flow transfer destination
      // First check if user is reverting to original value
      if (formData.xfr === originalFlow.xfr) {
        // User selected the original transfer destination - remove any existing override
        if (change.xfr) {
          change.xfr = undefined;
        }
      } else if (formData.xfr !== flowEvent.item.xfr) {
        // User selected a different transfer destination - add/update override
        change.xfr = formData.xfr;
      }
      // If form matches effective and it's not the original, keep existing override

      // Compare against effective flow description
      const formDescription = (formData.des || '').trim();
      const originalDescription = (originalFlow.des || '').trim();
      const effectiveDescription = (flowEvent.des || '').trim();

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
        if (formData.sts === FlowEventStatus.Scheduled) {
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

      // Only include `change.txs` in the save when the user actually
      // modified the transaction set. Without this guard the backend's
      // updateTransactions would DELETE+INSERT the rows (with new
      // auto-generated UUIDs) for every save — even saves that only
      // changed nm/sts/sort/etc. — producing wasted DB ops, churn on the
      // displayed tx IDs, and unnecessary contention on the change row's
      // FOR UPDATE lock. balanceDelta would always be 0 in those cases,
      // so balance and the account SSE were unaffected, but the row
      // churn was still observable.
      //
      // Reuses hasTransactionChanges() so save behavior and the
      // canDismiss "unsaved changes" warning stay consistent — both
      // measure dirty in the same way.
      //
      // Account balance impact for the changed txs is applied server-side
      // in updateTransactions via accountRepository.applyTransactionBalanceImpact.
      if (hasTransactionChanges(transactionsToSave)) {
        change.txs = transactionsToSave;
      }

      isClosingRef.current = true;

      if (isResolving) {
        // If resolving, save any other field changes first, then resolve
        if (Object.keys(change).length > 0) {
          // Set required fields for the change
          change.budgetId = flowEvent.item.bgt;
          change.itemId = flowEvent.item.id;
          change.pos = flowEvent.pos;
          if (flowEvent.change?.id) {
            change.id = flowEvent.change.id;
          }

          // Save other changes first (no SSE wait - the resolve below will confirm)
          await requestOrThrow(
            (opts) =>
              budgetTrackerService.saveFlowEventChange(flowEvent, change, opts),
            { context: 'save event change', showErrorToast: false },
          );
        }

        // Now resolve the flow event with SSE confirmation tracking.
        // resolveFlowEvent acts on the service's SELECTED event, and the
        // grid can drop its selection while this modal is open (row data
        // re-emitting clears it), which made the resolve silently no-op.
        // Re-select this modal's own event first (same dance as the
        // toolbar's resolve button).
        budgetTrackerService.selectFlowEvent(flowEvent);
        await new Promise((resolve) => setTimeout(resolve, 50));
        await requestOrThrow(
          (opts) => budgetTrackerService.resolveFlowEvent(opts),
          {
            context: 'resolve',
            optimistic: true,
            awaitSSEConfirmation: true,
            showErrorToast: false,
          },
        );
      } else {
        // Standard save logic for non-resolving changes
        await requestOrThrow(
          (opts) =>
            handleFlowEventChanges(
              change,
              flowEvent,
              budgetTrackerService,
              opts,
            ),
          {
            context: 'save event change',
            awaitSSEConfirmation: true,
            showErrorToast: false,
          },
        );
      }

      // Only now are these transactions saved. Marking them before the
      // request meant a failed save left them looking saved, so a retry
      // sent no transactions at all and silently dropped them.
      setOriginalTransactions([...transactionsToSave]);
      onSaved?.();
      onClose();
    } catch (error) {
      console.error('Error saving flow event:', error);
      isClosingRef.current = false;
      saveInFlightRef.current = false;
      setIsSaving(false);
      presentApiError(error, 'save flow event');
    }
  };

  const handleDeleteEventClick = () => {
    setShowDeleteConfirm(true);
  };

  const handleDeleteEvent = async () => {
    if (!flowEvent) {
      return;
    }

    setIsSaving(true);
    const eventName = flowEvent.nm || flowEvent.item?.nm || 'Event';
    await request(
      (opts) => budgetTrackerService.deleteFlowEvent(flowEvent, opts),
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
      },
    );
  };

  const formatStatusLabel = (status: FlowEventStatus): string => {
    switch (status) {
      case FlowEventStatus.Scheduled:
        return 'Scheduled';
      case FlowEventStatus.Paid:
        return 'Paid/Spent';
      case FlowEventStatus.Resolved:
        return 'Resolved';
      default:
        return status;
    }
  };

  const handleEditFlow = () => {
    if (flowEvent && onEditFlow) {
      onClose();
      onEditFlow(flowEvent.item);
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
  const hasTransactionChanges = (
    list: Transaction[] = transactions,
  ): boolean => {
    // Check if transaction arrays are different
    if (list.length !== originalTransactions.length) {
      return true;
    }

    // Check if any transactions have been modified
    return !list.every((tx, index) => {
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

    // Check if there are unsaved form or transaction changes. An open
    // transaction form counts once the user has changed it: the header Save
    // would commit it, so closing would lose it. An untouched form (even a
    // prefilled one) is not unsaved work.
    const formChanged = hasFormChanges();
    const transactionsChanged = hasTransactionChanges();
    const draftChanged =
      (isAddingTransaction || editingTransactionId !== null) &&
      (transactionFormData.amount !== transactionDraftBaseline.amount ||
        transactionFormData.date !== transactionDraftBaseline.date ||
        transactionFormData.description !==
          transactionDraftBaseline.description);

    if (formChanged || transactionsChanged || draftChanged) {
      // The shared discard dialog; a "discard" answer latches the close so
      // IonModal's own canDismiss cannot ask a second time.
      const discard = await askDiscard();
      if (discard) isClosingRef.current = true;
      return discard;
    }
    return true;
  };

  // Opening a receipt from the strip must respect this modal's unsaved-changes
  // guard: run canDismissModal() FIRST (it prompts on unsaved edits), and only
  // when the dismissal is confirmed close the modal and let the hook navigate.
  // If the user chooses to keep editing, return false so the hook does NOT
  // navigate - navigating first would strand the discard prompt over the
  // receipts route and desync this modal's isOpen. Setting isClosingRef short-
  // circuits IonModal's own canDismiss so the prompt can never fire twice.
  const dismissForReceiptOpen = async (): Promise<boolean> => {
    const canClose = await canDismissModal();
    if (!canClose) return false;
    isClosingRef.current = true;
    onClose();
    return true;
  };
  const openReceiptDetail = useOpenReceiptDetail(
    flowEvent?.item.bgt ?? '',
    dismissForReceiptOpen,
  );

  // Handle modal close
  const handleClose = () => {
    onClose();
  };

  // Transaction management functions
  // Opens the inline form with `draft` as both its values and its baseline.
  const openTransactionForm = (
    draft: TransactionFormData,
    editingId: string | null,
  ) => {
    setIsAddingTransaction(editingId === null);
    setEditingTransactionId(editingId);
    draftIdRef.current = editingId === null ? newTransactionId() : null;
    setTransactionFormData(draft);
    setTransactionDraftBaseline(draft);
    setTransactionTouched({ amount: false, date: false });
  };

  const handleAddTransaction = () => {
    openTransactionForm(emptyTransactionDraft(), null);
  };

  const handleEditTransaction = (transaction: Transaction) => {
    if (transaction.rcptId) return; // Receipt-linked: edits belong on the receipt
    openTransactionForm(
      {
        amount: NumberUtils.formatCurrency(transaction.amount, currency),
        date: DateUtils.toDateAtNoon(transaction.date).toISOString(),
        description: transaction.description || '',
      },
      transaction.id,
    );
  };

  // Closes the form. The draft id is kept until the next draft opens, so a
  // second commit of the same draft in the same tick (a double Enter, before
  // React re-renders) replaces the row instead of adding another.
  const handleCancelTransaction = () => {
    setIsAddingTransaction(false);
    setEditingTransactionId(null);
    const empty = emptyTransactionDraft();
    setTransactionFormData(empty);
    setTransactionDraftBaseline(empty);
    setTransactionTouched({ amount: false, date: false });
  };

  const handleDeleteTransaction = (transactionId: string) => {
    setTransactions((prev) =>
      prev.filter((t) => t.id !== transactionId || t.rcptId),
    );
  };

  const isTransactionDraftValid = (): boolean =>
    NumberUtils.validateCurrency(transactionFormData.amount, currency) === '' &&
    NumberUtils.currencyToMinorUnits(transactionFormData.amount, currency) >
      0 &&
    !!transactionFormData.date;

  const validateTransactionForm = (): boolean => {
    setTransactionTouched({ amount: true, date: true });
    return isTransactionDraftValid();
  };

  /**
   * What the header Save should do with the inline form (L5): nothing when no
   * form is open; ignore a new-transaction form the user left blank (no
   * amount and no description); block on an invalid one; otherwise commit it.
   */
  const pendingTransactionDraft = ():
    | 'none'
    | 'blank'
    | 'invalid'
    | 'valid' => {
    if (!isAddingTransaction && !editingTransactionId) return 'none';
    if (
      isAddingTransaction &&
      !transactionFormData.amount.trim() &&
      !transactionFormData.description.trim()
    ) {
      return 'blank';
    }
    return isTransactionDraftValid() ? 'valid' : 'invalid';
  };

  /**
   * Captures the open form now and returns a pure function that applies it
   * to a list: it updates the row being edited, or adds the new draft at the
   * top under its one draft id. Replacing any row that already carries that
   * id keeps a second commit of the same draft from adding a duplicate.
   */
  const captureTransactionDraft = (): ((
    list: Transaction[],
  ) => Transaction[]) => {
    const amount = NumberUtils.currencyToMinorUnits(
      transactionFormData.amount,
      currency,
    );
    const date = DateUtils.toDateAtNoon(new Date(transactionFormData.date));
    const description = transactionFormData.description.trim() || undefined;

    if (editingTransactionId) {
      const editingId = editingTransactionId;
      return (list) =>
        list.map((t) => {
          if (t.id !== editingId) return t;
          const updated: Transaction = { ...t, amount, date, description };
          removeUndefined(updated);
          return updated;
        });
    }

    draftIdRef.current ??= newTransactionId();
    const added: Transaction = {
      id: draftIdRef.current,
      amount,
      date,
      description,
    };
    removeUndefined(added);
    return (list) => [added, ...list.filter((t) => t.id !== added.id)];
  };

  const handleSaveTransaction = () => {
    if (!validateTransactionForm()) {
      return;
    }
    const apply = captureTransactionDraft();
    setTransactions((prev) => apply(prev));
    handleCancelTransaction();
  };

  // Calculate total from transactions
  const calculateTransactionTotal = (): number => {
    return transactions.reduce((sum, tx) => sum + tx.amount, 0);
  };

  // Calculate progress percentage
  const calculateProgress = (): number => {
    const total = calculateTransactionTotal();
    const budgetAmount = flowEvent ? flowEvent.amt : 0;
    if (budgetAmount === 0) return 0; // Handle division by zero
    // Return actual percentage, even if over 100. Use absolute values to avoid negative percentages.
    return (Math.abs(total) / Math.abs(budgetAmount)) * 100;
  };

  // Check if this is an income flow (affects progress bar color logic)
  const isIncomeFlow = flowEvent?.item?.category?.typ === 'I';

  // Thresholds differ by category type:
  // - Income: yellow until goal met, green at 100%+ (goal reached)
  // - Expense: green until limit, yellow at 100%, red when exceeded (over budget)
  const progressThresholds = isIncomeFlow
    ? { success: 100, warning: 1 } // Income: green at 100%+, yellow below
    : { danger: 100.0001, warning: 100, success: 1 }; // Expense: red over 100%

  // Handle keyboard events for transaction form. The listener is armed only
  // while this dialog is open with the form expanded: it captures Enter and
  // Escape for the whole document, so it must never outlive the dialog.
  useEffect(() => {
    if (!isOpen || (!isAddingTransaction && !editingTransactionId)) return;
    const handleKeyDown = (e: KeyboardEvent) => {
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
  }, [isOpen, isAddingTransaction, editingTransactionId, transactionFormData]);

  if (!flowEvent) {
    return null;
  }

  return (
    <>
      <StandardModalLayout
        isOpen={isOpen}
        onClose={handleClose}
        title={isReadOnly ? 'View Flow Event' : 'Edit Flow Event'}
        canDismiss={canDismissModal}
        onSave={!isReadOnly ? handleSave : undefined}
        saveDisabled={isSaving}
        isLoading={receiptBusy}
        loadingIndicator={receiptBusy ? 'ai-pig' : 'spinner'}
        loadingMessage="Reading your receipt…"
      >
        <IonContent>
          <IonList className="eb-form item-event-edit-form" inset={true}>
            <div className="top-row">
              <IonText
                className="ion-padding-horizontal occurrence-text"
                style={{ textAlign: 'center' }}
              >
                <span>
                  Payment #{flowEvent.pos}
                  {flowEvent.periodStart &&
                    flowEvent.periodEnd &&
                    (() => {
                      const startDate = DateUtils.toDateAtNoon(
                        new Date(flowEvent.periodStart),
                      );
                      const endDate = DateUtils.toDateAtNoon(
                        new Date(flowEvent.periodEnd),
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
                  onClick={handleEditFlow}
                >
                  Go to parent flow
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
                      ? DateUtils.formatDate(
                          new Date(formData.payOn),
                          dateFormat,
                        )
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
                        <strong>Scheduled:</strong> The event is upcoming, or
                        already past its due date but not yet paid.
                      </p>
                      <p>
                        <strong>Paid/Spent:</strong> You've marked the event as
                        paid, but the bank hasn't moved your account balance
                        yet. The event stays on the <em>Planner</em> with a
                        checkmark in the <em>Paid</em> column, and its amount
                        keeps showing in your projection.
                      </p>
                      <p>
                        <strong>Resolved:</strong> The event is closed. Saving
                        with this status moves the event off the{' '}
                        <em>Planner</em> and into your <em>History</em>, and
                        applies its amount to your account balance.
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
                    <IonSelectOption value={FlowEventStatus.Scheduled}>
                      {formatStatusLabel(FlowEventStatus.Scheduled)}
                    </IonSelectOption>
                    <IonSelectOption value={FlowEventStatus.Paid}>
                      {formatStatusLabel(FlowEventStatus.Paid)}
                    </IonSelectOption>
                    <IonSelectOption value={FlowEventStatus.Resolved}>
                      {formatStatusLabel(FlowEventStatus.Resolved)}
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

            {/* Transactions section - every event holds transactions; transfers excluded */}
            {flowEvent?.item.category?.typ !== 'T' && (
              <>
                <IonItem lines="full">
                  <div style={{ width: '100%' }}>
                    <div className="transactions-section-header">
                      <FieldLabel
                        label="Transactions"
                        required={false}
                        info={
                          <>
                            <h4>Transactions</h4>
                            <p>
                              Add transactions manually to track actual amounts
                              against this budgeted flow.
                            </p>
                            <p>
                              Transactions you add here stay on the event until
                              you resolve it.
                            </p>
                            <p>
                              You can also bring in bank or uploaded
                              transactions with Match Transactions on the
                              Planner toolbar. When those bring the total to or
                              past the budgeted amount, the event resolves on
                              its own.
                            </p>
                          </>
                        }
                        infoTriggerId="transaction-tracking-info"
                      />
                      {/* Progress block (bar + spent/percent breakdown).
                          On wider screens it sits inline between the
                          label and the + button; on phones it wraps
                          underneath them (see .transactions-progress-block
                          in the SCSS). */}
                      <div className="transactions-progress-block">
                        <ProgressBar
                          value={calculateProgress()}
                          height={6}
                          thresholds={progressThresholds}
                        />
                        <div
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            gap: '8px',
                            marginTop: '4px',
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
                                flowEvent.amt,
                                currency,
                              )}
                              {calculateTransactionTotal() !==
                                flowEvent.amt && (
                                <span
                                  style={{
                                    color: isIncomeFlow
                                      ? Math.abs(calculateTransactionTotal()) >=
                                        Math.abs(flowEvent.amt)
                                        ? 'var(--ion-color-success)' // Income: goal met = green
                                        : 'var(--ion-color-warning)' // Income: under goal = yellow
                                      : Math.abs(calculateTransactionTotal()) >
                                          Math.abs(flowEvent.amt)
                                        ? 'var(--ion-color-danger)' // Expense: over budget = red
                                        : 'var(--ion-color-success)', // Expense: under budget = green
                                  }}
                                >
                                  {' '}
                                  (
                                  {NumberUtils.formatCurrency(
                                    Math.abs(
                                      calculateTransactionTotal() -
                                        flowEvent.amt,
                                    ),
                                    currency,
                                  )}{' '}
                                  {Math.abs(calculateTransactionTotal()) >
                                  Math.abs(flowEvent.amt)
                                    ? 'over'
                                    : 'under'}
                                  )
                                </span>
                              )}
                            </small>
                          </IonText>
                          <IonText
                            color={
                              isIncomeFlow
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
                      {!isReadOnly && (
                        <IconButton
                          icon="Plus"
                          ariaLabel="Add transaction"
                          disabled={
                            isSaving ||
                            transactions.length >= 500 ||
                            isAddingTransaction
                          }
                          onClick={handleAddTransaction}
                          iconStyle={{ color: 'var(--ion-color-primary)' }}
                        />
                      )}
                    </div>

                    {/* Inline add-transaction form. The trigger that
                        opens it is the + button in the section header
                        above (transaction-add-button); this block only
                        renders the form itself. */}
                    {!isReadOnly && isAddingTransaction && (
                      <div style={{ marginTop: '12px', marginBottom: '8px' }}>
                        <InlineTransactionForm
                          formData={transactionFormData}
                          onChange={setTransactionFormData}
                          touched={transactionTouched}
                          onTouched={setTransactionTouched}
                          currency={currency}
                          onCancel={handleCancelTransaction}
                          onSave={handleSaveTransaction}
                        />
                        <DuplicateWarningNote
                          text={
                            NumberUtils.currencyToMinorUnits(
                              transactionFormData.amount,
                              currency,
                            ) > 0
                              ? duplicateWarning(
                                  NumberUtils.currencyToMinorUnits(
                                    transactionFormData.amount,
                                    currency,
                                  ),
                                  transactionFormData.date,
                                  transactions,
                                  (cents) =>
                                    NumberUtils.formatCurrency(cents, currency),
                                )
                              : null
                          }
                        />
                      </div>
                    )}

                    {/* Transaction list */}
                    {transactions.length > 0 ? (
                      <div>
                        {transactions.map((tx) => (
                          <div key={tx.id}>
                            {editingTransactionId === tx.id ? (
                              <InlineTransactionForm
                                formData={transactionFormData}
                                onChange={setTransactionFormData}
                                touched={transactionTouched}
                                onTouched={setTransactionTouched}
                                currency={currency}
                                onCancel={handleCancelTransaction}
                                onSave={handleSaveTransaction}
                              />
                            ) : pendingDeleteTransactionId === tx.id ? (
                              /* Inline delete confirmation. Replaces the
                                 row content so the user can confirm or
                                 back out without leaving the modal. No
                                 leading Trash icon — re-showing the
                                 same icon the user just tapped reads as
                                 if the action didn't happen. The
                                 danger-tinted background and the
                                 explicit prompt carry the destructive
                                 context on their own. */
                              <div
                                style={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  gap: '12px',
                                  padding: '8px 12px',
                                  marginBottom: '6px',
                                  backgroundColor:
                                    'rgba(var(--ion-color-danger-rgb), 0.1)',
                                  border:
                                    '1px solid rgba(var(--ion-color-danger-rgb), 0.4)',
                                  borderRadius: '8px',
                                }}
                              >
                                <IonText style={{ flex: 1, minWidth: 0 }}>
                                  <small>
                                    Delete{' '}
                                    {NumberUtils.formatCurrency(
                                      tx.amount,
                                      currency,
                                    )}{' '}
                                    transaction?
                                  </small>
                                </IonText>
                                <div
                                  style={{
                                    display: 'flex',
                                    gap: '4px',
                                    flexShrink: 0,
                                  }}
                                >
                                  <IonButton
                                    fill="clear"
                                    size="small"
                                    onClick={() =>
                                      setPendingDeleteTransactionId(null)
                                    }
                                  >
                                    Cancel
                                  </IonButton>
                                  <IonButton
                                    fill="solid"
                                    color="danger"
                                    size="small"
                                    onClick={() => {
                                      handleDeleteTransaction(tx.id);
                                      setPendingDeleteTransactionId(null);
                                    }}
                                  >
                                    Delete
                                  </IonButton>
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
                                    // Double-tap detected. Receipt-linked rows
                                    // are read-only here - open the receipt
                                    // (where edits belong) instead of the
                                    // inline editor.
                                    if (tx.rcptId) {
                                      openReceiptDetail(tx.rcptId);
                                    } else {
                                      handleEditTransaction(tx);
                                    }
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
                                      {DateUtils.formatDate(
                                        tx.date,
                                        dateFormat,
                                      )}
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
                                {tx.rcptId ? (
                                  /* Receipt-linked: read-only row. The only
                                     action is opening the source receipt -
                                     re-confirming it there is how these
                                     amounts change. Safe in read-only
                                     budgets too (pure navigation). */
                                  <div className="transaction-row-actions">
                                    <span
                                      className="transaction-view-receipt-button"
                                      role="button"
                                      aria-label="View receipt"
                                      title="From a receipt - edit there"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        if (!isSaving && tx.rcptId) {
                                          openReceiptDetail(tx.rcptId);
                                        }
                                      }}
                                    >
                                      <Receipt size={18} />
                                    </span>
                                  </div>
                                ) : (
                                  !isReadOnly && (
                                    <div className="transaction-row-actions">
                                      <span
                                        className="transaction-edit-button"
                                        role="button"
                                        aria-label="Edit transaction"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          if (!isSaving) {
                                            handleEditTransaction(tx);
                                          }
                                        }}
                                      >
                                        <Pencil size={18} />
                                      </span>
                                      <span
                                        className="transaction-delete-button"
                                        role="button"
                                        aria-label="Delete transaction"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          if (!isSaving) {
                                            // Don't delete immediately —
                                            // swap the row content for an
                                            // inline confirmation prompt.
                                            setPendingDeleteTransactionId(
                                              tx.id,
                                            );
                                          }
                                        }}
                                      >
                                        <Trash size={18} />
                                      </span>
                                    </div>
                                  )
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

            {/* Attached receipts + scan entry point (receipt plan 1, 7.2).
                Inside the list, after Transactions, so its rows line up
                with the fields above (R001). */}
            {flowEvent?.schId && (
              <EventReceiptsStrip
                budgetId={flowEvent.item.bgt}
                schId={flowEvent.schId}
                pos={flowEvent.pos}
                onBusyChange={setReceiptBusy}
                onOpenReceipt={openReceiptDetail}
              />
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
      <FlowEventDeleteConfirmDialog
        isOpen={showDeleteConfirm}
        onClose={() => setShowDeleteConfirm(false)}
        onConfirm={handleDeleteEvent}
        flowEvent={flowEvent}
      />
    </>
  );
};

export default FlowEventEditModal;

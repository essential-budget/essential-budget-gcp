import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  IonContent,
  IonList,
  IonItem,
  IonLabel,
  IonText,
  IonButton,
  IonSpinner,
  IonSegment,
  IonSegmentButton,
} from '@ionic/react';
import { arrowUndoOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import {
  HistoryItem,
  Flow,
  Account,
  Category,
} from '@my-eb-app/shared/types/budget-tracker';
import { BudgetIcon } from '@/core/components/BudgetIcon';
import FieldLabel from '@/core/components/FieldLabel';
import ProgressBar from '@/core/components/ProgressBar';
import { useTheme } from '@/core/contexts/ThemeContext';
import { formatScheduleSummary } from '@/features/budget-tracker/utils/ScheduleUtils';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import HistoryUndoConfirmDialog from './HistoryUndoConfirmDialog';
import { NumberUtils } from '@/core/utils/NumberUtils';
import { useApp } from '@/core/features/app/contexts/AppContext';
import EventReceiptsStrip from '@/features/receipts/components/EventReceiptsStrip';
import { useOpenReceiptDetail } from '@/features/receipts/hooks/useOpenReceiptDetail';
import { format } from 'date-fns';
import {
  getCategoryColor,
  getAccountColor,
  type CategoryForColor,
} from '@my-eb-app/shared';
import './HistoryViewModal.scss';
import { useDateFormatPreference } from '@/core/contexts/DateFormatContext';

interface HistoryViewModalProps {
  isOpen: boolean;
  onClose: () => void;
  historyItemId?: string; // ID of history item to fetch and display (only used if historyItem not provided)
  historyItem?: HistoryItem; // Pre-fetched history item from cache (skip API call if provided)
  parentItem?: Flow; // Parent flow for the second tab
  accounts: Account[]; // Current accounts for icon/color lookup
  categories: Category[]; // Current categories for icon/color lookup
  onUndoSuccess?: () => void; // Callback for when undo operation succeeds
}

const HistoryViewModal: React.FC<HistoryViewModalProps> = ({
  isOpen,
  onClose,
  historyItemId,
  historyItem: cachedHistoryItem,
  parentItem,
  accounts,
  categories,
  onUndoSuccess,
}) => {
  const { currency, budgetTrackerService } = useApp();
  const dateFormat = useDateFormatPreference();
  const { isDark, palette, backgroundColor } = useTheme();

  const [activeTab, setActiveTab] = useState<'history' | 'item'>('history');
  // Ref to close parent modal after child confirm dialog finishes animating closed
  // Using ref instead of state to avoid closure issues in onClose callback
  const shouldCloseParentRef = useRef(false);

  // Fetch full history item data when modal opens
  const [historyItem, setHistoryItem] = useState<HistoryItem | null>(null);
  const [isLoadingHistoryItem, setIsLoadingHistoryItem] = useState(false);
  // True while the receipt strip has a scan/parse in flight: drives the
  // standard AI wait overlay (pig) and blocks the dialog from closing until
  // the receipt is read.
  const [receiptBusy, setReceiptBusy] = useState(false);
  // Opening a receipt from the strip dismisses this modal first, then deep-links
  // to the full-page receipt detail (so the page never renders behind the modal).
  const openReceiptDetail = useOpenReceiptDetail(
    historyItem?.bgtId ?? '',
    onClose,
  );

  // Convert categories to CategoryForColor format for color resolution
  const categoriesForColor = useMemo(
    () =>
      categories.map((c) => ({
        id: c.id,
        typ: c.typ,
        sort: c.sort,
        par: c.par,
      })) as (CategoryForColor & { id: string })[],
    [categories],
  );

  // Helper function to get dynamic category color
  const getDynamicCategoryColor = (category: Category | undefined): string => {
    if (!category) return isDark ? 'white' : 'black';
    const categoryForColor = {
      id: category.id,
      typ: category.typ,
      sort: category.sort,
      par: category.par,
    };
    return getCategoryColor(categoryForColor, categoriesForColor, {
      palette,
      backgroundColor,
    });
  };

  // Helper function to get dynamic account color
  const getDynamicAccountColor = (account: Account | undefined): string => {
    if (!account) return isDark ? 'white' : 'black';
    const accountIndex = accounts.findIndex((a) => a.id === account.id);
    return getAccountColor(accountIndex >= 0 ? accountIndex : 0, {
      palette,
      backgroundColor,
    });
  };

  // Helper functions to lookup account and category data by ID
  const getAccountById = (id?: string): Account | undefined => {
    if (!id) return undefined;
    return accounts.find((account) => account.id === id);
  };

  const getCategoryById = (id?: string): Category | undefined => {
    if (!id) return undefined;
    return categories.find((category) => category.id === id);
  };

  const [undoValidation, setUndoValidation] = useState<{
    canUndo: boolean;
    reason?: string;
  } | null>(null);
  const [isValidating, setIsValidating] = useState(false);
  const [showUndoAlert, setShowUndoAlert] = useState(false);

  // Fetch history item when modal opens (or use cached data if provided)
  useEffect(() => {
    if (isOpen && (historyItemId || cachedHistoryItem)) {
      // Reset state when modal opens
      setActiveTab('history');
      setHistoryItem(null);
      setUndoValidation(null);
      setIsValidating(false);

      // If cached history item is provided, use it directly (no API call needed)
      if (cachedHistoryItem) {
        setHistoryItem(cachedHistoryItem);
        setIsLoadingHistoryItem(false);
        return;
      }

      // Otherwise fetch from API
      setIsLoadingHistoryItem(true);
      const fetchHistoryItem = async () => {
        try {
          const historyRepo = budgetTrackerService.getHistoryRepository();
          if (historyRepo && historyItemId) {
            const item = await historyRepo.getById(historyItemId);
            setHistoryItem(item);
          }
        } catch (error) {
          console.error('Error fetching history item:', error);
        } finally {
          setIsLoadingHistoryItem(false);
        }
      };

      fetchHistoryItem();
    } else if (!isOpen) {
      // Clear state when modal closes
      setActiveTab('history');
      setHistoryItem(null);
      setUndoValidation(null);
      setIsValidating(false);
      setShowUndoAlert(false);
      shouldCloseParentRef.current = false;
      setIsLoadingHistoryItem(false);
    }
  }, [isOpen, historyItemId, cachedHistoryItem, budgetTrackerService]);

  // Validate undo eligibility when history item is loaded
  useEffect(() => {
    if (historyItem && !isLoadingHistoryItem) {
      validateUndo();
    }
  }, [historyItem, isLoadingHistoryItem]);

  const validateUndo = async () => {
    if (!historyItem) return;

    setIsValidating(true);
    try {
      const validation =
        await budgetTrackerService.canUndoHistoryItem(historyItem);
      setUndoValidation(validation);
    } catch {
      setUndoValidation({
        canUndo: false,
        reason: 'Error checking undo eligibility',
      });
    } finally {
      setIsValidating(false);
    }
  };

  const handleUndoConfirm = async (reverseBalance: boolean) => {
    if (!historyItem) return;

    await budgetTrackerService.undoHistoryItem(historyItem, reverseBalance);
    onUndoSuccess?.();
    // Close child dialog first, then parent after animation
    shouldCloseParentRef.current = true;
    setShowUndoAlert(false);
  };

  const formatDate = (timestamp: any) => {
    if (!timestamp) return 'N/A';
    try {
      const date = timestamp.toDate ? timestamp : new Date(timestamp);
      return format(date, 'MMM dd, yyyy');
    } catch {
      return 'Invalid Date';
    }
  };

  // Commented out - Status field is not currently displayed
  // const getStatusDisplay = (status: string) => {
  //   switch (status) {
  //     case 'paid':
  //     case 'P':
  //       return 'Paid';
  //     case 'resolved':
  //     case 'R':
  //       return 'Resolved';
  //     case 'deleted':
  //     case 'D':
  //       return 'Deleted';
  //     case 'pending':
  //       return 'Pending';
  //     case 'overdue':
  //       return 'Overdue';
  //     default:
  //       return status || 'Unknown';
  //   }
  // };

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title="Event History"
      isLoading={isLoadingHistoryItem || receiptBusy}
      loadingIndicator={receiptBusy ? 'ai-pig' : 'spinner'}
      loadingMessage={receiptBusy ? 'Reading your receipt…' : undefined}
    >
      <IonContent className="history-view-modal">
        {/* Show content only when history item is loaded */}
        {historyItem && (
          <>
            {/* Tab Navigation */}
            <IonSegment
              value={activeTab}
              onIonChange={(e) =>
                setActiveTab(e.detail.value as 'history' | 'item')
              }
              style={{ marginBottom: '16px' }}
            >
              <IonSegmentButton value="history">
                <IonLabel>Event</IonLabel>
              </IonSegmentButton>
              <IonSegmentButton value="item">
                <IonLabel>Flow</IonLabel>
              </IonSegmentButton>
            </IonSegment>

            {/* Event History Tab */}
            {activeTab === 'history' && (
              <>
                <IonList inset={true}>
                  {/* Event Name */}
                  <IonItem className="item-name" lines="full">
                    <div style={{ width: '100%' }}>
                      <FieldLabel label="Event Name" required={false} />
                      <div
                        style={{
                          marginTop: '8px',
                          marginBottom: '12px',
                          fontSize: '1rem',
                        }}
                      >
                        <IonText>{historyItem.nm}</IonText>
                      </div>
                    </div>
                  </IonItem>

                  {/* Account */}
                  {historyItem.actNm && (
                    <IonItem lines="full">
                      <div style={{ width: '100%' }}>
                        <FieldLabel label="Account" required={false} />
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            marginTop: '8px',
                            marginBottom: '12px',
                            gap: '12px',
                          }}
                        >
                          <div className="icon-container">
                            <BudgetIcon
                              icon={
                                parentItem?.account?.icn ??
                                getAccountById(historyItem.actId)?.icn ??
                                'Landmark'
                              }
                              color={getDynamicAccountColor(
                                parentItem?.account ??
                                  getAccountById(historyItem.actId),
                              )}
                              backgroundColor="transparent"
                              border={
                                !!(
                                  parentItem?.account?.icn ??
                                  getAccountById(historyItem.actId)?.icn
                                )
                              }
                            />
                          </div>
                          <IonText>{historyItem.actNm}</IonText>
                        </div>
                      </div>
                    </IonItem>
                  )}

                  {/* Category */}
                  {historyItem.catNm && (
                    <IonItem lines="full">
                      <div style={{ width: '100%' }}>
                        <FieldLabel label="Category" required={false} />
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            marginTop: '8px',
                            marginBottom: '12px',
                            gap: '12px',
                          }}
                        >
                          <div className="icon-container">
                            <BudgetIcon
                              icon={
                                parentItem?.category?.icn ??
                                getCategoryById(historyItem.catId)?.icn ??
                                'FolderKanban'
                              }
                              color={getDynamicCategoryColor(
                                parentItem?.category ??
                                  getCategoryById(historyItem.catId),
                              )}
                              backgroundColor="transparent"
                              border={
                                !!(
                                  parentItem?.category?.icn ??
                                  getCategoryById(historyItem.catId)?.icn
                                )
                              }
                            />
                          </div>
                          <IonText>{historyItem.catNm}</IonText>
                        </div>
                      </div>
                    </IonItem>
                  )}

                  <IonItem lines="full">
                    <div style={{ width: '100%' }}>
                      {parentItem?.category?.typ !== 'T' &&
                      historyItem.chg?.txs &&
                      historyItem.chg.txs.length > 0 ? (
                        // The row carries recorded transactions: show Actual Amount and Budgeted Amount (transfers excluded)
                        (() => {
                          // Use Math.abs() on each transaction to handle legacy negative amounts
                          const actualAmount = historyItem.chg.txs.reduce(
                            (sum: number, tx: any) => sum + Math.abs(tx.amount),
                            0,
                          );
                          const budgetedAmount =
                            historyItem.bgtAmt ?? historyItem.amt;
                          const absBudgetedAmount = Math.abs(budgetedAmount);

                          return (
                            <div
                              style={{
                                display: 'flex',
                                justifyContent: 'space-between',
                                gap: '16px',
                              }}
                            >
                              {/* Actual Amount */}
                              <div style={{ flex: 1 }}>
                                <FieldLabel
                                  label="Actual Amount"
                                  required={false}
                                />
                                <div
                                  style={{
                                    display: 'flex',
                                    alignItems: 'baseline',
                                    gap: '6px',
                                    flexWrap: 'wrap',
                                  }}
                                >
                                  <IonText>
                                    {NumberUtils.formatCurrency(
                                      actualAmount,
                                      currency,
                                    )}
                                  </IonText>
                                  {/* Show difference if budgeted and actual differ */}
                                  {absBudgetedAmount !== actualAmount && (
                                    <IonText
                                      color={
                                        actualAmount > absBudgetedAmount
                                          ? 'warning'
                                          : 'success'
                                      }
                                      style={{ fontSize: '0.85em' }}
                                    >
                                      (
                                      {NumberUtils.formatCurrency(
                                        Math.abs(
                                          actualAmount - absBudgetedAmount,
                                        ),
                                        currency,
                                      )}{' '}
                                      {actualAmount > absBudgetedAmount
                                        ? 'over'
                                        : 'under'}
                                      )
                                    </IonText>
                                  )}
                                </div>
                              </div>
                              {/* Budgeted Amount */}
                              <div style={{ flex: 1 }}>
                                <FieldLabel
                                  label="Budgeted Amount"
                                  required={false}
                                />
                                <IonText>
                                  {NumberUtils.formatCurrency(
                                    budgetedAmount,
                                    currency,
                                  )}
                                </IonText>
                              </div>
                            </div>
                          );
                        })()
                      ) : (
                        // Non-tracked: show simple Amount field
                        <>
                          <FieldLabel label="Amount" required={false} />
                          <IonText>
                            {NumberUtils.formatCurrency(
                              historyItem.amt,
                              currency,
                            )}
                          </IonText>
                        </>
                      )}
                    </div>
                  </IonItem>

                  {/* <IonItem>
                <IonLabel position="stacked">Status</IonLabel>
                <IonText>{getStatusDisplay(historyItem.sts)}</IonText>
              </IonItem> */}

                  <IonItem lines="full">
                    <div style={{ width: '100%' }}>
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          gap: '16px',
                        }}
                      >
                        <div style={{ flex: 1 }}>
                          <FieldLabel
                            label={
                              historyItem.sts === 'D'
                                ? 'Deleted Date'
                                : 'Resolved Date'
                            }
                            required={false}
                          />
                          <IonText>{formatDate(historyItem.dt)}</IonText>
                        </div>
                        <div style={{ flex: 1 }}>
                          <FieldLabel label="Due Date" required={false} />
                          <IonText>{formatDate(historyItem.due)}</IonText>
                        </div>
                      </div>
                    </div>
                  </IonItem>

                  {historyItem.pd && (
                    <IonItem lines="full">
                      <div style={{ width: '100%' }}>
                        <FieldLabel label="Paid Date" required={false} />
                        <IonText>{formatDate(historyItem.pd)}</IonText>
                      </div>
                    </IonItem>
                  )}

                  {/* Display the recorded transactions when the row carries any (transfers excluded) */}
                  {parentItem?.category?.typ !== 'T' &&
                    historyItem.chg?.txs &&
                    historyItem.chg.txs.length > 0 &&
                    (() => {
                      // Calculate total spent from transactions (use Math.abs on each to handle legacy negative amounts)
                      const totalSpent =
                        historyItem.chg?.txs?.reduce(
                          (sum: number, tx: any) => sum + Math.abs(tx.amount),
                          0,
                        ) || 0;
                      const budget = historyItem.bgtAmt ?? 0;
                      const absBudget = Math.abs(budget);

                      const percentage =
                        absBudget > 0
                          ? Math.round((totalSpent / absBudget) * 100)
                          : 0;
                      const difference = totalSpent - absBudget;

                      // Check if this is an income item (affects progress bar color logic)
                      const isIncomeItem = parentItem?.category?.typ === 'I';

                      // Thresholds differ by category type:
                      // - Income: yellow until goal met, green at 100%+ (goal reached)
                      // - Expense: green until limit, yellow at 100%, red when exceeded (over budget)
                      const progressThresholds = isIncomeItem
                        ? { success: 100, warning: 1 } // Income: green at 100%+, yellow below
                        : { danger: 100.0001, warning: 100, success: 1 }; // Expense: red over 100%

                      return (
                        <IonItem lines="full">
                          <div style={{ width: '100%' }}>
                            {/* Same label as the live event's section in
                                FlowEventEditModal, so a resolved row reads the
                                way the event it came from did. */}
                            <FieldLabel label="Transactions" required={false} />

                            {/* Progress bar */}
                            <div className="ion-padding-vertical">
                              <ProgressBar
                                value={percentage}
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
                                      totalSpent,
                                      currency,
                                    )}{' '}
                                    of{' '}
                                    {NumberUtils.formatCurrency(
                                      budget,
                                      currency,
                                    )}
                                    {difference !== 0 && (
                                      <span
                                        style={{
                                          color: isIncomeItem
                                            ? difference >= 0
                                              ? 'var(--ion-color-success)' // Income: goal met = green
                                              : 'var(--ion-color-warning)' // Income: under goal = yellow
                                            : difference > 0
                                              ? 'var(--ion-color-danger)' // Expense: over budget = red
                                              : 'var(--ion-color-success)', // Expense: under budget = green
                                        }}
                                      >
                                        {' '}
                                        (
                                        {NumberUtils.formatCurrency(
                                          Math.abs(difference),
                                          currency,
                                        )}{' '}
                                        {difference > 0 ? 'over' : 'under'})
                                      </span>
                                    )}
                                  </small>
                                </IonText>
                                <IonText
                                  color={
                                    isIncomeItem
                                      ? percentage >= 100
                                        ? 'success'
                                        : 'medium'
                                      : percentage >= 100
                                        ? 'danger'
                                        : 'medium'
                                  }
                                >
                                  <small>{percentage}%</small>
                                </IonText>
                              </div>
                            </div>

                            {/* Transaction list - read-only, styled like planner */}
                            <div>
                              {historyItem.chg.txs.map((tx: any) => (
                                <div
                                  key={tx.id}
                                  style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'space-between',
                                    padding: '12px',
                                    marginBottom: '8px',
                                    backgroundColor: 'var(--ion-color-light)',
                                    borderRadius: '8px',
                                  }}
                                >
                                  <div style={{ flex: 1, minWidth: 0 }}>
                                    <IonText>
                                      <small>{formatDate(tx.date)}</small>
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
                                  <div
                                    style={{
                                      flexShrink: 0,
                                      paddingLeft: '12px',
                                    }}
                                  >
                                    <IonText>
                                      <strong>
                                        {NumberUtils.formatCurrency(
                                          Math.abs(tx.amount),
                                          currency,
                                        )}
                                      </strong>
                                    </IonText>
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        </IonItem>
                      );
                    })()}

                  <IonItem lines="full">
                    <div style={{ width: '100%' }}>
                      <FieldLabel label="Notes" required={false} />
                      <div style={{ marginTop: '8px' }}>
                        <IonText>{historyItem.des || ''}</IonText>
                      </div>
                    </div>
                  </IonItem>

                  <div className="undo-section">
                    {/* Undo Section - Only in Event History tab */}
                    {(isValidating ||
                      (!undoValidation && isOpen && historyItem)) && (
                      <IonItem>
                        <div style={{ marginTop: '8px', width: '100%' }}>
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              gap: '8px',
                            }}
                          >
                            <IonSpinner name="crescent" />
                            <IonText color="medium">
                              Checking undo eligibility...
                            </IonText>
                          </div>
                        </div>
                      </IonItem>
                    )}

                    {!isValidating && undoValidation?.canUndo && (
                      <IonButton
                        expand="block"
                        fill="clear"
                        color="danger"
                        onClick={() => setShowUndoAlert(true)}
                      >
                        <Icon ionIcon={arrowUndoOutline} slot="start" />
                        {historyItem.sts === 'D'
                          ? 'Undo Deletion'
                          : 'Undo Resolution'}
                      </IonButton>
                    )}

                    {!isValidating &&
                      undoValidation &&
                      !undoValidation.canUndo && (
                        <IonItem>
                          <div style={{ marginTop: '8px', width: '100%' }}>
                            <div
                              style={{
                                display: 'flex',
                                alignItems: 'flex-start',
                                gap: '8px',
                              }}
                            >
                              <div>
                                <IonText color="medium">
                                  <strong>Cannot undo:</strong>{' '}
                                  {undoValidation.reason}
                                </IonText>
                              </div>
                            </div>
                          </div>
                        </IonItem>
                      )}

                    {!isValidating && !undoValidation && (
                      <IonItem>
                        <div style={{ marginTop: '8px', width: '100%' }}>
                          <IonText color="medium">
                            Unable to check undo status
                          </IonText>
                        </div>
                      </IonItem>
                    )}
                  </div>

                  {/* Attached receipts + scan entry point (receipt plan 1,
                      7.2/7.4): a scan from History lands as a history_id
                      attachment. Inside the list so its rows line up with
                      the fields above (R001). */}
                  {historyItem?.id && historyItem.bgtId && (
                    <EventReceiptsStrip
                      budgetId={historyItem.bgtId}
                      schId={historyItem.schId}
                      pos={historyItem.pos}
                      histId={historyItem.id}
                      onBusyChange={setReceiptBusy}
                      onOpenReceipt={openReceiptDetail}
                    />
                  )}
                </IonList>
              </>
            )}

            {/* Parent Flow Tab */}
            {activeTab === 'item' && parentItem && (
              <>
                {/* Main flow information */}
                <IonList inset={true}>
                  {/* Flow Name */}
                  <IonItem className="item-name" lines="full">
                    <div style={{ width: '100%' }}>
                      <FieldLabel label="Flow Name" required={false} />
                      <div
                        style={{
                          marginTop: '8px',
                          marginBottom: '12px',
                          fontSize: '1rem',
                        }}
                      >
                        <IonText>{parentItem.nm}</IonText>
                      </div>
                    </div>
                  </IonItem>

                  {/* Account */}
                  <IonItem lines="full">
                    <div style={{ width: '100%' }}>
                      <FieldLabel label="Account" required={false} />
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          marginTop: '8px',
                          marginBottom: '12px',
                          gap: '12px',
                        }}
                      >
                        <div className="icon-container">
                          <BudgetIcon
                            icon={parentItem.account?.icn ?? 'Landmark'}
                            color={getDynamicAccountColor(parentItem.account)}
                            backgroundColor="transparent"
                            border={!!parentItem.account?.icn}
                          />
                        </div>
                        <IonText>{parentItem.account?.nm || 'Unknown'}</IonText>
                      </div>
                    </div>
                  </IonItem>

                  {/* Category */}
                  <IonItem lines="full">
                    <div style={{ width: '100%' }}>
                      <FieldLabel label="Category" required={false} />
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          marginTop: '8px',
                          marginBottom: '12px',
                          gap: '12px',
                        }}
                      >
                        <div className="icon-container">
                          <BudgetIcon
                            icon={parentItem.category?.icn ?? 'FolderKanban'}
                            color={getDynamicCategoryColor(parentItem.category)}
                            backgroundColor="transparent"
                            border={!!parentItem.category?.icn}
                          />
                        </div>
                        <IonText>
                          {parentItem.category?.nm || 'Unknown'}
                        </IonText>
                      </div>
                    </div>
                  </IonItem>

                  {/* Schedules */}
                  {parentItem.sch && parentItem.sch.length > 0 && (
                    <>
                      <IonItem lines="none">
                        <div style={{ width: '100%' }}>
                          <FieldLabel label="Schedules" required={false} />
                        </div>
                      </IonItem>

                      {parentItem.sch.map((schedule, index) => (
                        <IonItem
                          key={index}
                          className="schedule-item"
                          lines="none"
                        >
                          <div style={{ width: '100%' }}>
                            <IonText>
                              <p
                                style={{
                                  textAlign: 'left',
                                  margin: '8px 0',
                                  paddingLeft: '0',
                                }}
                              >
                                {formatScheduleSummary(
                                  schedule,
                                  currency,
                                  index,
                                  dateFormat,
                                )}
                              </p>
                            </IonText>
                          </div>
                        </IonItem>
                      ))}
                    </>
                  )}

                  {/* Notes if present */}
                  {parentItem.des && (
                    <IonItem lines="none">
                      <div style={{ width: '100%' }}>
                        <FieldLabel label="Notes" required={false} />
                        <div style={{ marginTop: '8px' }}>
                          <IonText>{parentItem.des}</IonText>
                        </div>
                      </div>
                    </IonItem>
                  )}
                </IonList>

                {/* Information note at bottom */}
                <IonList inset={true}>
                  {/* TODO: Create a separate component in core/components for information notes like this. */}
                  <p className="info-note-bottom">
                    This shows current flow information. The details may differ
                    if the event had changes when it was{' '}
                    {historyItem.sts === 'R' ? 'resolved' : 'deleted'}, or if
                    the flow has been updated since then.
                  </p>
                </IonList>
              </>
            )}

            {/* No parent flow found */}
            {activeTab === 'item' && !parentItem && (
              <IonList inset={true}>
                <IonItem>
                  <IonLabel>
                    <h2 style={{ textAlign: 'center' }}>
                      The parent flow no longer exists.
                    </h2>
                  </IonLabel>
                </IonItem>
              </IonList>
            )}
          </>
        )}

        {/* History item not found (after loading completed) */}
        {!isLoadingHistoryItem && !historyItem && historyItemId && (
          <IonList inset={true}>
            <IonItem>
              <IonLabel>
                <h2 style={{ textAlign: 'center' }}>History item not found.</h2>
              </IonLabel>
            </IonItem>
          </IonList>
        )}
      </IonContent>

      {/* Undo Confirmation Dialog */}
      {historyItem && (
        <HistoryUndoConfirmDialog
          isOpen={showUndoAlert}
          onClose={() => {
            setShowUndoAlert(false);
            // If undo succeeded, close parent after child animation completes
            if (shouldCloseParentRef.current) {
              shouldCloseParentRef.current = false;
              onClose();
            }
          }}
          onConfirm={handleUndoConfirm}
          historyItem={historyItem}
        />
      )}
    </StandardModalLayout>
  );
};

export default HistoryViewModal;

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useConfirmDiscard } from '@/core/contexts/DiscardDialogContext';
import {
  IonList,
  IonItem,
  IonInput,
  IonButton,
  IonSelect,
  IonSelectOption,
  IonNote,
} from '@ionic/react';
import { Icon } from '@/core/components/Icon';
import { useApiRequest } from '@/core/hooks/useApiRequest';
import { isVersionConflictError } from '@eb-app/sse-client';
import { VersionConflictModal } from '@/core/components/VersionConflictModal';
import { conflictVersion } from '@/features/budget-tracker/utils/conflictVersion';
import {
  AccountSchema,
  parseConflictModifiedBy,
  type ConflictModifiedBy,
} from '@my-eb-app/shared/schemas';
import { Account, AccountType } from '@my-eb-app/shared/types/budget-tracker';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import IconPicker from '@/core/components/IconPicker';
import { BudgetIcons } from '@/core/features/icons/config/BudgetIcons';
import { NumberUtils } from '@/core/utils/NumberUtils';
import CurrencyInput from '@/core/components/CurrencyInput';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { useTheme } from '@/core/contexts/ThemeContext';
import FormError from '@/core/components/FormError';
import FieldLabel from '@/core/components/FieldLabel';
import { BudgetingIcons } from '@/core/features/icons/generated/BudgetingIcons';
import AccountDeleteConfirmDialog from './AccountDeleteConfirmDialog';
import { useBudgetPermission } from '@/features/budget-tracker/hooks/useBudgetPermission';
import { useAccountForm } from '../hooks/useAccountForm';
import { AccountPlaidSection, usePlaidAccess } from '@/features/plaid';

interface AccountFormProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (account: Account) => Promise<void>;
  isEditing: boolean;
  account?: Account;
  isSaving: boolean;
  focusField?: 'name' | 'balance';
  /** Additional CSS class name for the modal */
  className?: string;
}

/**
 * The version an edit is based on: the live store entry or the caller's copy,
 * whichever is newer (the live entry wins a tie). A caller can hand over a
 * copy captured before an SSE update landed; the store cannot be older than
 * what it last received.
 */
function newerAccount(live: Account | undefined, prop: Account): Account {
  if (!live) return prop;
  return (prop.ver ?? 0) > (live.ver ?? 0) ? prop : live;
}

const AccountForm: React.FC<AccountFormProps> = ({
  isOpen,
  onClose,
  onSave,
  isEditing,
  account,
  isSaving,
  focusField = 'name',
  className,
}) => {
  const { request } = useApiRequest();
  const askDiscard = useConfirmDiscard();
  const { currency, budgetTrackerService, selectedBudget } = useApp();
  const { isReadOnly, permission } = useBudgetPermission();
  const { canUsePlaid: isPlaidAvailable } = usePlaidAccess();

  const { palette } = useTheme();

  // Subscribe to accounts for duplicate checking and sort calculation
  const [accounts, setAccounts] = useState<Account[]>([]);
  useEffect(() => {
    if (!selectedBudget) return;
    const subscription = budgetTrackerService.accounts$.subscribe(
      (accountList) => {
        setAccounts(accountList || []);
      },
    );
    return () => subscription.unsubscribe();
  }, [budgetTrackerService, selectedBudget]);

  // The edit baseline is pinned ONCE per open (R005): the form and the `ver`
  // the save sends both come from it. Pinning from the live store covers a
  // caller that passed a stale copy; never re-pinning while open means an
  // update arriving mid-edit (a collaborator, an SSE echo) neither resets the
  // user's edits nor quietly moves the precondition past the version they
  // were looking at, so a real concurrent change still surfaces as a
  // conflict. A ref, not state: the pin must be in place on the same render
  // the modal opens, before the form hook reads it. The one exception: a
  // modal mounted already open has no store list on its first render, so a
  // pin taken from the prop alone is replaced once, when the list arrives
  // (the subscription emits the current list on subscribe, before any input).
  const pinRef = useRef<{ account: Account; fromLive: boolean } | null>(null);
  if (!isOpen || !isEditing || !account) {
    pinRef.current = null;
  } else if (
    pinRef.current?.account.id !== account.id ||
    !pinRef.current.fromLive
  ) {
    const live = accounts.find((a) => a.id === account.id);
    pinRef.current = {
      account: newerAccount(live, account),
      fromLive: !!live,
    };
  }
  const baseline = pinRef.current?.account ?? account;

  // Deleting a bank-linked account detaches its bank link, and unlinking is
  // owner-only, so the delete has to be too.
  const canDeleteAccount = !baseline?.plaidAccountId || permission === 'owner';

  // Use the form hook for state management
  const {
    formData,
    touched,
    isClosingRef,
    isDuplicateName,
    isFormValid,
    isDirty,
    setFormData,
    markTouched,
    markAllTouched,
    markAsClosing,
    resetTouched,
  } = useAccountForm({
    account: baseline,
    accounts,
    isOpen,
    isEditing,
    currency,
    budgetId: selectedBudget?.id || '',
  });

  // Dialog states
  const [showDeleteConfirmDialog, setShowDeleteConfirmDialog] = useState(false);
  // Set when a save loses a race with a collaborator's save.
  const [versionConflict, setVersionConflict] = useState<{
    version: number;
    // Undefined when the 409 body's account failed validation.
    data: Account | undefined;
    modifiedBy?: ConflictModifiedBy;
  } | null>(null);

  // Refs
  const nameInputRef = useRef<HTMLIonInputElement>(null);
  const balanceInputRef = useRef<HTMLIonInputElement>(null);

  // Focus appropriate input when modal opens
  useEffect(() => {
    if (isOpen && !isReadOnly) {
      const timer = setTimeout(() => {
        if (focusField === 'balance') {
          balanceInputRef.current?.setFocus();
        } else {
          nameInputRef.current?.setFocus();
        }
      }, 300);
      return () => clearTimeout(timer);
    }
  }, [isOpen, isReadOnly, focusField]);

  const validateForm = async (): Promise<boolean> => {
    markAllTouched();
    return isFormValid;
  };

  /**
   * @param versionOverride the server's current version, passed when the user
   *   picks "Retry My Changes" on a conflict so the retry is not stale too.
   */
  const handleFormSave = async (versionOverride?: number) => {
    if (!(await validateForm())) {
      return;
    }

    const bal = NumberUtils.currencyToMinorUnits(formData.bal, currency);

    const accountToSave: Account = {
      id: isEditing ? baseline!.id : '',
      bgt: formData.bgt,
      nm: formData.nm.trim(),
      des: formData.des.trim(),
      bal,
      icn: formData.icn,
      sort: isEditing
        ? baseline!.sort
        : Math.max(...accounts.map((a) => a.sort), 99) + 1,
      typ: formData.typ,
      upd: new Date().toISOString(),
      // Sending the version is what turns a concurrent edit into a rejection
      // instead of a silent overwrite: account.repository.update only checks
      // when `ver` is present. See conflictVersion for the legacy ver-0 case.
      ...(isEditing && conflictVersion(versionOverride ?? baseline?.ver)),
    };

    markAsClosing();
    try {
      await onSave(accountToSave);
    } catch (error) {
      if (handleConflict(error)) return;
      throw error;
    }
    // Other errors propagate to StandardModalLayout for automatic toast display
  };

  /**
   * A collaborator saved first. Keep the form open with the user's edits and
   * let them choose, rather than letting StandardModalLayout turn this into a
   * plain error toast. Returns true when the error was a conflict.
   */
  const handleConflict = (error: unknown): boolean => {
    if (!isVersionConflictError(error)) return false;
    isClosingRef.current = false;
    // Untrusted network data: validate, and drop a malformed account rather
    // than hand it on. The version and the user's choice still stand.
    const serverAccount = AccountSchema.safeParse(error.currentData);
    setVersionConflict({
      version: error.currentVersion,
      data: serverAccount.success ? serverAccount.data : undefined,
      // Who made the newer change, so the dialog can say (R005c).
      modifiedBy: parseConflictModifiedBy(error.modifiedBy),
    });
    return true;
  };

  /** "Retry My Changes" on a conflict: save again against the server's version. */
  const handleConflictRetry = async (serverVersion: number) => {
    setVersionConflict(null);
    await handleFormSave(serverVersion);
  };

  /** "Use Server Version": drop this edit and close. The service's account
   * stream already carries the collaborator's version. */
  const handleConflictUseServer = () => {
    setVersionConflict(null);
    markAsClosing();
    onClose();
  };

  const handleDeleteAccount = () => {
    setShowDeleteConfirmDialog(true);
  };

  const handleDeleteConfirmDialogClose = () => {
    setShowDeleteConfirmDialog(false);
  };

  const handleDeleteConfirm = async (replacementAccountId?: string) => {
    await request(
      (opts) =>
        budgetTrackerService.deleteAccount(
          account!.id,
          replacementAccountId,
          opts,
        ),
      {
        context: 'delete account',
        optimistic: true,
        awaitSSEConfirmation: true,
        onSuccess: () => {
          setShowDeleteConfirmDialog(false);
          markAsClosing();
          onClose();
        },
      },
    );
  };

  const handleModalClose = () => {
    markAsClosing();
    resetTouched();
    onClose();
  };

  // Confirm discard changes before closing
  const confirmDiscard = useCallback(async (): Promise<boolean> => {
    if (isClosingRef.current || !isDirty) return true;

    return askDiscard();
  }, [isDirty, askDiscard, isClosingRef]);

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={handleModalClose}
      title={
        isEditing
          ? isReadOnly
            ? 'View Account'
            : 'Edit Account'
          : 'New Account'
      }
      onSave={!isReadOnly ? handleFormSave : undefined}
      saveDisabled={isSaving || !isFormValid}
      canDismiss={confirmDiscard}
      className={className}
    >
      <IonList inset={true}>
        <IonItem>
          <div style={{ width: '100%' }}>
            <FieldLabel label="Account Name" required={!isReadOnly} />
            <IonInput
              ref={nameInputRef}
              className="no-underline"
              value={formData.nm}
              onIonInput={(e) => {
                setFormData((prev) => ({ ...prev, nm: e.detail.value! }));
                markTouched('nm');
              }}
              placeholder="Enter account name"
              maxlength={50}
              counterFormatter={(inputLength, maxLength) =>
                `${inputLength} / ${maxLength}`
              }
              disabled={isSaving}
              readonly={isReadOnly}
              required={true}
              autocorrect="off"
              autocapitalize="off"
            />
            <FormError
              message={
                !formData.nm.trim()
                  ? 'Required'
                  : isDuplicateName
                    ? `An account named "${formData.nm.trim()}" already exists`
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
            <FieldLabel label="Current Balance" required={!isReadOnly} />
            {isReadOnly ? (
              <div style={{ padding: '10px 0', fontSize: '1rem' }}>
                {formData.bal}
              </div>
            ) : (
              <CurrencyInput
                ref={balanceInputRef}
                value={formData.bal}
                onIonChange={(e: CustomEvent<{ value: string }>) => {
                  setFormData((prev) => ({
                    ...prev,
                    bal: e.detail.value,
                  }));
                }}
                required={true}
                disabled={isSaving}
                currency={currency}
                touched={touched.bal}
              />
            )}
          </div>
        </IonItem>

        <IonItem>
          <div style={{ width: '100%' }}>
            <FieldLabel label="Account Type" required={!isReadOnly} />
            {isReadOnly ? (
              <div style={{ padding: '10px 0', fontSize: '1rem' }}>
                {formData.typ === 'savings' ? 'Savings' : 'Checking'}
              </div>
            ) : (
              <>
                <IonSelect
                  value={formData.typ}
                  interface="alert"
                  interfaceOptions={{ header: 'Account Type' }}
                  onIonChange={(e) =>
                    setFormData((prev) => ({
                      ...prev,
                      typ: e.detail.value as AccountType,
                    }))
                  }
                  disabled={isSaving || !!account?.plaidAccountId}
                >
                  <IonSelectOption value="checking">Checking</IonSelectOption>
                  <IonSelectOption value="savings">Savings</IonSelectOption>
                </IonSelect>
                {account?.plaidAccountId && (
                  <IonNote
                    color="medium"
                    style={{
                      fontSize: '0.85em',
                      marginTop: '4px',
                      display: 'block',
                    }}
                  >
                    Account type is set by your bank
                  </IonNote>
                )}
              </>
            )}
          </div>
        </IonItem>

        <IonItem>
          <div style={{ width: '100%' }}>
            <FieldLabel label="Description" required={false} />
            {isReadOnly ? (
              <div style={{ padding: '10px 0', fontSize: '1rem' }}>
                {formData.des || '\u00A0'}
              </div>
            ) : (
              <IonInput
                className="no-underline"
                value={formData.des}
                onIonInput={(e) =>
                  setFormData((prev) => ({ ...prev, des: e.detail.value! }))
                }
                placeholder="Enter account description"
                maxlength={1000}
                counterFormatter={(inputLength, maxLength) =>
                  `${inputLength} / ${maxLength}`
                }
                disabled={isSaving}
                autocorrect="off"
                autocapitalize="off"
              />
            )}
          </div>
        </IonItem>

        <IonItem>
          <IconPicker
            label="Account Icon"
            selectedIcon={BudgetIcons.find(
              (icon) => icon.icon === formData.icn,
            )}
            color={palette.pal[0]}
            onIconChange={(icon) =>
              setFormData((prev) => ({
                ...prev,
                icn: icon.icon as BudgetingIcons,
              }))
            }
            disabled={isSaving || isReadOnly}
          />
        </IonItem>
      </IonList>

      {/* Plaid Bank Connection Section - requires premium + a Plaid budget */}
      {isEditing && account && isPlaidAvailable && (
        <AccountPlaidSection
          accountId={account.id}
          accountName={formData.nm || account.nm}
          reconciledBalance={NumberUtils.currencyToMinorUnits(
            formData.bal,
            currency,
          )}
          currency={currency}
          onBalanceUpdate={(newBalance) => {
            // Convert minor units to formatted display string
            const formatted = NumberUtils.formatCurrency(newBalance, currency);
            setFormData((prev) => ({ ...prev, bal: formatted }));
          }}
          isReadOnly={isReadOnly}
        />
      )}

      {/* Delete Button */}
      {isEditing && !isReadOnly && canDeleteAccount && (
        <div className="modal-delete-button-container">
          <IonButton
            fill="clear"
            color="danger"
            onClick={handleDeleteAccount}
            disabled={isSaving}
          >
            <Icon slot="start" icon="Trash" color="var(--ion-color-danger)" />
            Delete Account
          </IonButton>
        </div>
      )}

      {/* Someone else saved this account first */}
      {versionConflict && (
        <VersionConflictModal
          isOpen={true}
          onClose={() => setVersionConflict(null)}
          serverData={versionConflict.data}
          serverVersion={versionConflict.version}
          entityType="account"
          entityName={formData.nm}
          modifiedBy={versionConflict.modifiedBy}
          isRetrying={isSaving}
          onRetry={(serverVersion) => void handleConflictRetry(serverVersion)}
          onUseServerVersion={handleConflictUseServer}
        />
      )}

      {/* Account Delete Confirmation Dialog */}
      {showDeleteConfirmDialog && account && (
        <AccountDeleteConfirmDialog
          isOpen={showDeleteConfirmDialog}
          onClose={handleDeleteConfirmDialogClose}
          onConfirm={handleDeleteConfirm}
          account={account}
        />
      )}
    </StandardModalLayout>
  );
};

export default AccountForm;

import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  IonList,
  IonItem,
  IonInput,
  IonButton,
  IonSelect,
  IonSelectOption,
  IonNote,
  useIonAlert,
} from '@ionic/react';
import { Icon } from '@/core/components/Icon';
import { useApiRequest } from '@/core/hooks/useApiRequest';
import { Account, AccountType } from '@my-eb-app/shared/types/budget-tracker';
import { ACCESS_TYPE } from '@my-eb-app/shared/schemas';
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
import { AccountPlaidSection } from '@/features/plaid';
import { usePlaidAccess } from '@/core/hooks/useBetaFeature';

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
  const [presentAlert] = useIonAlert();
  const { currency, budgetTrackerService, selectedBudget } = useApp();
  const { isReadOnly } = useBudgetPermission();
  const { canUsePlaid: isPlaidAvailable } = usePlaidAccess();

  // Check if budget is public - account names cannot be edited on public budgets
  const isPublicBudget = selectedBudget?.acc === ACCESS_TYPE.PUBLIC;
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
    account,
    accounts,
    isOpen,
    isEditing,
    currency,
    budgetId: selectedBudget?.id || '',
  });

  // Dialog states
  const [showDeleteConfirmDialog, setShowDeleteConfirmDialog] = useState(false);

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

  const handleFormSave = async () => {
    if (!(await validateForm())) {
      return;
    }

    const bal = NumberUtils.currencyToMinorUnits(formData.bal, currency);

    const accountToSave: Account = {
      id: isEditing ? account!.id : '',
      bgt: formData.bgt,
      nm: formData.nm.trim(),
      des: formData.des.trim(),
      bal,
      icn: formData.icn,
      sort: isEditing
        ? account!.sort
        : Math.max(...accounts.map((a) => a.sort), 99) + 1,
      typ: formData.typ,
      upd: new Date().toISOString(),
    };

    markAsClosing();
    await onSave(accountToSave);
    // Errors propagate to StandardModalLayout for automatic toast display
  };

  const handleDeleteAccount = () => {
    setShowDeleteConfirmDialog(true);
  };

  const handleDeleteConfirmDialogClose = () => {
    setShowDeleteConfirmDialog(false);
  };

  const handleDeleteConfirm = async (replacementAccountId?: string) => {
    await request(
      (opts) => budgetTrackerService.deleteAccount(account!.id, replacementAccountId, opts),
      {
        context: 'delete account',
        optimistic: true,
        awaitSSEConfirmation: true,
        onSuccess: () => {
          setShowDeleteConfirmDialog(false);
          markAsClosing();
          onClose();
        },
      }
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
            <FieldLabel
              label="Account Name"
              required={!isReadOnly && !isPublicBudget}
            />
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
              readonly={isReadOnly || isPublicBudget}
              required={true}
              autocorrect="off"
              autocapitalize="off"
            />
            {isPublicBudget && !isReadOnly && (
              <IonNote
                color="medium"
                style={{
                  fontSize: '0.85em',
                  marginTop: '4px',
                  display: 'block',
                }}
              >
                Account names are fixed for public budgets
              </IonNote>
            )}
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

      {/* Plaid Bank Connection Section - requires beta + premium + Plaid budget */}
      {isEditing && account && isPlaidAvailable && (
        <AccountPlaidSection
          accountId={account.id}
          accountName={formData.nm || account.nm}
          reconciledBalance={NumberUtils.currencyToMinorUnits(formData.bal, currency)}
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
      {isEditing && !isReadOnly && (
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

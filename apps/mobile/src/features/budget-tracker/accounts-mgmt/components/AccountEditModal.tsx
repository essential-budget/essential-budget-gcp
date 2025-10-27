import React, { useState, useEffect, useRef } from 'react';
import {
  IonContent,
  IonList,
  IonItem,
  IonInput,
  IonButton,
  IonIcon,
  useIonToast,
} from '@ionic/react';
import { trash } from 'ionicons/icons';
import { Account } from '@my-eb-app/shared/types/budget-tracker';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import ColorPicker from '@/core/components/ColorPicker';
import IconPicker from '@/core/components/IconPicker';
import { BudgetIcons } from '@/core/features/icons/config/BudgetIcons';
import { NumberUtils } from '@/core/utils/NumberUtils';
import CurrencyInput from '@/core/components/CurrencyInput';
import { useApp } from '@/core/features/app/contexts/AppContext';
import FormError from '@/core/components/FormError';
import FieldLabel from '@/core/components/FieldLabel';
import { BudgetingIcons } from '@/core/features/icons/generated/BudgetingIcons';
import AccountDeleteConfirmDialog from './AccountDeleteConfirmDialog';
import { useBudgetPermission } from '@/features/budget-tracker/hooks/useBudgetPermission';

const defaultAccount = {
  id: '',
  bgt: '',
  nm: '',
  des: '',
  bal: '',
  clr: 'white',
  bg: 'navy',
  icn: BudgetingIcons.Landmark,
  sort: 0, // reset when saving new account
};

interface AccountFormProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (account: Account) => Promise<void>;
  isEditing: boolean;
  account?: Account;
  isSaving: boolean;
}

interface TouchedFields {
  nm: boolean;
  bal: boolean;
}

const AccountForm: React.FC<AccountFormProps> = ({
  isOpen,
  onClose,
  onSave,
  isEditing,
  account,
  isSaving,
}) => {
  // Form state
  const [formData, setFormData] = useState(defaultAccount);
  const [touched, setTouched] = useState<TouchedFields>({
    nm: false,
    bal: false,
  });
  const [presentToast] = useIonToast();
  const { currency, budgetTrackerService, selectedBudget } = useApp();
  const { isReadOnly } = useBudgetPermission();

  // Delete confirmation dialog state
  const [showDeleteConfirmDialog, setShowDeleteConfirmDialog] = useState(false);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [isDuplicateName, setIsDuplicateName] = useState(false);
  const nameInputRef = useRef<HTMLIonInputElement>(null);
  const isClosingRef = useRef(false);

  // Reset form when props change
  useEffect(() => {
    if (isOpen) {
      isClosingRef.current = false;
      if (isEditing && account) {
        // Format the balance for display
        const bal = NumberUtils.formatCurrency(account.bal, currency);

        setFormData({
          id: account.id,
          bgt: account.bgt || '',
          nm: account.nm,
          des: account.des || '',
          bal,
          clr: account.clr || 'white',
          bg: account.bg || 'navy',
          icn: (account.icn as BudgetingIcons) || BudgetingIcons.Landmark,
          sort: account.sort,
        });
      } else {
        setFormData(defaultAccount);
      }
      setTouched({
        nm: false,
        bal: false,
      });
    } else {
      // Modal is closing - reset all validation state to prevent errors from showing
      setTouched({
        nm: false,
        bal: false,
      });
      setIsDuplicateName(false);
    }
  }, [isOpen, isEditing, account, currency]);

  // Subscribe to accounts
  useEffect(() => {
    if (!selectedBudget) return;

    const subscription = budgetTrackerService.accounts$.subscribe(
      (accountList) => {
        setAccounts(accountList || []);
      },
    );
    return () => subscription.unsubscribe();
  }, [budgetTrackerService, selectedBudget]);

  // Focus name input when modal opens (with slight delay for modal animation)
  useEffect(() => {
    if (isOpen && !isReadOnly) {
      const timer = setTimeout(() => {
        nameInputRef.current?.setFocus();
      }, 300);
      return () => clearTimeout(timer);
    }
  }, [isOpen, isReadOnly]);

  // Check for duplicate name
  useEffect(() => {
    // Skip validation when modal is not open
    if (!isOpen) {
      return;
    }

    if (formData.nm?.trim()) {
      const duplicate = accounts.some(
        (a) =>
          a.nm.toLowerCase() === formData.nm.trim().toLowerCase() &&
          (!isEditing || a.id !== account?.id),
      );
      setIsDuplicateName(duplicate);
    } else {
      setIsDuplicateName(false);
    }
  }, [formData.nm, accounts, isEditing, account, isOpen]);

  // Validate the form before saving
  const validateForm = async (): Promise<boolean> => {
    // Mark all fields as touched when attempting to save
    setTouched({
      nm: true,
      bal: true,
    });

    return !!formData.nm.trim() && !!formData.bal.trim() && !isDuplicateName;
  };

  // Handle save action
  const handleFormSave = async () => {
    try {
      // Validate the form before saving
      if (!(await validateForm())) {
        return;
      }

      // Convert to minor units for storage
      const bal = NumberUtils.currencyToMinorUnits(formData.bal, currency);

      const accountToSave: Account = {
        id: isEditing ? account!.id : '', // Empty for new accounts
        bgt: formData.bgt, // Will be set by repository if empty
        nm: formData.nm.trim(),
        des: formData.des.trim(),
        bal,
        clr: formData.clr,
        bg: formData.bg,
        icn: formData.icn,
        sort: isEditing ? account!.sort : Math.max(...accounts.map(a => a.sort), 99) + 1,
        upd: new Date().toISOString(),
      };

      await onSave(accountToSave);
    } catch (error) {
      console.error('Error preparing account data:', error);
      await presentToast({
        message: `Error ${isEditing ? 'updating' : 'creating'} account: ${error instanceof Error ? error.message : 'Unknown error'}`,
        color: 'danger',
        duration: 3000,
      });
    }
  };

  // Handle delete account
  const handleDeleteAccount = () => {
    setShowDeleteConfirmDialog(true);
  };

  const handleDeleteConfirmDialogClose = () => {
    setShowDeleteConfirmDialog(false);
  };

  const handleDeleteConfirm = async (replacementAccountId?: string) => {
    try {
      await budgetTrackerService.deleteAccount(
        account!.id,
        replacementAccountId,
      );
      setShowDeleteConfirmDialog(false);
      onClose();
    } catch (error) {
      console.error('Error deleting account:', error);
      await presentToast({
        message: `Error deleting account: ${error instanceof Error ? error.message : 'Unknown error'}`,
        color: 'danger',
        duration: 3000,
      });
    }
  };

  const handleModalClose = () => {
    isClosingRef.current = true;
    setTouched({ nm: false, bal: false });
    setIsDuplicateName(false);
    onClose();
  };

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={handleModalClose}
      onSave={isReadOnly ? undefined : handleFormSave}
      title={isEditing ? (isReadOnly ? 'View Account' : 'Edit Account') : 'New Account'}
      isSaving={isSaving}
      isValid={
        !!formData.nm?.trim() && !!formData.bal?.trim() && !isDuplicateName
      }
    >
      <IonContent>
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
                  setTouched((prev) => ({ ...prev, nm: true }));
                }}
                onIonBlur={() => {
                  // Don't mark as touched on blur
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
                show={!isClosingRef.current && isOpen && touched.nm && (!formData.nm.trim() || isDuplicateName)}
              />
            </div>
          </IonItem>

          <IonItem>
            <div style={{ width: '100%' }}>
              <FieldLabel label="Current Balance" required={!isReadOnly} />
              {isReadOnly ? (
                <div style={{ padding: '10px 0', fontSize: '16px' }}>
                  {formData.bal}
                </div>
              ) : (
                <CurrencyInput
                  value={formData.bal}
                  onIonChange={(e: CustomEvent<{ value: string }>) => {
                    setFormData((prev) => ({
                      ...prev,
                      bal: e.detail.value,
                    }));
                  }}
                  onIonBlur={() => {
                    // Don't mark as touched on blur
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
              <FieldLabel label="Description" required={false} />
              {isReadOnly ? (
                <div style={{ padding: '10px 0', fontSize: '16px' }}>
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
              color={formData.clr}
              backgroundColor={formData.bg}
              onIconChange={(icon) =>
                setFormData((prev) => ({
                  ...prev,
                  icn: icon.icon as BudgetingIcons,
                }))
              }
              disabled={isSaving || isReadOnly}
            />
          </IonItem>
          <IonItem>
            <ColorPicker
              label="Icon Background"
              selectedColor={formData.bg ?? 'navy'}
              onColorChange={(color) =>
                setFormData((prev) => ({ ...prev, bg: color }))
              }
              disabled={isSaving || isReadOnly}
            />
          </IonItem>
          <IonItem>
            <ColorPicker
              label="Icon Color"
              selectedColor={formData.clr || 'white'}
              onColorChange={(color) =>
                setFormData((prev) => ({ ...prev, clr: color }))
              }
              disabled={isSaving || isReadOnly}
            />
          </IonItem>
        </IonList>

        {/* Delete Account Button - only show when editing and not read-only */}
        {isEditing && !isReadOnly && (
          <div className="ion-padding">
            <IonButton
              expand="block"
              fill="clear"
              color="danger"
              onClick={handleDeleteAccount}
              disabled={isSaving}
            >
              <IonIcon icon={trash} slot="start" />
              Delete Account
            </IonButton>
          </div>
        )}
      </IonContent>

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

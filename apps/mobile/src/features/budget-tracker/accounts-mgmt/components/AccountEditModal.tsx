import React, { useState, useEffect, useRef } from 'react';
import {
  IonList,
  IonItem,
  IonInput,
  IonButton,
  IonIcon,
  useIonToast,
} from '@ionic/react';
import {
  Account,
  isCustomIconReference,
  extractCustomIconKey,
  createCustomIconReference,
} from '@my-eb-app/shared/types/budget-tracker';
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
import { AIIconGeneratorDialog } from '@/core/components/AIIconGeneratorDialog';
import { useAccountForm } from '../hooks/useAccountForm';

interface AccountFormProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (account: Account) => Promise<void>;
  isEditing: boolean;
  account?: Account;
  isSaving: boolean;
}

const AccountForm: React.FC<AccountFormProps> = ({
  isOpen,
  onClose,
  onSave,
  isEditing,
  account,
  isSaving,
}) => {
  const [presentToast] = useIonToast();
  const { currency, budgetTrackerService, selectedBudget, canAccessPremiumFeatures } = useApp();
  const { isReadOnly } = useBudgetPermission();

  // Subscribe to accounts for duplicate checking and sort calculation
  const [accounts, setAccounts] = useState<Account[]>([]);
  useEffect(() => {
    if (!selectedBudget) return;
    const subscription = budgetTrackerService.accounts$.subscribe((accountList) => {
      setAccounts(accountList || []);
    });
    return () => subscription.unsubscribe();
  }, [budgetTrackerService, selectedBudget]);

  // Use the form hook for state management
  const {
    formData,
    touched,
    isClosingRef,
    isDuplicateName,
    isFormValid,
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
  });

  // Dialog states
  const [showDeleteConfirmDialog, setShowDeleteConfirmDialog] = useState(false);
  const [showAIIconGenerator, setShowAIIconGenerator] = useState(false);
  const [iconRefreshKey, setIconRefreshKey] = useState(0);

  // Refs
  const nameInputRef = useRef<HTMLIonInputElement>(null);

  // Focus name input when modal opens
  useEffect(() => {
    if (isOpen && !isReadOnly) {
      const timer = setTimeout(() => {
        nameInputRef.current?.setFocus();
      }, 300);
      return () => clearTimeout(timer);
    }
  }, [isOpen, isReadOnly]);

  const validateForm = async (): Promise<boolean> => {
    markAllTouched();
    return isFormValid;
  };

  const handleFormSave = async () => {
    try {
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
        clr: formData.clr,
        bg: formData.bg,
        icn: formData.icn,
        sort: isEditing ? account!.sort : Math.max(...accounts.map(a => a.sort), 99) + 1,
        upd: new Date().toISOString(),
      };

      markAsClosing();
      await onSave(accountToSave);
    } catch (error) {
      console.error('Error preparing account data:', error);
      if (!isClosingRef.current) {
        await presentToast({
          message: `Error ${isEditing ? 'updating' : 'creating'} account: ${error instanceof Error ? error.message : 'Unknown error'}`,
          color: 'danger',
          duration: 3000,
        });
      }
    }
  };

  const handleDeleteAccount = () => {
    setShowDeleteConfirmDialog(true);
  };

  const handleDeleteConfirmDialogClose = () => {
    setShowDeleteConfirmDialog(false);
  };

  const handleDeleteConfirm = async (replacementAccountId?: string) => {
    try {
      setShowDeleteConfirmDialog(false);
      markAsClosing();
      onClose();

      setTimeout(() => {
        budgetTrackerService.deleteAccount(account!.id, replacementAccountId).catch(error => {
          console.error('Background delete account failed:', error);
        });
      }, 50);
    } catch (error) {
      console.error('Error preparing delete account:', error);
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
      title={isEditing ? (isReadOnly ? 'View Account' : 'Edit Account') : 'New Account'}
      onSave={!isReadOnly ? handleFormSave : undefined}
      saveDisabled={isSaving || !isFormValid}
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
            selectedIcon={
              !formData.icn || !isCustomIconReference(formData.icn)
                ? BudgetIcons.find((icon) => icon.icon === formData.icn)
                : undefined
            }
            selectedCustomIconKey={
              formData.icn && isCustomIconReference(formData.icn)
                ? extractCustomIconKey(formData.icn) ?? undefined
                : undefined
            }
            color={formData.clr}
            backgroundColor={formData.bg}
            budgetId={selectedBudget?.id || ''}
            refreshKey={iconRefreshKey}
            onIconChange={(icon) =>
              setFormData((prev) => ({
                ...prev,
                icn: icon.icon as BudgetingIcons,
              }))
            }
            onCustomIconChange={(iconKey) =>
              setFormData((prev) => ({
                ...prev,
                icn: createCustomIconReference(iconKey) as unknown as BudgetingIcons,
              }))
            }
            onOpenAIGenerator={() => setShowAIIconGenerator(true)}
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

      {/* Delete Button */}
      {isEditing && !isReadOnly && (
        <div className="modal-delete-button-container">
          <IonButton
            fill="clear"
            color="danger"
            onClick={handleDeleteAccount}
            disabled={isSaving}
          >
            <IonIcon className="lucide-icon" slot="start" src="/assets/icons/trash.svg" />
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

      {/* AI Icon Generator Dialog */}
      {showAIIconGenerator && selectedBudget?.id && (
        <AIIconGeneratorDialog
          isOpen={showAIIconGenerator}
          onClose={() => setShowAIIconGenerator(false)}
          budgetId={selectedBudget.id}
          previewColor={formData.clr || 'white'}
          previewBackgroundColor={formData.bg || 'navy'}
          hasIntegratedAI={canAccessPremiumFeatures}
          onIconCreated={(iconKey: string) => {
            setFormData((prev) => ({
              ...prev,
              icn: createCustomIconReference(iconKey) as unknown as BudgetingIcons,
            }));
            setIconRefreshKey((prev) => prev + 1);
            setShowAIIconGenerator(false);
          }}
        />
      )}
    </StandardModalLayout>
  );
};

export default AccountForm;

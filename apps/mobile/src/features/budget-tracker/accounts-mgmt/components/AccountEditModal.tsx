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
  const { currency, budgetTrackerService, selectedBudget, canAccessPremiumFeatures } = useApp();
  const { isReadOnly } = useBudgetPermission();

  // Delete confirmation dialog state
  const [showDeleteConfirmDialog, setShowDeleteConfirmDialog] = useState(false);
  const [accounts, setAccounts] = useState<Account[]>([]);

  // AI icon generator dialog state
  const [showAIIconGenerator, setShowAIIconGenerator] = useState(false);
  const [iconRefreshKey, setIconRefreshKey] = useState(0);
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

      isClosingRef.current = true;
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

  // Handle delete account
  const handleDeleteAccount = () => {
    setShowDeleteConfirmDialog(true);
  };

  const handleDeleteConfirmDialogClose = () => {
    setShowDeleteConfirmDialog(false);
  };

  const handleDeleteConfirm = async (replacementAccountId?: string) => {
    try {
      setShowDeleteConfirmDialog(false);
      isClosingRef.current = true;
      onClose();

      setTimeout(() => {
        budgetTrackerService.deleteAccount(
          account!.id,
          replacementAccountId,
        ).catch(error => {
          console.error('Background delete account failed:', error);
        });
      }, 50);
    } catch (error) {
      console.error('Error preparing delete account:', error);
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
      title={isEditing ? (isReadOnly ? 'View Account' : 'Edit Account') : 'New Account'}
      onSave={!isReadOnly ? handleFormSave : undefined}
      saveDisabled={
        isSaving ||
        !formData.nm?.trim() ||
        !formData.bal?.trim() ||
        isDuplicateName
      }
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
            // Use the key from the backend (not frontend-generated)
            setFormData((prev) => ({
              ...prev,
              icn: createCustomIconReference(iconKey) as unknown as BudgetingIcons,
            }));
            // Trigger refresh of IconPicker's custom icons list
            setIconRefreshKey((prev) => prev + 1);
            setShowAIIconGenerator(false);
          }}
        />
      )}
    </StandardModalLayout>
  );
};

export default AccountForm;

import { useState, useEffect, useMemo } from 'react';
import type {
  Account,
  AccountType,
} from '@my-eb-app/shared/types/budget-tracker';
import { NumberUtils } from '@/core/utils/NumberUtils';
import { useFormState } from '@/core/hooks/useFormState';
import { BudgetingIcons } from '@/core/features/icons/generated/BudgetingIcons';

/** Form data structure for account editing */
export interface AccountFormData {
  id: string;
  bgt: string;
  nm: string;
  des: string;
  bal: string;
  icn: BudgetingIcons | string;
  sort: number;
  typ: AccountType;
}

/** Touched fields for account form validation */
export interface AccountTouchedFields {
  nm: boolean;
  bal: boolean;
}

const DEFAULT_ACCOUNT_FORM: AccountFormData = {
  id: '',
  bgt: '',
  nm: '',
  des: '',
  bal: '',
  icn: BudgetingIcons.Landmark,
  sort: 0,
  typ: 'checking',
};

const DEFAULT_TOUCHED: AccountTouchedFields = {
  nm: false,
  bal: false,
};

interface UseAccountFormProps {
  account?: Account;
  accounts: Account[];
  isOpen: boolean;
  isEditing: boolean;
  currency: string;
  budgetId: string;
}

interface UseAccountFormResult {
  formData: AccountFormData;
  touched: AccountTouchedFields;
  isClosingRef: { current: boolean };
  isDuplicateName: boolean;
  isFormValid: boolean;
  isDirty: boolean;
  setFormData: React.Dispatch<React.SetStateAction<AccountFormData>>;
  markTouched: (field: keyof AccountTouchedFields) => void;
  markAllTouched: () => void;
  markAsClosing: () => void;
  resetTouched: () => void;
}

/**
 * Hook for managing account form state and validation.
 * Extracts form logic from AccountEditModal for better separation of concerns.
 */
export function useAccountForm({
  account,
  accounts,
  isOpen,
  isEditing,
  currency,
  budgetId,
}: UseAccountFormProps): UseAccountFormResult {
  const [isDuplicateName, setIsDuplicateName] = useState(false);
  const [originalFormData, setOriginalFormData] =
    useState<AccountFormData | null>(null);

  const {
    formData,
    touched,
    isClosingRef,
    setFormData,
    markTouched,
    markAllTouched,
    resetTouched,
    markAsClosing,
    resetForm,
  } = useFormState<AccountFormData, AccountTouchedFields>(
    DEFAULT_ACCOUNT_FORM,
    DEFAULT_TOUCHED,
  );

  // Reset form when modal opens/closes
  useEffect(() => {
    if (isOpen) {
      isClosingRef.current = false;
      if (isEditing && account) {
        const bal = NumberUtils.formatCurrency(account.bal, currency);
        const initialData: AccountFormData = {
          id: account.id,
          bgt: account.bgt || '',
          nm: account.nm,
          des: account.des || '',
          bal,
          icn: (account.icn as BudgetingIcons) || BudgetingIcons.Landmark,
          sort: account.sort,
          typ: account.typ || 'checking',
        };
        resetForm(initialData);
        setOriginalFormData(initialData);
      } else {
        const initialData: AccountFormData = {
          ...DEFAULT_ACCOUNT_FORM,
          bgt: budgetId,
        };
        resetForm(initialData);
        setOriginalFormData(initialData);
      }
      setIsDuplicateName(false);
    } else {
      resetTouched();
      setIsDuplicateName(false);
      setOriginalFormData(null);
    }
  }, [
    isOpen,
    isEditing,
    account,
    currency,
    budgetId,
    resetForm,
    resetTouched,
    isClosingRef,
  ]);

  // Check for duplicate name
  useEffect(() => {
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

  // Calculate form validity
  const isFormValid = useMemo(() => {
    return !!formData.nm?.trim() && !!formData.bal?.trim() && !isDuplicateName;
  }, [formData.nm, formData.bal, isDuplicateName]);

  // Track if form has unsaved changes
  const isDirty = useMemo(() => {
    if (!originalFormData) return false;
    return (
      formData.nm !== originalFormData.nm ||
      formData.des !== originalFormData.des ||
      formData.bal !== originalFormData.bal ||
      formData.icn !== originalFormData.icn ||
      formData.typ !== originalFormData.typ
    );
  }, [
    formData.nm,
    formData.des,
    formData.bal,
    formData.icn,
    formData.typ,
    originalFormData,
  ]);

  return {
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
  };
}

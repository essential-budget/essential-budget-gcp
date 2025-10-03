import { useState, useEffect } from 'react';
import type { Budget } from '@my-eb-app/shared/types/budget-tracker';

export interface BudgetFormData {
  name: string;
  cur: string;
}

interface TouchedFields {
  name: boolean;
  cur: boolean;
}

interface BudgetFormValidationResult {
  formData: BudgetFormData;
  setFormData: React.Dispatch<React.SetStateAction<BudgetFormData>>;
  touched: TouchedFields;
  setTouched: React.Dispatch<React.SetStateAction<TouchedFields>>;
  isDuplicateName: boolean;
  isFormValid: boolean;
  errors: {
    name?: string;
    cur?: string;
  };
  resetForm: () => void;
  markAllTouched: () => void;
}

interface UseBudgetFormValidationOptions {
  existingBudgets: Budget[];
  currentBudgetId?: string; // ID of budget being edited (for duplicate checking)
  initialName?: string;
  initialCurrency?: string;
}

/**
 * Hook for managing budget form state and validation.
 * Handles duplicate name checking, field validation, and touched state.
 *
 * @param options - Configuration for the form validation
 * @returns Form state and validation helpers
 */
export function useBudgetFormValidation({
  existingBudgets,
  currentBudgetId,
  initialName = '',
  initialCurrency = 'USD',
}: UseBudgetFormValidationOptions): BudgetFormValidationResult {
  const [formData, setFormData] = useState<BudgetFormData>({
    name: initialName,
    cur: initialCurrency,
  });

  const [touched, setTouched] = useState<TouchedFields>({
    name: false,
    cur: false,
  });

  const [isDuplicateName, setIsDuplicateName] = useState(false);

  // Reset form when initial values change
  useEffect(() => {
    setFormData({
      name: initialName,
      cur: initialCurrency,
    });
    setTouched({ name: false, cur: false });
    setIsDuplicateName(false);
  }, [initialName, initialCurrency]);

  // Check for duplicate name
  useEffect(() => {
    if (touched.name && formData.name?.trim()) {
      const duplicate = existingBudgets.some(
        (budget) =>
          budget.nm.toLowerCase() === formData.name.trim().toLowerCase() &&
          budget.id !== currentBudgetId &&
          budget.x !== true, // Only check non-deleted budgets
      );
      setIsDuplicateName(duplicate);
    } else {
      setIsDuplicateName(false);
    }
  }, [formData.name, existingBudgets, currentBudgetId, touched.name]);

  // Calculate validation errors
  const errors: { name?: string; cur?: string } = {};

  if (touched.name && !formData.name?.trim()) {
    errors.name = 'Budget name is required';
  } else if (touched.name && isDuplicateName) {
    errors.name = 'A budget with this name already exists';
  }

  if (touched.cur && !formData.cur) {
    errors.cur = 'Currency is required';
  }

  const isFormValid =
    !!formData.name?.trim() && !!formData.cur && !isDuplicateName;

  const resetForm = () => {
    setFormData({
      name: initialName,
      cur: initialCurrency,
    });
    setTouched({ name: false, cur: false });
    setIsDuplicateName(false);
  };

  const markAllTouched = () => {
    setTouched({ name: true, cur: true });
  };

  return {
    formData,
    setFormData,
    touched,
    setTouched,
    isDuplicateName,
    isFormValid,
    errors,
    resetForm,
    markAllTouched,
  };
}

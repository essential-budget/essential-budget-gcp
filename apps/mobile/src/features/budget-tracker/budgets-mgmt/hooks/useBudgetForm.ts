import { useState, useEffect, useMemo, useCallback } from 'react';
import type { Budget } from '@my-eb-app/shared/types/budget-tracker';
import { useFormState } from '@/core/hooks/useFormState';

/** Form data structure for budget editing */
export interface BudgetFormData {
  name: string;
  cur: string;
  thmId: string | null;
  icnSetId: string | null;
}

/** Touched fields for budget form validation */
export interface BudgetTouchedFields {
  name: boolean;
  cur: boolean;
  thmId: boolean;
  icnSetId: boolean;
}

const DEFAULT_BUDGET_FORM: BudgetFormData = {
  name: '',
  cur: 'USD',
  thmId: null,
  icnSetId: null,
};

const DEFAULT_TOUCHED: BudgetTouchedFields = {
  name: false,
  cur: false,
  thmId: false,
  icnSetId: false,
};

interface UseBudgetFormProps {
  budget?: Budget;
  budgets: Budget[];
  isOpen: boolean;
}

interface UseBudgetFormResult {
  formData: BudgetFormData;
  touched: BudgetTouchedFields;
  isClosingRef: { current: boolean };
  isAddMode: boolean;
  isDuplicateName: boolean;
  isFormValid: boolean;
  isDirty: boolean;
  setFormData: React.Dispatch<React.SetStateAction<BudgetFormData>>;
  markTouched: (field: keyof BudgetTouchedFields) => void;
  markAllTouched: () => void;
  markAsClosing: () => void;
  resetTouched: () => void;
  clearForm: () => void;
}

/**
 * Hook for managing budget form state and validation.
 * Extracts form logic from BudgetEditModal for better separation of concerns.
 */
export function useBudgetForm({
  budget,
  budgets,
  isOpen,
}: UseBudgetFormProps): UseBudgetFormResult {
  const [isAddMode, setIsAddMode] = useState(true);
  const [isDuplicateName, setIsDuplicateName] = useState(false);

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
  } = useFormState<BudgetFormData, BudgetTouchedFields>(DEFAULT_BUDGET_FORM, DEFAULT_TOUCHED);

  const clearForm = useCallback(() => {
    resetForm({
      name: budget?.nm ?? '',
      cur: budget?.cur || 'USD',
      thmId: budget?.thmId ?? null,
      icnSetId: budget?.icnSetId ?? null,
    });
    setIsDuplicateName(false);
  }, [budget?.cur, budget?.nm, budget?.thmId, budget?.icnSetId, resetForm]);

  // Reset form when modal opens/closes
  useEffect(() => {
    if (isOpen) {
      isClosingRef.current = false;
      const isNew = !budget;
      setIsAddMode(isNew);
      clearForm();
    } else {
      resetTouched();
      setIsDuplicateName(false);
    }
  }, [budget, clearForm, isOpen, isClosingRef, resetTouched]);

  // Check for duplicate name
  useEffect(() => {
    if (!isOpen) {
      setIsDuplicateName(false);
      return;
    }

    if (touched.name && formData.name?.trim()) {
      const duplicate = budgets.some(
        (b) =>
          b.nm.toLowerCase() === formData.name.trim().toLowerCase() &&
          b.id !== budget?.id,
      );
      setIsDuplicateName(duplicate);
    } else {
      setIsDuplicateName(false);
    }
  }, [formData.name, budgets, budget, touched.name, isOpen]);

  // Calculate form validity
  const isFormValid = useMemo(() => {
    return (
      !!formData.name?.trim() &&
      (!!formData.cur || !isAddMode) &&
      !isDuplicateName
    );
  }, [formData.name, formData.cur, isAddMode, isDuplicateName]);

  // Track if form has unsaved changes
  const isDirty = useMemo(() => {
    if (isAddMode) {
      // For new budgets, dirty if name has content
      return formData.name.trim().length > 0;
    }
    // For existing budgets, compare against original
    return (
      formData.name !== (budget?.nm ?? '') ||
      formData.thmId !== (budget?.thmId ?? null) ||
      formData.icnSetId !== (budget?.icnSetId ?? null)
    );
  }, [formData.name, formData.thmId, formData.icnSetId, budget, isAddMode]);

  return {
    formData,
    touched,
    isClosingRef,
    isAddMode,
    isDuplicateName,
    isFormValid,
    isDirty,
    setFormData,
    markTouched,
    markAllTouched,
    markAsClosing,
    resetTouched,
    clearForm,
  };
}

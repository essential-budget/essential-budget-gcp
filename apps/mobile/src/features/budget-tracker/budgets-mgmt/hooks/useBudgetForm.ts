import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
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
  // Use ref to track original form data - this ensures synchronous updates
  // and avoids stale closure issues with isDirty callback
  const originalFormDataRef = useRef<BudgetFormData | null>(null);
  // Track which budget ID we initialized for - if it changes, we're not dirty
  const initializedBudgetIdRef = useRef<string | undefined>(undefined);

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
  } = useFormState<BudgetFormData, BudgetTouchedFields>(
    DEFAULT_BUDGET_FORM,
    DEFAULT_TOUCHED,
  );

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
      const initialData: BudgetFormData = {
        name: budget?.nm ?? '',
        cur: budget?.cur || 'USD',
        thmId: budget?.thmId ?? null,
        icnSetId: budget?.icnSetId ?? null,
      };
      resetForm(initialData);
      // Use refs for synchronous updates - avoids stale closure issues
      originalFormDataRef.current = initialData;
      initializedBudgetIdRef.current = budget?.id;
      setIsDuplicateName(false);
    } else {
      resetTouched();
      setIsDuplicateName(false);
      originalFormDataRef.current = null;
      initializedBudgetIdRef.current = undefined;
    }
  }, [budget, isOpen, isClosingRef, resetTouched, resetForm]);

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
  // Note: We intentionally read from refs here. The useMemo will re-run when formData changes,
  // and the refs will have the current values set synchronously by the effect.
  const isDirty = useMemo(() => {
    const originalFormData = originalFormDataRef.current;
    const initializedBudgetId = initializedBudgetIdRef.current;

    // No original data means form hasn't been initialized yet - not dirty
    if (!originalFormData) return false;

    // If we're showing a different budget than we initialized for, not dirty
    // (this handles the case where budget prop changes before effect runs)
    if (budget?.id !== initializedBudgetId) return false;

    return (
      formData.name !== originalFormData.name ||
      formData.thmId !== originalFormData.thmId ||
      formData.icnSetId !== originalFormData.icnSetId
    );
  }, [formData.name, formData.thmId, formData.icnSetId, budget?.id]);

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

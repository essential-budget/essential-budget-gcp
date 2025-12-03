import { useState, useEffect, useMemo } from 'react';
import type { Category } from '@my-eb-app/shared/types/budget-tracker';
import { EXPENSE_CATEGORY } from '@my-eb-app/shared/types/budget-tracker';
import { useFormState } from '@/core/hooks/useFormState';
import { BudgetingIcons } from '@/core/features/icons/generated/BudgetingIcons';

/** Form data structure for category editing */
export interface CategoryFormData {
  id: string;
  bgt: string;
  nm: string;
  des: string;
  typ: 'E' | 'I' | 'T';
  clr: string;
  bg: string;
  icn: BudgetingIcons | string;
  sort: number;
  par: string;
  upd: string;
}

/** Touched fields for category form validation */
export interface CategoryTouchedFields {
  nm: boolean;
}

const DEFAULT_CATEGORY_FORM: CategoryFormData = {
  id: '',
  bgt: '',
  nm: '',
  des: '',
  typ: EXPENSE_CATEGORY,
  clr: 'white',
  bg: 'navy',
  icn: BudgetingIcons.FolderKanban,
  sort: 0,
  par: '',
  upd: new Date().toISOString(),
};

const DEFAULT_TOUCHED: CategoryTouchedFields = {
  nm: false,
};

interface UseCategoryFormProps {
  category?: Category;
  parentCategory?: Category;
  categories: Category[];
  isOpen: boolean;
  isEditing: boolean;
  isSaving: boolean;
}

interface UseCategoryFormResult {
  formData: CategoryFormData;
  touched: CategoryTouchedFields;
  isClosingRef: { current: boolean };
  isDuplicateName: boolean;
  isFormValid: boolean;
  hasChildren: boolean;
  setFormData: React.Dispatch<React.SetStateAction<CategoryFormData>>;
  markTouched: (field: keyof CategoryTouchedFields) => void;
  markAllTouched: () => void;
  markAsClosing: () => void;
  resetTouched: () => void;
  handleTypeChange: (value: string) => void;
}

/**
 * Hook for managing category form state and validation.
 * Extracts form logic from CategoryEditModal for better separation of concerns.
 */
export function useCategoryForm({
  category,
  parentCategory,
  categories,
  isOpen,
  isEditing,
  isSaving,
}: UseCategoryFormProps): UseCategoryFormResult {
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
  } = useFormState<CategoryFormData, CategoryTouchedFields>(DEFAULT_CATEGORY_FORM, DEFAULT_TOUCHED);

  // Check if the current category has children
  const hasChildren = useMemo(() => {
    return isEditing && category ? categories.some((c) => c.par === category.id) : false;
  }, [isEditing, category, categories]);

  // Reset form when modal opens/closes
  useEffect(() => {
    if (isOpen) {
      isClosingRef.current = false;
      if (isEditing && category) {
        resetForm({
          id: category.id,
          bgt: category.bgt,
          nm: category.nm,
          des: category.des || '',
          typ: category.typ || EXPENSE_CATEGORY,
          clr: category.clr || 'white',
          bg: category.bg || 'navy',
          icn: (category.icn as BudgetingIcons) || BudgetingIcons.FolderKanban,
          sort: category.sort ?? 0,
          par: category.par || '',
          upd: category.upd || new Date().toISOString(),
        });
      } else {
        // When adding a new category, set parent based on selection
        let parentId = '';
        if (parentCategory) {
          parentId = parentCategory.par || parentCategory.id;
        }
        resetForm({
          ...DEFAULT_CATEGORY_FORM,
          par: parentId,
        });
      }
      setIsDuplicateName(false);
    } else {
      resetTouched();
      setIsDuplicateName(false);
    }
  }, [isOpen, isEditing, category, category?.nm, parentCategory, resetForm, resetTouched, isClosingRef]);

  // Check for duplicate name
  useEffect(() => {
    if (!isOpen || isSaving) {
      return;
    }

    if (formData.nm?.trim()) {
      const duplicate = categories.some(
        (c) =>
          c.nm.toLowerCase() === formData.nm.trim().toLowerCase() &&
          (!isEditing || c.id !== category?.id) &&
          !c.id.startsWith('temp-'),
      );
      setIsDuplicateName(duplicate);
    } else {
      setIsDuplicateName(false);
    }
  }, [formData.nm, categories, isEditing, category, isSaving, isOpen]);

  // Calculate form validity
  const isFormValid = useMemo(() => {
    return !!formData.nm?.trim() && !isDuplicateName;
  }, [formData.nm, isDuplicateName]);

  // Handle type change with proper type assertion
  const handleTypeChange = (value: string) => {
    if (value === 'E' || value === 'I' || value === 'T') {
      setFormData((prev) => ({
        ...prev,
        typ: value,
      }));
    }
  };

  return {
    formData,
    touched,
    isClosingRef,
    isDuplicateName,
    isFormValid,
    hasChildren,
    setFormData,
    markTouched,
    markAllTouched,
    markAsClosing,
    resetTouched,
    handleTypeChange,
  };
}

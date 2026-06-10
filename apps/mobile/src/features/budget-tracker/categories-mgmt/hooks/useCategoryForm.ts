import { useState, useEffect, useMemo, useCallback } from 'react';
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
  budgetId: string;
}

interface UseCategoryFormResult {
  formData: CategoryFormData;
  touched: CategoryTouchedFields;
  isClosingRef: { current: boolean };
  isDuplicateName: boolean;
  isFormValid: boolean;
  isDirty: boolean;
  hasChildren: boolean;
  isSubcategory: boolean;
  setFormData: React.Dispatch<React.SetStateAction<CategoryFormData>>;
  markTouched: (field: keyof CategoryTouchedFields) => void;
  markAllTouched: () => void;
  markAsClosing: () => void;
  resetTouched: () => void;
  handleTypeChange: (value: string) => void;
  handleParentChange: (newParentId: string | undefined) => void;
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
  budgetId,
}: UseCategoryFormProps): UseCategoryFormResult {
  const [isDuplicateName, setIsDuplicateName] = useState(false);
  const [originalFormData, setOriginalFormData] =
    useState<CategoryFormData | null>(null);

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
  } = useFormState<CategoryFormData, CategoryTouchedFields>(
    DEFAULT_CATEGORY_FORM,
    DEFAULT_TOUCHED,
  );

  // Check if the current category has children
  const hasChildren = useMemo(() => {
    return isEditing && category
      ? categories.some((c) => c.par === category.id)
      : false;
  }, [isEditing, category, categories]);

  // Compute inherited type and parent ID for new subcategories (memoized to avoid effect dependency on categories)
  const newCategoryDefaults = useMemo(() => {
    if (!parentCategory) {
      return {
        parentId: '',
        inheritedType: EXPENSE_CATEGORY as 'E' | 'I' | 'T',
      };
    }

    // If parentCategory itself has a parent, use its parent as the parent (flatten to 2 levels)
    // Otherwise use parentCategory as the parent
    const parentId = parentCategory.par || parentCategory.id;

    // Find the actual parent to inherit type from
    const actualParent = parentCategory.par
      ? categories.find((c) => c.id === parentCategory.par)
      : parentCategory;

    const inheritedType = actualParent?.typ || EXPENSE_CATEGORY;

    return { parentId, inheritedType };
  }, [parentCategory, categories]);

  // Reset form when modal opens/closes
  useEffect(() => {
    if (isOpen) {
      isClosingRef.current = false;
      if (isEditing && category) {
        const initialData: CategoryFormData = {
          id: category.id,
          bgt: category.bgt,
          nm: category.nm,
          des: category.des || '',
          typ: category.typ || EXPENSE_CATEGORY,
          icn: (category.icn as BudgetingIcons) || BudgetingIcons.FolderKanban,
          sort: category.sort ?? 0,
          par: category.par || '',
          upd: category.upd || new Date().toISOString(),
        };
        resetForm(initialData);
        setOriginalFormData(initialData);
      } else {
        // When adding a new category, use pre-computed defaults
        const { parentId, inheritedType } = newCategoryDefaults;

        const initialData: CategoryFormData = {
          ...DEFAULT_CATEGORY_FORM,
          bgt: budgetId,
          par: parentId,
          typ: parentId ? inheritedType : EXPENSE_CATEGORY,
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
    category,
    category?.nm,
    newCategoryDefaults,
    budgetId,
    resetForm,
    resetTouched,
    isClosingRef,
  ]);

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

  // Track if form has unsaved changes
  const isDirty = useMemo(() => {
    if (!originalFormData) return false;
    return (
      formData.nm !== originalFormData.nm ||
      formData.des !== originalFormData.des ||
      formData.typ !== originalFormData.typ ||
      formData.icn !== originalFormData.icn ||
      formData.par !== originalFormData.par
    );
  }, [
    formData.nm,
    formData.des,
    formData.typ,
    formData.icn,
    formData.par,
    originalFormData,
  ]);

  // Handle type change with proper type assertion
  const handleTypeChange = (value: string) => {
    if (value === 'E' || value === 'I' || value === 'T') {
      setFormData((prev) => {
        // Clear parent if it doesn't match the new type
        let newPar = prev.par;
        if (newPar) {
          const parent = categories.find((c) => c.id === newPar);
          if (parent && parent.typ !== value) {
            newPar = '';
          }
        }
        return {
          ...prev,
          typ: value,
          par: newPar,
        };
      });
    }
  };

  // Handle parent change - auto-inherit type from new parent
  const handleParentChange = useCallback(
    (newParentId: string | undefined) => {
      if (newParentId) {
        const parent = categories.find((c) => c.id === newParentId);
        if (parent) {
          setFormData((prev) => ({
            ...prev,
            par: newParentId,
            typ: parent.typ, // Inherit type from parent
          }));
        } else {
          setFormData((prev) => ({ ...prev, par: newParentId }));
        }
      } else {
        // Moving to top-level - keep current type
        setFormData((prev) => ({ ...prev, par: '' }));
      }
    },
    [categories, setFormData],
  );

  // Check if current form data represents a subcategory
  const isSubcategory = useMemo(() => {
    return !!formData.par;
  }, [formData.par]);

  return {
    formData,
    touched,
    isClosingRef,
    isDuplicateName,
    isFormValid,
    isDirty,
    hasChildren,
    isSubcategory,
    setFormData,
    markTouched,
    markAllTouched,
    markAsClosing,
    resetTouched,
    handleTypeChange,
    handleParentChange,
  };
}

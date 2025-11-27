import React, { useState, useEffect, useRef } from 'react';
import {
  IonList,
  IonItem,
  IonInput,
  IonButton,
  IonIcon,
  IonSelect,
  IonSelectOption,
  useIonToast,
} from '@ionic/react';
import {
  Category,
  EXPENSE_CATEGORY,
  isCustomIconReference,
  extractCustomIconKey,
  createCustomIconReference,
} from '@my-eb-app/shared/types/budget-tracker';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import ColorPicker from '@/core/components/ColorPicker';
import IconPicker from '@/core/components/IconPicker';
import { BudgetIcons } from '@/core/features/icons/config/BudgetIcons';
import FormError from '@/core/components/FormError';
import FieldLabel from '@/core/components/FieldLabel';
import RadioSelector from '@/core/components/RadioSelector';
import { BudgetingIcons } from '@/core/features/icons/generated/BudgetingIcons';
import CategoryDeleteConfirmDialog from './CategoryDeleteConfirmDialog';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { useBudgetPermission } from '@/features/budget-tracker/hooks/useBudgetPermission';
import { AIIconGeneratorDialog } from '@/core/components/AIIconGeneratorDialog';

const defaultCategory: Category = {
  id: '',
  bgt: '',
  nm: '',
  des: '',
  typ: EXPENSE_CATEGORY,
  clr: 'white',
  bg: 'navy',
  icn: BudgetingIcons.FolderKanban,
  sort: 0,
  // not editable in this form - user must drag new category to parent
  par: '',
  upd: new Date().toISOString(),
};

interface CategoryEditModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (category: Category) => Promise<void>;
  isEditing: boolean;
  category?: Category;
  parentCategory?: Category; // Parent category when creating a new subcategory
  isSaving: boolean;
  budgetId: string; // Required for custom icons feature
}

interface TouchedFields {
  nm: boolean;
}

const CategoryEditModal: React.FC<CategoryEditModalProps> = ({
  isOpen,
  onClose,
  onSave,
  isEditing,
  category,
  parentCategory,
  isSaving,
  budgetId,
}) => {
  // Form state
  const [formData, setFormData] = useState(defaultCategory);
  const [touched, setTouched] = useState<TouchedFields>({
    nm: false,
  });
  const [presentToast] = useIonToast();
  const { budgetTrackerService, canAccessPremiumFeatures } = useApp();
  const { isReadOnly } = useBudgetPermission();
  const [categories, setCategories] = useState<Category[]>([]);
  const [isDuplicateName, setIsDuplicateName] = useState(false);

  // Check if the current category has children
  const hasChildren = isEditing && category
    ? categories.some((c) => c.par === category.id)
    : false;

  // Ref for name input field
  const nameInputRef = useRef<HTMLIonInputElement>(null);
  const isClosingRef = useRef(false);

  // Delete confirmation dialog state
  const [showDeleteConfirmDialog, setShowDeleteConfirmDialog] = useState(false);

  // AI icon generator dialog state
  const [showAIIconGenerator, setShowAIIconGenerator] = useState(false);
  const [iconRefreshKey, setIconRefreshKey] = useState(0);

  // Category type options - explicitly typed to match Category.typ
  const typeOptions: Array<{ label: string; value: 'E' | 'I' | 'T' }> = [
    { label: 'Income', value: 'I' },
    { label: 'Expense', value: 'E' },
    { label: 'Transfer', value: 'T' },
  ];

  // Subscribe to categories
  useEffect(() => {
    const subscription = budgetTrackerService.categories$.subscribe((cats) => {
      setCategories(cats || []);
    });
    return () => subscription.unsubscribe();
  }, [budgetTrackerService]);

  // Reset form when props change
  useEffect(() => {
    if (isOpen) {
      isClosingRef.current = false;
      // Note: isSaving is a prop here, so we can't reset it directly.
      // The parent component needs to handle resetting it, or we rely on parent unmounting/remounting logic?
      // Actually, CategoryEditModal takes isSaving as a prop!
      // This is different from ItemEditModal which manages isSaving internally.
      
      if (isEditing && category) {
        setFormData({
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
          // If selected category is a subcategory, use its parent
          // Otherwise, make the new category a child of the selected category
          parentId = parentCategory.par || parentCategory.id;
        }

        setFormData({
          ...defaultCategory,
          par: parentId,
        });
      }
      setTouched({ nm: false });
      setIsDuplicateName(false);
    } else {
      // Modal is closing - reset all validation state to prevent errors from showing
      setTouched({ nm: false });
      setIsDuplicateName(false);
    }
  }, [isOpen, isEditing, category, category?.nm, parentCategory]);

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
    // Skip validation when modal is not open or while saving
    if (!isOpen || isSaving) {
      return;
    }

    if (formData.nm?.trim()) {
      const duplicate = categories.some(
        (c) =>
          c.nm.toLowerCase() === formData.nm.trim().toLowerCase() &&
          (!isEditing || c.id !== category?.id) &&
          !c.id.startsWith('temp-'), // Exclude optimistically-added categories with temp IDs
      );
      setIsDuplicateName(duplicate);
    } else {
      setIsDuplicateName(false);
    }
  }, [formData.nm, categories, isEditing, category, isSaving, isOpen]);

  // Validate the form before saving
  const validateForm = async (): Promise<boolean> => {
    // Mark all fields as touched when attempting to save
    setTouched({ nm: true });

    if (!formData.nm?.trim()) {
      return false;
    }

    if (isDuplicateName) {
      return false;
    }

    // Prevent category from being its own parent when editing
    if (isEditing && category && formData.par === category.id) {
      await presentToast({
        message: 'A category cannot be its own parent',
        color: 'warning',
        duration: 2000,
      });
      return false;
    }

    return true;
  };

  // Handle save action
  const handleFormSave = async () => {
    try {
      // Validate the form before saving
      if (!(await validateForm())) {
        return;
      }

      const categoryToSave: Category = {
        id: isEditing ? category!.id : '',
        bgt: formData.bgt,
        nm: formData.nm.trim(),
        des: formData.des?.trim() ?? '',
        typ: formData.typ,
        clr: formData.clr,
        bg: formData.bg,
        icn: formData.icn,
        sort: isEditing ? (category!.sort ?? 100) : 0, // CategoriesToolbar sets actual value for new categories
        par: formData.par || undefined,
        upd: new Date().toISOString(),
      };

      isClosingRef.current = true;
      await onSave(categoryToSave);
    } catch (error) {
      console.error('Error preparing category data:', error);
      // Only show toast/error if we haven't closed yet (though onSave closes instantly now)
      if (!isClosingRef.current) {
        await presentToast({
          message: `Error ${isEditing ? 'updating' : 'creating'} category: ${error instanceof Error ? error.message : 'Unknown error'}`,
          color: 'danger',
          duration: 3000,
        });
      }
    }
  };

  // Handle delete category
  const handleDeleteCategory = () => {
    setShowDeleteConfirmDialog(true);
  };

  const handleDeleteConfirmDialogClose = () => {
    setShowDeleteConfirmDialog(false);
  };

  const handleDeleteConfirm = async (replacementCategoryId?: string) => {
    try {
      setShowDeleteConfirmDialog(false);
      isClosingRef.current = true;
      onClose();

      setTimeout(() => {
        budgetTrackerService.deleteCategory(
          category!.id,
          replacementCategoryId,
        ).catch(error => {
          console.error('Background delete category failed:', error);
        });
      }, 50);
    } catch (error) {
      console.error('Error preparing delete category:', error);
    }
  };

  // Handle type change with proper type assertion
  const handleTypeChange = (value: string) => {
    // Ensure value is one of the valid options
    if (value === 'E' || value === 'I' || value === 'T') {
      setFormData((prev) => ({
        ...prev,
        typ: value,
      }));
    }
  };

  const handleModalClose = () => {
    isClosingRef.current = true;
    setTouched({ nm: false });
    setIsDuplicateName(false);
    onClose();
  };

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={handleModalClose}
      title={isEditing ? (isReadOnly ? 'View Category' : 'Edit Category') : 'New Category'}
      onSave={!isReadOnly ? handleFormSave : undefined}
      saveDisabled={isSaving || !formData.nm?.trim() || isDuplicateName}
    >
      <IonList inset={true}>
        <IonItem>
          <div style={{ width: '100%' }}>
              <FieldLabel label="Category Name" required={!isReadOnly} />
              <IonInput
                ref={nameInputRef}
                className="no-underline"
                value={formData.nm}
                onIonInput={(e) => {
                  setFormData((prev) => ({ ...prev, nm: e.detail.value! }));
                  setTouched((prev) => ({ ...prev, nm: true }));
                }}
                onIonBlur={() => {
                  // Don't mark as touched on blur - only on input
                  // This prevents validation errors when clicking close button causes blur
                }}
                placeholder="Enter category name"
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
                      ? `A category named "${formData.nm.trim()}" already exists`
                      : ''
                }
                show={!isClosingRef.current && isOpen && touched.nm && (!formData.nm.trim() || isDuplicateName)}
              />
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
                  placeholder="Enter category description"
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
          <div style={{ width: '100%' }}>
              <FieldLabel label="Type" required={false} />
              <IonSelect
                value={formData.typ}
                onIonChange={(e) => handleTypeChange(e.detail.value!)}
                interface="alert"
                disabled={isSaving || isReadOnly}
                placeholder="Select type"
              >
                {typeOptions.map((option) => (
                  <IonSelectOption key={option.value} value={option.value}>
                    {option.label}
                  </IonSelectOption>
                ))}
              </IonSelect>
            </div>
        </IonItem>

        <IonItem>
          <div style={{ width: '100%' }}>
              <FieldLabel label="Parent Category" required={false} />
              <IonSelect
                value={formData.par || 'none'}
                onIonChange={(e) =>
                  setFormData((prev) => ({
                    ...prev,
                    par: e.detail.value === 'none' ? '' : e.detail.value,
                  }))
                }
                interface="alert"
                disabled={isSaving || isReadOnly || hasChildren}
                placeholder="None (Top-level)"
              >
                <IonSelectOption value="none">None (Top-level)</IonSelectOption>
                {categories
                  .filter((c) => {
                    // Don't show the category itself as a parent option
                    if (isEditing && category && c.id === category.id) {
                      return false;
                    }
                    // Only show top-level categories (no parent) as options
                    return !c.par;
                  })
                  .map((c) => (
                    <IonSelectOption key={c.id} value={c.id}>
                      {c.nm}
                    </IonSelectOption>
                  ))}
              </IonSelect>
            </div>
        </IonItem>

        <IonItem>
          <IconPicker
            label="Category Icon"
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
            color={formData.clr || 'black'}
            backgroundColor={formData.bg || 'white'}
            budgetId={budgetId}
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
              onClick={handleDeleteCategory}
              disabled={isSaving}
            >
              <IonIcon className="lucide-icon" slot="start" src="/assets/icons/trash.svg" />
              Delete Category
            </IonButton>
          </div>
        )}

      {/* Category Delete Confirmation Dialog */}
      {showDeleteConfirmDialog && category && (
        <CategoryDeleteConfirmDialog
          isOpen={showDeleteConfirmDialog}
          onClose={handleDeleteConfirmDialogClose}
          onConfirm={handleDeleteConfirm}
          category={category}
        />
      )}

      {/* AI Icon Generator Dialog */}
      {showAIIconGenerator && budgetId && (
        <AIIconGeneratorDialog
          isOpen={showAIIconGenerator}
          onClose={() => setShowAIIconGenerator(false)}
          budgetId={budgetId}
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

export default CategoryEditModal;

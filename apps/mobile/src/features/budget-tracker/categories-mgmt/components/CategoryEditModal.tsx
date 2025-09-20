import React, { useState, useEffect } from 'react';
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
import { Category, EXPENSE_CATEGORY } from '@/features/budget-tracker/types';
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
};

interface CategoryEditModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (category: Category) => Promise<void>;
  isEditing: boolean;
  category?: Category;
  isSaving: boolean;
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
  isSaving,
}) => {
  // Form state
  const [formData, setFormData] = useState(defaultCategory);
  const [touched, setTouched] = useState<TouchedFields>({
    nm: false,
  });
  const [presentToast] = useIonToast();
  const { budgetTrackerService } = useApp();
  const [categories, setCategories] = useState<Category[]>([]);
  const [isDuplicateName, setIsDuplicateName] = useState(false);

  // Delete confirmation dialog state
  const [showDeleteConfirmDialog, setShowDeleteConfirmDialog] = useState(false);

  // Category type options - explicitly typed to match Category.typ
  const typeOptions: Array<{ label: string; value: 'E' | 'I' }> = [
    { label: 'Income', value: 'I' },
    { label: 'Expense', value: 'E' },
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
      });
    } else {
      setFormData(defaultCategory);
    }
    setTouched({ nm: false });
    setIsDuplicateName(false);
  }, [isOpen, isEditing, category]);

  // Check for duplicate name
  useEffect(() => {
    if (formData.nm?.trim()) {
      const duplicate = categories.some(c => 
        c.nm.toLowerCase() === formData.nm.trim().toLowerCase() && 
        (!isEditing || c.id !== category?.id)
      );
      setIsDuplicateName(duplicate);
    } else {
      setIsDuplicateName(false);
    }
  }, [formData.nm, categories, isEditing, category]);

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
        sort: isEditing ? category!.sort : 0,
        par: formData.par || undefined,
      };

      await onSave(categoryToSave);
    } catch (error) {
      console.error('Error preparing category data:', error);
      await presentToast({
        message: `Error ${isEditing ? 'updating' : 'creating'} category: ${error instanceof Error ? error.message : 'Unknown error'}`,
        color: 'danger',
        duration: 3000,
      });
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
      await budgetTrackerService.deleteCategory(category!.id, replacementCategoryId);
      setShowDeleteConfirmDialog(false);
      onClose();
    } catch (error) {
      console.error('Error deleting category:', error);
      await presentToast({
        message: `Error deleting category: ${error instanceof Error ? error.message : 'Unknown error'}`,
        color: 'danger',
        duration: 3000,
      });
    }
  };

  // Handle type change with proper type assertion
  const handleTypeChange = (value: string) => {
    // Ensure value is one of the valid options
    if (value === 'E' || value === 'I') {
      setFormData((prev) => ({ ...prev, typ: value }));
    }
  };

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      onSave={handleFormSave}
      title={`${isEditing ? 'Edit' : 'New'} Category`}
      isSaving={isSaving}
      isValid={!!formData.nm?.trim() && !isDuplicateName}
    >
      <IonContent>
        <IonList inset={true}>
          <IonItem>
            <div style={{ width: '100%' }}>
              <FieldLabel
                label="Category Name"
                required={true}
              />
              <IonInput
                className="no-underline"
                value={formData.nm}
                onIonInput={(e) => {
                  setFormData((prev) => ({ ...prev, nm: e.detail.value! }));
                  setTouched((prev) => ({ ...prev, nm: true }));
                }}
                onIonBlur={() => setTouched((prev) => ({ ...prev, nm: true }))}
                placeholder="Enter category name"
                maxlength={50}
                counterFormatter={(inputLength, maxLength) =>
                  `${inputLength} / ${maxLength}`
                }
                disabled={isSaving}
                autofocus={true}
                required={true}
                autocorrect="off"
                autocapitalize="off"
              />
              <FormError
                message={
                  !formData.nm.trim()
                    ? "Required"
                    : isDuplicateName
                      ? `A category named "${formData.nm.trim()}" already exists`
                      : ""
                }
                show={touched.nm && (!formData.nm.trim() || isDuplicateName)}
              />
            </div>
          </IonItem>

          <IonItem>
            <div style={{ width: '100%' }}>
              <FieldLabel
                label="Description"
                required={false}
              />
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
            </div>
          </IonItem>

          <IonItem>
            <div style={{ width: '100%' }}>
              <FieldLabel
                label="Type"
                required={false}
              />
              <div className="ion-padding-top ion-padding-bottom">
                <RadioSelector
                  options={typeOptions}
                  selectedValue={formData.typ}
                  onSelectionChange={handleTypeChange}
                  direction="horizontal"
                />
              </div>
            </div>
          </IonItem>

          <IonItem>
            <IconPicker
              label="Category Icon"
              selectedIcon={BudgetIcons.find(
                (icon) => icon.icon === formData.icn,
              )}
              color={formData.clr || 'black'}
              backgroundColor={formData.bg || 'white'}
              onIconChange={(icon) =>
                setFormData((prev) => ({
                  ...prev,
                  icn: icon.icon as BudgetingIcons,
                }))
              }
              disabled={isSaving}
            />
          </IonItem>
          <IonItem>
            <ColorPicker
              label="Icon Background"
              selectedColor={formData.bg ?? 'navy'}
              onColorChange={(color) =>
                setFormData((prev) => ({ ...prev, bg: color }))
              }
              disabled={isSaving}
            />
          </IonItem>
          <IonItem>
            <ColorPicker
              label="Icon Color"
              selectedColor={formData.clr || 'white'}
              onColorChange={(color) =>
                setFormData((prev) => ({ ...prev, clr: color }))
              }
              disabled={isSaving}
            />
          </IonItem>
        </IonList>

        {/* Delete Category Button - only show when editing */}
        {isEditing && (
          <div className="ion-padding">
            <IonButton
              expand="block"
              fill="clear"
              color="danger"
              onClick={handleDeleteCategory}
              disabled={isSaving}
            >
              <IonIcon icon={trash} slot="start" />
              Delete Category
            </IonButton>
          </div>
        )}
      </IonContent>

      {/* Category Delete Confirmation Dialog */}
      {showDeleteConfirmDialog && category && (
        <CategoryDeleteConfirmDialog
          isOpen={showDeleteConfirmDialog}
          onClose={handleDeleteConfirmDialogClose}
          onConfirm={handleDeleteConfirm}
          category={category}
        />
      )}
    </StandardModalLayout>
  );
};

export default CategoryEditModal;

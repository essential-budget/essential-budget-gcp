// src/components/Toolbars/CategoriesToolbar.tsx
import React, {
  useState,
  useImperativeHandle,
  forwardRef,
  useMemo,
} from 'react';
import { useIonAlert } from '@ionic/react';
import { addOutline } from 'ionicons/icons';
import { EBToolbar, type EBToolbarItem } from '@/core/components/EBToolbar';
import { useAppToast } from '@/core/hooks/useAppToast';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { Category } from '@my-eb-app/shared/types/budget-tracker';
import CategoryEditModal from '@/features/budget-tracker/categories-mgmt/components/CategoryEditModal';
import CategoryDeleteConfirmDialog from '@/features/budget-tracker/categories-mgmt/components/CategoryDeleteConfirmDialog';
import { useBudgetPermission } from '@/features/budget-tracker/hooks';

interface CategoriesToolbarProps {
  categories?: Category[];
  selectedCategory?: Category;
}

export interface CategoriesToolbarRef {
  handleEdit: () => void;
}

const CategoriesToolbar = forwardRef<
  CategoriesToolbarRef,
  CategoriesToolbarProps
>(({ categories = [], selectedCategory = undefined }, ref) => {
  const { budgetTrackerService } = useApp();
  const { canEdit } = useBudgetPermission();
  const [presentAlert] = useIonAlert();
  const { present: presentToast } = useAppToast();
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);

  /** Opens category modal for adding */
  const handleAdd = () => {
    setIsSaving(false);
    setIsEditing(false);
    setIsModalOpen(true);
  };

  /** Opens category modal for editing */
  const handleEdit = async () => {
    if (!selectedCategory) {
      await presentAlert({
        message: 'Please select a category to edit',
        buttons: ['OK'],
      });
      return;
    }

    setIsSaving(false);
    setIsEditing(true);
    setIsModalOpen(true);
  };

  useImperativeHandle(ref, () => ({
    handleEdit,
  }));

  /** Handles category deletion */
  const handleDelete = async () => {
    if (!selectedCategory) {
      await presentAlert({
        message: 'Please select a category to delete',
        buttons: ['OK'],
      });
      return;
    }

    setIsDeleteDialogOpen(true);
  };

  const handleDeleteConfirm = async (replacementCategoryId?: string) => {
    if (!selectedCategory) return;

    try {
      await budgetTrackerService.deleteCategory(
        selectedCategory.id,
        replacementCategoryId,
      );
      setIsDeleteDialogOpen(false);
    } catch (error) {
      console.error('Error deleting category:', error);
      await presentToast({
        message: 'Failed to delete category. Please try again.',
        color: 'danger',
        duration: 3000,
      });
      // Keep dialog open on error
    }
  };

  /** Handles saving the category */
  const handleSave = async (category: Category) => {
    try {
      setIsSaving(true);

      // Set sort for new categories
      if (!category.id) {
        category.sort =
          categories.length > 0
            ? Math.max(...categories.map((c) => c.sort ?? 100)) + 1
            : 100;
      }

      // Close modal immediately
      setIsModalOpen(false);

      // Defer save to allow modal to close
      setTimeout(() => {
        budgetTrackerService
          .saveCategory(category, true)
          .catch((error) => {
            console.error('Background save category failed:', error);
          })
          .finally(() => {
            setIsSaving(false);
          });
      }, 50);
    } catch (error) {
      console.error('Error preparing save category:', error);
      setIsSaving(false);
    }
  };

  const rightItems = useMemo(
    (): EBToolbarItem[] => [
      {
        id: 'add',
        icon: addOutline,
        label: 'Add Category',
        onClick: handleAdd,
        disabled: !canEdit,
        testId: 'add-category',
      },
      {
        id: 'edit',
        icon: '/assets/icons/pencil.svg',
        label: 'Edit Category',
        onClick: handleEdit,
        disabled: !canEdit || !selectedCategory,
        testId: 'edit-category',
      },
      {
        id: 'delete',
        icon: 'Trash',
        isLucideIcon: true,
        label: 'Delete Category',
        onClick: handleDelete,
        disabled: !canEdit || !selectedCategory,
        testId: 'delete-category',
      },
    ],
    [canEdit, selectedCategory],
  );

  return (
    <>
      <EBToolbar rightItems={rightItems} testId="categories-toolbar" />

      <CategoryEditModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        onSave={handleSave}
        isEditing={isEditing}
        category={isEditing ? selectedCategory : undefined}
        parentCategory={!isEditing ? selectedCategory : undefined}
        isSaving={isSaving}
      />

      {selectedCategory && (
        <CategoryDeleteConfirmDialog
          isOpen={isDeleteDialogOpen}
          onClose={() => setIsDeleteDialogOpen(false)}
          onConfirm={handleDeleteConfirm}
          category={selectedCategory}
        />
      )}
    </>
  );
});

CategoriesToolbar.displayName = 'CategoriesToolbar';

export default CategoriesToolbar;

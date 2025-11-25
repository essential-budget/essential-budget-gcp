// src/components/Toolbars/CategoriesToolbar.tsx
import React, { useState, useImperativeHandle, forwardRef } from 'react';
import {
  IonToolbar,
  IonButtons,
  IonButton,
  IonIcon,
  useIonAlert,
  useIonToast,
} from '@ionic/react';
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
  const [presentToast] = useIonToast();
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);

  /** Opens category modal for adding */
  const handleAdd = () => {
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
        message: `Error deleting category: ${error instanceof Error ? error.message : 'Unknown error'}`,
        color: 'danger',
        duration: 3000,
      });
    }
  };

  /** Handles saving the category */
  const handleSave = async (category: Category) => {
    try {
      setIsSaving(true);

      // Set sort for new categories
      if (!category.id) {
        category.sort = categories.length > 0
          ? Math.max(...categories.map(c => c.sort ?? 100)) + 1
          : 100;
      }

      await budgetTrackerService.saveCategory(category, true);

      // await presentToast({
      //   message: `Category ${isEditing ? 'updated' : 'created'} successfully`,
      //   color: 'success',
      //   duration: 2000,
      // });

      setIsModalOpen(false);

      // Delay resetting isSaving to prevent duplicate validation error during optimistic update
      setTimeout(() => {
        setIsSaving(false);
      }, 1000);
    } catch (error) {
      console.error('Error saving category:', error);
      await presentToast({
        message: `Error ${isEditing ? 'updating' : 'creating'} category: ${error instanceof Error ? error.message : 'Unknown error'}`,
        color: 'danger',
        duration: 3000,
      });
      setIsSaving(false);
    }
  };

  return (
    <>
      <IonToolbar data-testid="categories-toolbar">
        <IonButtons slot="end">
          <IonButton onClick={handleAdd} disabled={!canEdit} shape="round" title="Add Category" aria-label="Add Category">
            <IonIcon className="lucide-icon" data-testid="add-category" slot="icon-only" src="/assets/icons/plus.svg" />
          </IonButton>
          <IonButton onClick={handleEdit} disabled={!canEdit || !selectedCategory} shape="round" title="Edit Category" aria-label="Edit Category">
            <IonIcon className="lucide-icon" data-testid="edit-category" slot="icon-only" src="/assets/icons/pencil.svg" />
          </IonButton>
          <IonButton onClick={handleDelete} disabled={!canEdit || !selectedCategory} shape="round" title="Delete Category" aria-label="Delete Category">
            <IonIcon className="lucide-icon" data-testid="delete-category" slot="icon-only" src="/assets/icons/trash.svg" />
          </IonButton>
        </IonButtons>
      </IonToolbar>

      <CategoryEditModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        onSave={handleSave}
        isEditing={isEditing}
        category={isEditing ? selectedCategory : undefined}
        parentCategory={!isEditing ? selectedCategory : undefined}
        isSaving={isSaving}
        budgetId={categories[0]?.bgt || selectedCategory?.bgt || ''}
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

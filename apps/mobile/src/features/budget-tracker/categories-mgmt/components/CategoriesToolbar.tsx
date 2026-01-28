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
import { RESOURCE_LIMITS } from '@my-eb-app/shared';
import CategoryEditModal from '@/features/budget-tracker/categories-mgmt/components/CategoryEditModal';
import CategoryDeleteConfirmDialog from '@/features/budget-tracker/categories-mgmt/components/CategoryDeleteConfirmDialog';
import { useBudgetPermission } from '@/features/budget-tracker/hooks';
import { OnboardingAnalytics } from '@/services/onboarding-analytics.service';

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
  const { canEditContent } = useBudgetPermission();
  const [presentAlert] = useIonAlert();
  const { present: presentToast } = useAppToast();
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);

  /** Opens category modal for adding */
  const handleAdd = () => {
    if (categories.length >= RESOURCE_LIMITS.CATEGORIES_PER_BUDGET) {
      presentToast({
        message: `Category limit reached (${categories.length}/${RESOURCE_LIMITS.CATEGORIES_PER_BUDGET} per budget).`,
        color: 'warning',
        duration: 4000,
      });
      return;
    }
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
      const categoryName = selectedCategory.nm;
      await budgetTrackerService.deleteCategory(
        selectedCategory.id,
        replacementCategoryId,
      );
      setIsDeleteDialogOpen(false);
      await presentToast({
        message: `Category "${categoryName}" deleted`,
        color: 'success',
        duration: 2000,
      });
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
    const isCreating = !isEditing;
    // Set sort for new categories
    if (!category.id) {
      category.sort =
        categories.length > 0
          ? Math.max(...categories.map((c) => c.sort ?? 100)) + 1
          : 100;
    }

    await budgetTrackerService.saveCategory(category, true);
    setIsModalOpen(false);
    // Track category creation for onboarding analytics
    if (isCreating) {
      OnboardingAnalytics.trackOnboardingStep('category_added', { categoryId: category.id });
    }
  };

  const rightItems = useMemo(
    (): EBToolbarItem[] => [
      {
        id: 'add',
        icon: addOutline,
        label: 'Add Category',
        onClick: handleAdd,
        disabled: !canEditContent,
        testId: 'add-category',
      },
      {
        id: 'edit',
        icon: '/assets/icons/pencil.svg',
        label: 'Edit Category',
        onClick: handleEdit,
        disabled: !canEditContent || !selectedCategory,
        testId: 'edit-category',
      },
      {
        id: 'delete',
        icon: 'Trash',
        isLucideIcon: true,
        label: 'Delete Category',
        onClick: handleDelete,
        disabled: !canEditContent || !selectedCategory,
        testId: 'delete-category',
      },
    ],
    [canEditContent, selectedCategory],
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
        isSaving={false}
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

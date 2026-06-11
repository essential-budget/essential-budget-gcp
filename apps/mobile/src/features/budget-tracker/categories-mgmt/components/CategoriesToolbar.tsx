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
import { useApiRequest } from '@/core/hooks/useApiRequest';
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
  const { presentWarning } = useAppToast();
  const { request, requestOrThrow } = useApiRequest();
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
  // Snapshot of the category a modal is acting on. The live selectedCategory
  // prop can become undefined while a modal is open (the tree drops its
  // selection when categories re-emit, e.g. on an SSE update), which would
  // unmount the delete dialog mid-confirm or blank the edit modal.
  const [actionCategory, setActionCategory] = useState<Category | undefined>(
    undefined,
  );

  /** Opens category modal for adding */
  const handleAdd = () => {
    if (categories.length >= RESOURCE_LIMITS.CATEGORIES_PER_BUDGET) {
      presentWarning(
        `Category limit reached (${categories.length}/${RESOURCE_LIMITS.CATEGORIES_PER_BUDGET} per budget).`,
      );
      return;
    }
    setIsEditing(false);
    setActionCategory(selectedCategory);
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
    setActionCategory(selectedCategory);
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

    setActionCategory(selectedCategory);
    setIsDeleteDialogOpen(true);
  };

  const handleDeleteConfirm = async (replacementCategoryId?: string) => {
    if (!actionCategory) return;

    const categoryName = actionCategory.nm;
    await request(
      (opts) =>
        budgetTrackerService.deleteCategory(
          actionCategory.id,
          replacementCategoryId,
          opts,
        ),
      {
        context: 'delete category',
        optimistic: true,
        awaitSSEConfirmation: true,
        successMessage: `Category "${categoryName}" deleted`,
        onSuccess: () => setIsDeleteDialogOpen(false),
      },
    );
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

    await requestOrThrow(
      (opts) => budgetTrackerService.saveCategory(category, true, opts),
      {
        context: 'save category',
        showErrorToast: false,
        optimistic: true,
        awaitSSEConfirmation: true,
      },
    );
    setIsModalOpen(false);
    // Track category creation for onboarding analytics
    if (isCreating) {
      OnboardingAnalytics.trackOnboardingStep('category_added', {
        categoryId: category.id,
      });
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
        category={isEditing ? actionCategory : undefined}
        parentCategory={!isEditing ? actionCategory : undefined}
        isSaving={false}
      />

      {actionCategory && (
        <CategoryDeleteConfirmDialog
          isOpen={isDeleteDialogOpen}
          onClose={() => setIsDeleteDialogOpen(false)}
          onConfirm={handleDeleteConfirm}
          category={actionCategory}
        />
      )}
    </>
  );
});

CategoriesToolbar.displayName = 'CategoriesToolbar';

export default CategoriesToolbar;

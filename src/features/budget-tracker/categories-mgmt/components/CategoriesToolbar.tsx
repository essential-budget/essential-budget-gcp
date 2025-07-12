// src/components/Toolbars/CategoriesToolbar.tsx
import React, { useState } from 'react';
import {
  IonToolbar,
  IonButtons,
  IonButton,
  IonIcon,
  useIonAlert,
  useIonToast,
} from '@ionic/react';
import { add, pencil, trash } from 'ionicons/icons';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { Category } from '@/features/budget-tracker/types';
import CategoryEditModal from '@/features/budget-tracker/categories-mgmt/components/CategoryEditModal';
import { getHighestSort } from '@/core/utils/SortUtils';

interface CategoriesToolbarProps {
  categories?: Category[];
  selectedCategory?: Category;
}

const CategoriesToolbar: React.FC<CategoriesToolbarProps> = ({
  categories = [],
  selectedCategory = undefined,
}) => {
  const { budgetTrackerService } = useApp();
  const [presentAlert] = useIonAlert();
  const [presentToast] = useIonToast();
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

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

  /** Handles category deletion */
  const handleDelete = async () => {
    if (!selectedCategory) {
      await presentAlert({
        message: 'Please select a category to delete',
        buttons: ['OK'],
      });
      return;
    }

    // Check if category has subcategories
    const hasSubcategories = categories.some(
      (cat) => cat.par === selectedCategory.id,
    );
    if (hasSubcategories) {
      await presentAlert({
        message:
          'Cannot delete a category that has subcategories. Please delete or reassign the subcategories first.',
        buttons: ['OK'],
      });
      return;
    }

    await presentAlert({
      header: 'Confirm Delete',
      message: `Are you sure you want to delete "${selectedCategory.nm}"?`,
      buttons: [
        {
          text: 'Cancel',
          role: 'cancel',
        },
        {
          text: 'Delete',
          role: 'destructive',
          handler: () =>
            budgetTrackerService.deleteCategory(selectedCategory.id),
        },
      ],
    });
  };

  /** Handles saving the category */
  const handleSave = async (category: Category) => {
    try {
      setIsSaving(true);

      // Set sort for new categories
      if (!category.id) {
        category.sort = getHighestSort(categories);
      }

      await budgetTrackerService.saveCategory(category, true);

      // await presentToast({
      //   message: `Category ${isEditing ? 'updated' : 'created'} successfully`,
      //   color: 'success',
      //   duration: 2000,
      // });

      setIsModalOpen(false);
    } catch (error) {
      console.error('Error saving category:', error);
      await presentToast({
        message: `Error ${isEditing ? 'updating' : 'creating'} category: ${error instanceof Error ? error.message : 'Unknown error'}`,
        color: 'danger',
        duration: 3000,
      });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <>
      <IonToolbar data-testid="categories-toolbar">
        <IonButtons slot="end">
          <IonButton onClick={handleAdd}>
            <IonIcon data-testid="add-category" slot="icon-only" icon={add} />
          </IonButton>
          <IonButton onClick={handleEdit}>
            <IonIcon
              data-testid="edit-category"
              slot="icon-only"
              icon={pencil}
            />
          </IonButton>
          <IonButton onClick={handleDelete}>
            <IonIcon
              data-testid="delete-category"
              slot="icon-only"
              icon={trash}
            />
          </IonButton>
        </IonButtons>
      </IonToolbar>

      <CategoryEditModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        onSave={handleSave}
        isEditing={isEditing}
        category={isEditing ? selectedCategory : undefined}
        isSaving={isSaving}
      />
    </>
  );
};

export default CategoriesToolbar;

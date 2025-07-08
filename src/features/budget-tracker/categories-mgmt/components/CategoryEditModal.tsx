import React, { useState, useEffect } from 'react';
import {
  IonContent,
  IonList,
  IonItem,
  IonLabel,
  IonInput,
  IonText,
  useIonToast,
} from '@ionic/react';
import { Category, EXPENSE_CATEGORY } from '@/features/budget-tracker/types';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import ColorPicker from '@/core/components/ColorPicker';
import IconPicker from '@/core/components/IconPicker';
import { BudgetIcons } from '@/core/features/icons/config/BudgetIcons';
import FormError from '@/core/components/FormError';
import RadioSelector from '@/core/components/RadioSelector';
import { BudgetingIcons } from '@/core/features/icons/generated/BudgetingIcons';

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

  // Category type options - explicitly typed to match Category.typ
  const typeOptions: Array<{ label: string; value: 'E' | 'I' }> = [
    { label: 'Income', value: 'I' },
    { label: 'Expense', value: 'E' },
  ];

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
  }, [isOpen, isEditing, category]);

  // Validate the form before saving
  const validateForm = async (): Promise<boolean> => {
    // Mark all fields as touched when attempting to save
    setTouched({ nm: true });

    if (!formData.nm?.trim()) {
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
    >
      <IonContent>
        <IonList inset={true}>
          <IonItem>
            <IonLabel position="stacked">
              Category Name <IonText color="danger">*</IonText>
            </IonLabel>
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
              message="Required"
              show={touched.nm && !formData.nm.trim()}
            />
          </IonItem>

          <IonItem>
            <IonLabel position="stacked">Description</IonLabel>
            <IonInput
              className="no-underline"
              value={formData.des}
              onIonInput={(e) =>
                setFormData((prev) => ({ ...prev, des: e.detail.value! }))
              }
              placeholder="Enter category description"
              maxlength={100}
              counterFormatter={(inputLength, maxLength) =>
                `${inputLength} / ${maxLength}`
              }
              disabled={isSaving}
              autocorrect="off"
              autocapitalize="off"
            />
          </IonItem>

          <IonItem>
            <IonLabel position="stacked">Type</IonLabel>
            <div className="ion-padding-top ion-padding-bottom">
              <RadioSelector
                options={typeOptions}
                selectedValue={formData.typ}
                onSelectionChange={handleTypeChange}
                direction="horizontal"
              />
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
      </IonContent>
    </StandardModalLayout>
  );
};

export default CategoryEditModal;

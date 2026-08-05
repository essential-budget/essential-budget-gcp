import React, {
  useState,
  useEffect,
  useRef,
  useMemo,
  useCallback,
} from 'react';
import {
  IonList,
  IonItem,
  IonInput,
  IonButton,
  IonSelect,
  IonSelectOption,
  useIonAlert,
} from '@ionic/react';
import { useAppToast } from '@/core/hooks/useAppToast';
import { useApiRequest } from '@/core/hooks/useApiRequest';
import { isVersionConflictError } from '@eb-app/sse-client';
import { VersionConflictModal } from '@/core/components/VersionConflictModal';
import { conflictVersion } from '@/features/budget-tracker/utils/conflictVersion';
import { chevronExpandOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import { Category } from '@my-eb-app/shared/types/budget-tracker';
import { getCategoryColor } from '@my-eb-app/shared';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import IconPicker from '@/core/components/IconPicker';
import { BudgetIcon } from '@/core/components/BudgetIcon';
import { BudgetIcons } from '@/core/features/icons/config/BudgetIcons';
import FormError from '@/core/components/FormError';
import FieldLabel from '@/core/components/FieldLabel';
import { BudgetingIcons } from '@/core/features/icons/generated/BudgetingIcons';
import CategoryDeleteConfirmDialog from './CategoryDeleteConfirmDialog';
import {
  SelectionModal,
  type SelectionOption,
} from '@/core/components/SelectionModal';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { useTheme } from '@/core/contexts/ThemeContext';
import { useBudgetPermission } from '@/features/budget-tracker/hooks/useBudgetPermission';
import { useCategoryForm } from '../hooks/useCategoryForm';

interface CategoryEditModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (category: Category) => Promise<void>;
  isEditing: boolean;
  category?: Category;
  parentCategory?: Category;
  isSaving: boolean;
  /** Additional CSS class name for the modal */
  className?: string;
}

// Category type options
const typeOptions: Array<{ label: string; value: 'E' | 'I' | 'T' }> = [
  { label: 'Income', value: 'I' },
  { label: 'Expense', value: 'E' },
  { label: 'Transfer', value: 'T' },
];

const CategoryEditModal: React.FC<CategoryEditModalProps> = ({
  isOpen,
  onClose,
  onSave,
  isEditing,
  category,
  parentCategory,
  isSaving,
  className,
}) => {
  const { presentWarning } = useAppToast();
  const { request } = useApiRequest();
  const [presentAlert] = useIonAlert();
  const { budgetTrackerService, selectedBudget } = useApp();
  const { isReadOnly } = useBudgetPermission();
  const { palette, backgroundColor } = useTheme();

  // Subscribe to categories
  const [categories, setCategories] = useState<Category[]>([]);
  useEffect(() => {
    const subscription = budgetTrackerService.categories$.subscribe((cats) => {
      setCategories(cats || []);
    });
    return () => subscription.unsubscribe();
  }, [budgetTrackerService]);

  // Use the form hook for state management
  const {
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
  } = useCategoryForm({
    category,
    parentCategory,
    categories,
    isOpen,
    isEditing,
    isSaving,
    budgetId: selectedBudget?.id || '',
  });

  // Dialog states
  const [showDeleteConfirmDialog, setShowDeleteConfirmDialog] = useState(false);
  // Set when a save loses a race with a collaborator's save.
  const [versionConflict, setVersionConflict] = useState<{
    version: number;
    data: Category;
  } | null>(null);
  const [showParentCategorySelect, setShowParentCategorySelect] =
    useState(false);

  // Refs
  const nameInputRef = useRef<HTMLIonInputElement>(null);

  // Memoized parent category options (sorted alphabetically with dynamic colors)
  const parentCategoryOptions: SelectionOption[] = useMemo(() => {
    const categoriesForColor = categories.map((c) => ({
      typ: c.typ,
      sort: c.sort,
      par: c.par,
      id: c.id,
    }));
    const context = { palette, backgroundColor };

    const noneOption: SelectionOption = {
      id: 'none',
      label: 'None (Top-level)',
      icon: 'FolderKanban',
    };

    const filteredCategories = [...categories]
      .filter((c) => {
        // Exclude self when editing
        if (isEditing && category && c.id === category.id) {
          return false;
        }
        // Only show top-level categories as potential parents
        if (c.par) {
          return false;
        }
        // Only show categories of the same type
        if (c.typ !== formData.typ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => a.nm.localeCompare(b.nm))
      .map((c) => {
        const categoryForColor = categoriesForColor.find(
          (cf) => cf.id === c.id,
        )!;
        return {
          id: c.id,
          label: c.nm,
          icon: c.icn || 'FolderKanban',
          color: getCategoryColor(
            categoryForColor,
            categoriesForColor,
            context,
          ),
        };
      });

    return [noneOption, ...filteredCategories];
  }, [categories, isEditing, category, palette, backgroundColor, formData.typ]);

  // Helper to get the color for the selected parent category
  const selectedParentCategoryColor = useMemo(() => {
    if (!formData.par) return palette.pal[0];
    const option = parentCategoryOptions.find((o) => o.id === formData.par);
    return option?.color || palette.pal[0];
  }, [formData.par, parentCategoryOptions, palette.pal]);

  // Helper to get the color for the current category being edited
  const currentCategoryColor = useMemo(() => {
    const categoriesForColor = categories.map((c) => ({
      typ: c.typ,
      sort: c.sort,
      par: c.par,
      id: c.id,
    }));
    const context = { palette, backgroundColor };

    // Create a temporary category object with current form data
    const tempCategory = {
      typ: formData.typ,
      sort: formData.sort ?? 0,
      par: formData.par,
      id: category?.id || 'temp',
    };

    return getCategoryColor(tempCategory, categoriesForColor, context);
  }, [
    formData.typ,
    formData.sort,
    formData.par,
    category?.id,
    categories,
    palette,
    backgroundColor,
  ]);

  // Focus name input when modal opens
  useEffect(() => {
    if (isOpen && !isReadOnly) {
      const timer = setTimeout(() => {
        nameInputRef.current?.setFocus();
      }, 300);
      return () => clearTimeout(timer);
    }
  }, [isOpen, isReadOnly]);

  const validateForm = async (): Promise<boolean> => {
    markAllTouched();

    if (!isFormValid) {
      return false;
    }

    // Prevent category from being its own parent when editing
    if (isEditing && category && formData.par === category.id) {
      presentWarning('A category cannot be its own parent');
      return false;
    }

    return true;
  };

  // Helper to get all descendants recursively (for type cascade)
  const getDescendants = (parentId: string): Category[] => {
    const children = categories.filter((c) => c.par === parentId);
    const descendants: Category[] = [...children];
    for (const child of children) {
      descendants.push(...getDescendants(child.id));
    }
    return descendants;
  };

  /**
   * @param versionOverride the server's current version, passed when the user
   *   picks "Retry My Changes" on a conflict so the retry is not stale too.
   */
  const handleFormSave = async (versionOverride?: number) => {
    if (!(await validateForm())) {
      return;
    }

    const categoryToSave: Category = {
      id: isEditing ? category!.id : '',
      bgt: formData.bgt,
      nm: formData.nm.trim(),
      des: formData.des?.trim() ?? '',
      typ: formData.typ,
      icn: formData.icn,
      sort: isEditing ? (category!.sort ?? 100) : 0,
      par: formData.par || undefined,
      upd: new Date().toISOString(),
      // Sending the version is what turns a concurrent edit into a rejection
      // instead of a silent overwrite: category.repository.update only checks
      // when `ver` is present. See conflictVersion for the legacy ver-0 case.
      ...(isEditing && conflictVersion(versionOverride ?? category?.ver)),
    };

    // Check if type changed and has children - need to cascade
    const typeChanged = isEditing && category && formData.typ !== category.typ;
    if (typeChanged && hasChildren) {
      // Collect all descendants that need type update
      const descendantsToUpdate = getDescendants(category!.id);

      // Update all descendants with new type
      const updates: Category[] = descendantsToUpdate.map((desc) => ({
        ...desc,
        typ: formData.typ,
        upd: new Date().toISOString(),
      }));

      // Include the parent category
      updates.unshift(categoryToSave);

      markAsClosing();
      try {
        await budgetTrackerService.updateCategories(updates);
      } catch (error) {
        if (handleConflict(error)) return;
        throw error;
      }
      onClose();
    } else {
      // Normal single category save
      markAsClosing();
      try {
        await onSave(categoryToSave);
      } catch (error) {
        if (handleConflict(error)) return;
        throw error;
      }
    }
    // Other errors propagate to StandardModalLayout for automatic toast display
  };

  /**
   * A collaborator saved first. Keep the form open with the user's edits and
   * let them choose, rather than letting StandardModalLayout turn this into a
   * plain error toast. Returns true when the error was a conflict.
   */
  const handleConflict = (error: unknown): boolean => {
    if (!isVersionConflictError(error)) return false;
    isClosingRef.current = false;
    setVersionConflict({
      version: error.currentVersion,
      data: error.currentData as Category,
    });
    return true;
  };

  /** "Retry My Changes" on a conflict: save again against the server's version. */
  const handleConflictRetry = async (serverVersion: number) => {
    setVersionConflict(null);
    await handleFormSave(serverVersion);
  };

  /** "Use Server Version": drop this edit and close. The service's category
   * stream already carries the collaborator's version. */
  const handleConflictUseServer = () => {
    setVersionConflict(null);
    markAsClosing();
    onClose();
  };

  const handleDeleteCategory = () => {
    setShowDeleteConfirmDialog(true);
  };

  const handleDeleteConfirmDialogClose = () => {
    setShowDeleteConfirmDialog(false);
  };

  const handleDeleteConfirm = async (replacementCategoryId?: string) => {
    const categoryName = category!.nm;
    await request(
      (opts) =>
        budgetTrackerService.deleteCategory(
          category!.id,
          replacementCategoryId,
          opts,
        ),
      {
        context: 'delete category',
        optimistic: true,
        awaitSSEConfirmation: true,
        successMessage: `Category "${categoryName}" deleted`,
        onSuccess: () => {
          setShowDeleteConfirmDialog(false);
          markAsClosing();
          onClose();
        },
      },
    );
  };

  const handleModalClose = () => {
    markAsClosing();
    resetTouched();
    onClose();
  };

  // Confirm discard changes before closing
  const confirmDiscard = useCallback(async (): Promise<boolean> => {
    if (isClosingRef.current || !isDirty) return true;

    return new Promise((resolve) => {
      presentAlert({
        header: 'Discard Changes?',
        message:
          'You have unsaved changes. Are you sure you want to discard them?',
        buttons: [
          { text: 'Cancel', role: 'cancel', handler: () => resolve(false) },
          {
            text: 'Discard',
            role: 'destructive',
            handler: () => resolve(true),
          },
        ],
      });
    });
  }, [isDirty, presentAlert, isClosingRef]);

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={handleModalClose}
      title={
        isEditing
          ? isReadOnly
            ? 'View Category'
            : 'Edit Category'
          : 'New Category'
      }
      onSave={!isReadOnly ? () => handleFormSave() : undefined}
      saveDisabled={isSaving || !isFormValid}
      canDismiss={confirmDiscard}
      className={className}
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
                markTouched('nm');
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
              show={
                !isClosingRef.current &&
                isOpen &&
                touched.nm &&
                (!formData.nm.trim() || isDuplicateName)
              }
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
            {isSubcategory ? (
              // Subcategories inherit type from parent - show as read-only
              <div
                style={{
                  padding: '10px 0',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                }}
              >
                <span style={{ fontSize: '1rem' }}>
                  {typeOptions.find((t) => t.value === formData.typ)?.label}
                </span>
                <span
                  style={{
                    color: 'var(--ion-color-medium)',
                    fontSize: '0.875rem',
                    fontStyle: 'italic',
                  }}
                >
                  (Inherited from parent)
                </span>
              </div>
            ) : (
              <>
                <IonSelect
                  value={formData.typ}
                  onIonChange={(e) => handleTypeChange(e.detail.value!)}
                  interface="alert"
                  interfaceOptions={{ header: 'Category Type' }}
                  disabled={isSaving || isReadOnly}
                  placeholder="Select type"
                >
                  {typeOptions.map((option) => (
                    <IonSelectOption key={option.value} value={option.value}>
                      {option.label}
                    </IonSelectOption>
                  ))}
                </IonSelect>
                {hasChildren && (
                  <div
                    style={{
                      color: 'var(--ion-color-warning)',
                      fontSize: '0.75rem',
                      marginBottom: '8px',
                    }}
                  >
                    Changing type will update all subcategories
                  </div>
                )}
              </>
            )}
          </div>
        </IonItem>

        <IonItem>
          <div style={{ width: '100%' }}>
            <FieldLabel label="Parent Category" required={false} />
            <div
              className="selection-trigger"
              onClick={() =>
                !isReadOnly &&
                !isSaving &&
                !hasChildren &&
                setShowParentCategorySelect(true)
              }
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                padding: '10px 0',
                cursor:
                  isReadOnly || isSaving || hasChildren ? 'default' : 'pointer',
                opacity: hasChildren ? 0.5 : 1,
              }}
            >
              {formData.par &&
                categories.find((c) => c.id === formData.par) && (
                  <BudgetIcon
                    icon={
                      categories.find((c) => c.id === formData.par)?.icn ||
                      'FolderKanban'
                    }
                    color={selectedParentCategoryColor}
                  />
                )}
              <span style={{ fontSize: '1rem', flex: 1 }}>
                {formData.par
                  ? categories.find((c) => c.id === formData.par)?.nm || 'N/A'
                  : 'None (Top-level)'}
              </span>
              {!isReadOnly && !hasChildren && (
                <Icon
                  ionIcon={chevronExpandOutline}
                  color="var(--ion-color-medium)"
                  style={{ fontSize: '1.125rem' }}
                />
              )}
            </div>
          </div>
        </IonItem>

        <IonItem>
          <IconPicker
            label="Category Icon"
            selectedIcon={BudgetIcons.find(
              (icon) => icon.icon === formData.icn,
            )}
            color={currentCategoryColor}
            onIconChange={(icon) =>
              setFormData((prev) => ({
                ...prev,
                icn: icon.icon as BudgetingIcons,
              }))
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
            <Icon slot="start" icon="Trash" color="var(--ion-color-danger)" />
            Delete Category
          </IonButton>
        </div>
      )}

      {/* Someone else saved this category first */}
      {versionConflict && (
        <VersionConflictModal
          isOpen={true}
          onClose={() => setVersionConflict(null)}
          serverData={versionConflict.data}
          serverVersion={versionConflict.version}
          entityType="category"
          entityName={formData.nm}
          isRetrying={isSaving}
          onRetry={(serverVersion) => void handleConflictRetry(serverVersion)}
          onUseServerVersion={handleConflictUseServer}
        />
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

      {/* Parent Category Selection Modal */}
      <SelectionModal
        isOpen={showParentCategorySelect}
        onClose={() => setShowParentCategorySelect(false)}
        onSelect={(id) => {
          handleParentChange(id === 'none' ? undefined : id);
        }}
        title="Select Parent Category"
        options={parentCategoryOptions}
        selectedId={formData.par || 'none'}
        iconColor={palette.pal[0]}
        searchPlaceholder="Search categories..."
        emptyMessage="No categories available"
      />
    </StandardModalLayout>
  );
};

export default CategoryEditModal;

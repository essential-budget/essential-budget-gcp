import React, { useState, useEffect } from 'react';
import {
  IonContent,
  IonText,
  IonSelect,
  IonSelectOption,
  IonItem,
  IonLabel,
  IonButton,
} from '@ionic/react';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { useApp } from '@/core/features/app/contexts/AppContext';
import type { Category } from '@my-eb-app/shared/types/budget-tracker';

interface CategoryDeleteConfirmDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: (replacementCategoryId?: string) => void;
  category: Category;
}

interface DeleteAnalysisResult {
  affectedItemsCount: number;
  subcategoriesCount: number;
  canDeleteWithoutReplacement: boolean;
  isAnalyzing: boolean;
}

const CategoryDeleteConfirmDialog: React.FC<
  CategoryDeleteConfirmDialogProps
> = ({ isOpen, onClose, onConfirm, category }) => {
  const { budgetTrackerService } = useApp();
  const [analysis, setAnalysis] = useState<DeleteAnalysisResult>({
    affectedItemsCount: 0,
    subcategoriesCount: 0,
    canDeleteWithoutReplacement: true,
    isAnalyzing: true,
  });
  const [availableCategories, setAvailableCategories] = useState<Category[]>(
    [],
  );
  const [selectedReplacementId, setSelectedReplacementId] =
    useState<string>('');

  // Analyze impact when dialog opens
  useEffect(() => {
    if (isOpen && category) {
      console.log('CategoryDeleteConfirmDialog: Analyzing category', category);

      const analyzeImpact = async () => {
        try {
          setAnalysis((prev) => ({ ...prev, isAnalyzing: true }));

          // Get all items using this category and count subcategories
          const itemsSubscription = budgetTrackerService.items$.subscribe(
            (items) => {
              if (!items) return;

              const affectedItems = items.filter(
                (item) => item.cat === category.id,
              );
              const affectedItemsCount = affectedItems.length;

              setAnalysis((prev) => ({
                ...prev,
                affectedItemsCount,
              }));
            },
          );

          // Get subcategories and available replacement categories
          const categoriesSubscription =
            budgetTrackerService.categories$.subscribe((categories) => {
              if (!categories) return;

              // Count subcategories (categories that have this category as parent)
              const subcategories = categories.filter(
                (cat) => cat.par === category.id,
              );
              const subcategoriesCount = subcategories.length;

              // Get replacement options (same type, excluding the one being deleted and its children)
              const replacementOptions = categories.filter(
                (cat) =>
                  cat.id !== category.id && // Not the category being deleted
                  cat.par !== category.id && // Not a child of the category being deleted
                  cat.typ === category.typ, // Same type (Income/Expense)
              );
              setAvailableCategories(replacementOptions);

              setAnalysis((prev) => {
                const canDeleteWithoutReplacement =
                  prev.affectedItemsCount === 0 && subcategoriesCount === 0;

                // Auto-select first available category if needed
                if (
                  !canDeleteWithoutReplacement &&
                  replacementOptions.length > 0
                ) {
                  setSelectedReplacementId(replacementOptions[0].id);
                }

                return {
                  ...prev,
                  subcategoriesCount,
                  canDeleteWithoutReplacement,
                  isAnalyzing: false,
                };
              });
            });

          return () => {
            itemsSubscription.unsubscribe();
            categoriesSubscription.unsubscribe();
          };
        } catch (error) {
          console.error('Error analyzing category deletion impact:', error);
          setAnalysis({
            affectedItemsCount: 0,
            subcategoriesCount: 0,
            canDeleteWithoutReplacement: false,
            isAnalyzing: false,
          });
        }
      };

      analyzeImpact();
    }
  }, [isOpen, category, budgetTrackerService]);

  const handleConfirm = () => {
    if (!analysis.canDeleteWithoutReplacement && !selectedReplacementId) {
      return; // Should not happen due to UI validation
    }

    onConfirm(
      analysis.canDeleteWithoutReplacement ? undefined : selectedReplacementId,
    );
  };

  const canProceed =
    analysis.canDeleteWithoutReplacement || !!selectedReplacementId;
  const hasBlockingSubcategories = analysis.subcategoriesCount > 0;

  if (analysis.isAnalyzing) {
    return (
      <StandardModalLayout
        isOpen={isOpen}
        onClose={onClose}
        title="Delete Category"
      >
        <IonContent>
          <div className="ion-padding">
            <IonText>
              <p>
                Please wait while we analyze the impact of deleting this
                category...
              </p>
            </IonText>
          </div>
        </IonContent>
      </StandardModalLayout>
    );
  }

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title="Delete Category"
    >
      <IonContent>
        <div className="ion-padding">
          {/* Warning */}
          <IonText color="danger">
            <p style={{ marginBottom: '1rem' }}>
              Are you sure you want to permanently delete "{category.nm}"?
            </p>
          </IonText>

          {/* Subcategories blocking message */}
          {hasBlockingSubcategories && (
            <IonText color="danger">
              <p>
                This category has {analysis.subcategoriesCount} subcategor
                {analysis.subcategoriesCount !== 1 ? 'ies' : 'y'}. Please delete
                or move the subcategor
                {analysis.subcategoriesCount !== 1 ? 'ies' : 'y'} first.
              </p>
            </IonText>
          )}

          {/* Replacement Selection */}
          {!hasBlockingSubcategories && !analysis.canDeleteWithoutReplacement && (
            <>
              <IonText>
                <p>
                  {analysis.affectedItemsCount} item
                  {analysis.affectedItemsCount !== 1 ? 's' : ''} currently{' '}
                  {analysis.affectedItemsCount === 1 ? 'uses' : 'use'} this
                  category. Choose a replacement category:
                </p>
              </IonText>

              <IonItem>
                <IonLabel>Replacement Category</IonLabel>
                <IonSelect
                  value={selectedReplacementId}
                  onIonChange={(e) => setSelectedReplacementId(e.detail.value)}
                  placeholder="Select category"
                >
                  {availableCategories.map((cat) => (
                    <IonSelectOption key={cat.id} value={cat.id}>
                      {cat.nm}
                    </IonSelectOption>
                  ))}
                </IonSelect>
              </IonItem>

              {!selectedReplacementId && (
                <IonText color="danger">
                  <p style={{ fontSize: '0.9rem', marginTop: '0.5rem' }}>
                    Please select a replacement category.
                  </p>
                </IonText>
              )}
            </>
          )}

          {/* Delete button */}
          {!hasBlockingSubcategories && (
            <div style={{ marginTop: '2rem' }}>
              <IonButton
                expand="block"
                className="responsive-button"
                color="danger"
                onClick={handleConfirm}
                disabled={!canProceed}
              >
                Confirm Delete
              </IonButton>
            </div>
          )}
        </div>
      </IonContent>
    </StandardModalLayout>
  );
};

export default CategoryDeleteConfirmDialog;

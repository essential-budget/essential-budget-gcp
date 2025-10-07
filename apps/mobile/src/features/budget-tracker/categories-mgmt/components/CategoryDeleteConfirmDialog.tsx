import React, { useState, useEffect } from 'react';
import {
  IonContent,
  IonText,
  IonSelect,
  IonSelectOption,
  IonItem,
  IonLabel,
  IonIcon,
  IonList,
  IonNote,
} from '@ionic/react';
import {
  warning,
  pricetagsOutline,
  swapHorizontal,
  alertCircle,
  listOutline,
} from 'ionicons/icons';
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
        onSave={handleConfirm}
        title="Confirm Deletion"
        saveButtonText="Delete"
        saveButtonColor="danger"
        isSaving={false}
        isValid={false}
      >
        <IonContent>
          <div className="ion-padding">
            <IonText color="danger">
              <h3>Analyzing category...</h3>
            </IonText>
            <IonText>
              <p>
                Please wait while we analyze the impact of deleting this
                category.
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
      onSave={handleConfirm}
      title="Confirm Deletion"
      saveButtonText="Delete"
      saveButtonColor="danger"
      isSaving={false}
      isValid={canProceed && !hasBlockingSubcategories}
    >
      <IonContent>
        <div className="ion-padding">
          {/* Warning Header with Icon */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '12px',
              marginBottom: '20px',
              padding: '16px',
              backgroundColor: 'rgba(235, 68, 90, 0.1)',
              borderRadius: '8px',
              border: '1px solid rgba(235, 68, 90, 0.2)',
            }}
          >
            <IonIcon
              icon={warning}
              color="danger"
              style={{ fontSize: '32px' }}
            />
            <div style={{ flex: 1 }}>
              <IonText color="danger">
                <h4 style={{ margin: 0, fontWeight: 600 }}>Delete Category</h4>
              </IonText>
              <IonText color="medium">
                <p style={{ margin: '4px 0 0 0', fontSize: '14px' }}>
                  You are about to delete category "{category.nm}"
                </p>
              </IonText>
            </div>
          </div>

          {/* Subcategories blocking message */}
          {hasBlockingSubcategories && (
            <div
              style={{
                padding: '12px',
                backgroundColor: 'rgba(235, 68, 90, 0.1)',
                borderRadius: '8px',
                display: 'flex',
                alignItems: 'flex-start',
                gap: '8px',
                border: '1px solid rgba(235, 68, 90, 0.2)',
                marginBottom: '20px',
              }}
            >
              <IonIcon
                icon={alertCircle}
                color="danger"
                style={{ fontSize: '20px', marginTop: '2px' }}
              />
              <div>
                <IonText color="danger">
                  <strong>Can't delete this category</strong>
                </IonText>
                <br />
                <IonText color="medium">
                  <small>
                    This category has {analysis.subcategoriesCount} subcategor
                    {analysis.subcategoriesCount !== 1 ? 'ies' : 'y'}. Please
                    delete or move the subcategor
                    {analysis.subcategoriesCount !== 1 ? 'ies' : 'y'} first.
                  </small>
                </IonText>
              </div>
            </div>
          )}

          {/* Impact Analysis */}
          {!hasBlockingSubcategories && (
            <>
              {/* Impact when items exist */}
              {analysis.affectedItemsCount > 0 && (
                <div style={{ marginBottom: '20px' }}>
                  <IonText color="dark">
                    <h5 style={{ marginBottom: '12px' }}>
                      The following will be affected:
                    </h5>
                  </IonText>

                  <IonList lines="none" style={{ background: 'transparent' }}>
                    <IonItem
                      style={{
                        '--background': 'transparent',
                        '--padding-start': '0',
                      }}
                    >
                      <IonIcon icon={listOutline} color="medium" slot="start" />
                      <IonLabel>
                        <strong>Items</strong>
                        <br />
                        <IonNote>
                          {analysis.affectedItemsCount} item
                          {analysis.affectedItemsCount !== 1 ? 's' : ''}{' '}
                          currently using this category
                        </IonNote>
                      </IonLabel>
                    </IonItem>

                    <IonItem
                      style={{
                        '--background': 'transparent',
                        '--padding-start': '0',
                      }}
                    >
                      <IonIcon
                        icon={pricetagsOutline}
                        color="medium"
                        slot="start"
                      />
                      <IonLabel>
                        <strong>Planner</strong>
                        <br />
                        <IonNote>
                          Your planner calculations will be updated
                        </IonNote>
                      </IonLabel>
                    </IonItem>
                  </IonList>
                </div>
              )}

              {/* Replacement Selection */}
              {!analysis.canDeleteWithoutReplacement && (
                <div
                  style={{
                    marginBottom: '20px',
                    padding: '16px',
                    backgroundColor: 'rgba(255, 193, 7, 0.1)',
                    borderRadius: '8px',
                    border: '1px solid rgba(255, 193, 7, 0.2)',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                      marginBottom: '12px',
                    }}
                  >
                    <IonIcon
                      icon={swapHorizontal}
                      color="warning"
                      style={{ fontSize: '20px' }}
                    />
                    <IonText color="dark">
                      <strong>Choose a replacement category</strong>
                    </IonText>
                  </div>
                  <IonText color="medium">
                    <p style={{ margin: '0 0 12px 0', fontSize: '14px' }}>
                      Since {analysis.affectedItemsCount} item
                      {analysis.affectedItemsCount !== 1 ? 's' : ''}{' '}
                      {analysis.affectedItemsCount === 1 ? 'uses' : 'use'} this
                      category, please choose where to move{' '}
                      {analysis.affectedItemsCount === 1 ? 'it' : 'them'}.
                    </p>
                  </IonText>

                  <IonItem
                    lines="full"
                    style={{ '--background': 'transparent' }}
                  >
                    <IonLabel>Replacement Category</IonLabel>
                    <IonSelect
                      value={selectedReplacementId}
                      onIonChange={(e) =>
                        setSelectedReplacementId(e.detail.value)
                      }
                      placeholder="Select replacement category"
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
                      <p style={{ margin: '8px 0 0 0' }}>
                        <small>Please select a category to continue.</small>
                      </p>
                    </IonText>
                  )}
                </div>
              )}

              {/* Final warning */}
              <div
                style={{
                  padding: '12px',
                  backgroundColor: 'rgba(255, 193, 7, 0.1)',
                  borderRadius: '8px',
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: '8px',
                  border: '1px solid rgba(255, 193, 7, 0.2)',
                }}
              >
                <IonIcon
                  icon={alertCircle}
                  color="warning"
                  style={{ fontSize: '20px', marginTop: '2px' }}
                />
                <div>
                  <IonText color="dark">
                    <strong>This action cannot be undone</strong>
                  </IonText>
                  <br />
                  <IonText color="medium">
                    <small>
                      {!analysis.canDeleteWithoutReplacement
                        ? `${analysis.affectedItemsCount === 1 ? 'The' : 'All'} ${analysis.affectedItemsCount} item${analysis.affectedItemsCount !== 1 ? 's' : ''} will be moved to the selected category.`
                        : 'Once deleted, this category cannot be recovered.'}
                    </small>
                  </IonText>
                </div>
              </div>
            </>
          )}
        </div>
      </IonContent>
    </StandardModalLayout>
  );
};

export default CategoryDeleteConfirmDialog;

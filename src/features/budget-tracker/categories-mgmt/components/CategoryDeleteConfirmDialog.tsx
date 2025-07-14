import React, { useState, useEffect } from 'react';
import { IonContent, IonText, IonSelect, IonSelectOption, IonItem, IonLabel } from '@ionic/react';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { useApp } from '@/core/features/app/contexts/AppContext';
import type { Category } from '@/features/budget-tracker/types';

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

const CategoryDeleteConfirmDialog: React.FC<CategoryDeleteConfirmDialogProps> = ({
  isOpen,
  onClose,
  onConfirm,
  category,
}) => {
  const { budgetTrackerService } = useApp();
  const [analysis, setAnalysis] = useState<DeleteAnalysisResult>({
    affectedItemsCount: 0,
    subcategoriesCount: 0,
    canDeleteWithoutReplacement: true,
    isAnalyzing: true,
  });
  const [availableCategories, setAvailableCategories] = useState<Category[]>([]);
  const [selectedReplacementId, setSelectedReplacementId] = useState<string>('');

  // Analyze impact when dialog opens
  useEffect(() => {
    if (isOpen && category) {
      console.log('CategoryDeleteConfirmDialog: Analyzing category', category);
      
      const analyzeImpact = async () => {
        try {
          setAnalysis(prev => ({ ...prev, isAnalyzing: true }));
          
          // Get all items using this category and count subcategories
          const itemsSubscription = budgetTrackerService.items$.subscribe(items => {
            if (!items) return;
            
            const affectedItems = items.filter(item => item.cat === category.id);
            const affectedItemsCount = affectedItems.length;
            
            setAnalysis(prev => ({
              ...prev,
              affectedItemsCount,
            }));
          });

          // Get subcategories and available replacement categories
          const categoriesSubscription = budgetTrackerService.categories$.subscribe(categories => {
            if (!categories) return;
            
            // Count subcategories (categories that have this category as parent)
            const subcategories = categories.filter(cat => cat.par === category.id);
            const subcategoriesCount = subcategories.length;
            
            // Get replacement options (same type, excluding the one being deleted and its children)
            const replacementOptions = categories.filter(cat => 
              cat.id !== category.id && // Not the category being deleted
              cat.par !== category.id && // Not a child of the category being deleted
              cat.typ === category.typ // Same type (Income/Expense)
            );
            setAvailableCategories(replacementOptions);
            
            setAnalysis(prev => {
              const canDeleteWithoutReplacement = prev.affectedItemsCount === 0 && subcategoriesCount === 0;
              
              // Auto-select first available category if needed
              if (!canDeleteWithoutReplacement && replacementOptions.length > 0) {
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
    
    onConfirm(analysis.canDeleteWithoutReplacement ? undefined : selectedReplacementId);
  };

  const canProceed = analysis.canDeleteWithoutReplacement || !!selectedReplacementId;
  const hasBlockingSubcategories = analysis.subcategoriesCount > 0;

  if (analysis.isAnalyzing) {
    return (
      <StandardModalLayout
        isOpen={isOpen}
        onClose={onClose}
        onSave={handleConfirm}
        title="Delete Category"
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
                Please wait while we analyze the impact of deleting this category.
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
      title="Delete Category"
      saveButtonText="Delete"
      saveButtonColor="danger"
      isSaving={false}
      isValid={canProceed && !hasBlockingSubcategories}
    >
      <IonContent>
        <div className="ion-padding">
          {/* Warning Header */}
          <IonText color="danger">
            <h3>Are you sure you want to delete "{category.nm}"?</h3>
          </IonText>

          {/* Subcategories blocking message */}
          {hasBlockingSubcategories && (
            <div className="ion-margin-top">
              <IonText color="danger">
                <strong>Can't delete this category:</strong>
              </IonText>
              <IonText>
                <p>
                  This category has {analysis.subcategoriesCount} subcategor{analysis.subcategoriesCount !== 1 ? 'ies' : 'y'}. 
                  Please delete or move the subcategor{analysis.subcategoriesCount !== 1 ? 'ies' : 'y'} first.
                </p>
              </IonText>
            </div>
          )}

          {/* Impact Analysis */}
          {!hasBlockingSubcategories && (
            <>
              {/* Impact when items exist */}
              {analysis.affectedItemsCount > 0 && (
                <div className="ion-margin-top">
                  <IonText color="warning">
                    <strong>This will affect:</strong>
                  </IonText>
                  <ul style={{ margin: '4px 0', paddingLeft: '20px' }}>
                    <li>
                      {analysis.affectedItemsCount} item{analysis.affectedItemsCount !== 1 ? 's' : ''} currently using this category
                    </li>
                    <li>Your planner calculations</li>
                  </ul>
                </div>
              )}

              {/* Replacement Selection */}
              {!analysis.canDeleteWithoutReplacement && (
                <div className="ion-margin-top">
                  <IonText color="danger">
                    <strong>Choose a replacement category:</strong>
                  </IonText>
                  <IonText>
                    <p>
                      Since {analysis.affectedItemsCount} item{analysis.affectedItemsCount !== 1 ? 's' : ''} {analysis.affectedItemsCount === 1 ? 'uses' : 'use'} this category, 
                      please choose where to move {analysis.affectedItemsCount === 1 ? 'it' : 'them'}.
                    </p>
                  </IonText>
                  
                  <IonItem>
                    <IonLabel>Replacement Category</IonLabel>
                    <IonSelect
                      value={selectedReplacementId}
                      onIonChange={(e) => setSelectedReplacementId(e.detail.value)}
                      placeholder="Select replacement category"
                    >
                      {availableCategories.map(cat => (
                        <IonSelectOption key={cat.id} value={cat.id}>
                          {cat.nm}
                        </IonSelectOption>
                      ))}
                    </IonSelect>
                  </IonItem>

                  {!selectedReplacementId && (
                    <IonText color="danger">
                      <p><small>Please select a category to continue.</small></p>
                    </IonText>
                  )}
                </div>
              )}

              {/* Final warning */}
              <div className="ion-margin-top">
                <IonText color="medium">
                  <p>
                    <strong>This action cannot be undone.</strong>
                    {!analysis.canDeleteWithoutReplacement && ` ${analysis.affectedItemsCount === 1 ? 'The' : 'All'} ${analysis.affectedItemsCount} item${analysis.affectedItemsCount !== 1 ? 's' : ''} will be moved to the selected category.`}
                  </p>
                </IonText>
              </div>
            </>
          )}
        </div>
      </IonContent>
    </StandardModalLayout>
  );
};

export default CategoryDeleteConfirmDialog;
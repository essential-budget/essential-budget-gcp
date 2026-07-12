import React, { useState, useEffect } from 'react';
import {
  IonText,
  IonSelect,
  IonSelectOption,
  IonItem,
  IonLabel,
} from '@ionic/react';
import { firstValueFrom, timeout } from 'rxjs';
import ConfirmDeleteDialog from '@/core/components/ConfirmDeleteDialog';
import { useApp } from '@/core/features/app/contexts/AppContext';
import type { Category } from '@my-eb-app/shared/types/budget-tracker';

interface CategoryDeleteConfirmDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: (replacementCategoryId?: string) => void;
  category: Category;
}

interface DeleteAnalysisResult {
  affectedFlowsCount: number;
  subcategoriesCount: number;
  canDeleteWithoutReplacement: boolean;
  isAnalyzing: boolean;
}

const CategoryDeleteConfirmDialog: React.FC<
  CategoryDeleteConfirmDialogProps
> = ({ isOpen, onClose, onConfirm, category }) => {
  const { budgetTrackerService } = useApp();
  const [analysis, setAnalysis] = useState<DeleteAnalysisResult>({
    affectedFlowsCount: 0,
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
    if (!isOpen || !category) return;

    const analyzeImpact = async () => {
      setAnalysis((prev) => ({ ...prev, isAnalyzing: true }));

      try {
        // Get current values from observables with a 2-second timeout
        const [flows, categories] = await Promise.all([
          firstValueFrom(budgetTrackerService.flows$.pipe(timeout(2000))).catch(
            () => [],
          ),
          firstValueFrom(
            budgetTrackerService.categories$.pipe(timeout(2000)),
          ).catch(() => []),
        ]);

        // Calculate affected flows
        const affectedFlows = (flows || []).filter(
          (flow) => flow.cat === category.id,
        );
        const affectedFlowsCount = affectedFlows.length;

        // Count subcategories (categories that have this category as parent)
        const subcategories = (categories || []).filter(
          (cat) => cat.par === category.id,
        );
        const subcategoriesCount = subcategories.length;

        // Get replacement categories (same type, excluding the one being deleted and its children)
        const replacementOptions = (categories || []).filter(
          (cat) =>
            cat.id !== category.id && // Not the category being deleted
            cat.par !== category.id && // Not a child of the category being deleted
            cat.typ === category.typ, // Same type (Income/Expense)
        );
        setAvailableCategories(replacementOptions);

        // Don't auto-select - let user choose to delete flows or reassign them
        setSelectedReplacementId('');

        // Can delete without replacement if no flows (subcategories still block)
        const canDeleteWithoutReplacement =
          affectedFlowsCount === 0 && subcategoriesCount === 0;

        setAnalysis({
          affectedFlowsCount,
          subcategoriesCount,
          canDeleteWithoutReplacement,
          isAnalyzing: false,
        });
      } catch (error) {
        console.error('Error analyzing category deletion impact:', error);
        setAnalysis({
          affectedFlowsCount: 0,
          subcategoriesCount: 0,
          canDeleteWithoutReplacement: true,
          isAnalyzing: false,
        });
      }
    };

    analyzeImpact();
  }, [isOpen, category, budgetTrackerService]);

  // Always allow proceeding unless subcategories exist (they block deletion)
  const canProceed = analysis.subcategoriesCount === 0;
  const hasBlockingSubcategories = analysis.subcategoriesCount > 0;

  if (analysis.isAnalyzing) {
    return (
      <ConfirmDeleteDialog
        isOpen={isOpen}
        onClose={onClose}
        onConfirm={onConfirm}
        title="Delete Category"
        confirmLabel="Delete Category"
        showConfirmButton={false}
      >
        <IonText>
          <p>
            Please wait while we analyze the impact of deleting this category...
          </p>
        </IonText>
      </ConfirmDeleteDialog>
    );
  }

  return (
    <ConfirmDeleteDialog
      isOpen={isOpen}
      onClose={onClose}
      onConfirm={() => onConfirm(selectedReplacementId || undefined)}
      title="Delete Category"
      confirmLabel="Delete Category"
      confirmDisabled={!canProceed}
      showConfirmButton={!hasBlockingSubcategories}
      buttonFill="clear"
      showTrashIcon
    >
      {/* Subcategories blocking message - different flow when deletion is blocked */}
      {hasBlockingSubcategories ? (
        <IonText>
          <p style={{ marginBottom: '1rem' }}>
            <strong>"{category.nm}"</strong> has {analysis.subcategoriesCount}{' '}
            subcategor
            {analysis.subcategoriesCount !== 1 ? 'ies' : 'y'}. Please delete or
            move the subcategor
            {analysis.subcategoriesCount !== 1 ? 'ies' : 'y'} first.
          </p>
        </IonText>
      ) : (
        /* Confirmation message - only shown when deletion is possible */
        <IonText>
          <p style={{ marginBottom: '1rem' }}>
            Are you sure you want to permanently delete "{category.nm}"?
          </p>
        </IonText>
      )}

      {/* Replacement Selection - only show if there are flows AND other categories */}
      {!hasBlockingSubcategories &&
        !analysis.canDeleteWithoutReplacement &&
        availableCategories.length > 0 && (
          <>
            <IonText>
              <p>
                {analysis.affectedFlowsCount} flow
                {analysis.affectedFlowsCount !== 1 ? 's' : ''} currently{' '}
                {analysis.affectedFlowsCount === 1 ? 'uses' : 'use'} this
                category.
              </p>
            </IonText>

            <IonItem>
              <IonLabel>Replacement Category (Optional)</IonLabel>
              <IonSelect
                value={selectedReplacementId}
                onIonChange={(e) => setSelectedReplacementId(e.detail.value)}
                placeholder="Select category"
                interface="alert"
                interfaceOptions={{ header: 'Replacement Category' }}
              >
                {availableCategories.map((cat) => (
                  <IonSelectOption key={cat.id} value={cat.id}>
                    {cat.nm}
                  </IonSelectOption>
                ))}
              </IonSelect>
            </IonItem>

            <IonText color="medium">
              <p style={{ fontSize: '0.9rem', marginTop: '0.5rem' }}>
                {selectedReplacementId
                  ? 'Flows will be reassigned to the selected category.'
                  : 'If no replacement is selected, all flows will be permanently deleted.'}
              </p>
            </IonText>
          </>
        )}

      {/* Warning when flows will be deleted */}
      {!hasBlockingSubcategories &&
        !analysis.canDeleteWithoutReplacement &&
        availableCategories.length === 0 && (
          <IonText color="danger">
            <p style={{ fontSize: '0.9rem', fontWeight: 'bold' }}>
              Warning: {analysis.affectedFlowsCount} flow
              {analysis.affectedFlowsCount !== 1 ? 's' : ''} will be permanently
              deleted with this category.
            </p>
          </IonText>
        )}

      {/* Warning when user chooses not to select a replacement */}
      {!hasBlockingSubcategories &&
        !analysis.canDeleteWithoutReplacement &&
        availableCategories.length > 0 &&
        !selectedReplacementId && (
          <IonText color="warning">
            <p style={{ fontSize: '0.9rem', fontWeight: 'bold' }}>
              Warning: {analysis.affectedFlowsCount} flow
              {analysis.affectedFlowsCount !== 1 ? 's' : ''} will be permanently
              deleted if you proceed without selecting a replacement.
            </p>
          </IonText>
        )}
    </ConfirmDeleteDialog>
  );
};

export default CategoryDeleteConfirmDialog;

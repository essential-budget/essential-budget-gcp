import React, { useState, useEffect } from 'react';
import {
  IonText,
  IonSelect,
  IonSelectOption,
  IonItem,
  IonButton,
} from '@ionic/react';
import { firstValueFrom, timeout } from 'rxjs';
import ConfirmDeleteDialog from '@/core/components/ConfirmDeleteDialog';
import FieldLabel from '@/core/components/FieldLabel';
import { useApp } from '@/core/features/app/contexts/AppContext';
import type { Category } from '@my-eb-app/shared/types/budget-tracker';
import { categoryTypeLabel } from './categoryTypeOptions';

interface CategoryDeleteConfirmDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: (replacementCategoryId?: string) => void;
  category: Category;
}

interface DeleteAnalysisResult {
  affectedFlowsCount: number;
  subcategoriesCount: number;
  isAnalyzing: boolean;
  /** The flow or category list never arrived, so the impact is unknown.
   * Falling back to zero would report "nothing affected" and drop both the
   * subcategory guard and the required replacement. */
  failed: boolean;
}

const CategoryDeleteConfirmDialog: React.FC<
  CategoryDeleteConfirmDialogProps
> = ({ isOpen, onClose, onConfirm, category }) => {
  const { budgetTrackerService } = useApp();
  const [analysis, setAnalysis] = useState<DeleteAnalysisResult>({
    affectedFlowsCount: 0,
    subcategoriesCount: 0,
    isAnalyzing: true,
    failed: false,
  });
  const [retryCount, setRetryCount] = useState(0);
  const [availableCategories, setAvailableCategories] = useState<Category[]>(
    [],
  );
  const [selectedReplacementId, setSelectedReplacementId] =
    useState<string>('');

  // Analyze impact when dialog opens
  useEffect(() => {
    if (!isOpen || !category) return;

    const analyzeImpact = async () => {
      setAnalysis((prev) => ({ ...prev, isAnalyzing: true, failed: false }));

      try {
        // Get current values from observables with a 2-second timeout. A
        // timeout must reach the catch below rather than resolve to [], so the
        // dialog reports "unknown" instead of "nothing will be removed".
        const [flows, categories] = await Promise.all([
          firstValueFrom(budgetTrackerService.flows$.pipe(timeout(2000))),
          firstValueFrom(budgetTrackerService.categories$.pipe(timeout(2000))),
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

        // Valid replacements, the same rule the server enforces: same type,
        // not the category itself, not one of its children. (Categories come
        // from the current budget only.)
        const replacementOptions = (categories || []).filter(
          (cat) =>
            cat.id !== category.id && // Not the category being deleted
            cat.par !== category.id && // Not a child of the category being deleted
            cat.typ === category.typ, // Same type (Income/Expense)
        );
        setAvailableCategories(replacementOptions);

        // Never pre-select: where the flows go is the user's choice, and the
        // confirm stays disabled until they make it.
        setSelectedReplacementId('');

        setAnalysis({
          affectedFlowsCount,
          subcategoriesCount,
          isAnalyzing: false,
          failed: false,
        });
      } catch (error) {
        // Timed out or errored. Surface it rather than reporting an impact of
        // zero, which also would have cleared the subcategory guard.
        console.error('Error analyzing category deletion impact:', error);
        setAnalysis({
          affectedFlowsCount: 0,
          subcategoriesCount: 0,
          isAnalyzing: false,
          failed: true,
        });
      }
    };

    analyzeImpact();
  }, [isOpen, category, budgetTrackerService, retryCount]);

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

  if (analysis.failed) {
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
          <p style={{ marginBottom: '1rem' }}>
            <strong>
              We could not check what deleting &quot;{category.nm}&quot; would
              affect.
            </strong>
          </p>
          <p style={{ marginBottom: '1rem' }}>
            Deleting a category moves the budget flows filed under it to another
            category, so it is not safe to continue without that list. Check
            your connection and try again.
          </p>
        </IonText>
        <IonButton
          fill="clear"
          onClick={() => setRetryCount((count) => count + 1)}
        >
          Try Again
        </IonButton>
      </ConfirmDeleteDialog>
    );
  }

  const hasBlockingSubcategories = analysis.subcategoriesCount > 0;
  const hasFlows = analysis.affectedFlowsCount > 0;
  // With flows, the delete is only possible by moving them: no candidate
  // means no delete, and the confirm waits until one is chosen.
  const needsReplacement = !hasBlockingSubcategories && hasFlows;
  const noCandidates = needsReplacement && availableCategories.length === 0;

  return (
    <ConfirmDeleteDialog
      isOpen={isOpen}
      onClose={onClose}
      onConfirm={() => onConfirm(selectedReplacementId || undefined)}
      title="Delete Category"
      confirmLabel="Delete Category"
      confirmDisabled={needsReplacement && !selectedReplacementId}
      showConfirmButton={!hasBlockingSubcategories && !noCandidates}
      buttonFill="clear"
      showTrashIcon
    >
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
      ) : noCandidates ? (
        <NoReplacementCandidates
          category={category}
          flowCount={analysis.affectedFlowsCount}
        />
      ) : (
        <IonText>
          <p style={{ marginBottom: '1rem' }}>
            Are you sure you want to permanently delete "{category.nm}"?
          </p>
        </IonText>
      )}

      {needsReplacement && !noCandidates && (
        <ReplacementPicker
          flowCount={analysis.affectedFlowsCount}
          candidates={availableCategories}
          selectedId={selectedReplacementId}
          onSelect={setSelectedReplacementId}
        />
      )}
    </ConfirmDeleteDialog>
  );
};

const flowsLabel = (count: number) => `${count} flow${count !== 1 ? 's' : ''}`;

/** Flows use the category and there is nowhere of the same type to move them. */
const NoReplacementCandidates: React.FC<{
  category: Category;
  flowCount: number;
}> = ({ category, flowCount }) => (
  <IonText>
    <p
      style={{ marginBottom: '1rem' }}
      data-testid="category-delete-no-candidates"
    >
      <strong>{category.nm}</strong> is used by {flowsLabel(flowCount)}. Create
      another {categoryTypeLabel(category.typ)} category first, then delete this
      one and move the {flowCount !== 1 ? 'flows' : 'flow'} to it.
    </p>
  </IonText>
);

/** The required choice of where the category's flows move. */
const ReplacementPicker: React.FC<{
  flowCount: number;
  candidates: Category[];
  selectedId: string;
  onSelect: (id: string) => void;
}> = ({ flowCount, candidates, selectedId, onSelect }) => (
  <>
    <IonText>
      <p>
        {flowsLabel(flowCount)} currently {flowCount === 1 ? 'uses' : 'use'}{' '}
        this category.
      </p>
    </IonText>

    <IonItem lines="none">
      <div style={{ width: '100%' }}>
        <FieldLabel label="Replacement Category" required stacked />
        <IonSelect
          value={selectedId}
          aria-label="Replacement Category"
          onIonChange={(e) => onSelect(e.detail.value)}
          placeholder="Select category"
          interface="alert"
          interfaceOptions={{ header: 'Replacement Category' }}
        >
          {candidates.map((cat) => (
            <IonSelectOption key={cat.id} value={cat.id}>
              {cat.nm}
            </IonSelectOption>
          ))}
        </IonSelect>
      </div>
    </IonItem>

    <IonText color="medium">
      <p style={{ fontSize: '0.9rem', marginTop: '0.5rem' }}>
        Flows will be reassigned to the selected category.
      </p>
    </IonText>
  </>
);

export default CategoryDeleteConfirmDialog;

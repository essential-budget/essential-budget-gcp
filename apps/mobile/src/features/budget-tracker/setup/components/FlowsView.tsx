import React, { useEffect, useState, useMemo } from 'react';
import { combineLatest } from 'rxjs';
import FlowsGrid from '@/features/budget-tracker/items-mgmt/components/FlowsGrid';
import { useApp } from '@/core/features/app/contexts/AppContext';
import {
  Flow,
  Account,
  Category,
} from '@my-eb-app/shared/types/budget-tracker';
import FlowsToolbar from '@/features/budget-tracker/items-mgmt/components/FlowsToolbar';
import { EntityWithId } from '@/core/types';
import DelayedSpinner from '@/core/components/DelayedSpinner';
import EmptyListMessage from '@/core/components/EmptyListMessage';
import SetupEmptyState from './SetupEmptyState';
import { useSearch } from '@/core/hooks/useSearch';
import { useApiRequest } from '@/core/hooks/useApiRequest';
import FlowEditModal from '@/features/budget-tracker/items-mgmt/components/FlowEditModal';
import { useBudgetPermission } from '@/features/budget-tracker/hooks/useBudgetPermission';

interface FlowsViewProps {
  onReady?: (
    handleSearch: (query: string) => void,
    searchQuery: string,
    filteredCount: number,
  ) => void;
}

const FlowsView: React.FC<FlowsViewProps> = ({ onReady }) => {
  const { budgetTrackerService } = useApp();
  const { request } = useApiRequest();
  const { canEditContent } = useBudgetPermission();
  const [flows, setFlows] = useState<Flow[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [isDataLoaded, setIsDataLoaded] = useState(false);
  const [selectedFlow, setSelectedFlow] = useState<Flow | null>(null);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [flowToEdit, setFlowToEdit] = useState<Flow | undefined>(undefined);
  const [openGridSettings, setOpenGridSettings] = useState<(() => void) | null>(
    null,
  );

  // Subscribe to all required data using combineLatest to ensure sync
  useEffect(() => {
    // Use combineLatest to ensure all data arrives together
    // This prevents rendering with partial/mismatched data
    const dataSubscription = combineLatest([
      budgetTrackerService.flows$,
      budgetTrackerService.accounts$,
      budgetTrackerService.categories$,
    ]).subscribe({
      next: ([fls, accts, cats]) => {
        setFlows(fls || []);
        setAccounts(accts || []);
        setCategories(cats || []);
        setIsDataLoaded(true);
      },
      error: (error) => {
        console.error('Error loading flows data:', error);
        setIsDataLoaded(true);
      },
    });

    // Selected flow subscription can remain separate
    const selectedSubscription = budgetTrackerService.selectedFlow$.subscribe({
      next: setSelectedFlow,
      error: (error) => console.error('Error with selected flow:', error),
    });

    return () => {
      dataSubscription.unsubscribe();
      selectedSubscription.unsubscribe();
    };
  }, [budgetTrackerService]);

  // Track sorted flows
  const sortedFlows = useMemo(
    () => [...(flows || [])].sort((a, b) => a.sort - b.sort),
    [flows],
  );

  // Use the simplified search hook
  const {
    searchQuery,
    filteredCount,
    handleSearch,
    itemsToDisplay: filteredFlows,
  } = useSearch({
    items: sortedFlows,
    searchFields: [
      { field: 'nm' },
      { field: 'account.nm' },
      { field: 'category.nm' },
    ],
  });

  // Ensure filtered flows maintain the same sort order
  const flowsToDisplay = useMemo(
    () => [...filteredFlows].sort((a, b) => a.sort - b.sort),
    [filteredFlows],
  );

  // Notify parent when search state is ready
  useEffect(() => {
    if (onReady) {
      onReady(handleSearch, searchQuery, filteredCount);
    }
  }, [onReady, handleSearch, searchQuery, filteredCount]);

  const handleReorder = async (draggedData: EntityWithId, toIndex: number) => {
    const flow = draggedData as Flow;
    if (flow) {
      await request(() => budgetTrackerService.reorderFlows(flow.id, toIndex), {
        context: 'reorder flows',
      });
    }
  };

  const handleSelect = async (flow: Flow | null) => {
    if (flow) {
      await budgetTrackerService.selectFlow(flow.id);
    } else {
      await budgetTrackerService.selectFlow(null);
    }
  };

  const handleEdit = (flow: Flow) => {
    setFlowToEdit(flow);
    setIsEditModalOpen(true);
  };

  // Wait for all required data to load before rendering
  if (!isDataLoaded) {
    return <DelayedSpinner delay={500} />;
  }

  return (
    <>
      <div className="page-layout">
        {flowsToDisplay.length === 0 ? (
          searchQuery.trim() ? (
            <>
              <FlowsToolbar
                selectedFlow={selectedFlow ?? undefined}
                accounts={accounts}
                categories={categories}
                flows={flows}
                onOpenGridSettings={openGridSettings ?? undefined}
                rowCount={flowsToDisplay.length}
              />
              <EmptyListMessage
                listName="Results"
                description="No flows match your search query."
                showToolbarTip={false}
              />
            </>
          ) : (
            <>
              <FlowsToolbar
                selectedFlow={selectedFlow ?? undefined}
                accounts={accounts}
                categories={categories}
                flows={flows}
                onOpenGridSettings={openGridSettings ?? undefined}
                rowCount={flowsToDisplay.length}
              />
              <SetupEmptyState entityType="flows" />
            </>
          )
        ) : (
          <>
            <FlowsToolbar
              selectedFlow={selectedFlow ?? undefined}
              accounts={accounts}
              categories={categories}
              flows={flows}
              onOpenGridSettings={openGridSettings ?? undefined}
              rowCount={flowsToDisplay.length}
            />
            <FlowsGrid
              flows={flowsToDisplay}
              categories={categories}
              selectedFlow={selectedFlow ?? undefined}
              onReorder={canEditContent ? handleReorder : undefined}
              disableDragging={!canEditContent}
              showIconColumn={true}
              onSelect={handleSelect}
              onEdit={handleEdit}
              onSettingsReady={(openFn) => setOpenGridSettings(() => openFn)}
            />
          </>
        )}
      </div>
      <FlowEditModal
        isOpen={isEditModalOpen}
        onClose={() => {
          setIsEditModalOpen(false);
          setFlowToEdit(undefined);
        }}
        flow={flowToEdit}
        accounts={accounts}
        categories={categories}
        flows={flows}
      />
    </>
  );
};

export default FlowsView;

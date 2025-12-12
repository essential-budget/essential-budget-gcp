/**
 * ThemesPage - Manage user themes
 *
 * Features:
 * - List user's themes, templates, and community themes
 * - Create new themes (manual or AI-assisted)
 * - Edit existing themes
 * - Copy community/template themes
 * - Visual theme cards for community browsing
 */

import React, { useState, useCallback, useEffect, useMemo } from 'react';
import {
  IonContent,
  IonSegment,
  IonSegmentButton,
  IonLabel,
  IonToolbar,
  IonButton,
  IonIcon,
  IonList,
  IonItem,
  IonCheckbox,
  useIonToast,
} from '@ionic/react';
import { refreshOutline, close } from 'ionicons/icons';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { useAppHeaderConfig } from '@/core/components/AppHeader/AppHeaderContext';
import { DataGrid, DataGridColumn } from '@/core/components/DataGrid/DataGrid';
import EmptyListMessage from '@/core/components/EmptyListMessage';
import DelayedSpinner from '@/core/components/DelayedSpinner';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { useSearch } from '@/core/hooks/useSearch';
import { ThemeApiService } from '@/services/api/entities/ThemeApiService';
import { ThemeEditModal } from '../components/ThemeEditModal';
import { AIThemeCreationModal } from '../components/AIThemeCreationModal';
import { ThemeCard } from '../components/ThemeCard';
import ThemesToolbar from '../components/ThemesToolbar';
import ThemeMethodSelector, { type ThemeCreationMethod } from '../components/ThemeMethodSelector';
import ThemeDeleteConfirmDialog from '../components/ThemeDeleteConfirmDialog';
import { ThemeBackupModal } from '../components/ThemeBackupModal';
import { ThemeRestoreModal } from '../components/ThemeRestoreModal';
import { AILoadingModal } from '@/features/ai/transaction-analysis/components/AILoadingModal';
import type { LoadingStage } from '@/features/ai/transaction-analysis/components/AILoadingModal';
import type { ThemeListItem } from '@my-eb-app/shared/schemas/budget-tracker';
import './ThemesPage.scss';

type ThemeSegment = 'my' | 'templates' | 'community';

type SortOption = 'popular' | 'copies' | 'likes' | 'recent';

const ThemesPage: React.FC = () => {
  const { setConfig } = useAppHeaderConfig();
  const { budgets: appBudgets, budgetTrackerService } = useApp();
  const themeApi = ThemeApiService.getInstance();
  const [presentToast] = useIonToast();

  // State
  const [segment, setSegment] = useState<ThemeSegment>('my');
  const [themes, setThemes] = useState<ThemeListItem[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedTheme, setSelectedTheme] = useState<ThemeListItem | null>(null);
  const [editingThemeId, setEditingThemeId] = useState<string | null>(null);
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
  const [sortBy, setSortBy] = useState<SortOption>('popular');
  const [likedThemes, setLikedThemes] = useState<Set<string>>(new Set());

  // Method selector state
  const [showMethodSelector, setShowMethodSelector] = useState(false);

  // Backup/restore modal state
  const [showBackupModal, setShowBackupModal] = useState(false);
  const [showRestoreModal, setShowRestoreModal] = useState(false);

  // AI creation modal state
  const [isAIModalOpen, setIsAIModalOpen] = useState(false);
  const [initialUseIntegratedAI, setInitialUseIntegratedAI] = useState<boolean | undefined>(undefined);

  // Manual creation modal state
  const [isManualModalOpen, setIsManualModalOpen] = useState(false);

  // AI Loading modal state
  const [aiLoading, setAiLoading] = useState(false);
  const [aiLoadingStage, setAiLoadingStage] = useState<LoadingStage>('analyzing');
  const [aiLoadingMessage, setAiLoadingMessage] = useState('');

  // Success modal state
  const [successInfo, setSuccessInfo] = useState<{ themeId: string; themeName: string } | null>(null);
  const [selectedBudgetIds, setSelectedBudgetIds] = useState<Set<string>>(new Set());
  const [applyingTheme, setApplyingTheme] = useState(false);

  // Fetch themes based on segment
  const fetchThemes = useCallback(async () => {
    setLoading(true);
    setError(null);

    try {
      let result: ThemeListItem[];

      switch (segment) {
        case 'my': {
          const myResponse = await themeApi.list();
          result = myResponse.themes;
          break;
        }
        case 'templates': {
          const templateResponse = await themeApi.templates();
          result = templateResponse.templates;
          break;
        }
        case 'community': {
          const communityResponse = await themeApi.community({ sortBy });
          result = communityResponse.themes;
          break;
        }
        default:
          result = [];
      }

      setThemes(result);
    } catch (err) {
      console.error('Error fetching themes:', err);
      setError(err instanceof Error ? err.message : 'Failed to load themes');
      setThemes([]);
    } finally {
      setLoading(false);
    }
  }, [segment, sortBy, themeApi]);

  // Load themes on mount and segment change
  useEffect(() => {
    fetchThemes();
  }, [fetchThemes]);

  // Search functionality
  const { searchQuery, handleSearch, itemsToDisplay, filteredCount } = useSearch({
    items: themes || [],
    searchFields: [{ field: 'nm' }, { field: 'desc' }],
  });

  // Segment control for AppHeader
  const segmentControl = useMemo(
    () => (
      <IonToolbar>
        <IonSegment
          value={segment}
          onIonChange={(e) => setSegment(e.detail.value as ThemeSegment)}
        >
          <IonSegmentButton value="my">
            <IonLabel>My Themes</IonLabel>
          </IonSegmentButton>
          <IonSegmentButton value="templates">
            <IonLabel>Templates</IonLabel>
          </IonSegmentButton>
          <IonSegmentButton value="community">
            <IonLabel>Community</IonLabel>
          </IonSegmentButton>
        </IonSegment>
      </IonToolbar>
    ),
    [segment],
  );

  // Configure AppHeader with search and segment control
  useEffect(() => {
    setConfig({
      onSearch: handleSearch,
      searchQuery,
      filteredCount,
      additionalToolbar: segmentControl,
    });
  }, [handleSearch, searchQuery, filteredCount, segmentControl, setConfig]);

  // Clear config on unmount
  useEffect(() => {
    return () => {
      setConfig({});
    };
  }, [setConfig]);

  // Grid columns
  const columns: DataGridColumn[] = useMemo(
    () => [
      {
        key: 'nm',
        field: 'nm',
        headerName: 'Name',
        flex: 2,
      },
      {
        key: 'desc',
        field: 'desc',
        headerName: 'Description',
        flex: 2,
      },
      {
        key: 'ai',
        field: 'ai',
        headerName: 'AI',
        width: 60,
        cellRenderer: 'AICellRenderer',
      },
    ],
    [],
  );

  // Handlers
  const handleRowClick = useCallback((row: Record<string, unknown> | null) => {
    setSelectedTheme(row as ThemeListItem | null);
  }, []);

  const handleRowDoubleClick = useCallback((row: Record<string, unknown>) => {
    const theme = row as ThemeListItem;
    setEditingThemeId(theme.id);
  }, []);

  // Show method selector
  const handleShowMethodSelector = useCallback(() => {
    setShowMethodSelector(true);
  }, []);

  // Handle method selection
  const handleMethodSelected = useCallback((method: ThemeCreationMethod) => {
    setShowMethodSelector(false);

    switch (method) {
      case 'manual':
        setIsManualModalOpen(true);
        break;
      case 'byoai':
        setInitialUseIntegratedAI(false);
        setIsAIModalOpen(true);
        break;
      case 'integrated-ai':
        setInitialUseIntegratedAI(true);
        setIsAIModalOpen(true);
        break;
    }
  }, []);

  const handleEdit = useCallback(() => {
    if (selectedTheme) {
      setEditingThemeId(selectedTheme.id);
    }
  }, [selectedTheme]);

  const handleEditModalClose = useCallback(() => {
    setEditingThemeId(null);
    fetchThemes();
  }, [fetchThemes]);

  const handleManualModalClose = useCallback(() => {
    setIsManualModalOpen(false);
    fetchThemes();
  }, [fetchThemes]);

  const handleAIModalClose = useCallback(() => {
    setIsAIModalOpen(false);
    setInitialUseIntegratedAI(undefined);
  }, []);

  // AI loading state handler
  const handleAILoadingChange = useCallback((isLoading: boolean, stage?: string, message?: string) => {
    setAiLoading(isLoading);
    if (stage) setAiLoadingStage(stage as LoadingStage);
    if (message) setAiLoadingMessage(message);
  }, []);

  // AI success handler
  const handleAISuccess = useCallback((themeId: string, themeName: string) => {
    setSuccessInfo({ themeId, themeName });
    fetchThemes();
  }, [fetchThemes]);

  // Copy a community theme
  const handleCopyTheme = useCallback(
    async (themeId: string) => {
      try {
        await themeApi.copy(themeId);
        presentToast({
          message: 'Theme copied to your collection',
          duration: 2000,
          color: 'success',
        });
        // Refresh if on my themes tab
        if (segment === 'my') {
          fetchThemes();
        }
      } catch (err) {
        console.error('Error copying theme:', err);
        presentToast({
          message: 'Failed to copy theme',
          duration: 2000,
          color: 'danger',
        });
      }
    },
    [themeApi, presentToast, segment, fetchThemes],
  );

  // Like/unlike a theme
  const handleLikeTheme = useCallback(
    async (themeId: string, shouldLike: boolean) => {
      try {
        if (shouldLike) {
          await themeApi.toggleLike(themeId);
          setLikedThemes((prev) => new Set([...prev, themeId]));
        } else {
          await themeApi.toggleLike(themeId);
          setLikedThemes((prev) => {
            const next = new Set(prev);
            next.delete(themeId);
            return next;
          });
        }
      } catch (err) {
        console.error('Error toggling like:', err);
        presentToast({
          message: 'Failed to update like',
          duration: 2000,
          color: 'danger',
        });
      }
    },
    [themeApi, presentToast],
  );

  // Handle card click - open for editing/viewing
  const handleCardClick = useCallback((theme: ThemeListItem) => {
    setEditingThemeId(theme.id);
  }, []);

  // Backup/restore handlers
  const handleBackup = useCallback(() => {
    if (selectedTheme) {
      setShowBackupModal(true);
    }
  }, [selectedTheme]);

  const handleRestore = useCallback(() => {
    setShowRestoreModal(true);
  }, []);

  const handleThemeRestored = useCallback(() => {
    fetchThemes();
  }, [fetchThemes]);

  // Delete handlers
  const handleDelete = useCallback(() => {
    if (selectedTheme) {
      setIsDeleteDialogOpen(true);
    }
  }, [selectedTheme]);

  const handleDeleteConfirm = useCallback(async () => {
    if (!selectedTheme) return;

    try {
      await themeApi.delete(selectedTheme.id);
      setIsDeleteDialogOpen(false);
      setSelectedTheme(null);
      presentToast({
        message: 'Theme deleted successfully',
        duration: 2000,
        color: 'success',
      });
      // Refresh themes list
      fetchThemes();
      // Refresh budgets to clear theme_id (backend nulls it on delete)
      // This triggers useBudgetTheme to clear the custom theme
      await budgetTrackerService.loadBudgets();
    } catch (err) {
      console.error('Error deleting theme:', err);
      presentToast({
        message: 'Failed to delete theme',
        duration: 2000,
        color: 'danger',
      });
    }
  }, [selectedTheme, themeApi, presentToast, fetchThemes, budgetTrackerService]);

  const handleDeleteCancel = useCallback(() => {
    setIsDeleteDialogOpen(false);
  }, []);

  // Success modal handlers
  const handleToggleBudget = useCallback((budgetId: string, checked: boolean) => {
    setSelectedBudgetIds((prev) => {
      const next = new Set(prev);
      if (checked) {
        next.add(budgetId);
      } else {
        next.delete(budgetId);
      }
      return next;
    });
  }, []);

  const handleApplyTheme = useCallback(async () => {
    if (!successInfo || selectedBudgetIds.size === 0) return;

    setApplyingTheme(true);
    try {
      // Get the budgets that need to be updated
      const budgetsToUpdate = appBudgets?.filter((b) => selectedBudgetIds.has(b.id)) ?? [];

      // Update each selected budget with the new theme
      for (const budget of budgetsToUpdate) {
        await budgetTrackerService.saveBudget({
          ...budget,
          thmId: successInfo.themeId,
        });
      }

      presentToast({
        message: `Theme applied to ${budgetsToUpdate.length} budget${budgetsToUpdate.length === 1 ? '' : 's'}`,
        duration: 2000,
        color: 'success',
      });

      // Close modal and reset state
      setSuccessInfo(null);
      setSelectedBudgetIds(new Set());
    } catch (err) {
      console.error('Error applying theme to budgets:', err);
      presentToast({
        message: 'Failed to apply theme to some budgets',
        duration: 2000,
        color: 'danger',
      });
    } finally {
      setApplyingTheme(false);
    }
  }, [successInfo, selectedBudgetIds, appBudgets, budgetTrackerService, presentToast]);

  const handleCloseSuccessModal = useCallback(() => {
    setSuccessInfo(null);
    setSelectedBudgetIds(new Set());
  }, []);

  // Loading state
  if (loading && !themes) {
    return <DelayedSpinner delay={500} />;
  }

  // Error state
  if (error) {
    return (
      <IonContent>
        <EmptyListMessage
          listName="Themes"
          description={error}
        />
        <div className="ion-padding ion-text-center">
          <IonButton onClick={fetchThemes}>
            <IonIcon slot="start" icon={refreshOutline} />
            Retry
          </IonButton>
        </div>
      </IonContent>
    );
  }

  const isOwner = segment === 'my';

  return (
    <>
      <IonContent className="themes-page-content">
        <ThemesToolbar
          segment={segment}
          sortBy={sortBy}
          loading={loading}
          selectedTheme={selectedTheme}
          onSortChange={setSortBy}
          onShowMethodSelector={handleShowMethodSelector}
          onEdit={handleEdit}
          onDelete={handleDelete}
          onBackup={handleBackup}
          onRestore={handleRestore}
        />

        {/* Method Selector (shown when + is clicked) */}
        {showMethodSelector ? (
          <div className="theme-creation-options" style={{ position: 'relative' }}>
            <IonButton
              fill="clear"
              onClick={() => setShowMethodSelector(false)}
              style={{
                position: 'absolute',
                top: '8px',
                right: '8px',
                zIndex: 10,
                '--color': 'var(--ion-color-medium)',
              }}
              title="Cancel"
              aria-label="Cancel and return to themes"
            >
              <IonIcon
                slot="icon-only"
                icon={close}
                style={{ fontSize: '24px' }}
              />
            </IonButton>
            <div className="page-header ion-padding">
              <h1>Create a New Theme</h1>
              <p>Choose how you'd like to get started:</p>
            </div>
            <ThemeMethodSelector
              onMethodSelected={handleMethodSelected}
              showTimeEstimates={true}
            />
          </div>
        ) : itemsToDisplay.length === 0 ? (
          /* Empty state */
          searchQuery.trim() ? (
            <EmptyListMessage
              listName="Results"
              description="No themes match your search query."
            />
          ) : segment === 'my' ? (
            /* Show method selector when no themes exist */
            <div className="theme-creation-options">
              <div className="page-header ion-padding">
                <h1>Create Your First Theme</h1>
                <p>Choose how you'd like to get started:</p>
              </div>
              <ThemeMethodSelector
                onMethodSelected={handleMethodSelected}
                showTimeEstimates={true}
              />
            </div>
          ) : (
            <EmptyListMessage
              listName="Themes"
              description={
                segment === 'templates'
                  ? 'No templates available yet.'
                  : 'No community themes found. Be the first to publish a theme!'
              }
            />
          )
        ) : segment === 'community' || segment === 'templates' ? (
          // Use visual cards for community and templates
          <div className="theme-cards-grid" style={{ flex: 1, overflow: 'auto' }}>
            {itemsToDisplay.map((theme) => (
              <ThemeCard
                key={theme.id}
                theme={theme}
                isOwner={false}
                isLiked={likedThemes.has(theme.id)}
                onCopy={handleCopyTheme}
                onLike={handleLikeTheme}
                onClick={handleCardClick}
              />
            ))}
          </div>
        ) : (
          // Use data grid for user's own themes
          <div className="grid-container" style={{ flex: 1, overflow: 'hidden' }}>
            <DataGrid
              columns={columns}
              rows={itemsToDisplay}
              selectedRow={selectedTheme}
              onRowClick={handleRowClick}
              onRowDoubleClick={handleRowDoubleClick}
              disableDragging
              gridId="themes-grid"
            />
          </div>
        )}
      </IonContent>

      {/* Manual Edit Modal (for editing existing themes or manual creation) */}
      {editingThemeId && (
        <ThemeEditModal
          isOpen={!!editingThemeId}
          themeId={editingThemeId}
          isOwner={isOwner}
          onClose={handleEditModalClose}
        />
      )}

      {/* Manual Creation Modal */}
      {isManualModalOpen && (
        <ThemeEditModal
          isOpen={isManualModalOpen}
          themeId={null}
          isOwner={true}
          onClose={handleManualModalClose}
        />
      )}

      {/* AI Theme Creation Modal */}
      <AIThemeCreationModal
        isOpen={isAIModalOpen}
        onClose={handleAIModalClose}
        initialUseIntegratedAI={initialUseIntegratedAI}
        onLoadingChange={handleAILoadingChange}
        onSuccess={handleAISuccess}
      />

      {/* AI Loading Modal */}
      <AILoadingModal
        isOpen={aiLoading}
        isProcessingAI={aiLoading}
        loadingStage={aiLoadingStage}
        loadingMessage={aiLoadingMessage}
      />

      {/* Theme Creation Success Modal */}
      <StandardModalLayout
        isOpen={!!successInfo}
        onClose={handleCloseSuccessModal}
        title="Theme Created Successfully!"
      >
        <IonContent>
          <div className="ion-padding">
            <p style={{ fontSize: '16px', lineHeight: '1.5', marginTop: 0 }}>
              <strong>{successInfo?.themeName}</strong> has been created and is ready to use!
            </p>

            {appBudgets && appBudgets.length > 0 && (
              <>
                <p style={{ fontSize: '14px', lineHeight: '1.5', color: 'var(--ion-color-medium)', marginBottom: '8px' }}>
                  Which budgets would you like to apply this theme to?
                </p>
                <IonList style={{ marginBottom: '16px' }}>
                  {appBudgets.map((budget) => (
                    <IonItem key={budget.id} lines="none">
                      <IonCheckbox
                        slot="start"
                        checked={selectedBudgetIds.has(budget.id)}
                        onIonChange={(e) => handleToggleBudget(budget.id, e.detail.checked)}
                      />
                      <IonLabel>{budget.nm}</IonLabel>
                    </IonItem>
                  ))}
                </IonList>
              </>
            )}
          </div>

          <div className="action-buttons">
            {selectedBudgetIds.size > 0 ? (
              <IonButton
                expand="block"
                className="responsive-button"
                onClick={handleApplyTheme}
                disabled={applyingTheme}
              >
                {applyingTheme ? 'Applying...' : `Apply to ${selectedBudgetIds.size} Budget${selectedBudgetIds.size === 1 ? '' : 's'}`}
              </IonButton>
            ) : (
              <IonButton
                expand="block"
                className="responsive-button"
                fill="outline"
                onClick={handleCloseSuccessModal}
              >
                Close
              </IonButton>
            )}
          </div>
        </IonContent>
      </StandardModalLayout>

      {/* Delete Confirm Dialog */}
      {selectedTheme && (
        <ThemeDeleteConfirmDialog
          isOpen={isDeleteDialogOpen}
          onClose={handleDeleteCancel}
          onConfirm={handleDeleteConfirm}
          theme={selectedTheme}
        />
      )}

      {/* Backup Modal */}
      <ThemeBackupModal
        isOpen={showBackupModal}
        onDismiss={() => setShowBackupModal(false)}
        theme={selectedTheme}
      />

      {/* Restore Modal */}
      <ThemeRestoreModal
        isOpen={showRestoreModal}
        onDismiss={() => setShowRestoreModal(false)}
        existingThemes={themes || []}
        onThemeRestored={handleThemeRestored}
      />
    </>
  );
};

export default ThemesPage;

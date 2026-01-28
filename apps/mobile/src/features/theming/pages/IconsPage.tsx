/**
 * IconsPage - Manage icons within an icon set
 *
 * Features:
 * - View all icons in the set
 * - Checkbox selection for batch generation
 * - Default Lucide icon and custom AI-generated icon columns
 * - Row selection for edit/delete operations
 * - Generate Selected (N) and single regenerate buttons
 * - Add/edit icons via dialog
 */

import React, {
  useState,
  useEffect,
  useCallback,
  useMemo,
  useRef,
} from 'react';
import { useParams, useLocation } from 'react-router';
import {
  IonContent,
  IonButton,
  IonSpinner,
  IonList,
  IonItem,
  IonLabel,
  IonText,
  useIonAlert,
} from '@ionic/react';
import { useAppToast } from '@/core/hooks/useAppToast';
import { refreshOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import { useAppHeaderConfig } from '@/core/components/AppHeader/AppHeaderContext';
import EmptyListMessage from '@/core/components/EmptyListMessage';
import DelayedSpinner from '@/core/components/DelayedSpinner';
import { useSearch } from '@/core/hooks/useSearch';
import { useAIQuota } from '@/core/hooks/useAIQuota';
import { IconSetApiService } from '@/services/api/entities/IconSetApiService';
import { IconSetDownloadService } from '@/services/IconSetDownloadService';
import { StorageUtils } from '@/core/utils/StorageUtils';
import { UGCConsentInline } from '@/core/components/UGCConsentInline';
import { ugcConsentApi } from '@/services/api/entities/UGCConsentApiService';
import { useAuth } from '@/core/features/user-account/contexts/AuthContext';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import IconsToolbar from '../components/IconsToolbar';
import IconsGrid from '../components/IconsGrid';
import { IconEditDialog } from '../components/AddIconDialog';
import { BatchGenerateDialog } from '../components/BatchGenerateDialog';
import {
  IconRowData,
  effectiveIconsToRows,
  generateDefaultIconRows,
} from '../utils/icon-row-utils';
import type {
  IconSetWithIcons,
  ImagenQuality,
} from '@my-eb-app/shared/schemas/budget-tracker';
import './IconsPage.scss';

/** Failed icon info for display in modal */
interface FailedIcon {
  name: string;
  reason: string;
}

const IconsPage: React.FC = () => {
  const { iconSetId } = useParams<{ iconSetId: string }>();
  const location = useLocation();
  const { setConfig } = useAppHeaderConfig();
  const iconSetApi = IconSetApiService.getInstance();
  const { present: presentToast } = useAppToast();
  const [presentAlert] = useIonAlert();

  // State
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [iconSet, setIconSet] = useState<IconSetWithIcons | null>(null);
  const [isMine, setIsMine] = useState(true);
  const [iconRows, setIconRows] = useState<IconRowData[]>([]);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [selectedIcon, setSelectedIcon] = useState<IconRowData | null>(null);
  const [showEditDialog, setShowEditDialog] = useState(false);
  const [editingIcon, setEditingIcon] = useState<IconRowData | null>(null);
  const [showBatchGenerateDialog, setShowBatchGenerateDialog] = useState(false);
  const [showFailuresModal, setShowFailuresModal] = useState(false);
  const [generationFailures, setGenerationFailures] = useState<{
    completed: number;
    failed: FailedIcon[];
  } | null>(null);

  // Generation state - use Set to allow parallel generation
  const [generatingKeys, setGeneratingKeys] = useState<Set<string>>(new Set());
  const [generatingBatch, setGeneratingBatch] = useState(false);
  const [batchProgress, setBatchProgress] = useState({ current: 0, total: 0 });
  const [imagenQuality, setImagenQuality] = useState<ImagenQuality>('standard');

  // Cancellation ref for batch generation
  const cancelBatchRef = useRef(false);

  // AI quota tracking
  const { hasCredits } = useAIQuota();

  // UGC consent state (for viewing community icon sets)
  // null = not checked yet, true = has consent, false = needs consent
  const [hasUGCConsent, setHasUGCConsent] = useState<boolean | null>(null);
  const { user } = useAuth();

  // Grid settings state
  const [openGridSettings, setOpenGridSettings] = useState<(() => void) | null>(
    null,
  );

  // Onboarding modal state (shown on first visit to a new icon set)
  const [showOnboarding, setShowOnboarding] = useState(false);

  // Load saved quality preference on mount
  useEffect(() => {
    StorageUtils.getImagenQuality().then(setImagenQuality);
  }, []);

  // Handle quality change - save to storage
  const handleQualityChange = useCallback((newQuality: ImagenQuality) => {
    setImagenQuality(newQuality);
    StorageUtils.saveImagenQuality(newQuality);
  }, []);

  // Fetch icon set and icons (preserves checkbox selections)
  const fetchIconSet = useCallback(async () => {
    if (!iconSetId) return;

    setLoading(true);
    setError(null);
    setSelectedIcon(null);

    try {
      const response = await iconSetApi.get(iconSetId);
      setIconSet(response.iconSet);
      setIsMine(response.isMine);

      const savedIcons = response.icons || [];
      const savedIconRows = effectiveIconsToRows(savedIcons);

      // Check if icon set uses default icons
      if (response.iconSet.useDef) {
        // Start with all default icons
        const defaultRows = generateDefaultIconRows();

        // Create a map of saved icons by key for quick lookup
        const savedByKey = new Map(savedIconRows.map((icon) => [icon.key, icon]));

        // Get set of default keys
        const defaultKeys = new Set(defaultRows.map((row) => row.key));

        // Merge: use saved icon if exists, otherwise use default
        const mergedRows = defaultRows.map((defaultIcon) => {
          const saved = savedByKey.get(defaultIcon.key);
          if (saved) {
            // Use saved icon (has custom SVG or description)
            return saved;
          }
          return defaultIcon;
        });

        // Add custom icons that aren't in the default set
        const customIcons = savedIconRows.filter(
          (icon) => !defaultKeys.has(icon.key),
        );

        setIconRows([...mergedRows, ...customIcons]);
      } else {
        // No defaults - only show saved/custom icons
        setIconRows(savedIconRows);
      }
    } catch (err) {
      console.error('Error fetching icon set:', err);
      setError(err instanceof Error ? err.message : 'Failed to load icon set');
    } finally {
      setLoading(false);
    }
  }, [iconSetId, iconSetApi]);

  // Load on mount
  useEffect(() => {
    fetchIconSet();
  }, [fetchIconSet]);

  // Check UGC consent when viewing a community icon set (not own)
  useEffect(() => {
    if (!isMine && iconSet && hasUGCConsent === null && user) {
      const checkConsent = async () => {
        try {
          const hasConsent = await ugcConsentApi.checkConsent();
          setHasUGCConsent(hasConsent);
        } catch (err) {
          console.error('Error checking UGC consent:', err);
          // Default to showing consent on error
          setHasUGCConsent(false);
        }
      };
      checkConsent();
    }
  }, [isMine, iconSet, hasUGCConsent, user]);

  // UGC consent handler
  const handleUGCConsentAccepted = useCallback(() => {
    setHasUGCConsent(true);
  }, []);

  // Show onboarding for first-time visits to user's own icon sets
  useEffect(() => {
    if (!iconSetId || !iconSet || !isMine || loading) return;

    const storageKey = `iconset-onboarding-${iconSetId}`;
    const hasSeenOnboarding = localStorage.getItem(storageKey);

    if (!hasSeenOnboarding) {
      // Check if all icons are defaults (no custom icons generated yet)
      const hasCustomIcons = iconRows.some(
        (row) => row.sts === 'generated' || row.svg !== null,
      );

      if (!hasCustomIcons) {
        setShowOnboarding(true);
        localStorage.setItem(storageKey, 'true');
      }
    }
  }, [iconSetId, iconSet, isMine, loading, iconRows]);

  // Auto-open add icon dialog when navigated from icon set creation
  const openAddCheckedRef = useRef(false);
  useEffect(() => {
    if (openAddCheckedRef.current || loading || !iconSet || !isMine) return;
    const params = new URLSearchParams(location.search);
    if (params.get('openAdd') === '1') {
      openAddCheckedRef.current = true;
      setEditingIcon(null);
      setShowEditDialog(true);
    }
  }, [loading, iconSet, isMine, location.search]);

  // Search functionality
  const { searchQuery, handleSearch, itemsToDisplay, filteredCount } =
    useSearch({
      items: iconRows,
      searchFields: [{ field: 'nm' }, { field: 'desc' }],
    });

  // Configure AppHeader with featureName and contextName (icon set name)
  useEffect(() => {
    setConfig({
      featureName: 'Icons',
      onSearch: handleSearch,
      searchQuery,
      filteredCount,
      contextName: iconSet?.nm,
    });
  }, [handleSearch, searchQuery, filteredCount, setConfig, iconSet?.nm]);

  // Clear config on unmount
  useEffect(() => {
    return () => {
      setConfig({});
    };
  }, [setConfig]);

  // Toggle selection
  const handleToggleSelect = useCallback((key: string, checked: boolean) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (checked) {
        next.add(key);
      } else {
        next.delete(key);
      }
      return next;
    });
  }, []);

  // Select all
  const handleSelectAll = useCallback(() => {
    const allKeys = new Set(iconRows.map((row) => row.key));
    setSelectedKeys(allKeys);
  }, [iconRows]);

  // Deselect all
  const handleDeselectAll = useCallback(() => {
    setSelectedKeys(new Set());
  }, []);

  // Check if icon is a default (not yet saved to database)
  const isDefaultIcon = useCallback((row: IconRowData): boolean => {
    return row.sts === 'pending' && row.svg === null;
  }, []);

  // Open batch generate dialog when wand is clicked
  const handleOpenBatchDialog = useCallback(() => {
    if (selectedKeys.size === 0 || generatingBatch) return;
    setShowBatchGenerateDialog(true);
  }, [selectedKeys.size, generatingBatch]);

  // Get selected icons for the dialog
  const selectedIconsForDialog = useMemo(() => {
    return iconRows.filter((row) => selectedKeys.has(row.key));
  }, [iconRows, selectedKeys]);

  // Generate selected icons after dialog confirmation (sequential to avoid overwhelming API)
  const handleBatchGenerate = useCallback(
    async (quality: ImagenQuality) => {
      if (!iconSetId || generatingBatch || selectedKeys.size === 0) return;

      // Close the dialog
      setShowBatchGenerateDialog(false);

      // Check if user has enough credits
      if (!hasCredits) {
        await presentToast({
          message: "You've used all your AI credits.",
          color: 'warning',
          duration: 3000,
        });
        return;
      }

      // Reset cancellation flag
      cancelBatchRef.current = false;

      setGeneratingBatch(true);
      const keysToGenerate = Array.from(selectedKeys);
      setBatchProgress({ current: 0, total: keysToGenerate.length });

      let completedCount = 0;
      const failedIcons: Array<{ name: string; reason: string }> = [];

      try {
        for (let i = 0; i < keysToGenerate.length; i++) {
          // Check for cancellation before starting next icon
          if (cancelBatchRef.current) {
            break;
          }

          const key = keysToGenerate[i];
          setBatchProgress({ current: i + 1, total: keysToGenerate.length });
          const row = iconRows.find((r) => r.key === key);
          if (!row) {
            failedIcons.push({ name: key, reason: 'Icon not found' });
            continue;
          }

          // Add to generating set
          setGeneratingKeys((prev) => new Set(prev).add(key));

          try {
            // If this is a default icon (not saved), add it to database first
            if (isDefaultIcon(row)) {
              await iconSetApi.addIcon(iconSetId, {
                key: row.key,
                nm: row.nm,
                desc: row.desc,
              });
            }

            const result = await iconSetApi.generateIcon(
              iconSetId,
              key,
              row.desc,
              {
                style: iconSet?.icnStyle || '',
                quality,
                noPadding: true,
              },
            );

            if (result.success && result.svg) {
              completedCount++;
              setIconRows((prev) =>
                prev.map((r) =>
                  r.key === key
                    ? {
                        ...r,
                        id: key,
                        svg: result.svg ?? null,
                        sts: 'generated',
                      }
                    : r,
                ),
              );
              // Remove from selection after successful generation
              setSelectedKeys((prev) => {
                const next = new Set(prev);
                next.delete(key);
                return next;
              });
            } else {
              // Generation failed - track the failure
              failedIcons.push({
                name: row.nm,
                reason: result.error || 'Generation failed',
              });
            }
          } catch (error) {
            console.error(`Error generating icon ${key}:`, error);
            failedIcons.push({
              name: row.nm,
              reason: error instanceof Error ? error.message : 'Unknown error',
            });
          } finally {
            // Remove from generating set
            setGeneratingKeys((prev) => {
              const next = new Set(prev);
              next.delete(key);
              return next;
            });
          }
        }
      } finally {
        const wasCancelled = cancelBatchRef.current;
        setGeneratingBatch(false);
        setBatchProgress({ current: 0, total: 0 });
        cancelBatchRef.current = false;

        // Show appropriate toast
        if (wasCancelled) {
          await presentToast({
            message:
              completedCount > 0
                ? `Generation cancelled. ${completedCount} icon${completedCount !== 1 ? 's' : ''} completed.`
                : 'Generation cancelled.',
            color: 'warning',
            duration: 3000,
          });
        } else if (failedIcons.length > 0) {
          // Show failure details in modal
          setGenerationFailures({
            completed: completedCount,
            failed: failedIcons,
          });
          setShowFailuresModal(true);
        }
        // AI quota update is now handled via SSE events for cross-browser sync
      }
    },
    [
      iconSetId,
      iconSet?.icnStyle,
      selectedKeys,
      iconRows,
      generatingBatch,
      iconSetApi,
      isDefaultIcon,
      hasCredits,
      presentToast,
    ],
  );

  // Cancel batch generation
  const handleCancelBatchGenerate = useCallback(() => {
    if (generatingBatch) {
      cancelBatchRef.current = true;
    }
  }, [generatingBatch]);

  // Row selection handler
  const handleRowClick = useCallback((icon: IconRowData) => {
    setSelectedIcon(icon);
  }, []);

  // Row double-click to edit
  const handleRowDoubleClick = useCallback((icon: IconRowData) => {
    setEditingIcon(icon);
    setShowEditDialog(true);
  }, []);

  // Edit handler (from toolbar)
  const handleEdit = useCallback(() => {
    if (selectedIcon) {
      setEditingIcon(selectedIcon);
      setShowEditDialog(true);
    }
  }, [selectedIcon]);

  // Like/unlike handler for community icons
  const handleToggleLike = useCallback(
    async (icon: IconRowData) => {
      if (!iconSetId || !icon.id) return;

      const newIsLiked = !icon.isLiked;
      const newLikeCnt = icon.isLiked
        ? (icon.likeCnt ?? 1) - 1
        : (icon.likeCnt ?? 0) + 1;

      // Optimistic update
      setIconRows((prev) =>
        prev.map((row) =>
          row.key === icon.key
            ? { ...row, isLiked: newIsLiked, likeCnt: newLikeCnt }
            : row,
        ),
      );
      // Also update selectedIcon if it's the same
      if (selectedIcon?.key === icon.key) {
        setSelectedIcon({
          ...selectedIcon,
          isLiked: newIsLiked,
          likeCnt: newLikeCnt,
        });
      }

      try {
        if (newIsLiked) {
          await iconSetApi.likeIcon(iconSetId, icon.id);
        } else {
          await iconSetApi.unlikeIcon(iconSetId, icon.id);
        }
      } catch (error) {
        console.error('Error toggling like:', error);
        // Rollback on error
        setIconRows((prev) =>
          prev.map((row) =>
            row.key === icon.key
              ? { ...row, isLiked: icon.isLiked, likeCnt: icon.likeCnt }
              : row,
          ),
        );
        if (selectedIcon?.key === icon.key) {
          setSelectedIcon({
            ...selectedIcon,
            isLiked: icon.isLiked,
            likeCnt: icon.likeCnt,
          });
        }
        await presentToast({
          message: 'Failed to update like',
          color: 'danger',
          duration: 3000,
        });
      }
    },
    [iconSetId, iconSetApi, selectedIcon, presentToast],
  );

  // Delete handler
  const handleDelete = useCallback(async () => {
    if (!selectedIcon || !iconSetId) return;

    // Check if it's a default icon (not saved to database)
    if (isDefaultIcon(selectedIcon)) {
      await presentToast({
        message:
          'Default icons cannot be deleted. Generate a custom icon first.',
        color: 'warning',
        duration: 3000,
      });
      return;
    }

    await presentAlert({
      header: 'Delete Icon',
      message: `Are you sure you want to delete "${selectedIcon.nm}"? This action cannot be undone.`,
      buttons: [
        { text: 'Cancel', role: 'cancel' },
        {
          text: 'Delete',
          role: 'destructive',
          handler: async () => {
            try {
              await iconSetApi.deleteIcon(iconSetId, selectedIcon.key);
              setSelectedIcon(null);
              await fetchIconSet();
              await presentToast({
                message: 'Icon deleted successfully',
                color: 'success',
                duration: 2000,
              });
            } catch (error) {
              console.error('Error deleting icon:', error);
              await presentToast({
                message: `Failed to delete icon: ${error instanceof Error ? error.message : 'Unknown error'}`,
                color: 'danger',
                duration: 3000,
              });
            }
          },
        },
      ],
    });
  }, [
    selectedIcon,
    iconSetId,
    iconSetApi,
    isDefaultIcon,
    fetchIconSet,
    presentAlert,
    presentToast,
  ]);

  // Handle save icon (add or edit)
  const handleSaveIcon = useCallback(
    async (icon: {
      key: string;
      nm: string;
      desc: string;
      svg?: string;
      moderation?: {
        textModeratedAt?: string;
        moderatedAt?: string;
        moderatedAiPrompt?: string;
      };
      category?: string;
      tags?: string[];
      expandedDescription?: string;
    }) => {
      if (!iconSetId) return;

      try {
        // Determine if this icon exists in the database
        const iconExistsInDb = editingIcon && !isDefaultIcon(editingIcon);

        if (iconExistsInDb) {
          // Editing existing icon - update description and SVG if provided
          if (icon.svg && icon.moderation) {
            // AI-generated icon with moderation data - use the specialized endpoint
            await iconSetApi.saveAIGeneratedIcon(iconSetId, icon.key, {
              svg: icon.svg,
              nm: icon.nm,
              desc: icon.desc,
              moderation: icon.moderation,
              category: icon.category,
              tags: icon.tags,
              expandedDescription: icon.expandedDescription,
            });
          } else {
            await iconSetApi.updateIcon(iconSetId, icon.key, {
              desc: icon.desc,
              ...(icon.svg && { svg: icon.svg }),
              ...(icon.category && { cat: icon.category }),
              ...(icon.tags && { tags: icon.tags }),
            });
          }
          await presentToast({
            message: 'Icon updated successfully',
            color: 'success',
            duration: 2000,
          });
        } else {
          // Adding new icon or editing a default icon (not yet in DB)
          if (icon.svg && icon.moderation) {
            // AI-generated icon with moderation data - save directly with all data
            await iconSetApi.saveAIGeneratedIcon(iconSetId, icon.key, {
              svg: icon.svg,
              nm: icon.nm,
              desc: icon.desc,
              moderation: icon.moderation,
              category: icon.category,
              tags: icon.tags,
              expandedDescription: icon.expandedDescription,
            });
          } else {
            // No moderation data - use the two-step process
            // Step 1: Create the icon first
            await iconSetApi.addIcon(iconSetId, {
              key: icon.key,
              nm: icon.nm,
              desc: icon.desc,
            });

            // Step 2: If there's an SVG, update the icon with it
            if (icon.svg) {
              await iconSetApi.updateIcon(iconSetId, icon.key, {
                svg: icon.svg,
              });
            }
          }

          await presentToast({
            message: 'Icon added successfully',
            color: 'success',
            duration: 2000,
          });
        }

        // Reload icons
        await fetchIconSet();
      } catch (error) {
        console.error('Error saving icon:', error);
        await presentToast({
          message: `Failed to save icon: ${error instanceof Error ? error.message : 'Unknown error'}`,
          color: 'danger',
          duration: 3000,
        });
        throw error;
      }
    },
    [
      iconSetId,
      iconSetApi,
      iconRows.length,
      editingIcon,
      isDefaultIcon,
      fetchIconSet,
      presentToast,
    ],
  );

  // Handle dialog close
  const handleDialogClose = useCallback(() => {
    setShowEditDialog(false);
    setEditingIcon(null);
  }, []);

  // Handle add button click
  const handleAdd = useCallback(() => {
    setEditingIcon(null);
    setShowEditDialog(true);
  }, []);

  // Download icon set handler
  const handleDownload = useCallback(async () => {
    if (!iconSetId || !iconSet) return;
    try {
      const downloadService = new IconSetDownloadService();
      // Include CC license for community icon sets (not user's own)
      await downloadService.download(
        iconSetId,
        !isMine ? { source: 'community' } : undefined,
      );
      presentToast({
        message: `Icon set "${iconSet.nm}" downloaded`,
        duration: 2000,
        color: 'success',
      });
    } catch (err) {
      console.error('Error downloading icon set:', err);
      presentToast({
        message: 'Failed to download icon set',
        duration: 3000,
        color: 'danger',
      });
    }
  }, [iconSetId, iconSet, isMine, presentToast]);

  // Loading state
  if (loading && !iconSet) {
    return <DelayedSpinner delay={500} />;
  }

  // Error state
  if (error) {
    return (
      <IonContent>
        <EmptyListMessage listName="Icon Set" description={error} />
        <div className="ion-padding ion-text-center">
          <IonButton onClick={fetchIconSet}>
            <Icon slot="start" ionIcon={refreshOutline} />
            Retry
          </IonButton>
        </div>
      </IonContent>
    );
  }

  // For community icon sets (not own), check UGC consent
  if (!isMine && iconSet) {
    // Still checking consent - show spinner
    if (hasUGCConsent === null) {
      return <DelayedSpinner delay={200} />;
    }
    // Needs consent - show inline consent in place of content
    if (hasUGCConsent === false) {
      return (
        <IonContent>
          <UGCConsentInline onAccept={handleUGCConsentAccepted} />
        </IonContent>
      );
    }
  }

  return (
    <>
      <IonContent>
        <div className="page-layout">
          <IconsToolbar
            loading={loading}
            selectedIcon={selectedIcon}
            selectedCount={selectedKeys.size}
            generatingBatch={generatingBatch}
            readOnly={!!iconSet?.pub || !!iconSet?.revoked || !isMine}
            onAdd={handleAdd}
            onEdit={handleEdit}
            onDelete={handleDelete}
            onGenerateSelected={handleOpenBatchDialog}
            onDownload={handleDownload}
            onOpenGridSettings={openGridSettings ?? undefined}
            rowCount={itemsToDisplay.length}
            onToggleLike={handleToggleLike}
          />

          {/* Grid or Empty State */}
          {itemsToDisplay.length === 0 ? (
            searchQuery.trim() ? (
              <EmptyListMessage
                listName="Results"
                description="No icons match your search query."
              />
            ) : (
              <EmptyListMessage
                listName="Icons"
                description="No icons in this set yet. Add icons to get started."
              />
            )
          ) : (
            <div className="grid-container">
              <IconsGrid
                icons={itemsToDisplay}
                selectedIcon={selectedIcon}
                selectedKeys={selectedKeys}
                readOnly={!!iconSet?.pub || !!iconSet?.revoked || !isMine}
                showDefaultColumn={iconSet?.useDef}
                onRowClick={handleRowClick}
                onRowDoubleClick={handleRowDoubleClick}
                onToggleSelect={handleToggleSelect}
                onSelectAll={handleSelectAll}
                onDeselectAll={handleDeselectAll}
                onSettingsReady={(openFn) => setOpenGridSettings(() => openFn)}
              />
            </div>
          )}

          {/* Generating indicator with cancel button */}
          {generatingKeys.size > 0 && (
            <div className="generating-indicator">
              <IonSpinner name="crescent" />
              <span>
                {batchProgress.total > 0
                  ? `Generating ${batchProgress.current} of ${batchProgress.total} icons...`
                  : `Generating ${generatingKeys.size} icon${generatingKeys.size > 1 ? 's' : ''}...`}
              </span>
              {batchProgress.total > 1 && (
                <IonButton
                  fill="clear"
                  size="small"
                  color="medium"
                  onClick={handleCancelBatchGenerate}
                >
                  Cancel
                </IonButton>
              )}
            </div>
          )}
        </div>
      </IonContent>

      {/* Add/Edit Icon Dialog */}
      <IconEditDialog
        isOpen={showEditDialog}
        iconSetId={iconSetId}
        iconStyle={iconSet?.icnStyle || ''}
        iconSetCornerSmoothing={iconSet?.cornerSmoothing}
        icon={editingIcon}
        readOnly={!!iconSet?.pub || !!iconSet?.revoked || !isMine}
        showDefaultPreview={iconSet?.useDef}
        onClose={handleDialogClose}
        onSave={handleSaveIcon}
        onQualityChange={handleQualityChange}
      />

      {/* Batch Generate Dialog */}
      <BatchGenerateDialog
        isOpen={showBatchGenerateDialog}
        selectedIcons={selectedIconsForDialog}
        initialQuality={imagenQuality}
        onClose={() => setShowBatchGenerateDialog(false)}
        onConfirm={handleBatchGenerate}
        onQualityChange={handleQualityChange}
      />

      {/* Generation Failures Modal */}
      <StandardModalLayout
        isOpen={showFailuresModal}
        onClose={() => setShowFailuresModal(false)}
        title="Some Icons Failed"
        hideSave
      >
        {generationFailures && (
          <IonList>
            <IonItem lines="none">
              <IonLabel>
                <p>
                  <strong>{generationFailures.completed}</strong> generated,{' '}
                  <strong>{generationFailures.failed.length}</strong> failed
                </p>
              </IonLabel>
            </IonItem>

            {generationFailures.failed.map((failure, index) => (
              <IonItem key={index} lines="full">
                <IonLabel className="ion-text-wrap">
                  <h3>{failure.name}</h3>
                  <p style={{ color: 'var(--ion-color-danger)' }}>
                    {failure.reason}
                  </p>
                </IonLabel>
              </IonItem>
            ))}

            <IonItem lines="none">
              <IonText color="medium">
                <p style={{ fontSize: '0.875rem', marginTop: '8px' }}>
                  Failed icons remain selected. Double-tap an icon to edit its
                  description, then try generating again.
                </p>
              </IonText>
            </IonItem>
          </IonList>
        )}
      </StandardModalLayout>

      {/* Onboarding Modal */}
      <StandardModalLayout
        isOpen={showOnboarding}
        onClose={() => setShowOnboarding(false)}
        title="Welcome to Your Icon Set"
        hideSave
      >
        <IonList>
          <IonItem lines="none">
            <IonLabel className="ion-text-wrap" style={{ fontSize: '1rem' }}>
              {iconSet?.useDef ? (
                <>
                  <p style={{ marginBottom: '16px' }}>
                    This grid shows all the icons available for your set. Each
                    row has a default icon and a slot for a custom AI-generated
                    icon.
                  </p>
                  <p style={{ marginBottom: '16px' }}>
                    <strong>You choose how many to customize.</strong> Generate
                    as few or as many custom icons as you like. You can always
                    come back later to add more.
                  </p>
                  <p style={{ marginBottom: '16px' }}>
                    <strong>Replace defaults:</strong> Select icons with the
                    checkbox and tap the wand button to generate custom versions
                    that match your style.
                  </p>
                  <p style={{ marginBottom: '16px' }}>
                    <strong>Add new icons:</strong> Use the + button to create
                    icons for categories or items not in the default set.
                  </p>
                  <p>
                    <strong>Delete icons:</strong> Remove any default icons you
                    don&apos;t need.
                  </p>
                </>
              ) : (
                <>
                  <p style={{ marginBottom: '16px' }}>
                    This is where you&apos;ll manage all the custom icons for
                    your set.
                  </p>
                  <p style={{ marginBottom: '16px' }}>
                    <strong>Create as many as you need.</strong> Add icons for
                    your spending categories and accounts.
                  </p>
                  <p style={{ marginBottom: '16px' }}>
                    <strong>Add icons:</strong> Use the + button to create new
                    icons. Give each one a name and description, then generate a
                    custom AI icon that matches your style.
                  </p>
                  <p>
                    <strong>Generate icons:</strong> Select multiple icons with
                    the checkbox and tap the wand button to generate them in
                    batch.
                  </p>
                </>
              )}
            </IonLabel>
          </IonItem>
        </IonList>
      </StandardModalLayout>
    </>
  );
};

export default IconsPage;

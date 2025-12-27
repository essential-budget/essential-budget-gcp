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

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useParams } from 'react-router';
import {
  IonContent,
  IonButton,
  IonIcon,
  IonSpinner,
  useIonAlert,
} from '@ionic/react';
import { useAppToast } from '@/core/hooks/useAppToast';
import { refreshOutline } from 'ionicons/icons';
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

const IconsPage: React.FC = () => {
  const { iconSetId } = useParams<{ iconSetId: string }>();
  const { setConfig } = useAppHeaderConfig();
  const iconSetApi = IconSetApiService.getInstance();
  const [presentAlert] = useIonAlert();
  const { present: presentToast } = useAppToast();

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

  // Generation state - use Set to allow parallel generation
  const [generatingKeys, setGeneratingKeys] = useState<Set<string>>(new Set());
  const [generatingBatch, setGeneratingBatch] = useState(false);
  const [batchProgress, setBatchProgress] = useState({ current: 0, total: 0 });
  const [imagenQuality, setImagenQuality] = useState<ImagenQuality>('standard');

  // AI quota tracking
  const { hasCredits } = useAIQuota();

  // UGC consent state (for viewing community icon sets)
  // null = not checked yet, true = has consent, false = needs consent
  const [hasUGCConsent, setHasUGCConsent] = useState<boolean | null>(null);
  const { user } = useAuth();

  // Grid settings state
  const [openGridSettings, setOpenGridSettings] = useState<(() => void) | null>(null);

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

      // Start with all default icons
      const defaultRows = generateDefaultIconRows();
      const savedIcons = response.icons || [];

      // Create a map of saved icons by key for quick lookup
      const savedIconRows = effectiveIconsToRows(savedIcons);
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

  // Generate single icon - allows parallel generation
  const handleGenerateIcon = useCallback(
    async (row: IconRowData) => {
      if (!iconSetId) return;

      // Check if user has enough credits
      if (!hasCredits) {
        await presentToast({
          message: "You've used all your AI credits.",
          color: 'warning',
          duration: 3000,
        });
        return;
      }

      // Skip if already generating this icon
      if (generatingKeys.has(row.key)) return;

      // Add to generating set
      setGeneratingKeys((prev) => new Set(prev).add(row.key));

      try {
        // If this is a default icon (not saved), add it to database first
        if (isDefaultIcon(row)) {
          await iconSetApi.addIcon(iconSetId, {
            key: row.key,
            nm: row.nm,
            desc: row.desc,
          });
        }

        // Generate the custom icon
        const result = await iconSetApi.generateIcon(
          iconSetId,
          row.key,
          row.desc,
          {
            style: iconSet?.icnStyle || '',
            quality: imagenQuality,
            noPadding: true,
          },
        );

        if (result.success && result.svg) {
          setIconRows((prev) =>
            prev.map((r) =>
              r.key === row.key
                ? {
                    ...r,
                    id: row.key,
                    svg: result.svg ?? null,
                    sts: 'generated',
                  }
                : r,
            ),
          );
        }
      } catch (error) {
        console.error(`Error generating icon ${row.key}:`, error);
      } finally {
        // Remove from generating set
        setGeneratingKeys((prev) => {
          const next = new Set(prev);
          next.delete(row.key);
          return next;
        });
        // AI quota update is now handled via SSE events for cross-browser sync
      }
    },
    [
      iconSetId,
      iconSet?.icnStyle,
      generatingKeys,
      iconSetApi,
      isDefaultIcon,
      imagenQuality,
      hasCredits,
      presentToast,
    ],
  );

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

      setGeneratingBatch(true);
      const keysToGenerate = Array.from(selectedKeys);
      setBatchProgress({ current: 0, total: keysToGenerate.length });

      try {
        for (let i = 0; i < keysToGenerate.length; i++) {
          const key = keysToGenerate[i];
          setBatchProgress({ current: i + 1, total: keysToGenerate.length });
          const row = iconRows.find((r) => r.key === key);
          if (!row) continue;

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
            }
          } catch (error) {
            console.error(`Error generating icon ${key}:`, error);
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
        setGeneratingBatch(false);
        setBatchProgress({ current: 0, total: 0 });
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
            });
          } else {
            await iconSetApi.updateIcon(iconSetId, icon.key, {
              desc: icon.desc,
              ...(icon.svg && { svg: icon.svg }),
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
        !isMine ? { source: 'community' } : undefined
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
            <IonIcon slot="start" icon={refreshOutline} />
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
            onSelectAll={handleSelectAll}
            onDeselectAll={handleDeselectAll}
            onDownload={handleDownload}
            totalCount={iconRows.length}
            onOpenGridSettings={openGridSettings ?? undefined}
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
                onRowClick={handleRowClick}
                onRowDoubleClick={handleRowDoubleClick}
                onToggleSelect={handleToggleSelect}
                onSettingsReady={(openFn) => setOpenGridSettings(() => openFn)}
              />
            </div>
          )}

          {/* Generating indicator */}
          {generatingKeys.size > 0 && (
            <div className="generating-indicator">
              <IonSpinner name="crescent" />
              <span>
                {batchProgress.total > 0
                  ? `Generating ${batchProgress.current} of ${batchProgress.total} icons...`
                  : `Generating ${generatingKeys.size} icon${generatingKeys.size > 1 ? 's' : ''}...`}
              </span>
            </div>
          )}
        </div>
      </IonContent>

      {/* Add/Edit Icon Dialog */}
      <IconEditDialog
        isOpen={showEditDialog}
        iconSetId={iconSetId}
        iconStyle={iconSet?.icnStyle || ''}
        icon={editingIcon}
        readOnly={!!iconSet?.pub || !!iconSet?.revoked || !isMine}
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
    </>
  );
};

export default IconsPage;

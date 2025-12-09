/**
 * ThemeEditModal - Create and edit themes
 *
 * Features:
 * - Name and description fields
 * - Icon set selection
 * - Color palette configuration
 * - Background image management
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import {
  IonItem,
  IonLabel,
  IonInput,
  IonTextarea,
  IonSelect,
  IonSelectOption,
  IonContent,
  IonSpinner,
  IonSegment,
  IonSegmentButton,
  IonList,
} from '@ionic/react';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { ThemeApiService } from '@/services/api/entities/ThemeApiService';
import { IconSetApiService } from '@/services/api/entities/IconSetApiService';
import { ColorsTab, BackgroundsTab } from './tabs';
import type {
  Theme,
  ThemeData,
  ThemeBackgrounds,
  IconSetListItem,
  ColorPalette,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { getDefaultThemeData } from '../utils/theme-defaults';
import './ThemeEditModal.scss';

interface ThemeEditModalProps {
  isOpen: boolean;
  themeId: string | null; // null = creating new
  isOwner: boolean;
  onClose: () => void;
}

type TabValue = 'general' | 'colors' | 'backgrounds';

export function ThemeEditModal({
  isOpen,
  themeId,
  isOwner,
  onClose,
}: ThemeEditModalProps) {
  const themeApi = ThemeApiService.getInstance();
  const iconSetApi = IconSetApiService.getInstance();

  // State
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [theme, setTheme] = useState<Theme | null>(null);
  const [iconSets, setIconSets] = useState<IconSetListItem[]>([]);
  const [isDirty, setIsDirty] = useState(false);
  const [activeTab, setActiveTab] = useState<TabValue>('general');

  // Form state
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [iconSetId, setIconSetId] = useState<string | null>(null);

  // Theme data state
  const [themeData, setThemeData] = useState<ThemeData | null>(null);
  const [backgrounds, setBackgrounds] = useState<ThemeBackgrounds | undefined>(undefined);
  const [generatingColorKey, setGeneratingColorKey] = useState(false);
  const [generatingBgKey, setGeneratingBgKey] = useState<string | null>(null);

  // Track original data for dirty detection
  const originalDataRef = useRef<{ data: ThemeData | null; bgs: ThemeBackgrounds | undefined }>({
    data: null,
    bgs: undefined,
  });

  // TODO: Get from user context
  const isPremium = true;

  // Load theme and icon sets
  useEffect(() => {
    if (!isOpen) return;

    const loadData = async () => {
      setLoading(true);

      try {
        // Load available icon sets
        const iconSetsResponse = await iconSetApi.listWithDiscovered();
        setIconSets(iconSetsResponse.iconSets);

        // Load theme if editing
        if (themeId) {
          const response = await themeApi.get(themeId);
          setTheme(response.theme);
          setName(response.theme.nm);
          setDescription(response.theme.desc || '');
          setIconSetId(response.theme.icnSetId || null);
          setThemeData(response.theme.data);
          setBackgrounds(response.theme.bgs);
          originalDataRef.current = {
            data: response.theme.data,
            bgs: response.theme.bgs,
          };
        } else {
          // New theme defaults
          setTheme(null);
          setName('');
          setDescription('');
          setIconSetId(null);
          setThemeData(getDefaultThemeData());
          setBackgrounds(undefined);
          originalDataRef.current = {
            data: null,
            bgs: undefined,
          };
        }
      } catch (error) {
        console.error('Error loading theme data:', error);
      } finally {
        setLoading(false);
      }
    };

    loadData();
  }, [isOpen, themeId, themeApi, iconSetApi]);

  // Track changes
  useEffect(() => {
    if (!theme && !themeId) {
      // New theme - dirty if name is filled
      setIsDirty(name.trim().length > 0);
    } else if (theme) {
      // Existing theme - dirty if any field changed
      const hasBasicChanges =
        name !== theme.nm ||
        description !== (theme.desc || '') ||
        iconSetId !== (theme.icnSetId || null);

      // Check if theme data changed (simple JSON comparison)
      const dataChanged = JSON.stringify(themeData) !== JSON.stringify(originalDataRef.current.data);
      const bgsChanged = JSON.stringify(backgrounds) !== JSON.stringify(originalDataRef.current.bgs);

      setIsDirty(hasBasicChanges || dataChanged || bgsChanged);
    }
  }, [name, description, iconSetId, theme, themeId, themeData, backgrounds]);

  // Save handler
  const handleSave = useCallback(async () => {
    if (!name.trim()) return;

    setSaving(true);

    try {
      if (themeId && theme) {
        // Update existing theme
        await themeApi.update(themeId, {
          nm: name,
          desc: description || undefined,
          icnSetId: iconSetId,
          data: themeData || undefined,
        });
      } else {
        // Create new theme with default data
        await themeApi.create({
          nm: name,
          desc: description || undefined,
          icnSetId: iconSetId,
          data: themeData || getDefaultThemeData(),
          ai: false,
        });
      }

      onClose();
    } catch (error) {
      console.error('Error saving theme:', error);
    } finally {
      setSaving(false);
    }
  }, [name, description, iconSetId, themeId, theme, themeApi, themeData, onClose]);

  // Color change handler
  const handleColorsChange = useCallback(
    (variant: 'lt' | 'dk', colors: Partial<ColorPalette>) => {
      if (!themeData) return;

      setThemeData((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          [variant]: {
            ...prev[variant],
            clr: {
              ...prev[variant].clr,
              ...colors,
            },
          },
        };
      });
    },
    [themeData],
  );

  // AI color generation handler
  const handleGenerateColors = useCallback(
    async (description: string) => {
      if (!isPremium) return;

      setGeneratingColorKey(true);
      try {
        const result = await themeApi.generateColors(description);
        if (result.success && result.colors) {
          setThemeData(result.colors);
        }
      } catch (error) {
        console.error('Error generating colors:', error);
      } finally {
        setGeneratingColorKey(false);
      }
    },
    [isPremium, themeApi],
  );

  // Background generation handler
  const handleGenerateBackground = useCallback(
    async (variant: 'lt' | 'dk', imageType: 'hdr' | 'ftr', bgDescription: string) => {
      if (!themeId || !isPremium) return;

      const key = `${variant}-${imageType}`;
      setGeneratingBgKey(key);

      try {
        const result = await themeApi.generateBackground(
          themeId,
          variant === 'lt' ? 'light' : 'dark',
          imageType === 'hdr' ? 'header' : 'footer',
          bgDescription,
        );

        if (result.success && result.data) {
          setBackgrounds((prev) => ({
            ...prev,
            [variant]: {
              ...prev?.[variant],
              [imageType]: {
                data: result.data,
                desc: bgDescription,
                src: 'ai-generated' as const,
                sts: 'generated' as const,
                genAt: new Date().toISOString(),
              },
            },
          }));
        }
      } catch (error) {
        console.error('Error generating background:', error);
        setBackgrounds((prev) => ({
          ...prev,
          [variant]: {
            ...prev?.[variant],
            [imageType]: {
              ...prev?.[variant]?.[imageType],
              sts: 'failed' as const,
              err: error instanceof Error ? error.message : 'Generation failed',
            },
          },
        }));
      } finally {
        setGeneratingBgKey(null);
      }
    },
    [themeId, isPremium, themeApi],
  );

  // Remove background handler
  const handleRemoveBackground = useCallback(
    (variant: 'lt' | 'dk', imageType: 'hdr' | 'ftr') => {
      setBackgrounds((prev) => {
        if (!prev?.[variant]) return prev;

        // Create new variant without the removed image type
        const currentVariant = prev[variant];
        const { [imageType]: _removed, ...remainingImages } = currentVariant || {};

        return {
          ...prev,
          [variant]: Object.keys(remainingImages).length > 0 ? remainingImages : undefined,
        };
      });
    },
    [],
  );

  // Copy handler for non-owned themes
  const handleCopy = useCallback(async () => {
    if (!themeId) return;

    setSaving(true);

    try {
      await themeApi.copy(themeId);
      onClose();
    } catch (error) {
      console.error('Error copying theme:', error);
    } finally {
      setSaving(false);
    }
  }, [themeId, themeApi, onClose]);

  const title = themeId ? (isOwner ? 'Edit Theme' : 'View Theme') : 'New Theme';

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title={title}
      onSave={isOwner ? handleSave : undefined}
      saveDisabled={!isDirty || saving || !name.trim()}
      canDismiss={!isDirty}
    >
      {loading ? (
        <div className="loading-container">
          <IonSpinner name="crescent" />
        </div>
      ) : (
        <IonContent>
          {/* Tab Selector */}
          <IonSegment
            value={activeTab}
            onIonChange={(e) => setActiveTab(e.detail.value as TabValue)}
          >
            <IonSegmentButton value="general">
              <IonLabel>General</IonLabel>
            </IonSegmentButton>
            <IonSegmentButton value="colors">
              <IonLabel>Colors</IonLabel>
            </IonSegmentButton>
            <IonSegmentButton value="backgrounds">
              <IonLabel>Backgrounds</IonLabel>
            </IonSegmentButton>
          </IonSegment>

          {/* General Tab */}
          {activeTab === 'general' && (
            <IonList>
              <IonItem>
                <IonLabel position="stacked">Name</IonLabel>
                <IonInput
                  value={name}
                  onIonInput={(e) => setName(e.detail.value || '')}
                  placeholder="My Theme"
                  disabled={!isOwner}
                  maxlength={50}
                />
              </IonItem>

              <IonItem>
                <IonLabel position="stacked">Description</IonLabel>
                <IonTextarea
                  value={description}
                  onIonInput={(e) => setDescription(e.detail.value || '')}
                  placeholder="Optional description..."
                  disabled={!isOwner}
                  maxlength={200}
                  rows={3}
                />
              </IonItem>

              <IonItem>
                <IonLabel position="stacked">Icon Set</IonLabel>
                <IonSelect
                  value={iconSetId || 'default'}
                  onIonChange={(e) =>
                    setIconSetId(e.detail.value === 'default' ? null : e.detail.value)
                  }
                  interface="popover"
                  disabled={!isOwner}
                >
                  <IonSelectOption value="default">Default (Lucide)</IonSelectOption>
                  {iconSets.map((set) => (
                    <IonSelectOption key={set.id} value={set.id}>
                      {set.nm}
                      {set.creatorUn && ` by @${set.creatorUn}`}
                    </IonSelectOption>
                  ))}
                </IonSelect>
              </IonItem>

              {/* Copy button for non-owned themes */}
              {!isOwner && themeId && (
                <IonItem button onClick={handleCopy} disabled={saving}>
                  <IonLabel>
                    {saving ? 'Copying...' : 'Copy to My Themes'}
                  </IonLabel>
                </IonItem>
              )}
            </IonList>
          )}

          {/* Colors Tab */}
          {activeTab === 'colors' && (
            <ColorsTab
              themeData={themeData}
              onColorsChange={handleColorsChange}
              onGenerateColors={handleGenerateColors}
              isOwner={isOwner}
              isPremium={isPremium}
              isGenerating={generatingColorKey}
            />
          )}

          {/* Backgrounds Tab */}
          {activeTab === 'backgrounds' && (
            <BackgroundsTab
              themeId={themeId}
              backgrounds={backgrounds}
              onGenerateBackground={handleGenerateBackground}
              onRemoveBackground={handleRemoveBackground}
              isOwner={isOwner}
              isPremium={isPremium}
              generatingKey={generatingBgKey}
            />
          )}
        </IonContent>
      )}
    </StandardModalLayout>
  );
}

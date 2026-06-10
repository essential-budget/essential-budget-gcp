/**
 * ThemeEditModal - Manual theme creation and editing
 *
 * Single-page layout with:
 * - Name and description fields
 * - Font selection
 * - Color palette configuration grouped by category
 *
 * Note: For AI-assisted theme creation, use AIThemeCreationModal instead.
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import {
  IonItem,
  IonInput,
  IonTextarea,
  IonContent,
  IonSpinner,
  useIonAlert,
} from '@ionic/react';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import FieldLabel from '@/core/components/FieldLabel';
import { ThemeApiService } from '@/services/api/entities/ThemeApiService';
import { ThemeColorsEditor } from './ThemeColorsEditor';
import type {
  Theme,
  ThemeData,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { getDefaultThemeData } from '../utils/theme-defaults';
import './ThemeEditModal.scss';

interface ThemeEditModalProps {
  isOpen: boolean;
  themeId: string | null; // null = creating new
  isOwner: boolean;
  onClose: () => void;
  /** Called when user saves - parent handles API call */
  onSave: (data: {
    nm: string;
    desc?: string;
    data: ThemeData;
  }) => Promise<void>;
}

type VariantMode = 'light' | 'dark';

export function ThemeEditModal({
  isOpen,
  themeId,
  isOwner,
  onClose,
  onSave,
}: ThemeEditModalProps) {
  const themeApi = ThemeApiService.getInstance();

  // State
  const [loading, setLoading] = useState(false);
  const [theme, setTheme] = useState<Theme | null>(null);
  const [isDirty, setIsDirty] = useState(false);

  // Form state
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');

  // Theme data state
  const [themeData, setThemeData] = useState<ThemeData | null>(null);

  // Color variant mode (light/dark)
  const [variantMode, setVariantMode] = useState<VariantMode>('light');

  // Track original data for dirty detection
  const originalDataRef = useRef<ThemeData | null>(null);

  // Alert for unsaved changes confirmation
  const [presentAlert] = useIonAlert();

  // Load theme data
  useEffect(() => {
    if (!isOpen) return;

    const loadData = async () => {
      setLoading(true);

      try {
        if (themeId) {
          const response = await themeApi.get(themeId);
          setTheme(response.theme);
          setName(response.theme.nm);
          setDescription(response.theme.desc || '');
          setThemeData(response.theme.data);
          originalDataRef.current = response.theme.data;
        } else {
          // New theme defaults
          setTheme(null);
          setName('');
          setDescription('');
          setThemeData(getDefaultThemeData());
          originalDataRef.current = null;
        }
      } catch (error) {
        console.error('Error loading theme data:', error);
      } finally {
        setLoading(false);
      }
    };

    loadData();
  }, [isOpen, themeId, themeApi]);

  // Track changes
  useEffect(() => {
    if (!theme && !themeId) {
      // New theme - dirty if name is filled
      setIsDirty(name.trim().length > 0);
    } else if (theme) {
      // Existing theme - dirty if any field changed
      const hasBasicChanges =
        name !== theme.nm || description !== (theme.desc || '');

      // Check if theme data changed (simple JSON comparison)
      const dataChanged =
        JSON.stringify(themeData) !== JSON.stringify(originalDataRef.current);

      setIsDirty(hasBasicChanges || dataChanged);
    }
  }, [name, description, theme, themeId, themeData]);

  // Save handler - await parent API call, then close
  const handleSave = useCallback(async () => {
    if (!name.trim()) return;
    const dataToSave = themeData || getDefaultThemeData();
    await onSave({
      nm: name,
      desc: description || undefined,
      data: dataToSave,
    });
    onClose();
  }, [name, description, themeData, onClose, onSave]);

  const title = themeId ? (isOwner ? 'Edit Theme' : 'View Theme') : 'New Theme';

  // Confirmation handler for unsaved changes
  const confirmDiscard = useCallback(async (): Promise<boolean> => {
    if (!isDirty) return true;

    return new Promise((resolve) => {
      presentAlert({
        header: 'Discard Changes?',
        message:
          'You have unsaved changes. Are you sure you want to close without saving?',
        buttons: [
          {
            text: 'Cancel',
            role: 'cancel',
            handler: () => resolve(false),
          },
          {
            text: 'Discard',
            role: 'destructive',
            handler: () => resolve(true),
          },
        ],
      });
    });
  }, [isDirty, presentAlert]);

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title={title}
      onSave={isOwner ? handleSave : undefined}
      saveDisabled={!isDirty || !name.trim()}
      canDismiss={confirmDiscard}
      className="theme-edit-modal"
    >
      {loading ? (
        <div className="loading-container">
          <IonSpinner name="crescent" />
        </div>
      ) : (
        <IonContent>
          {/* Name and Description */}
          {/* <IonList style={{ padding: 0, margin: 0 }}> */}
          <IonItem>
            <div style={{ width: '100%' }}>
              <FieldLabel label="Name" stacked />
              <IonInput
                value={name}
                onIonInput={(e) => setName(e.detail.value || '')}
                placeholder="My Theme"
                disabled={!isOwner}
                maxlength={50}
              />
            </div>
          </IonItem>

          <IonItem>
            <div style={{ width: '100%' }}>
              <FieldLabel label="Description" stacked />
              <IonTextarea
                value={description}
                onIonInput={(e) => setDescription(e.detail.value || '')}
                placeholder="A brief description of your theme..."
                disabled={!isOwner}
                maxlength={200}
                rows={2}
              />
            </div>
          </IonItem>
          {/* </IonList> */}

          {/* Theme Colors Editor */}
          {themeData && (
            <ThemeColorsEditor
              themeData={themeData}
              onThemeDataChange={setThemeData}
              variantMode={variantMode}
              onVariantModeChange={setVariantMode}
              disabled={!isOwner}
            />
          )}
        </IonContent>
      )}
    </StandardModalLayout>
  );
}

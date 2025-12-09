/**
 * IconSetEditModal - Create and edit icon set metadata
 *
 * Features:
 * - Name, description, and line thickness fields
 * - Icons are managed on a separate detail page
 */

import { useState, useEffect, useCallback } from 'react';
import {
  IonItem,
  IonInput,
  IonTextarea,
  IonContent,
  IonSpinner,
  IonList,
  IonSelect,
  IonSelectOption,
  useIonAlert,
} from '@ionic/react';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import FieldLabel from '@/core/components/FieldLabel';
import { IconSetApiService } from '@/services/api/entities/IconSetApiService';
import type {
  IconSetWithIcons,
  LineThickness,
} from '@my-eb-app/shared/schemas/budget-tracker';
import './IconSetEditModal.scss';

interface IconSetEditModalProps {
  isOpen: boolean;
  iconSetId: string | null; // null = creating new
  onClose: () => void;
  onCreated?: (iconSetId: string) => void;
}

export function IconSetEditModal({
  isOpen,
  iconSetId,
  onClose,
  onCreated,
}: IconSetEditModalProps) {
  const iconSetApi = IconSetApiService.getInstance();
  const [presentAlert] = useIonAlert();

  // State
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [iconSet, setIconSet] = useState<IconSetWithIcons | null>(null);
  const [isDirty, setIsDirty] = useState(false);

  // Form state
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [lineThickness, setLineThickness] = useState<LineThickness>('medium');

  // Confirm discard changes before closing
  const confirmDiscard = useCallback(async (): Promise<boolean> => {
    if (!isDirty) return true;

    return new Promise((resolve) => {
      presentAlert({
        header: 'Discard Changes?',
        message:
          'You have unsaved changes. Are you sure you want to discard them?',
        buttons: [
          { text: 'Cancel', role: 'cancel', handler: () => resolve(false) },
          {
            text: 'Discard',
            role: 'destructive',
            handler: () => resolve(true),
          },
        ],
      });
    });
  }, [isDirty, presentAlert]);

  // Load icon set data
  useEffect(() => {
    if (!isOpen) return;

    const loadData = async () => {
      setLoading(true);

      try {
        if (iconSetId) {
          const response = await iconSetApi.get(iconSetId);
          setIconSet(response.iconSet);
          setName(response.iconSet.nm);
          setDescription(response.iconSet.icnStyle || '');
          setLineThickness(response.iconSet.lineThk || 'medium');
        } else {
          // New icon set
          setIconSet(null);
          setName('');
          setDescription('');
          setLineThickness('medium');
        }
      } catch (error) {
        console.error('Error loading icon set:', error);
      } finally {
        setLoading(false);
      }
    };

    loadData();
  }, [isOpen, iconSetId, iconSetApi]);

  // Track changes
  useEffect(() => {
    if (!iconSet && !iconSetId) {
      setIsDirty(name.trim().length > 0);
    } else if (iconSet) {
      const hasChanges =
        name !== iconSet.nm ||
        description !== (iconSet.icnStyle || '') ||
        lineThickness !== (iconSet.lineThk || 'medium');
      setIsDirty(hasChanges);
    }
  }, [name, description, lineThickness, iconSet, iconSetId]);

  // Save handler
  const handleSave = useCallback(async () => {
    if (!name.trim() || !description.trim()) return;

    setSaving(true);

    try {
      if (iconSetId && iconSet) {
        await iconSetApi.update(iconSetId, {
          nm: name,
          icnStyle: description,
          lineThk: lineThickness,
        });
        onClose();
      } else {
        // Create new icon set
        const result = await iconSetApi.create({
          nm: name,
          icnStyle: description,
          lineThk: lineThickness,
        });

        onClose();
        // Navigate to the new icon set's detail page
        // Default icons will be shown there as suggestions
        if (onCreated) {
          onCreated(result.iconSet.id);
        }
      }
    } catch (error) {
      console.error('Error saving icon set:', error);
    } finally {
      setSaving(false);
    }
  }, [
    name,
    description,
    lineThickness,
    iconSetId,
    iconSet,
    iconSetApi,
    onClose,
    onCreated,
  ]);

  const title = iconSetId ? 'Edit Icon Set' : 'New Icon Set';

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title={title}
      onSave={handleSave}
      saveDisabled={!isDirty || saving || !name.trim() || !description.trim()}
      canDismiss={confirmDiscard}
    >
      {loading ? (
        <div className="loading-container">
          <IonSpinner name="crescent" />
        </div>
      ) : (
        <IonContent>
          <IonList>
            <IonItem>
              <div style={{ width: '100%' }}>
                <FieldLabel
                  label="Name"
                  required
                  info="A unique name for this icon set."
                  infoTriggerId="iconset-name-info"
                />
                <IonInput
                  value={name}
                  onIonInput={(e) => setName(e.detail.value || '')}
                  placeholder="My Icon Set"
                  maxlength={50}
                />
              </div>
            </IonItem>

            <IonItem>
              <div style={{ width: '100%' }}>
                <FieldLabel
                  label="Style"
                  required
                  info="Describes the visual style for AI-generated icons. This is combined with each icon's description when generating."
                  infoTriggerId="iconset-style-info"
                />
                <IonTextarea
                  value={description}
                  onIonInput={(e) => setDescription(e.detail.value || '')}
                  placeholder="e.g., minimalist line icons with rounded corners"
                  maxlength={100}
                  rows={2}
                />
              </div>
            </IonItem>

            <IonItem>
              <div style={{ width: '100%' }}>
                <FieldLabel
                  label="Line Thickness"
                  info="Controls the stroke width of generated icons. Thick matches Lucide (open source) icons, our default icons."
                  infoTriggerId="iconset-thickness-info"
                />
                <IonSelect
                  value={lineThickness}
                  onIonChange={(e) =>
                    setLineThickness(e.detail.value as LineThickness)
                  }
                  interface="popover"
                >
                  <IonSelectOption value="thin">Thin</IonSelectOption>
                  <IonSelectOption value="medium">Medium</IonSelectOption>
                  <IonSelectOption value="thick">Thick</IonSelectOption>
                </IonSelect>
              </div>
            </IonItem>
          </IonList>
        </IonContent>
      )}
    </StandardModalLayout>
  );
}

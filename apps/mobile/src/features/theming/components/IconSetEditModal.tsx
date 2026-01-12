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
  IonList,
  IonSelect,
  IonSelectOption,
  IonRange,
  IonLabel,
  IonToggle,
  useIonAlert,
} from '@ionic/react';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import FieldLabel from '@/core/components/FieldLabel';
import type { LineThickness } from '@my-eb-app/shared/schemas/budget-tracker';
import { DEFAULT_CORNER_SMOOTHING } from '@my-eb-app/shared/schemas/budget-tracker';
import './IconSetEditModal.scss';

interface IconSetEditModalProps {
  isOpen: boolean;
  iconSetId: string | null; // null = creating new
  /** Pass existing data to avoid API call when editing */
  initialData?: {
    nm: string;
    icnStyle?: string | null;
    lineThk?: LineThickness;
    cornerSmoothing?: number;
    useDef?: boolean;
  };
  /** If true, modal is read-only (e.g., revoked icon set) */
  readOnly?: boolean;
  onClose: () => void;
  /** Called when user saves - parent handles API call */
  onSave: (data: {
    nm: string;
    icnStyle: string;
    lineThk: LineThickness;
    cornerSmoothing: number;
    useDef: boolean;
  }) => Promise<void>;
}

export function IconSetEditModal({
  isOpen,
  iconSetId,
  initialData,
  readOnly = false,
  onClose,
  onSave,
}: IconSetEditModalProps) {
  const [presentAlert] = useIonAlert();

  // State
  const [isDirty, setIsDirty] = useState(false);

  // Form state - initialize from initialData if provided
  const [name, setName] = useState(initialData?.nm ?? '');
  const [description, setDescription] = useState(initialData?.icnStyle ?? '');
  const [lineThickness, setLineThickness] = useState<LineThickness>(
    initialData?.lineThk ?? 'medium',
  );
  const [cornerSmoothing, setCornerSmoothing] = useState<number>(
    initialData?.cornerSmoothing ?? DEFAULT_CORNER_SMOOTHING,
  );
  const [useDefaults, setUseDefaults] = useState<boolean>(
    initialData?.useDef ?? false,
  );

  // Track original values for dirty checking
  const [originalValues, setOriginalValues] = useState({
    nm: initialData?.nm ?? '',
    icnStyle: initialData?.icnStyle ?? '',
    lineThk: initialData?.lineThk ?? 'medium',
    cornerSmoothing: initialData?.cornerSmoothing ?? DEFAULT_CORNER_SMOOTHING,
    useDef: initialData?.useDef ?? false,
  });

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

  // Reset form when modal opens
  useEffect(() => {
    if (!isOpen) return;

    if (iconSetId && initialData) {
      // Editing with provided data - no API call needed
      setName(initialData.nm);
      setDescription(initialData.icnStyle ?? '');
      setLineThickness(initialData.lineThk ?? 'medium');
      setCornerSmoothing(
        initialData.cornerSmoothing ?? DEFAULT_CORNER_SMOOTHING,
      );
      setUseDefaults(initialData.useDef ?? false);
      setOriginalValues({
        nm: initialData.nm,
        icnStyle: initialData.icnStyle ?? '',
        lineThk: initialData.lineThk ?? 'medium',
        cornerSmoothing:
          initialData.cornerSmoothing ?? DEFAULT_CORNER_SMOOTHING,
        useDef: initialData.useDef ?? false,
      });
    } else {
      // New icon set
      setName('');
      setDescription('');
      setLineThickness('medium');
      setCornerSmoothing(DEFAULT_CORNER_SMOOTHING);
      setUseDefaults(false);
      setOriginalValues({
        nm: '',
        icnStyle: '',
        lineThk: 'medium',
        cornerSmoothing: DEFAULT_CORNER_SMOOTHING,
        useDef: false,
      });
    }
    setIsDirty(false);
  }, [isOpen, iconSetId, initialData]);

  // Track changes
  useEffect(() => {
    if (!iconSetId) {
      // New icon set - dirty if any field has content
      setIsDirty(name.trim().length > 0);
    } else {
      // Editing - dirty if different from original
      const hasChanges =
        name !== originalValues.nm ||
        description !== originalValues.icnStyle ||
        lineThickness !== originalValues.lineThk ||
        cornerSmoothing !== originalValues.cornerSmoothing ||
        useDefaults !== originalValues.useDef;
      setIsDirty(hasChanges);
    }
  }, [
    name,
    description,
    lineThickness,
    cornerSmoothing,
    useDefaults,
    iconSetId,
    originalValues,
  ]);

  // Save handler - await parent API call, then close
  const handleSave = useCallback(async () => {
    if (!name.trim() || !description.trim()) return;
    await onSave({
      nm: name,
      icnStyle: description,
      lineThk: lineThickness,
      cornerSmoothing,
      useDef: useDefaults,
    });
    onClose();
  }, [
    name,
    description,
    lineThickness,
    cornerSmoothing,
    useDefaults,
    onClose,
    onSave,
  ]);

  const title = iconSetId
    ? readOnly
      ? 'View Icon Set'
      : 'Edit Icon Set'
    : 'New Icon Set';

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title={title}
      onSave={readOnly ? undefined : handleSave}
      saveDisabled={!isDirty || !name.trim() || !description.trim()}
      canDismiss={confirmDiscard}
    >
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
                disabled={readOnly}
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
                disabled={readOnly}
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
                interface="alert"
                interfaceOptions={{ header: 'Line Thickness' }}
                disabled={readOnly}
              >
                <IonSelectOption value="thin">Thin</IonSelectOption>
                <IonSelectOption value="medium">Medium</IonSelectOption>
                <IonSelectOption value="thick">Thick</IonSelectOption>
              </IonSelect>
            </div>
          </IonItem>

          <IonItem>
            <div style={{ width: '100%' }}>
              <FieldLabel
                label="Corner Smoothing"
                info="Controls how corners appear in generated icons. 0% preserves sharp angular edges, 100% rounds all corners into smooth curves."
                infoTriggerId="iconset-corners-info"
              />
              <div style={{ marginTop: '-16px', marginBottom: '8px' }}>
                <IonRange
                  min={0}
                  max={100}
                  step={1}
                  value={cornerSmoothing}
                  onIonChange={(e) =>
                    setCornerSmoothing(e.detail.value as number)
                  }
                  disabled={readOnly}
                  pin
                  pinFormatter={(value) => `${value}%`}
                >
                  <IonLabel slot="start">Sharp</IonLabel>
                  <IonLabel slot="end">Smooth</IonLabel>
                </IonRange>
              </div>
            </div>
          </IonItem>

          <IonItem>
            <div style={{ width: '100%' }}>
              <FieldLabel
                label="Include Default Icons"
                info="When enabled, your icon set will include all default budgeting icons. You can then replace them with AI-generated versions or delete ones you don't need. You can enable this later and the defaults will be added."
                infoTriggerId="iconset-defaults-info"
              />
              <IonToggle
                checked={useDefaults}
                onIonChange={(e) => setUseDefaults(e.detail.checked)}
                disabled={readOnly}
                style={{ marginTop: '8px' }}
              />
            </div>
          </IonItem>
        </IonList>
      </IonContent>
    </StandardModalLayout>
  );
}

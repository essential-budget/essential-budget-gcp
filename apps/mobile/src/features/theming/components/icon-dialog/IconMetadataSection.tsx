/**
 * IconMetadataSection - Category, tags, and AI description
 *
 * Handles both edit and read-only modes.
 */

import { useState, useCallback } from 'react';
import {
  IonItem,
  IonInput,
  IonTextarea,
  IonSelect,
  IonSelectOption,
  IonChip,
  IonLabel,
  IonButton,
} from '@ionic/react';
import { addOutline, closeOutline, copyOutline } from 'ionicons/icons';
import { IconButton } from '@/core/components/IconButton';
import { Icon } from '@/core/components/Icon';
import FieldLabel from '@/core/components/FieldLabel';
import { useAppToast } from '@/core/hooks/useAppToast';
import { ICON_CATEGORY_NAMES } from '@my-eb-app/shared/schemas/budget-tracker';
import type { IconMetadataSectionProps } from './types';

export function IconMetadataSection({
  readOnly,
  category,
  onCategoryChange,
  tags,
  onTagsChange,
  expandedDescription,
  showRegenerateNote = false,
}: IconMetadataSectionProps) {
  const { present: presentToast } = useAppToast();
  const [newTag, setNewTag] = useState('');

  const handleAddTag = useCallback(() => {
    const trimmedTag = newTag.trim().toLowerCase();
    if (trimmedTag && !tags.includes(trimmedTag) && tags.length < 20) {
      onTagsChange([...tags, trimmedTag]);
      setNewTag('');
    }
  }, [newTag, tags, onTagsChange]);

  const handleRemoveTag = useCallback(
    (tagToRemove: string) => {
      onTagsChange(tags.filter((t) => t !== tagToRemove));
    },
    [tags, onTagsChange],
  );

  const handleTagKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        handleAddTag();
      }
    },
    [handleAddTag],
  );

  const handleCopyDescription = useCallback(async () => {
    if (!expandedDescription) return;
    try {
      await navigator.clipboard.writeText(expandedDescription);
      presentToast({
        message: 'Copied to clipboard',
        duration: 2000,
      });
    } catch {
      presentToast({
        message: 'Failed to copy',
        color: 'warning',
        duration: 2000,
      });
    }
  }, [expandedDescription, presentToast]);

  return (
    <div className="metadata-section">
      <div className="metadata-header">
        <span className="metadata-title">Metadata</span>
        {showRegenerateNote && (
          <span className="metadata-note">
            Changes will be overwritten when you regenerate the icon
          </span>
        )}
      </div>

      {/* AI Visual Description - shown first in read-only, last in edit mode */}
      {readOnly && expandedDescription && (
        <IonItem>
          <div style={{ width: '100%' }}>
            <FieldLabel
              label="AI Visual Description"
              info="AI-generated detailed description of the icon."
              infoTriggerId="icon-expanded-desc-info"
            />
            <div className="expanded-description-container">
              <IonTextarea
                value={expandedDescription}
                readonly
                rows={2}
                className="expanded-description-text"
              />
              <IonButton
                fill="clear"
                size="small"
                className="copy-button"
                onClick={handleCopyDescription}
              >
                <Icon ionIcon={copyOutline} />
              </IonButton>
            </div>
          </div>
        </IonItem>
      )}

      {/* Category */}
      <IonItem>
        <div style={{ width: '100%' }}>
          <FieldLabel
            label="Category"
            info={
              readOnly
                ? undefined
                : 'Category helps organize icons in the picker.'
            }
            infoTriggerId="icon-category-info"
          />
          {readOnly ? (
            <IonInput value={category} readonly />
          ) : (
            <IonSelect
              value={category}
              onIonChange={(e) => onCategoryChange(e.detail.value)}
              interface="alert"
              interfaceOptions={{ header: 'Icon Category' }}
            >
              <IonSelectOption value="Uncategorized">
                Uncategorized
              </IonSelectOption>
              {ICON_CATEGORY_NAMES.map((cat) => (
                <IonSelectOption key={cat} value={cat}>
                  {cat}
                </IonSelectOption>
              ))}
            </IonSelect>
          )}
        </div>
      </IonItem>

      {/* Search Tags */}
      <IonItem>
        <div style={{ width: '100%' }}>
          <FieldLabel
            label="Search Tags"
            info={
              readOnly
                ? undefined
                : 'Tags help users find this icon when searching.'
            }
            infoTriggerId="icon-tags-info"
          />
          {!readOnly && (
            <div className="tag-input-row">
              <IonInput
                value={newTag}
                onIonInput={(e) => setNewTag(e.detail.value || '')}
                onKeyDown={handleTagKeyDown}
                placeholder="Add a tag..."
                maxlength={30}
              />
              <IconButton
                ionIcon={addOutline}
                onClick={handleAddTag}
                disabled={!newTag.trim() || tags.length >= 20}
                ariaLabel="Add tag"
              />
            </div>
          )}
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: '4px',
              marginTop: readOnly ? '8px' : undefined,
            }}
          >
            {tags.map((tag) => (
              <IonChip key={tag} outline>
                <IonLabel>{tag}</IonLabel>
                {!readOnly && (
                  <Icon
                    ionIcon={closeOutline}
                    onClick={() => handleRemoveTag(tag)}
                  />
                )}
              </IonChip>
            ))}
            {tags.length === 0 && (
              <span
                style={{
                  color: 'var(--ion-color-medium)',
                  fontSize: '14px',
                }}
              >
                {readOnly ? 'No tags' : 'No tags yet'}
              </span>
            )}
          </div>
          {!readOnly && (
            <div className="character-count">{tags.length}/20 tags</div>
          )}
        </div>
      </IonItem>

      {/* AI Visual Description - shown last in edit mode */}
      {!readOnly && (
        <IonItem>
          <div style={{ width: '100%' }}>
            <FieldLabel
              label="AI Visual Description"
              info="AI-generated detailed description of the icon. Copy and modify this to generate similar icons."
              infoTriggerId="icon-expanded-desc-info"
            />
            <div className="expanded-description-container">
              <IonTextarea
                value={expandedDescription}
                readonly
                rows={5}
                className="expanded-description-text"
              />
              {expandedDescription && (
                <IonButton
                  fill="clear"
                  size="small"
                  className="copy-button"
                  onClick={handleCopyDescription}
                >
                  <Icon ionIcon={copyOutline} />
                </IonButton>
              )}
            </div>
          </div>
        </IonItem>
      )}
    </div>
  );
}

/**
 * EditableTextCellRenderer - Renders editable text in DataGrid cells
 *
 * Displays text that can be clicked to enter edit mode.
 * Saves on blur or Enter key press.
 */

import React, { useState, useRef, useEffect, useCallback } from 'react';
import { ICellRendererParams } from 'ag-grid-community';
import { IonInput } from '@ionic/react';

export interface EditableTextCellRendererParams {
  textField?: string;
  onTextChange?: (data: unknown, newValue: string) => void;
  placeholder?: string;
  maxLength?: number;
}

export interface EditableTextCellRendererProps
  extends ICellRendererParams,
    EditableTextCellRendererParams {}

const EditableTextCellRenderer: React.FC<EditableTextCellRendererProps> = (
  props,
) => {
  const {
    data,
    textField = 'text',
    onTextChange,
    placeholder = '',
    maxLength = 200,
  } = props;

  const [isEditing, setIsEditing] = useState(false);
  const [editValue, setEditValue] = useState('');
  const inputRef = useRef<HTMLIonInputElement>(null);

  // Get current value (handle empty data case)
  const currentValue = data && !data.header ? (data[textField] || '') : '';

  // Focus input when entering edit mode
  useEffect(() => {
    if (isEditing && inputRef.current) {
      setTimeout(() => {
        inputRef.current?.setFocus();
      }, 50);
    }
  }, [isEditing]);

  const handleStartEdit = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      setEditValue(currentValue);
      setIsEditing(true);
    },
    [currentValue],
  );

  const handleSave = useCallback(() => {
    setIsEditing(false);
    if (editValue !== currentValue && onTextChange && data) {
      onTextChange(data, editValue);
    }
  }, [editValue, currentValue, onTextChange, data]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'Enter') {
        handleSave();
      } else if (e.key === 'Escape') {
        setIsEditing(false);
      }
    },
    [handleSave],
  );

  // Early return after all hooks
  if (!data || data.header) return null;

  if (isEditing) {
    return (
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          height: '100%',
          width: '100%',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <IonInput
          ref={inputRef}
          value={editValue}
          onIonInput={(e) => setEditValue(e.detail.value || '')}
          onIonBlur={handleSave}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          maxlength={maxLength}
          style={{
            '--padding-start': '4px',
            '--padding-end': '4px',
            fontSize: 'inherit',
          }}
        />
      </div>
    );
  }

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        height: '100%',
        cursor: 'text',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
        padding: '0 4px',
      }}
      onClick={handleStartEdit}
      title={currentValue || placeholder}
    >
      {currentValue || (
        <span style={{ color: 'var(--ion-color-medium)' }}>{placeholder}</span>
      )}
    </div>
  );
};

export default EditableTextCellRenderer;

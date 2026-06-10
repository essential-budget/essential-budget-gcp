import React, { useState, useRef, useEffect } from 'react';
import { IonLabel, IonList, IonItem, IonItemGroup } from '@ionic/react';
import { chevronDownOutline, chevronForwardOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import './ColorPicker.scss';
import clsx from 'clsx';
import colorGroups from './ColorGroups';
import { ColorShade } from './types';
import Popover from '@/core/components/Popover/Popover';

interface ColorPickerProps {
  label?: string;
  selectedColor: string;
  onColorChange: (color: string) => void;
  disabled?: boolean;
  id?: string;
}

const ColorPicker: React.FC<ColorPickerProps> = ({
  label,
  selectedColor,
  onColorChange,
  disabled = false,
  id,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [expandedGroup, setExpandedGroup] = useState<string | null>(null);
  const triggerRef = useRef<HTMLElement>(null);
  const listRef = useRef<HTMLIonListElement>(null);

  const triggerId =
    id || `color-picker-${label?.toLowerCase().replace(/\s+/g, '-')}`;

  useEffect(() => {
    if (expandedGroup && listRef.current) {
      // Double requestAnimationFrame ensures accurate DOM measurements after expansion:
      // 1st frame: Wait for DOM updates and CSS transitions to start
      // 2nd frame: Get final positions after layout is complete
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          const expandedItem = listRef.current?.querySelector(
            `[data-group-name="${expandedGroup}"]`,
          );
          if (!expandedItem) return;

          const itemTop = (expandedItem as HTMLElement).offsetTop;
          const scrollContainer = listRef.current?.closest('.popover-content');
          if (!scrollContainer) return;

          scrollContainer.scrollTo({
            top: itemTop - 8,
            behavior: 'smooth',
          });
        });
      });
    }
  }, [expandedGroup]);

  const ColorCircle: React.FC<{ color: string }> = ({ color }) => (
    <div
      className="color-picker-circle"
      style={{ backgroundColor: color }}
      role="presentation"
    />
  );

  const toggleGroup = (e: React.MouseEvent, groupName: string) => {
    e.preventDefault();
    e.stopPropagation();
    setExpandedGroup(expandedGroup === groupName ? null : groupName);
  };

  const getSelectedColorName = (): ColorShade => {
    for (const group of colorGroups) {
      if (group.base.name === selectedColor) {
        return group.base;
      }
      const shade = group.shades.find((s) => s.name === selectedColor);
      if (shade) {
        return shade;
      }
    }
    // If color not found in groups, return the color itself with a capitalized label
    const label = selectedColor
      ? selectedColor.charAt(0).toUpperCase() + selectedColor.slice(1)
      : 'Black';
    return {
      name: selectedColor || 'black',
      hex: selectedColor || '#000000',
      label,
    };
  };

  const handleColorSelect = (e: React.MouseEvent, color: string) => {
    e.preventDefault();
    onColorChange(color);
    setIsOpen(false);
    setExpandedGroup(null);
  };

  const handleClose = () => {
    setIsOpen(false);
    setExpandedGroup(null);
  };

  const handleToggle = () => {
    if (!disabled) {
      setIsOpen(!isOpen);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      handleToggle();
    } else if (e.key === 'Escape' && isOpen) {
      e.preventDefault();
      handleClose();
    }
  };

  return (
    <div className="color-picker">
      {label && (
        <IonLabel position="stacked" className="color-picker-label">
          {label}
        </IonLabel>
      )}

      <div
        id={triggerId}
        ref={triggerRef as React.RefObject<HTMLDivElement>}
        className={clsx('color-picker-select', disabled && 'disabled')}
        onClick={handleToggle}
        onKeyDown={handleKeyDown}
        tabIndex={disabled ? -1 : 0}
        style={{ position: 'relative' }}
        role="button"
        aria-haspopup="true"
        aria-expanded={isOpen}
        aria-disabled={disabled}
        aria-label={label || 'Select color'}
      >
        <div className="color-picker-preview">
          <ColorCircle color={selectedColor} />
          <span className="color-picker-name">
            {getSelectedColorName().label}
          </span>
        </div>
      </div>

      {!disabled && (
        <Popover
          isOpen={isOpen}
          onClose={handleClose}
          triggerRef={triggerRef}
          className="color-picker-popover"
          width={280}
          placement="bottom-start"
        >
          <IonList ref={listRef} lines="none">
            {colorGroups.map((group) => (
              <React.Fragment key={group.base.name}>
                <IonItem
                  button
                  detail={false}
                  className="color-group-item"
                  onClick={(e) => handleColorSelect(e, group.base.name)}
                  data-group-name={group.base.name}
                >
                  <ColorCircle color={group.base.name} />
                  <IonLabel>{group.base.label}</IonLabel>
                  <div
                    role="button"
                    className="expand-button"
                    onClick={(e) => toggleGroup(e, group.base.name)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      padding: '8px',
                    }}
                  >
                    <Icon
                      ionIcon={
                        expandedGroup === group.base.name
                          ? chevronDownOutline
                          : chevronForwardOutline
                      }
                      className="expand-icon"
                    />
                  </div>
                </IonItem>

                {expandedGroup === group.base.name && (
                  <IonItemGroup>
                    {group.shades.map((shade) => (
                      <IonItem
                        key={shade.name}
                        button
                        detail={false}
                        className="color-shade-item"
                        onClick={(e) => handleColorSelect(e, shade.name)}
                      >
                        <ColorCircle color={shade.name} />
                        <IonLabel>{shade.label}</IonLabel>
                      </IonItem>
                    ))}
                  </IonItemGroup>
                )}
              </React.Fragment>
            ))}
          </IonList>
        </Popover>
      )}
    </div>
  );
};

export default ColorPicker;

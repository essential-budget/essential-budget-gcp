import React, { useState, useMemo, useEffect } from 'react';
import {
  IonSearchbar,
  IonLabel,
  IonGrid,
  IonRow,
  IonCol,
  IonItem,
} from '@ionic/react';
import { Icon } from '@/core/components/Icon';
import {
  BudgetIcon,
  BudgetIcons,
} from '@/core/features/icons/config/BudgetIcons';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import './IconPicker.scss';
import { BudgetingIcons } from '@/core/features/icons/generated/BudgetingIcons';

interface IconPickerProps {
  label?: string;
  color: string;
  backgroundColor: string;
  selectedIcon?: BudgetIcon;
  disabled?: boolean;
  onIconChange: (icon: BudgetIcon) => void;
}

interface GroupedIcons {
  [key: string]: BudgetIcon[];
}

const IconPicker: React.FC<IconPickerProps> = ({
  label,
  color,
  backgroundColor,
  selectedIcon,
  disabled,
  onIconChange,
}) => {
  const [searchText, setSearchText] = useState('');
  const [isIconPickerOpen, setIsIconPickerOpen] = useState(false);
  const [tempIcon, setTempIcon] = useState<BudgetIcon | undefined>();

  useEffect(() => {
    if (selectedIcon) {
      const icon = BudgetIcons.find((i) => i.icon === selectedIcon.icon);
      setTempIcon(icon);
    } else {
      setTempIcon(undefined);
    }
  }, [selectedIcon]);

  const filteredAndGroupedIcons = useMemo(() => {
    const filtered = BudgetIcons.filter((icon) => {
      if (!searchText) return true;
      const searchLower = searchText.toLowerCase();
      return (
        icon.name.toLowerCase().includes(searchLower) ||
        icon.synonyms?.some((syn) => syn.toLowerCase().includes(searchLower)) ||
        false
      );
    });

    return filtered.reduce<GroupedIcons>((groups, icon) => {
      if (!icon.systemOnly) {
        const category = icon.category || 'Uncategorized';
        if (!groups[category]) {
          groups[category] = [];
        }
        groups[category].push(icon);
      }
      return groups;
    }, {});
  }, [searchText]);

  const handleOpen = () => {
    if (!disabled) {
      setSearchText('');
      setIsIconPickerOpen(true);
    }
  };

  const handleClose = () => {
    setSearchText('');
    setIsIconPickerOpen(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      handleOpen();
    }
  };

  const handleSave = () => {
    if (tempIcon) {
      onIconChange(tempIcon);
    }
    handleClose();
  };

  const handleSelectBuiltinIcon = (icon: BudgetIcon) => {
    setTempIcon(icon);
  };

  // Get preview display name
  const previewName = useMemo(() => {
    if (tempIcon) return tempIcon.name;
    if (selectedIcon) return selectedIcon.name;
    return 'None';
  }, [tempIcon, selectedIcon]);

  // Check if save should be disabled
  const saveDisabled = !tempIcon;

  return (
    <>
      <div
        className="icon-picker"
        onClick={handleOpen}
        onKeyDown={handleKeyDown}
        tabIndex={disabled ? -1 : 0}
        role="button"
        aria-label={label || 'Select icon'}
        aria-disabled={disabled}
      >
        {label && (
          <IonLabel position="stacked" className="icon-picker-label">
            {label}
          </IonLabel>
        )}
        <div className="icon-picker-preview">
          <Icon
            className="icon-picker-preview-icon"
            icon={
              selectedIcon
                ? (selectedIcon.icon as BudgetingIcons)
                : BudgetingIcons.Landmark
            }
            color={color}
            backgroundColor={backgroundColor}
            border={true}
            width="1.875rem"
          />
          <span className="icon-picker-name">{previewName}</span>
        </div>
      </div>

      <StandardModalLayout
        isOpen={isIconPickerOpen}
        onClose={handleClose}
        title="Select Icon"
        onSave={handleSave}
        saveDisabled={saveDisabled}
      >
        <div className="icon-picker-content">
          {/* Search Bar for Built-in Icons */}
          <IonItem lines="none" className="search-container">
            <IonSearchbar
              value={searchText}
              onIonInput={(e) => setSearchText(e.detail.value!)}
              placeholder="Search icons"
              debounce={0}
              className="ion-no-padding"
            />
          </IonItem>

          {/* Built-in Icons */}
          <div className="icon-grid-container">
            {Object.entries(filteredAndGroupedIcons).map(
                ([category, categoryIcons]) => (
                  <div key={category}>
                    <IonLabel color="medium" className="ion-padding-horizontal">
                      <h2>{category}</h2>
                    </IonLabel>

                    <IonGrid>
                      <IonRow>
                        {categoryIcons.map((icon) => (
                          <IonCol
                            size="1.5"
                            size-sm="1"
                            key={icon.name}
                            className="ion-text-center"
                            style={{ padding: 0 }}
                          >
                            <div
                              onClick={() => handleSelectBuiltinIcon(icon)}
                              className={`icon-wrapper ${
                                tempIcon?.icon === icon.icon ? 'selected-icon' : ''
                              }`}
                              title={icon.name}
                            >
                              <Icon
                                className="icon-picker-grid-icon"
                                icon={icon.icon as BudgetingIcons}
                                color={color}
                                backgroundColor={backgroundColor}
                                width="1.875rem"
                                border={true}
                              />
                            </div>
                          </IonCol>
                        ))}
                      </IonRow>
                    </IonGrid>
                  </div>
                ),
              )}
          </div>
        </div>
      </StandardModalLayout>
    </>
  );
};

export default IconPicker;

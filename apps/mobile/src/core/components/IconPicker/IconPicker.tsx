import React, { useState, useMemo } from 'react';
import {
  IonSearchbar,
  IonLabel,
  IonGrid,
  IonRow,
  IonCol,
  IonItem,
} from '@ionic/react';
import { BudgetIcon } from '@/core/components/BudgetIcon';
import {
  BudgetIcon as BudgetIconConfig,
  BudgetIcons,
} from '@/core/features/icons/config/BudgetIcons';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import FieldLabel from '@/core/components/FieldLabel';
import './IconPicker.scss';
import { BudgetingIcons } from '@/core/features/icons/generated/BudgetingIcons';

interface IconPickerProps {
  label?: string;
  color: string;
  selectedIcon?: BudgetIconConfig;
  disabled?: boolean;
  onIconChange: (icon: BudgetIconConfig) => void;
}

interface GroupedIcons {
  [key: string]: BudgetIconConfig[];
}

/** The catalog entry for the saved icon, so the grid can highlight it. */
function findCatalogIcon(
  icon: BudgetIconConfig | undefined,
): BudgetIconConfig | undefined {
  return icon ? BudgetIcons.find((i) => i.icon === icon.icon) : undefined;
}

/**
 * A field that shows the saved icon and opens a "Select Icon" dialog.
 *
 * Tapping a grid icon only marks it (`tempIcon`); nothing reaches the host
 * form until Save. The mark is a draft: it restarts from the saved icon on
 * every open and is dropped on any close without Save, so Cancel can never
 * leak a half-made choice into the next open.
 */
const IconPicker: React.FC<IconPickerProps> = ({
  label,
  color,
  selectedIcon,
  disabled,
  onIconChange,
}) => {
  const [searchText, setSearchText] = useState('');
  const [isIconPickerOpen, setIsIconPickerOpen] = useState(false);
  const [tempIcon, setTempIcon] = useState<BudgetIconConfig | undefined>();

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
      setTempIcon(findCatalogIcon(selectedIcon));
      setSearchText('');
      setIsIconPickerOpen(true);
    }
  };

  const closeModal = () => {
    setSearchText('');
    setIsIconPickerOpen(false);
  };

  // Every close that is not a Save: the Close button, Escape, the backdrop,
  // a swipe down. StandardModalLayout also calls this once the modal has
  // finished dismissing after a Save; by then the host has the saved icon,
  // so resetting to it is harmless.
  const handleCancel = () => {
    setTempIcon(findCatalogIcon(selectedIcon));
    closeModal();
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
    closeModal();
  };

  // The field shows what is saved on the host form, never the draft.
  const previewName = selectedIcon ? selectedIcon.name : 'None';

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
        {label && <FieldLabel label={label} required={false} />}
        <div className="icon-picker-preview">
          <BudgetIcon
            className="icon-picker-preview-icon"
            icon={
              selectedIcon
                ? (selectedIcon.icon as BudgetingIcons)
                : BudgetingIcons.Landmark
            }
            color={color}
          />
          <span className="icon-picker-name">{previewName}</span>
        </div>
      </div>

      <StandardModalLayout
        isOpen={isIconPickerOpen}
        onClose={handleCancel}
        title="Select Icon"
        onSave={handleSave}
        saveDisabled={!tempIcon}
        // Ionic moves the modal to ion-app when it presents, outside the
        // trigger's DOM, so the dialog's styles key off this class.
        className="icon-picker-modal"
      >
        <div className="icon-picker-content">
          <IonItem lines="none" className="search-container">
            <IonSearchbar
              value={searchText}
              onIonInput={(e) => setSearchText(e.detail.value ?? '')}
              placeholder="Search icons"
              debounce={0}
              className="ion-no-padding"
            />
          </IonItem>

          <div className="icon-grid-container">
            {Object.entries(filteredAndGroupedIcons).map(
              ([category, categoryIcons]) => (
                <div key={category}>
                  <IonLabel color="medium" className="ion-padding-horizontal">
                    <h2>{category}</h2>
                  </IonLabel>

                  <IonGrid>
                    <IonRow>
                      {categoryIcons.map((icon) => {
                        const isSelected = tempIcon?.icon === icon.icon;
                        return (
                          <IonCol
                            size="1.5"
                            size-sm="1"
                            key={icon.name}
                            className="ion-text-center"
                            style={{ padding: 0 }}
                          >
                            <button
                              type="button"
                              onClick={() => setTempIcon(icon)}
                              className={`icon-wrapper${
                                isSelected ? ' selected-icon' : ''
                              }`}
                              aria-pressed={isSelected}
                              aria-label={icon.name}
                              title={icon.name}
                            >
                              <BudgetIcon
                                icon={icon.icon as BudgetingIcons}
                                color={color}
                              />
                            </button>
                          </IonCol>
                        );
                      })}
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

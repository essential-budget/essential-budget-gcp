import React, { useState, useMemo, useRef, useEffect } from 'react';
import {
  IonList,
  IonItem,
  IonLabel,
  IonSearchbar,
} from '@ionic/react';
import { addOutline, checkmarkOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import { IconButton } from '@/core/components/IconButton';
import { BudgetIcon } from '@/core/components/BudgetIcon';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import './SelectionModal.scss';

export interface SelectionOption {
  id: string;
  label: string;
  icon?: string;
  sublabel?: string;
  color?: string;
  indent?: boolean;
}

export interface SelectionModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelect: (id: string) => void;
  title: string;
  options: SelectionOption[];
  selectedId?: string;
  iconColor?: string;
  showSearch?: boolean;
  searchPlaceholder?: string;
  emptyMessage?: string;
  /** Optional clear/none option shown at the top of the list */
  clearOption?: {
    id: string;
    label: string;
    icon?: string;
  };
  /** Optional callback to add a new item - shows + icon when provided */
  onAdd?: () => void;
}

export const SelectionModal: React.FC<SelectionModalProps> = ({
  isOpen,
  onClose,
  onSelect,
  title,
  options,
  selectedId,
  iconColor = 'var(--ion-color-primary)',
  showSearch = true,
  searchPlaceholder = 'Search...',
  emptyMessage = 'No options available',
  clearOption,
  onAdd,
}) => {
  const [searchText, setSearchText] = useState('');
  // eslint-disable-next-line no-undef
  const searchbarRef = useRef<HTMLIonSearchbarElement>(null);

  // Show search row if there are many options OR if onAdd is provided
  // Show search input if onAdd is provided (always) or if there are many options
  const shouldShowSearchRow = (showSearch && options.length > 5) || onAdd;
  const shouldShowSearchInput = showSearch && (options.length > 5 || onAdd);

  // Auto-focus search bar when modal opens
  useEffect(() => {
    if (isOpen && shouldShowSearchInput) {
      // Small delay to ensure modal animation completes
      const timer = setTimeout(() => {
        searchbarRef.current?.setFocus();
      }, 150);
      return () => clearTimeout(timer);
    }
  }, [isOpen, shouldShowSearchInput]);

  const filteredOptions = useMemo(() => {
    if (!searchText.trim()) {
      return options;
    }
    const search = searchText.toLowerCase();
    return options.filter(
      (opt) =>
        opt.label.toLowerCase().includes(search) ||
        opt.sublabel?.toLowerCase().includes(search),
    );
  }, [options, searchText]);

  const handleSelect = (id: string) => {
    onSelect(id);
    onClose();
    setSearchText('');
  };

  const handleClose = () => {
    onClose();
    setSearchText('');
  };

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={handleClose}
      title={title}
      className="selection-modal"
    >
      <div className="selection-modal__container">
        {shouldShowSearchRow && (
          <div className="selection-modal__search-row">
            {shouldShowSearchInput && (
              <IonSearchbar
                ref={searchbarRef}
                value={searchText}
                onIonInput={(e) => setSearchText(e.detail.value || '')}
                placeholder={searchPlaceholder}
                debounce={0}
                className="selection-modal__search"
              />
            )}
            {onAdd && (
              <IconButton
                ionIcon={addOutline}
                onClick={onAdd}
                ariaLabel="Add new"
                className="selection-modal__add-button"
              />
            )}
          </div>
        )}
          <IonList className="selection-modal__list">
            {/* Clear/None option */}
            {clearOption && !searchText.trim() && (
              <IonItem
                button
                onClick={() => handleSelect(clearOption.id)}
                className={`selection-modal__item ${
                  selectedId === clearOption.id || !selectedId ? 'selection-modal__item--selected' : ''
                }`}
                detail={false}
              >
                {clearOption.icon && (
                  <BudgetIcon
                    icon={clearOption.icon}
                    color="var(--ion-color-medium)"
                    slot="start"
                    className="selection-modal__icon"
                  />
                )}
                <IonLabel>
                  <h2>{clearOption.label}</h2>
                </IonLabel>
                {(selectedId === clearOption.id || !selectedId) && (
                  <Icon
                    ionIcon={checkmarkOutline}
                    slot="end"
                    color="var(--ion-color-primary)"
                    className="selection-modal__checkmark"
                  />
                )}
              </IonItem>
            )}
            {filteredOptions.length === 0 ? (
              <IonItem lines="none" className="selection-modal__empty">
                <IonLabel color="medium">{emptyMessage}</IonLabel>
              </IonItem>
            ) : (
              filteredOptions.map((option) => (
                <IonItem
                  key={option.id}
                  button
                  onClick={() => handleSelect(option.id)}
                  className={`selection-modal__item ${
                    selectedId === option.id ? 'selection-modal__item--selected' : ''
                  }`}
                  detail={false}
                  style={option.indent ? { marginLeft: '24px' } : undefined}
                >
                  {option.icon && (
                    <BudgetIcon
                      icon={option.icon}
                      color={option.color || iconColor}
                      slot="start"
                      className="selection-modal__icon"
                    />
                  )}
                  <IonLabel>
                    <h2>{option.label}</h2>
                    {option.sublabel && <p>{option.sublabel}</p>}
                  </IonLabel>
                  {selectedId === option.id && (
                    <Icon
                      ionIcon={checkmarkOutline}
                      slot="end"
                      color="var(--ion-color-primary)"
                      className="selection-modal__checkmark"
                    />
                  )}
                </IonItem>
              ))
            )}
          </IonList>
      </div>
    </StandardModalLayout>
  );
};

export default SelectionModal;

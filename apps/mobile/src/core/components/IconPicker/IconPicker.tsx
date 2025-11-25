import React, { useState, useMemo, useEffect } from 'react';
import {
  IonSearchbar,
  IonLabel,
  IonGrid,
  IonRow,
  IonCol,
  IonItem,
  IonSegment,
  IonSegmentButton,
  IonButton,
  IonIcon,
  IonSpinner,
  IonText,
} from '@ionic/react';
import { sparkles } from 'ionicons/icons';
import { Icon, CustomIcon } from '@/core/components/Icon';
import {
  BudgetIcon,
  BudgetIcons,
} from '@/core/features/icons/config/BudgetIcons';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import './IconPicker.scss';
import { BudgetingIcons } from '@/core/features/icons/generated/BudgetingIcons';
import { useCustomIcons } from '@/features/budget-tracker/hooks/useCustomIcons';
import { type CustomIcon as CustomIconType } from '@my-eb-app/shared';

interface IconPickerProps {
  label?: string;
  color: string;
  backgroundColor: string;
  selectedIcon?: BudgetIcon;
  /** Selected custom icon key (if using a custom icon) */
  selectedCustomIconKey?: string;
  disabled?: boolean;
  /** Budget ID - required for custom icons feature */
  budgetId?: string;
  /** Increment to trigger a refresh of custom icons */
  refreshKey?: number;
  onIconChange: (icon: BudgetIcon) => void;
  /** Called when a custom icon is selected */
  onCustomIconChange?: (iconKey: string, svg: string) => void;
  /** Called to open the AI icon generator */
  onOpenAIGenerator?: () => void;
}

interface GroupedIcons {
  [key: string]: BudgetIcon[];
}

type TabValue = 'builtin' | 'custom';

const IconPicker: React.FC<IconPickerProps> = ({
  label,
  color,
  backgroundColor,
  selectedIcon,
  selectedCustomIconKey,
  disabled,
  budgetId,
  refreshKey,
  onIconChange,
  onCustomIconChange,
  onOpenAIGenerator,
}) => {
  const [searchText, setSearchText] = useState('');
  const [isIconPickerOpen, setIsIconPickerOpen] = useState(false);
  const [tempIcon, setTempIcon] = useState<BudgetIcon | undefined>();
  const [tempCustomIcon, setTempCustomIcon] = useState<CustomIconType | undefined>();
  const [activeTab, setActiveTab] = useState<TabValue>('builtin');

  // Custom icons hook
  const {
    icons: customIcons,
    loading: customIconsLoading,
    error: customIconsError,
    canAddMore,
    refresh: refreshCustomIcons,
  } = useCustomIcons(budgetId);

  // Refresh custom icons when refreshKey changes (e.g., after AI icon creation)
  useEffect(() => {
    if (refreshKey !== undefined && refreshKey > 0) {
      refreshCustomIcons();
    }
  }, [refreshKey, refreshCustomIcons]);

  // Determine if we're showing a custom icon in the preview
  const isUsingCustomIcon = !!selectedCustomIconKey;
  const selectedCustomIcon = useMemo(() => {
    if (!selectedCustomIconKey) return undefined;
    return customIcons.find((icon) => icon.key === selectedCustomIconKey);
  }, [selectedCustomIconKey, customIcons]);

  useEffect(() => {
    if (selectedIcon) {
      const icon = BudgetIcons.find((i) => i.icon === selectedIcon.icon);
      setTempIcon(icon);
      setTempCustomIcon(undefined);
    } else if (selectedCustomIconKey) {
      setTempIcon(undefined);
      const customIcon = customIcons.find((i) => i.key === selectedCustomIconKey);
      setTempCustomIcon(customIcon);
    } else {
      setTempIcon(undefined);
      setTempCustomIcon(undefined);
    }
  }, [selectedIcon, selectedCustomIconKey, customIcons]);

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

  // Filter custom icons based on search
  const filteredCustomIcons = useMemo(() => {
    if (!searchText) return customIcons;
    const searchLower = searchText.toLowerCase();
    return customIcons.filter((icon) =>
      icon.nm.toLowerCase().includes(searchLower) ||
      icon.key.toLowerCase().includes(searchLower)
    );
  }, [customIcons, searchText]);

  // Group filtered custom icons by category
  const groupedCustomIcons = useMemo(() => {
    const groups: Record<string, CustomIconType[]> = {};
    for (const icon of filteredCustomIcons) {
      const category = icon.cat || 'Uncategorized';
      if (!groups[category]) {
        groups[category] = [];
      }
      groups[category].push(icon);
    }
    return groups;
  }, [filteredCustomIcons]);

  const handleOpen = () => {
    if (!disabled) {
      setSearchText('');
      // Set initial tab based on current selection
      if (isUsingCustomIcon) {
        setActiveTab('custom');
      } else {
        setActiveTab('builtin');
      }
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
    if (tempCustomIcon && onCustomIconChange) {
      onCustomIconChange(tempCustomIcon.key, tempCustomIcon.svg);
    } else if (tempIcon) {
      onIconChange(tempIcon);
    }
    handleClose();
  };

  const handleSelectBuiltinIcon = (icon: BudgetIcon) => {
    setTempIcon(icon);
    setTempCustomIcon(undefined);
  };

  const handleSelectCustomIcon = (icon: CustomIconType) => {
    setTempCustomIcon(icon);
    setTempIcon(undefined);
  };

  const handleOpenAIGenerator = () => {
    if (onOpenAIGenerator) {
      onOpenAIGenerator();
    }
  };

  // Get preview display name
  const previewName = useMemo(() => {
    if (tempCustomIcon) return tempCustomIcon.nm;
    if (tempIcon) return tempIcon.name;
    if (selectedCustomIcon) return selectedCustomIcon.nm;
    if (selectedIcon) return selectedIcon.name;
    return 'None';
  }, [tempIcon, tempCustomIcon, selectedIcon, selectedCustomIcon]);

  // Check if save should be disabled
  const saveDisabled = !tempIcon && !tempCustomIcon;

  // Show custom icons tab only when budgetId is provided
  const showCustomIconsTab = !!budgetId;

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
          {isUsingCustomIcon && selectedCustomIcon ? (
            <CustomIcon
              className="icon-picker-preview-icon"
              svg={selectedCustomIcon.svg}
              color={color}
              backgroundColor={backgroundColor}
              border={true}
              width="1.875rem"
            />
          ) : isUsingCustomIcon && (customIconsLoading || !selectedCustomIcon) ? (
            // Custom icon expected but still loading or not found - show spinner
            <div className="icon-picker-preview-icon icon-loading">
              <IonSpinner name="crescent" />
            </div>
          ) : (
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
          )}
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
          {/* Tabs - only show if custom icons are available */}
          {showCustomIconsTab && (
            <IonSegment
              value={activeTab}
              onIonChange={(e) => setActiveTab(e.detail.value as TabValue)}
              className="icon-picker-tabs"
            >
              <IonSegmentButton value="builtin">
                <IonLabel>Built-in Icons</IonLabel>
              </IonSegmentButton>
              <IonSegmentButton value="custom">
                <IonLabel>Custom Icons</IonLabel>
              </IonSegmentButton>
            </IonSegment>
          )}

          {/* Search Bar for Built-in Icons */}
          {activeTab === 'builtin' && (
            <IonItem lines="none" className="search-container">
              <IonSearchbar
                value={searchText}
                onIonInput={(e) => setSearchText(e.detail.value!)}
                placeholder="Search icons"
                debounce={0}
                className="ion-no-padding"
              />
            </IonItem>
          )}

          {/* Built-in Icons Tab */}
          {activeTab === 'builtin' && (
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
                                tempIcon?.icon === icon.icon && !tempCustomIcon
                                  ? 'selected-icon'
                                  : ''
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
          )}

          {/* Custom Icons Tab */}
          {activeTab === 'custom' && showCustomIconsTab && (
            <div className="icon-grid-container custom-icons-container">
              {/* Create Custom Icon Button */}
              <IonButton
                className="create-custom-icon-btn"
                fill="clear"
                onClick={handleOpenAIGenerator}
                disabled={!canAddMore}
              >
                <IonIcon icon={sparkles} slot="start" />
                Create with AI
              </IonButton>

              {/* Search Bar for Custom Icons - only show when icons exist */}
              {customIcons.length > 0 && (
                <IonItem lines="none" className="search-container custom-icons-search">
                  <IonSearchbar
                    value={searchText}
                    onIonInput={(e) => setSearchText(e.detail.value!)}
                    placeholder="Search custom icons"
                    debounce={0}
                    className="ion-no-padding"
                  />
                </IonItem>
              )}

              {/* Loading State */}
              {customIconsLoading && (
                <div className="custom-icons-loading">
                  <IonSpinner name="crescent" />
                  <IonText color="medium">Loading custom icons...</IonText>
                </div>
              )}

              {/* Error State */}
              {customIconsError && (
                <div className="custom-icons-error">
                  <IonText color="danger">{customIconsError}</IonText>
                  <IonButton size="small" fill="clear" onClick={refreshCustomIcons}>
                    Retry
                  </IonButton>
                </div>
              )}

              {/* Empty State - shown when no custom icons exist */}
              {!customIconsLoading && !customIconsError && customIcons.length === 0 && (
                <div className="custom-icons-empty">
                  <p>Your custom icons will appear here</p>
                </div>
              )}

              {/* Custom Icons Grid - grouped by category */}
              {!customIconsLoading && !customIconsError && filteredCustomIcons.length > 0 && (
                <>
                  {tempCustomIcon && (
                    <div className="selected-icon-header">
                      <span className="selected-icon-name">{tempCustomIcon.nm}</span>
                    </div>
                  )}
                  {Object.entries(groupedCustomIcons).map(([category, icons]) => (
                    <div key={category}>
                      <IonLabel color="medium" className="ion-padding-horizontal">
                        <h2>{category}</h2>
                      </IonLabel>
                      <IonGrid>
                        <IonRow>
                          {icons.map((icon) => (
                            <IonCol
                              size="2"
                              size-sm="1.5"
                              key={icon.id}
                              className="ion-text-center custom-icon-col"
                            >
                              <div
                                onClick={() => handleSelectCustomIcon(icon)}
                                className={`icon-wrapper custom-icon-wrapper ${
                                  tempCustomIcon?.id === icon.id
                                    ? 'selected-icon'
                                    : ''
                                }`}
                                title={icon.nm}
                              >
                                <CustomIcon
                                  svg={icon.svg}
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
                  ))}
                </>
              )}

              {/* No results message */}
              {!customIconsLoading && !customIconsError && searchText && filteredCustomIcons.length === 0 && customIcons.length > 0 && (
                <div className="custom-icons-empty">
                  <IonText color="medium">
                    <p>No custom icons match "{searchText}"</p>
                  </IonText>
                </div>
              )}
            </div>
          )}
        </div>
      </StandardModalLayout>
    </>
  );
};

export default IconPicker;

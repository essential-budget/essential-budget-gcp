/**
 * FontSelectionModal - Custom modal for selecting fonts with preview
 *
 * Shows fonts organized by category with each font displayed in its actual typeface.
 * Includes a custom Google Font autocomplete that searches the full Google Fonts catalog.
 */

import { useState, useEffect, useMemo } from 'react';
import {
  IonList,
  IonItem,
  IonLabel,
  IonSearchbar,
  IonButton,
  IonInput,
  IonItemDivider,
  IonSpinner,
} from '@ionic/react';
import { checkmarkOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import {
  FONT_PICKER_OPTIONS,
  getCategoryDisplayName,
  loadGoogleFonts,
  loadGoogleFont,
  type FontCategory,
} from '../utils/google-fonts-loader';
import { fontApiService } from '@/services/api/entities';
import './FontSelectionModal.scss';

// Font entry type
interface FontEntry {
  name: string;
  displayName: string;
}

// Categories type for filtering
type FontCategories = Record<string, readonly FontEntry[]>;

// Build flat list of all curated fonts
const ALL_CURATED_FONTS: string[] = Object.values(FONT_PICKER_OPTIONS).flatMap(
  (fonts) => fonts.map((f) => f.name),
);

interface FontSelectionModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelect: (fontName: string) => void;
  title: string;
  selectedFont?: string;
}

export function FontSelectionModal({
  isOpen,
  onClose,
  onSelect,
  title,
  selectedFont,
}: FontSelectionModalProps) {
  const [searchText, setSearchText] = useState('');
  const [customFontQuery, setCustomFontQuery] = useState('');
  const [showCustomInput, setShowCustomInput] = useState(false);
  const [searchResults, setSearchResults] = useState<string[]>([]);
  const [isSearching, setIsSearching] = useState(false);

  // Check if current font is a custom (non-curated) font
  const isCustomFont =
    selectedFont && !ALL_CURATED_FONTS.includes(selectedFont);

  // Initialize custom font field if current selection is custom
  useEffect(() => {
    if (isOpen && isCustomFont && selectedFont) {
      setCustomFontQuery(selectedFont);
      setShowCustomInput(true);
    }
  }, [isOpen, isCustomFont, selectedFont]);

  // Search for fonts as user types (debounced)
  useEffect(() => {
    const query = customFontQuery.trim();
    if (query.length < 2) {
      setSearchResults([]);
      setIsSearching(false);
      return;
    }

    setIsSearching(true);

    const timeoutId = setTimeout(async () => {
      try {
        const results = await fontApiService.searchFonts(query, 10);
        setSearchResults(results);
        // Preload fonts for preview
        if (results.length > 0) {
          loadGoogleFonts(results);
        }
      } catch {
        setSearchResults([]);
      } finally {
        setIsSearching(false);
      }
    }, 300);

    return () => clearTimeout(timeoutId);
  }, [customFontQuery]);

  // Preload all Google Fonts when modal opens
  useEffect(() => {
    if (isOpen) {
      const googleFonts = ALL_CURATED_FONTS.filter(
        (name) => !['system-ui', 'Georgia', 'monospace'].includes(name),
      );
      loadGoogleFonts(googleFonts);
    }
  }, [isOpen]);

  // Filter fonts based on search
  const filteredCategories: FontCategories = useMemo(() => {
    if (!searchText.trim()) {
      return FONT_PICKER_OPTIONS;
    }
    const search = searchText.toLowerCase();
    const result: FontCategories = {};

    for (const [category, fonts] of Object.entries(FONT_PICKER_OPTIONS)) {
      const filtered = fonts.filter(
        (f) =>
          f.name.toLowerCase().includes(search) ||
          f.displayName.toLowerCase().includes(search),
      );
      if (filtered.length > 0) {
        result[category] = filtered;
      }
    }
    return result;
  }, [searchText]);

  const handleSelect = (fontName: string) => {
    loadGoogleFont(fontName);
    onSelect(fontName);
    onClose();
    setSearchText('');
    setShowCustomInput(false);
    setCustomFontQuery('');
    setSearchResults([]);
  };

  const handleClose = () => {
    onClose();
    setSearchText('');
    setSearchResults([]);
    if (!isCustomFont) {
      setShowCustomInput(false);
      setCustomFontQuery('');
    }
  };

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={handleClose}
      title={title}
      className="font-selection-modal"
    >
      <div className="font-selection-modal__content">
        {/* Search bar */}
        <IonSearchbar
          value={searchText}
          onIonInput={(e) => setSearchText(e.detail.value || '')}
          placeholder="Search fonts..."
          debounce={0}
          className="font-selection-modal__search"
        />
        <IonList>
          {/* Custom Google Font autocomplete */}
          <IonItemDivider className="font-selection-modal__divider">
            Search All Google Fonts
          </IonItemDivider>
          {showCustomInput ? (
            <>
              <IonItem className="font-selection-modal__item" lines="none">
                <div className="font-selection-modal__autocomplete-section">
                  <div className="font-selection-modal__autocomplete-input-wrapper">
                    <IonInput
                      value={customFontQuery}
                      placeholder="Type to search fonts..."
                      onIonInput={(e) =>
                        setCustomFontQuery(e.detail.value || '')
                      }
                      className="font-selection-modal__autocomplete-input"
                      autofocus
                    />
                    {isSearching && (
                      <IonSpinner
                        name="crescent"
                        className="font-selection-modal__search-spinner"
                      />
                    )}
                    <IonButton
                      fill="clear"
                      size="small"
                      onClick={() => {
                        setShowCustomInput(false);
                        setCustomFontQuery('');
                        setSearchResults([]);
                      }}
                    >
                      Cancel
                    </IonButton>
                  </div>
                </div>
              </IonItem>
              {/* Search results dropdown */}
              {searchResults.length > 0 &&
                searchResults.map((font) => (
                  <IonItem
                    key={font}
                    button
                    onClick={() => handleSelect(font)}
                    className={`font-selection-modal__item font-selection-modal__autocomplete-result ${
                      selectedFont === font
                        ? 'font-selection-modal__item--selected'
                        : ''
                    }`}
                    detail={false}
                  >
                    <IonLabel>
                      <h2
                        className="font-selection-modal__font-preview"
                        style={{
                          fontFamily: `"${font}", system-ui, sans-serif`,
                        }}
                      >
                        {font}
                      </h2>
                    </IonLabel>
                    {selectedFont === font && (
                      <Icon
                        ionIcon={checkmarkOutline}
                        slot="end"
                        color="var(--ion-color-primary)"
                      />
                    )}
                  </IonItem>
                ))}
              {/* No results message */}
              {customFontQuery.trim().length >= 2 &&
                !isSearching &&
                searchResults.length === 0 && (
                  <IonItem className="font-selection-modal__item" lines="none">
                    <IonLabel color="medium">
                      <p>No fonts found matching "{customFontQuery}"</p>
                    </IonLabel>
                  </IonItem>
                )}
              {/* Hint message */}
              {customFontQuery.trim().length < 2 && (
                <IonItem className="font-selection-modal__item" lines="none">
                  <IonLabel color="medium">
                    <p>Type at least 2 characters to search</p>
                  </IonLabel>
                </IonItem>
              )}
            </>
          ) : (
            <IonItem
              button
              onClick={() => setShowCustomInput(true)}
              className={`font-selection-modal__item ${isCustomFont ? 'font-selection-modal__item--selected' : ''}`}
              detail={false}
            >
              <IonLabel>
                <h2>Search Google Fonts...</h2>
                <p>Access 1,700+ fonts from the full catalog</p>
              </IonLabel>
              {isCustomFont && (
                <Icon
                  ionIcon={checkmarkOutline}
                  slot="end"
                  color="var(--ion-color-primary)"
                />
              )}
            </IonItem>
          )}

          {/* Curated fonts by category */}
          {Object.entries(filteredCategories).map(([category, fonts]) => (
            <div key={category}>
              <IonItemDivider className="font-selection-modal__divider">
                {getCategoryDisplayName(category as FontCategory)}
              </IonItemDivider>
              {fonts.map((font) => (
                <IonItem
                  key={font.name}
                  button
                  onClick={() => handleSelect(font.name)}
                  className={`font-selection-modal__item ${
                    selectedFont === font.name
                      ? 'font-selection-modal__item--selected'
                      : ''
                  }`}
                  detail={false}
                >
                  <IonLabel>
                    <h2
                      className="font-selection-modal__font-preview"
                      style={{
                        fontFamily: `"${font.name}", system-ui, sans-serif`,
                      }}
                    >
                      {font.displayName}
                    </h2>
                  </IonLabel>
                  {selectedFont === font.name && (
                    <Icon
                      ionIcon={checkmarkOutline}
                      slot="end"
                      color="var(--ion-color-primary)"
                    />
                  )}
                </IonItem>
              ))}
            </div>
          ))}
        </IonList>
      </div>
    </StandardModalLayout>
  );
}

export default FontSelectionModal;

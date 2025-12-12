/**
 * FontSelectionModal - Custom modal for selecting fonts with preview
 *
 * Shows fonts organized by category with each font displayed in its actual typeface.
 * Includes a custom Google Font input option.
 */

import { useState, useMemo, useEffect } from 'react';
import {
  IonModal,
  IonHeader,
  IonToolbar,
  IonTitle,
  IonContent,
  IonList,
  IonItem,
  IonLabel,
  IonSearchbar,
  IonButtons,
  IonButton,
  IonIcon,
  IonInput,
  IonItemDivider,
} from '@ionic/react';
import { close, checkmark } from 'ionicons/icons';
import {
  FONT_PICKER_OPTIONS,
  getCategoryDisplayName,
  loadGoogleFonts,
  loadGoogleFont,
  type FontCategory,
} from '../utils/google-fonts-loader';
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
  fonts => fonts.map(f => f.name)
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
  const [customFont, setCustomFont] = useState('');
  const [showCustomInput, setShowCustomInput] = useState(false);

  // Check if current font is a custom (non-curated) font
  const isCustomFont = selectedFont && !ALL_CURATED_FONTS.includes(selectedFont);

  // Initialize custom font field if current selection is custom
  useEffect(() => {
    if (isOpen && isCustomFont && selectedFont) {
      setCustomFont(selectedFont);
      setShowCustomInput(true);
    }
  }, [isOpen, isCustomFont, selectedFont]);

  // Load custom font as user types (debounced) so preview works
  useEffect(() => {
    if (!customFont.trim()) return;

    const timeoutId = setTimeout(() => {
      loadGoogleFont(customFont.trim());
    }, 300);

    return () => clearTimeout(timeoutId);
  }, [customFont]);

  // Preload all Google Fonts when modal opens
  useEffect(() => {
    if (isOpen) {
      const googleFonts = ALL_CURATED_FONTS.filter(
        name => !['system-ui', 'Georgia', 'monospace'].includes(name)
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
        f => f.name.toLowerCase().includes(search) ||
             f.displayName.toLowerCase().includes(search)
      );
      if (filtered.length > 0) {
        result[category] = filtered;
      }
    }
    return result;
  }, [searchText]);

  const handleSelect = (fontName: string) => {
    onSelect(fontName);
    onClose();
    setSearchText('');
    setShowCustomInput(false);
  };

  const handleCustomFontSubmit = () => {
    if (customFont.trim()) {
      loadGoogleFont(customFont.trim());
      handleSelect(customFont.trim());
    }
  };

  const handleClose = () => {
    onClose();
    setSearchText('');
    if (!isCustomFont) {
      setShowCustomInput(false);
      setCustomFont('');
    }
  };

  return (
    <IonModal
      isOpen={isOpen}
      onDidDismiss={handleClose}
      className="font-selection-modal"
    >
      <IonHeader>
        <IonToolbar>
          <IonTitle>{title}</IonTitle>
          <IonButtons slot="end">
            <IonButton fill="clear" onClick={handleClose}>
              <IonIcon icon={close} />
            </IonButton>
          </IonButtons>
        </IonToolbar>
        <IonToolbar className="font-selection-modal__search-toolbar">
          <IonSearchbar
            value={searchText}
            onIonInput={(e) => setSearchText(e.detail.value || '')}
            placeholder="Search fonts..."
            debounce={0}
          />
        </IonToolbar>
      </IonHeader>

      <IonContent className="font-selection-modal__content">
        <IonList>
          {/* Custom Google Font option */}
          <IonItemDivider className="font-selection-modal__divider">
            Custom Google Font
          </IonItemDivider>
          <IonItem
            button={!showCustomInput}
            onClick={() => !showCustomInput && setShowCustomInput(true)}
            className={`font-selection-modal__item ${isCustomFont ? 'font-selection-modal__item--selected' : ''}`}
            detail={false}
          >
            {showCustomInput ? (
              <div className="font-selection-modal__custom-input-section">
                <div className="font-selection-modal__custom-input-wrapper">
                  <IonInput
                    value={customFont}
                    placeholder="Enter Google Font name..."
                    onIonInput={(e) => setCustomFont(e.detail.value || '')}
                    onKeyDown={(e) => e.key === 'Enter' && handleCustomFontSubmit()}
                    className="font-selection-modal__custom-input"
                  />
                  <IonButton
                    size="small"
                    onClick={handleCustomFontSubmit}
                    disabled={!customFont.trim()}
                  >
                    Apply
                  </IonButton>
                </div>
                {/* Live preview of custom font */}
                {customFont.trim() && (
                  <p
                    className="font-selection-modal__custom-preview"
                    style={{ fontFamily: `"${customFont.trim()}", system-ui, sans-serif` }}
                  >
                    The quick brown fox jumps over the lazy dog
                  </p>
                )}
              </div>
            ) : (
              <IonLabel>
                <h2>Enter font name...</h2>
                <p>Use any font from Google Fonts (case-sensitive)</p>
              </IonLabel>
            )}
            {isCustomFont && !showCustomInput && (
              <IonIcon icon={checkmark} slot="end" color="primary" />
            )}
          </IonItem>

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
                    selectedFont === font.name ? 'font-selection-modal__item--selected' : ''
                  }`}
                  detail={false}
                >
                  <IonLabel>
                    <h2
                      className="font-selection-modal__font-preview"
                      style={{ fontFamily: `"${font.name}", system-ui, sans-serif` }}
                    >
                      {font.displayName}
                    </h2>
                  </IonLabel>
                  {selectedFont === font.name && (
                    <IonIcon icon={checkmark} slot="end" color="primary" />
                  )}
                </IonItem>
              ))}
            </div>
          ))}
        </IonList>
      </IonContent>
    </IonModal>
  );
}

export default FontSelectionModal;

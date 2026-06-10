/**
 * ThemeColorsEditor - Shared theme colors editing component
 *
 * Used by both ThemeEditModal (manual) and AIThemeCreationModal (AI-assisted)
 * Contains:
 * - Font selection (curated list + custom Google Font input via modal)
 * - Light/Dark mode segment toggle
 * - Color groups (Background, Text, Borders, Primary, Secondary, Tertiary, Semantic, Grid, Palette)
 */

import { useCallback, useState } from 'react';
import {
  IonItem,
  IonLabel,
  IonList,
  IonSegment,
  IonSegmentButton,
  IonAccordionGroup,
  IonAccordion,
  IonRange,
} from '@ionic/react';
import { chevronForwardOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import FieldLabel from '@/core/components/FieldLabel';
import { HexColorInput } from './tabs/HexColorInput';
import { FontSelectionModal } from './FontSelectionModal';
import type {
  ThemeData,
  ColorPalette,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { loadGoogleFont } from '../utils/google-fonts-loader';
import './ThemeColorsEditor.scss';

type VariantMode = 'light' | 'dark';

// Color group definitions with labels
const COLOR_GROUPS = {
  background: {
    label: 'Background & Surface',
    colors: [
      {
        key: 'background',
        label: 'Page Background',
        desc: 'Main page background',
      },
      {
        key: 'backgroundAlt',
        label: 'Background Alt',
        desc: 'Cards and elevated surfaces',
      },
      {
        key: 'surface',
        label: 'Toolbar & Header',
        desc: 'Toolbar and header background',
      },
      {
        key: 'surfaceAlt',
        label: 'Surface Alt',
        desc: 'Secondary surface color',
      },
    ],
  },
  text: {
    label: 'Text Colors',
    colors: [
      { key: 'text', label: 'Primary Text', desc: 'Main content text' },
      {
        key: 'textSecondary',
        label: 'Secondary Text',
        desc: 'Less prominent text',
      },
      { key: 'textMuted', label: 'Muted Text', desc: 'Disabled or hint text' },
      {
        key: 'textInverse',
        label: 'Inverse Text',
        desc: 'Text on dark backgrounds',
      },
    ],
  },
  border: {
    label: 'Borders & Dividers',
    colors: [
      { key: 'border', label: 'Border', desc: 'Standard borders' },
      { key: 'borderLight', label: 'Light Border', desc: 'Subtle dividers' },
      {
        key: 'borderFocus',
        label: 'Focus Ring',
        desc: 'Input focus indicator',
      },
    ],
  },
  primary: {
    label: 'Primary Brand',
    colors: [
      { key: 'primary', label: 'Primary', desc: 'Main brand color' },
      {
        key: 'primaryContrast',
        label: 'Primary Text',
        desc: 'Text on primary color',
      },
      {
        key: 'primaryShade',
        label: 'Primary Shade',
        desc: 'Darker variant for hover',
      },
      {
        key: 'primaryTint',
        label: 'Primary Tint',
        desc: 'Lighter variant for backgrounds',
      },
    ],
  },
  secondary: {
    label: 'Secondary Brand',
    colors: [
      { key: 'secondary', label: 'Secondary', desc: 'Accent color' },
      {
        key: 'secondaryContrast',
        label: 'Secondary Text',
        desc: 'Text on secondary color',
      },
    ],
  },
  tertiary: {
    label: 'Tertiary Brand',
    colors: [
      { key: 'tertiary', label: 'Tertiary', desc: 'Additional accent' },
      {
        key: 'tertiaryContrast',
        label: 'Tertiary Text',
        desc: 'Text on tertiary color',
      },
    ],
  },
  semantic: {
    label: 'Status Colors',
    colors: [
      { key: 'success', label: 'Success', desc: 'Positive actions and income' },
      {
        key: 'successContrast',
        label: 'Success Text',
        desc: 'Text on success color',
      },
      { key: 'warning', label: 'Warning', desc: 'Caution indicators' },
      {
        key: 'warningContrast',
        label: 'Warning Text',
        desc: 'Text on warning color',
      },
      { key: 'danger', label: 'Danger', desc: 'Errors and negative amounts' },
      {
        key: 'dangerContrast',
        label: 'Danger Text',
        desc: 'Text on danger color',
      },
      { key: 'info', label: 'Info', desc: 'Informational messages' },
      { key: 'infoContrast', label: 'Info Text', desc: 'Text on info color' },
      {
        key: 'disabled',
        label: 'Disabled',
        desc: 'Disabled elements background',
      },
      {
        key: 'disabledContrast',
        label: 'Disabled Text',
        desc: 'Text on disabled elements',
      },
    ],
  },
} as const;

// Grid layout color definitions
const GRID_COLORS = [
  { key: 'row', label: 'Row', desc: 'Default row background' },
  {
    key: 'rowAlt',
    label: 'Alternating Row',
    desc: 'Every other row background',
  },
  {
    key: 'rowBorder',
    label: 'Row Border',
    desc: 'Horizontal lines between rows',
  },
  { key: 'col', label: 'Column', desc: 'Default column background' },
  {
    key: 'colAlt',
    label: 'Alternating Column',
    desc: 'Every other column background',
  },
  {
    key: 'colBorder',
    label: 'Column Border',
    desc: 'Vertical lines between columns',
  },
] as const;

interface ThemeColorsEditorProps {
  themeData: ThemeData;
  onThemeDataChange: (themeData: ThemeData) => void;
  variantMode: VariantMode;
  onVariantModeChange: (mode: VariantMode) => void;
  disabled?: boolean;
}

// Font type for the selector
type FontType = 'heading' | 'body';

// Font type labels for display
const FONT_TYPE_LABELS: Record<
  FontType,
  { label: string; description: string }
> = {
  heading: {
    label: 'Heading Font',
    description: 'Titles, headers, card titles',
  },
  body: {
    label: 'Body Font',
    description: 'Labels, descriptions, numbers, grid values',
  },
};

// Size and weight property keys for each font type
const FONT_SIZE_KEYS: Record<FontType, 'headingSize' | 'bodySize'> = {
  heading: 'headingSize',
  body: 'bodySize',
};

const FONT_WEIGHT_KEYS: Record<FontType, 'headingWeight' | 'bodyWeight'> = {
  heading: 'headingWeight',
  body: 'bodyWeight',
};

export function ThemeColorsEditor({
  themeData,
  onThemeDataChange,
  variantMode,
  onVariantModeChange,
  disabled = false,
}: ThemeColorsEditorProps) {
  const currentVariant = themeData[variantMode];
  const colors = currentVariant?.colors;
  // Typography may be missing on partially-formed theme data (e.g., legacy or
  // seed entries). Fall back to an empty object so getters degrade to defaults
  // rather than crashing the whole editor.
  const typography = themeData.light?.typography ?? {};

  // Track which font picker modal is open
  const [fontModalOpen, setFontModalOpen] = useState<FontType | null>(null);

  // Get font for each type
  const getFont = (type: FontType): string => {
    return typography[type] || 'system-ui';
  };

  // Get font size for each type (percentage, default 100)
  const getFontSize = (type: FontType): number => {
    const sizeKey = FONT_SIZE_KEYS[type];
    return typography[sizeKey] ?? 100;
  };

  // Get font weight for each type (default 400)
  const getFontWeight = (type: FontType): number => {
    const weightKey = FONT_WEIGHT_KEYS[type];
    return typography[weightKey] ?? 400;
  };

  // Color change handler for palette colors
  const handleColorsChange = useCallback(
    (variant: VariantMode, colorUpdates: Partial<ColorPalette>) => {
      onThemeDataChange({
        ...themeData,
        [variant]: {
          ...themeData[variant],
          colors: {
            ...themeData[variant].colors,
            ...colorUpdates,
          },
        },
      });
    },
    [themeData, onThemeDataChange],
  );

  // Single color change handler
  const handleColorChange = useCallback(
    (colorKey: string, value: string) => {
      handleColorsChange(variantMode, { [colorKey]: value });
    },
    [variantMode, handleColorsChange],
  );

  // Palette color change handler
  const handlePaletteColorChange = useCallback(
    (index: number, value: string) => {
      const currentPalette = colors?.palette;
      if (!currentPalette) return;
      const newPalette = [...currentPalette];
      newPalette[index] = value;
      handleColorsChange(variantMode, { palette: newPalette });
    },
    [variantMode, colors, handleColorsChange],
  );

  // Grid layout color change handler
  const handleGridColorChange = useCallback(
    (gridKey: string, value: string) => {
      onThemeDataChange({
        ...themeData,
        [variantMode]: {
          ...themeData[variantMode],
          grid: {
            ...themeData[variantMode].grid,
            [gridKey]: value,
          },
        },
      });
    },
    [variantMode, themeData, onThemeDataChange],
  );

  // Font change handler - applies to both light and dark variants
  const handleFontChange = useCallback(
    (fontType: FontType, font: string) => {
      // Load the font if it's a Google Font
      loadGoogleFont(font);

      onThemeDataChange({
        ...themeData,
        light: {
          ...themeData.light,
          typography: {
            ...themeData.light.typography,
            [fontType]: font,
          },
        },
        dark: {
          ...themeData.dark,
          typography: {
            ...themeData.dark.typography,
            [fontType]: font,
          },
        },
      });
    },
    [themeData, onThemeDataChange],
  );

  // Font size change handler - applies to both light and dark variants
  const handleFontSizeChange = useCallback(
    (fontType: FontType, size: number) => {
      const sizeKey = FONT_SIZE_KEYS[fontType];
      onThemeDataChange({
        ...themeData,
        light: {
          ...themeData.light,
          typography: {
            ...themeData.light.typography,
            [sizeKey]: size,
          },
        },
        dark: {
          ...themeData.dark,
          typography: {
            ...themeData.dark.typography,
            [sizeKey]: size,
          },
        },
      });
    },
    [themeData, onThemeDataChange],
  );

  // Font weight change handler - applies to both light and dark variants
  const handleFontWeightChange = useCallback(
    (fontType: FontType, weight: number) => {
      const weightKey = FONT_WEIGHT_KEYS[fontType];
      onThemeDataChange({
        ...themeData,
        light: {
          ...themeData.light,
          typography: {
            ...themeData.light.typography,
            [weightKey]: weight,
          },
        },
        dark: {
          ...themeData.dark,
          typography: {
            ...themeData.dark.typography,
            [weightKey]: weight,
          },
        },
      });
    },
    [themeData, onThemeDataChange],
  );

  // Render font selector that opens the font selection modal
  const renderFontSelector = (fontType: FontType) => {
    const { label, description } = FONT_TYPE_LABELS[fontType];
    const currentFont = getFont(fontType);
    const currentSize = getFontSize(fontType);
    const currentWeight = getFontWeight(fontType);

    return (
      <div key={fontType} className="font-selector-group">
        <IonItem
          button
          onClick={() => !disabled && setFontModalOpen(fontType)}
          className="font-selector-item"
          detail={false}
          disabled={disabled}
        >
          <div style={{ width: '100%' }}>
            <FieldLabel label={label} />
            <h2
              className="font-value"
              style={{ fontFamily: `"${currentFont}", system-ui, sans-serif` }}
            >
              {currentFont}
            </h2>
            <p className="font-description">{description}</p>
          </div>
          <Icon
            ionIcon={chevronForwardOutline}
            slot="end"
            color="var(--ion-color-medium)"
          />
        </IonItem>

        {/* Font Size Control */}
        <div className="font-adjustment-row">
          <span className="font-adjustment-label">Size</span>
          <IonRange
            min={75}
            max={125}
            step={5}
            value={currentSize}
            disabled={disabled}
            onIonChange={(e) =>
              handleFontSizeChange(fontType, e.detail.value as number)
            }
            className="font-adjustment-range"
          />
          <span className="font-adjustment-value">{currentSize}%</span>
        </div>

        {/* Font Weight Control */}
        <div className="font-adjustment-row">
          <span className="font-adjustment-label">Weight</span>
          <IonRange
            min={100}
            max={900}
            step={100}
            value={currentWeight}
            disabled={disabled}
            onIonChange={(e) =>
              handleFontWeightChange(fontType, e.detail.value as number)
            }
            className="font-adjustment-range"
          />
          <span className="font-adjustment-value">{currentWeight}</span>
        </div>
      </div>
    );
  };

  return (
    <div className="theme-colors-editor">
      {/* Font Selection */}
      <div className="font-section">
        {renderFontSelector('heading')}
        {renderFontSelector('body')}
      </div>

      {/* Colors Section */}
      <div className="colors-section">
        {/* Light/Dark mode toggle */}
        <IonSegment
          value={variantMode}
          onIonChange={(e) =>
            onVariantModeChange(e.detail.value as VariantMode)
          }
          className="variant-segment"
        >
          <IonSegmentButton value="light">
            <IonLabel>Light</IonLabel>
          </IonSegmentButton>
          <IonSegmentButton value="dark">
            <IonLabel>Dark</IonLabel>
          </IonSegmentButton>
        </IonSegment>

        {/* Color groups */}
        <IonAccordionGroup multiple className="theme-accordion-group">
          {Object.entries(COLOR_GROUPS).map(([groupKey, group]) => (
            <IonAccordion key={groupKey} value={groupKey}>
              <IonItem slot="header" className="accordion-header">
                <IonLabel>{group.label}</IonLabel>
              </IonItem>
              <div slot="content" className="color-group-content">
                <IonList lines="none">
                  {group.colors.map(({ key, label, desc }) => (
                    <IonItem key={key} className="color-item">
                      <HexColorInput
                        label={label}
                        desc={desc}
                        value={
                          (colors?.[key as keyof ColorPalette] as string) ||
                          '#000000'
                        }
                        onChange={(value) => handleColorChange(key, value)}
                        disabled={disabled}
                      />
                    </IonItem>
                  ))}
                </IonList>
              </div>
            </IonAccordion>
          ))}

          {/* Grid colors */}
          <IonAccordion value="grid">
            <IonItem slot="header" className="accordion-header">
              <IonLabel>Grid Colors</IonLabel>
            </IonItem>
            <div slot="content" className="color-group-content">
              <IonList lines="none">
                {GRID_COLORS.map(({ key, label, desc }) => (
                  <IonItem key={key} className="color-item">
                    <HexColorInput
                      label={label}
                      desc={desc}
                      value={
                        (currentVariant?.grid?.[
                          key as keyof typeof currentVariant.grid
                        ] as string) || '#000000'
                      }
                      onChange={(value) => handleGridColorChange(key, value)}
                      disabled={disabled}
                    />
                  </IonItem>
                ))}
              </IonList>
            </div>
          </IonAccordion>

          {/* Palette colors */}
          <IonAccordion value="palette">
            <IonItem slot="header" className="accordion-header">
              <IonLabel>Category & Chart Colors</IonLabel>
            </IonItem>
            <div slot="content" className="color-group-content">
              <IonList lines="none">
                {/* Income color */}
                <IonItem className="color-item">
                  <HexColorInput
                    label="Income"
                    desc="All income categories"
                    value={colors?.income || '#10b981'}
                    onChange={(value) => handleColorChange('income', value)}
                    disabled={disabled}
                  />
                </IonItem>
                {/* Palette colors */}
                {colors?.palette?.map((color: string, index: number) => (
                  <IonItem key={index} className="color-item">
                    <HexColorInput
                      label={`Palette ${index + 1}`}
                      desc="Category icons, chart segments, account colors"
                      value={color}
                      onChange={(value) =>
                        handlePaletteColorChange(index, value)
                      }
                      disabled={disabled}
                    />
                  </IonItem>
                ))}
              </IonList>
            </div>
          </IonAccordion>
        </IonAccordionGroup>
      </div>

      {/* Font Selection Modal */}
      <FontSelectionModal
        isOpen={fontModalOpen !== null}
        onClose={() => setFontModalOpen(null)}
        onSelect={(font) =>
          fontModalOpen && handleFontChange(fontModalOpen, font)
        }
        title={
          fontModalOpen ? FONT_TYPE_LABELS[fontModalOpen].label : 'Select Font'
        }
        selectedFont={fontModalOpen ? getFont(fontModalOpen) : undefined}
      />
    </div>
  );
}

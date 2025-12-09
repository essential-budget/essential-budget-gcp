/**
 * ColorsTab - Theme color palette editor
 *
 * Features:
 * - Light/Dark mode toggle
 * - Grouped color sections (Primary, Semantic, Backgrounds, etc.)
 * - Hex color inputs for each color
 * - AI color generation button (premium)
 */

import { useState, useCallback } from 'react';
import {
  IonSegment,
  IonSegmentButton,
  IonLabel,
  IonButton,
  IonIcon,
  IonSpinner,
  IonAccordionGroup,
  IonAccordion,
  IonItem,
  IonList,
} from '@ionic/react';
import { sparklesOutline } from 'ionicons/icons';
import { HexColorInput } from './HexColorInput';
import type { ThemeData, ColorPalette } from '@my-eb-app/shared/schemas/budget-tracker';
import './ColorsTab.scss';

interface ColorsTabProps {
  themeData: ThemeData | null;
  onColorsChange: (variant: 'lt' | 'dk', colors: Partial<ColorPalette>) => void;
  onGenerateColors?: (description: string) => Promise<void>;
  isOwner: boolean;
  isPremium: boolean;
  isGenerating?: boolean;
}

type VariantMode = 'lt' | 'dk';

// Color group definitions with labels
const COLOR_GROUPS = {
  primary: {
    label: 'Primary Colors',
    colors: [
      { key: 'pri', label: 'Primary' },
      { key: 'priC', label: 'Primary Contrast' },
      { key: 'priS', label: 'Primary Shade' },
      { key: 'priT', label: 'Primary Tint' },
    ],
  },
  secondary: {
    label: 'Secondary Colors',
    colors: [
      { key: 'sec', label: 'Secondary' },
      { key: 'secC', label: 'Secondary Contrast' },
    ],
  },
  tertiary: {
    label: 'Tertiary Colors',
    colors: [
      { key: 'ter', label: 'Tertiary' },
      { key: 'terC', label: 'Tertiary Contrast' },
    ],
  },
  semantic: {
    label: 'Semantic Colors',
    colors: [
      { key: 'suc', label: 'Success' },
      { key: 'sucC', label: 'Success Contrast' },
      { key: 'wrn', label: 'Warning' },
      { key: 'wrnC', label: 'Warning Contrast' },
      { key: 'dng', label: 'Danger' },
      { key: 'dngC', label: 'Danger Contrast' },
      { key: 'inf', label: 'Info' },
      { key: 'infC', label: 'Info Contrast' },
    ],
  },
  background: {
    label: 'Background Colors',
    colors: [
      { key: 'bg', label: 'Background' },
      { key: 'bgAlt', label: 'Background Alt' },
      { key: 'srf', label: 'Surface' },
      { key: 'srfAlt', label: 'Surface Alt' },
    ],
  },
  text: {
    label: 'Text Colors',
    colors: [
      { key: 'txt', label: 'Text' },
      { key: 'txtSec', label: 'Text Secondary' },
      { key: 'txtMut', label: 'Text Muted' },
      { key: 'txtInv', label: 'Text Inverse' },
    ],
  },
  border: {
    label: 'Border Colors',
    colors: [
      { key: 'brd', label: 'Border' },
      { key: 'brdLt', label: 'Border Light' },
      { key: 'brdFcs', label: 'Border Focus' },
    ],
  },
} as const;

export function ColorsTab({
  themeData,
  onColorsChange,
  onGenerateColors,
  isOwner,
  isPremium,
  isGenerating = false,
}: ColorsTabProps) {
  const [variantMode, setVariantMode] = useState<VariantMode>('lt');

  const currentVariant = themeData?.[variantMode];
  const colors = currentVariant?.clr;

  const handleColorChange = useCallback(
    (colorKey: string, value: string) => {
      onColorsChange(variantMode, { [colorKey]: value });
    },
    [variantMode, onColorsChange],
  );

  const handleChartColorChange = useCallback(
    (index: number, value: string) => {
      if (!colors?.chrt) return;
      const newChartColors = [...colors.chrt];
      newChartColors[index] = value;
      onColorsChange(variantMode, { chrt: newChartColors });
    },
    [variantMode, colors?.chrt, onColorsChange],
  );

  const handleGenerateClick = useCallback(async () => {
    if (onGenerateColors) {
      await onGenerateColors('Generate a cohesive color palette');
    }
  }, [onGenerateColors]);

  if (!themeData) {
    return (
      <div className="colors-tab-empty">
        <p>Save the theme first to customize colors.</p>
      </div>
    );
  }

  return (
    <div className="colors-tab">
      {/* Light/Dark mode toggle */}
      <div className="variant-toggle">
        <IonSegment
          value={variantMode}
          onIonChange={(e) => setVariantMode(e.detail.value as VariantMode)}
        >
          <IonSegmentButton value="lt">
            <IonLabel>Light</IonLabel>
          </IonSegmentButton>
          <IonSegmentButton value="dk">
            <IonLabel>Dark</IonLabel>
          </IonSegmentButton>
        </IonSegment>

        {isPremium && isOwner && onGenerateColors && (
          <IonButton
            fill="outline"
            size="small"
            onClick={handleGenerateClick}
            disabled={isGenerating}
          >
            {isGenerating ? (
              <IonSpinner name="crescent" />
            ) : (
              <>
                <IonIcon slot="start" icon={sparklesOutline} />
                AI Colors
              </>
            )}
          </IonButton>
        )}
      </div>

      {/* Color groups */}
      <IonAccordionGroup multiple>
        {Object.entries(COLOR_GROUPS).map(([groupKey, group]) => (
          <IonAccordion key={groupKey} value={groupKey}>
            <IonItem slot="header" color="light">
              <IonLabel>{group.label}</IonLabel>
            </IonItem>
            <div slot="content" className="color-group-content">
              <IonList lines="none">
                {group.colors.map(({ key, label }) => (
                  <IonItem key={key} className="color-item">
                    <HexColorInput
                      label={label}
                      value={colors?.[key as keyof ColorPalette] as string || '#000000'}
                      onChange={(value) => handleColorChange(key, value)}
                      disabled={!isOwner}
                    />
                  </IonItem>
                ))}
              </IonList>
            </div>
          </IonAccordion>
        ))}

        {/* Chart colors */}
        <IonAccordion value="chart">
          <IonItem slot="header" color="light">
            <IonLabel>Chart Colors</IonLabel>
          </IonItem>
          <div slot="content" className="color-group-content">
            <IonList lines="none">
              {colors?.chrt?.map((color, index) => (
                <IonItem key={index} className="color-item">
                  <HexColorInput
                    label={`Chart ${index + 1}`}
                    value={color}
                    onChange={(value) => handleChartColorChange(index, value)}
                    disabled={!isOwner}
                  />
                </IonItem>
              ))}
            </IonList>
          </div>
        </IonAccordion>
      </IonAccordionGroup>
    </div>
  );
}

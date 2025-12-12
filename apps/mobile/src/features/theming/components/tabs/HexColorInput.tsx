/**
 * HexColorInput - Hex color picker for theme editing
 *
 * Features:
 * - Color swatch preview
 * - Hex input with validation
 * - Native color picker fallback
 */

import { useState, useCallback, useRef, useEffect } from 'react';
import { IonInput, IonLabel } from '@ionic/react';
import './HexColorInput.scss';

interface HexColorInputProps {
  label: string;
  desc?: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}

const HEX_REGEX = /^#[0-9A-Fa-f]{6}$/;

export function HexColorInput({
  label,
  desc,
  value,
  onChange,
  disabled = false,
}: HexColorInputProps) {
  const [inputValue, setInputValue] = useState(value);
  const colorInputRef = useRef<HTMLInputElement>(null);

  // Sync inputValue when value prop changes (e.g., after AI generation)
  useEffect(() => {
    setInputValue(value);
  }, [value]);

  const handleInputChange = useCallback(
    (newValue: string) => {
      // Allow typing without #
      let normalized = newValue.trim();
      if (!normalized.startsWith('#') && normalized.length > 0) {
        normalized = `#${normalized}`;
      }

      setInputValue(normalized);

      // Only call onChange if valid hex
      if (HEX_REGEX.test(normalized)) {
        onChange(normalized);
      }
    },
    [onChange],
  );

  const handleSwatchClick = useCallback(() => {
    if (!disabled && colorInputRef.current) {
      colorInputRef.current.click();
    }
  }, [disabled]);

  const handleNativeColorChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const newValue = e.target.value.toUpperCase();
      setInputValue(newValue);
      onChange(newValue);
    },
    [onChange],
  );

  const handleBlur = useCallback(() => {
    // Reset to valid value on blur if invalid
    if (!HEX_REGEX.test(inputValue)) {
      setInputValue(value);
    }
  }, [inputValue, value]);

  return (
    <div className="hex-color-input">
      <div className="hex-color-label-wrapper">
        <IonLabel className="hex-color-label">{label}</IonLabel>
        {desc && <span className="hex-color-desc">{desc}</span>}
      </div>
      <div className="hex-color-controls">
        <button
          type="button"
          className="color-swatch"
          style={{ backgroundColor: value }}
          onClick={handleSwatchClick}
          disabled={disabled}
          aria-label={`Pick color for ${label}`}
        >
          <input
            ref={colorInputRef}
            type="color"
            value={value}
            onChange={handleNativeColorChange}
            className="native-color-input"
            disabled={disabled}
          />
        </button>
        <IonInput
          value={inputValue}
          onIonInput={(e) => handleInputChange(e.detail.value || '')}
          onIonBlur={handleBlur}
          placeholder="#000000"
          maxlength={7}
          disabled={disabled}
          className="hex-input"
        />
      </div>
    </div>
  );
}

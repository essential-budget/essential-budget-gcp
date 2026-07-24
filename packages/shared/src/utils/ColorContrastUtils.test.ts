import { describe, expect, it } from 'vitest';
import {
  darkenColor,
  ensureContrastRatio,
  ensureIconContrast,
  getAccessibleTextColor,
  getContrastRatio,
  getDefaultIconColor,
  getRelativeLuminance,
  hasUniversalContrast,
  hexToRgb,
  isLightBackground,
  lightenColor,
} from './ColorContrastUtils';

describe('ColorContrastUtils', () => {
  it('parses short hex and every supported opaque CSS color form', () => {
    expect(hexToRgb('#abc')).toEqual({ r: 170, g: 187, b: 204 });
    expect(hexToRgb('coral')).toEqual({ r: 255, g: 127, b: 80 });
    expect(hexToRgb('rgb(10, 20, 30)')).toEqual({ r: 10, g: 20, b: 30 });
    expect(hexToRgb('hsl(0, 100%, 50%)')).toEqual({ r: 255, g: 0, b: 0 });
    expect(() => hexToRgb('not-a-color')).toThrow('Invalid CSS color');
  });

  it('calculates WCAG luminance and canonical contrast ratios', () => {
    expect(getRelativeLuminance(0, 0, 0)).toBe(0);
    expect(getRelativeLuminance(255, 255, 255)).toBe(1);
    expect(getContrastRatio('#000000', '#FFFFFF')).toBe(21);
    expect(getContrastRatio('white', 'black')).toBe(21);
    expect(getContrastRatio('rgb(0, 0, 0)', 'hsl(0, 0%, 100%)')).toBe(21);
  });

  it('composites alpha colors before calculating contrast', () => {
    expect(getContrastRatio('rgba(0, 0, 0, 0.5)', '#FFFFFF')).toBeCloseTo(4);
    expect(getContrastRatio('#00000000', '#000000')).toBe(1);
    expect(isLightBackground('rgba(0, 0, 0, 0)')).toBe(true);
  });

  it('adjusts colors and selects accessible defaults', () => {
    expect(darkenColor('#808080', 50)).toBe('#404040');
    expect(lightenColor('#000000', 50)).toBe('#808080');
    expect(ensureIconContrast('#FFFFFF', '#FFFFFF')).not.toBe('#FFFFFF');
    expect(ensureIconContrast('#000000', '#FFFFFF')).toBe('#000000');
    expect(getDefaultIconColor('#FFFFFF')).toBe('#000000');
    expect(getDefaultIconColor('#000000')).toBe('#FFFFFF');
    expect(getAccessibleTextColor('#AAAAAA', '#FFFFFF')).toBe('#000000');
    expect(getAccessibleTextColor('#000000', '#FFFFFF')).toBe('#000000');
    expect(hasUniversalContrast('#777777')).toBe(true);
    expect(hasUniversalContrast('#FFFFFF')).toBe(false);
  });

  describe('ensureContrastRatio', () => {
    it('leaves a compliant pair untouched', () => {
      expect(ensureContrastRatio('#000000', '#FFFFFF')).toBe('#000000');
    });

    it('always reaches the target, including from a dead end', () => {
      // Mid-greys are the hard case: the foreground is already at the end of
      // its range, so nudging alone cannot get there.
      const backgrounds = [
        '#FFFFFF',
        '#000000',
        '#767676',
        '#808080',
        '#7F7F7F',
        '#1F4B7A',
        '#FDBA74',
      ];
      const foregrounds = ['#000000', '#FFFFFF', '#808080', '#7F7F7F'];
      for (const background of backgrounds) {
        for (const foreground of foregrounds) {
          const repaired = ensureContrastRatio(foreground, background);
          expect(getContrastRatio(repaired, background)).toBeGreaterThanOrEqual(
            4.5,
          );
        }
      }
    });

    it('honours a caller-supplied ratio', () => {
      const repaired = ensureContrastRatio('#767676', '#FFFFFF', 7);
      expect(getContrastRatio(repaired, '#FFFFFF')).toBeGreaterThanOrEqual(7);
    });
  });
});

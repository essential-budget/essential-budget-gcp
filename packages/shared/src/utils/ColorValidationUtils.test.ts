import { describe, it, expect } from 'vitest';
import {
  isValidHtmlColor,
  isHexColor,
  isCssNamedColor,
  isRgbColor,
  isHslColor,
  normalizeHexColor,
  htmlColorToHex,
  rgbToHex,
  hslToHex,
  cssNameToHex,
  CSS_NAMED_COLORS,
} from './ColorValidationUtils';

describe('ColorValidationUtils', () => {
  // =========================================================================
  // isHexColor
  // =========================================================================
  describe('isHexColor', () => {
    describe('valid hex colors', () => {
      it('should accept 3-digit hex colors', () => {
        expect(isHexColor('#FFF')).toBe(true);
        expect(isHexColor('#000')).toBe(true);
        expect(isHexColor('#abc')).toBe(true);
        expect(isHexColor('#ABC')).toBe(true);
        expect(isHexColor('#123')).toBe(true);
      });

      it('should accept 6-digit hex colors', () => {
        expect(isHexColor('#FFFFFF')).toBe(true);
        expect(isHexColor('#000000')).toBe(true);
        expect(isHexColor('#abcdef')).toBe(true);
        expect(isHexColor('#ABCDEF')).toBe(true);
        expect(isHexColor('#123456')).toBe(true);
        expect(isHexColor('#FF5733')).toBe(true);
      });

      it('should accept 8-digit hex colors (with alpha)', () => {
        expect(isHexColor('#FFFFFFFF')).toBe(true);
        expect(isHexColor('#00000000')).toBe(true);
        expect(isHexColor('#FF573380')).toBe(true);
        expect(isHexColor('#4A403A08')).toBe(true);
      });

      it('should handle whitespace', () => {
        expect(isHexColor('  #FFF  ')).toBe(true);
        expect(isHexColor('\t#FFFFFF\n')).toBe(true);
      });
    });

    describe('invalid hex colors', () => {
      it('should reject colors without hash', () => {
        expect(isHexColor('FFF')).toBe(false);
        expect(isHexColor('FFFFFF')).toBe(false);
      });

      it('should reject invalid lengths', () => {
        expect(isHexColor('#F')).toBe(false);
        expect(isHexColor('#FF')).toBe(false);
        // #FFFF is valid (4-digit RGBA shorthand)
        expect(isHexColor('#FFFFF')).toBe(false);
        expect(isHexColor('#FFFFFFF')).toBe(false);
        expect(isHexColor('#FFFFFFFFF')).toBe(false);
      });

      it('should accept 4-digit hex colors (RGBA shorthand)', () => {
        expect(isHexColor('#FFFF')).toBe(true);
        expect(isHexColor('#0000')).toBe(true);
        expect(isHexColor('#abcd')).toBe(true);
        expect(isHexColor('#F00F')).toBe(true);
      });

      it('should reject invalid characters', () => {
        expect(isHexColor('#GGG')).toBe(false);
        expect(isHexColor('#GGGGGG')).toBe(false);
        expect(isHexColor('#XYZ123')).toBe(false);
        expect(isHexColor('#12345G')).toBe(false);
      });

      it('should reject empty and invalid strings', () => {
        expect(isHexColor('')).toBe(false);
        expect(isHexColor('#')).toBe(false);
        expect(isHexColor('red')).toBe(false);
        expect(isHexColor('rgb(255,0,0)')).toBe(false);
      });
    });
  });

  // =========================================================================
  // isCssNamedColor
  // =========================================================================
  describe('isCssNamedColor', () => {
    describe('valid CSS named colors', () => {
      it('should accept basic colors', () => {
        expect(isCssNamedColor('red')).toBe(true);
        expect(isCssNamedColor('blue')).toBe(true);
        expect(isCssNamedColor('green')).toBe(true);
        expect(isCssNamedColor('black')).toBe(true);
        expect(isCssNamedColor('white')).toBe(true);
      });

      it('should accept extended colors', () => {
        expect(isCssNamedColor('coral')).toBe(true);
        expect(isCssNamedColor('salmon')).toBe(true);
        expect(isCssNamedColor('rebeccapurple')).toBe(true);
        expect(isCssNamedColor('dodgerblue')).toBe(true);
      });

      it('should accept special values', () => {
        expect(isCssNamedColor('transparent')).toBe(true);
      });

      it('should be case-insensitive', () => {
        expect(isCssNamedColor('RED')).toBe(true);
        expect(isCssNamedColor('Red')).toBe(true);
        expect(isCssNamedColor('rEd')).toBe(true);
        expect(isCssNamedColor('CORAL')).toBe(true);
      });

      it('should handle whitespace', () => {
        expect(isCssNamedColor('  red  ')).toBe(true);
        expect(isCssNamedColor('\tblue\n')).toBe(true);
      });

      it('should accept gray/grey variants', () => {
        expect(isCssNamedColor('gray')).toBe(true);
        expect(isCssNamedColor('grey')).toBe(true);
        expect(isCssNamedColor('darkgray')).toBe(true);
        expect(isCssNamedColor('darkgrey')).toBe(true);
      });
    });

    describe('invalid CSS named colors', () => {
      it('should reject invalid color names', () => {
        expect(isCssNamedColor('notacolor')).toBe(false);
        expect(isCssNamedColor('bluish')).toBe(false);
        expect(isCssNamedColor('lightblueish')).toBe(false);
      });

      it('should reject hex and other formats', () => {
        expect(isCssNamedColor('#FFF')).toBe(false);
        expect(isCssNamedColor('rgb(255,0,0)')).toBe(false);
      });

      it('should reject empty strings', () => {
        expect(isCssNamedColor('')).toBe(false);
      });
    });
  });

  // =========================================================================
  // isRgbColor
  // =========================================================================
  describe('isRgbColor', () => {
    describe('valid rgb() colors', () => {
      it('should accept standard rgb values', () => {
        expect(isRgbColor('rgb(255, 0, 0)')).toBe(true);
        expect(isRgbColor('rgb(0, 255, 0)')).toBe(true);
        expect(isRgbColor('rgb(0, 0, 255)')).toBe(true);
        expect(isRgbColor('rgb(128, 128, 128)')).toBe(true);
      });

      it('should accept rgb with no spaces', () => {
        expect(isRgbColor('rgb(255,0,0)')).toBe(true);
        expect(isRgbColor('rgb(0,128,255)')).toBe(true);
      });

      it('should accept rgb with extra spaces', () => {
        expect(isRgbColor('rgb(  255  ,  0  ,  0  )')).toBe(true);
      });

      it('should accept percentage values', () => {
        expect(isRgbColor('rgb(100%, 0%, 0%)')).toBe(true);
        expect(isRgbColor('rgb(50%, 50%, 50%)')).toBe(true);
      });

      it('should accept boundary values', () => {
        expect(isRgbColor('rgb(0, 0, 0)')).toBe(true);
        expect(isRgbColor('rgb(255, 255, 255)')).toBe(true);
      });

      it('should be case-insensitive', () => {
        expect(isRgbColor('RGB(255, 0, 0)')).toBe(true);
        expect(isRgbColor('Rgb(255, 0, 0)')).toBe(true);
      });
    });

    describe('valid rgba() colors', () => {
      it('should accept rgba with decimal alpha', () => {
        expect(isRgbColor('rgba(255, 0, 0, 0.5)')).toBe(true);
        expect(isRgbColor('rgba(74, 64, 58, 0.03)')).toBe(true);
        expect(isRgbColor('rgba(0, 0, 0, 1)')).toBe(true);
        expect(isRgbColor('rgba(255, 255, 255, 0)')).toBe(true);
      });

      it('should accept rgba with percentage alpha', () => {
        expect(isRgbColor('rgba(255, 0, 0, 50%)')).toBe(true);
        expect(isRgbColor('rgba(0, 0, 0, 100%)')).toBe(true);
        expect(isRgbColor('rgba(255, 255, 255, 0%)')).toBe(true);
      });

      it('should accept rgba with no spaces', () => {
        expect(isRgbColor('rgba(255,0,0,0.5)')).toBe(true);
      });

      it('should be case-insensitive', () => {
        expect(isRgbColor('RGBA(255, 0, 0, 0.5)')).toBe(true);
        expect(isRgbColor('Rgba(255, 0, 0, 0.5)')).toBe(true);
      });
    });

    describe('invalid rgb/rgba colors', () => {
      it('should reject values out of range', () => {
        expect(isRgbColor('rgb(256, 0, 0)')).toBe(false);
        expect(isRgbColor('rgb(-1, 0, 0)')).toBe(false);
        expect(isRgbColor('rgb(0, 300, 0)')).toBe(false);
      });

      it('should reject percentages out of range', () => {
        expect(isRgbColor('rgb(101%, 0%, 0%)')).toBe(false);
      });

      it('should reject alpha out of range', () => {
        expect(isRgbColor('rgba(255, 0, 0, 1.5)')).toBe(false);
        expect(isRgbColor('rgba(255, 0, 0, -0.1)')).toBe(false);
        expect(isRgbColor('rgba(255, 0, 0, 101%)')).toBe(false);
      });

      it('should reject malformed syntax', () => {
        expect(isRgbColor('rgb(255 0 0)')).toBe(false); // Missing commas
        expect(isRgbColor('rgb(255, 0)')).toBe(false); // Missing value
        expect(isRgbColor('rgb(255, 0, 0, 0.5, 1)')).toBe(false); // Extra value
        expect(isRgbColor('rgb255, 0, 0)')).toBe(false); // Missing parenthesis
      });

      it('should reject non-rgb formats', () => {
        expect(isRgbColor('#FF0000')).toBe(false);
        expect(isRgbColor('red')).toBe(false);
        expect(isRgbColor('hsl(0, 100%, 50%)')).toBe(false);
      });

      it('should reject empty strings', () => {
        expect(isRgbColor('')).toBe(false);
      });
    });
  });

  // =========================================================================
  // isHslColor
  // =========================================================================
  describe('isHslColor', () => {
    describe('valid hsl() colors', () => {
      it('should accept standard hsl values', () => {
        expect(isHslColor('hsl(0, 100%, 50%)')).toBe(true);
        expect(isHslColor('hsl(120, 100%, 50%)')).toBe(true);
        expect(isHslColor('hsl(240, 100%, 50%)')).toBe(true);
        expect(isHslColor('hsl(360, 0%, 0%)')).toBe(true);
      });

      it('should accept hsl with no spaces', () => {
        expect(isHslColor('hsl(0,100%,50%)')).toBe(true);
      });

      it('should accept hsl with extra spaces', () => {
        expect(isHslColor('hsl(  0  ,  100%  ,  50%  )')).toBe(true);
      });

      it('should accept decimal hue values', () => {
        expect(isHslColor('hsl(180.5, 50%, 50%)')).toBe(true);
      });

      it('should accept decimal saturation and lightness', () => {
        expect(isHslColor('hsl(0, 50.5%, 25.5%)')).toBe(true);
      });

      it('should accept boundary values', () => {
        expect(isHslColor('hsl(0, 0%, 0%)')).toBe(true);
        expect(isHslColor('hsl(360, 100%, 100%)')).toBe(true);
      });

      it('should be case-insensitive', () => {
        expect(isHslColor('HSL(0, 100%, 50%)')).toBe(true);
        expect(isHslColor('Hsl(0, 100%, 50%)')).toBe(true);
      });
    });

    describe('valid hsla() colors', () => {
      it('should accept hsla with decimal alpha', () => {
        expect(isHslColor('hsla(0, 100%, 50%, 0.5)')).toBe(true);
        expect(isHslColor('hsla(120, 50%, 50%, 0.3)')).toBe(true);
        expect(isHslColor('hsla(0, 0%, 0%, 1)')).toBe(true);
        expect(isHslColor('hsla(360, 100%, 100%, 0)')).toBe(true);
      });

      it('should accept hsla with percentage alpha', () => {
        expect(isHslColor('hsla(0, 100%, 50%, 50%)')).toBe(true);
        expect(isHslColor('hsla(0, 100%, 50%, 100%)')).toBe(true);
        expect(isHslColor('hsla(0, 100%, 50%, 0%)')).toBe(true);
      });

      it('should be case-insensitive', () => {
        expect(isHslColor('HSLA(0, 100%, 50%, 0.5)')).toBe(true);
        expect(isHslColor('Hsla(0, 100%, 50%, 0.5)')).toBe(true);
      });
    });

    describe('invalid hsl/hsla colors', () => {
      it('should reject hue out of range', () => {
        expect(isHslColor('hsl(361, 100%, 50%)')).toBe(false);
        expect(isHslColor('hsl(-1, 100%, 50%)')).toBe(false);
      });

      it('should reject saturation out of range', () => {
        expect(isHslColor('hsl(0, 101%, 50%)')).toBe(false);
        expect(isHslColor('hsl(0, -1%, 50%)')).toBe(false);
      });

      it('should reject lightness out of range', () => {
        expect(isHslColor('hsl(0, 100%, 101%)')).toBe(false);
        expect(isHslColor('hsl(0, 100%, -1%)')).toBe(false);
      });

      it('should reject alpha out of range', () => {
        expect(isHslColor('hsla(0, 100%, 50%, 1.5)')).toBe(false);
        expect(isHslColor('hsla(0, 100%, 50%, -0.1)')).toBe(false);
        expect(isHslColor('hsla(0, 100%, 50%, 101%)')).toBe(false);
      });

      it('should reject missing percentage signs', () => {
        expect(isHslColor('hsl(0, 100, 50)')).toBe(false);
        expect(isHslColor('hsl(0, 100%, 50)')).toBe(false);
      });

      it('should reject non-hsl formats', () => {
        expect(isHslColor('#FF0000')).toBe(false);
        expect(isHslColor('red')).toBe(false);
        expect(isHslColor('rgb(255, 0, 0)')).toBe(false);
      });

      it('should reject empty strings', () => {
        expect(isHslColor('')).toBe(false);
      });
    });
  });

  // =========================================================================
  // isValidHtmlColor (unified validation)
  // =========================================================================
  describe('isValidHtmlColor', () => {
    it('should accept all valid hex colors', () => {
      expect(isValidHtmlColor('#FFF')).toBe(true);
      expect(isValidHtmlColor('#FFFFFF')).toBe(true);
      expect(isValidHtmlColor('#FFFFFFFF')).toBe(true);
    });

    it('should accept all valid CSS named colors', () => {
      expect(isValidHtmlColor('red')).toBe(true);
      expect(isValidHtmlColor('coral')).toBe(true);
      expect(isValidHtmlColor('transparent')).toBe(true);
    });

    it('should accept all valid rgb/rgba colors', () => {
      expect(isValidHtmlColor('rgb(255, 0, 0)')).toBe(true);
      expect(isValidHtmlColor('rgba(74, 64, 58, 0.03)')).toBe(true);
    });

    it('should accept all valid hsl/hsla colors', () => {
      expect(isValidHtmlColor('hsl(0, 100%, 50%)')).toBe(true);
      expect(isValidHtmlColor('hsla(120, 50%, 50%, 0.3)')).toBe(true);
    });

    it('should reject invalid colors', () => {
      expect(isValidHtmlColor('notacolor')).toBe(false);
      expect(isValidHtmlColor('#GGG')).toBe(false);
      expect(isValidHtmlColor('rgb(300, 0, 0)')).toBe(false);
      expect(isValidHtmlColor('')).toBe(false);
    });

    it('should handle the problematic AI color that was failing', () => {
      // This was the actual color from the gcloud logs that failed before
      expect(isValidHtmlColor('rgba(74, 64, 58, 0.03)')).toBe(true);
    });
  });

  // =========================================================================
  // normalizeHexColor
  // =========================================================================
  describe('normalizeHexColor', () => {
    it('should expand 3-digit to 6-digit', () => {
      expect(normalizeHexColor('#FFF')).toBe('#FFFFFF');
      expect(normalizeHexColor('#000')).toBe('#000000');
      expect(normalizeHexColor('#abc')).toBe('#AABBCC');
      expect(normalizeHexColor('#123')).toBe('#112233');
    });

    it('should expand 4-digit to 8-digit', () => {
      expect(normalizeHexColor('#FFFF')).toBe('#FFFFFFFF');
      expect(normalizeHexColor('#0000')).toBe('#00000000');
      expect(normalizeHexColor('#abcd')).toBe('#AABBCCDD');
    });

    it('should uppercase 6-digit colors', () => {
      expect(normalizeHexColor('#ffffff')).toBe('#FFFFFF');
      expect(normalizeHexColor('#abcdef')).toBe('#ABCDEF');
    });

    it('should uppercase 8-digit colors', () => {
      expect(normalizeHexColor('#ffffffff')).toBe('#FFFFFFFF');
      expect(normalizeHexColor('#abcdef12')).toBe('#ABCDEF12');
    });

    it('should return null for invalid hex colors', () => {
      expect(normalizeHexColor('FFF')).toBeNull();
      expect(normalizeHexColor('#GGG')).toBeNull();
      expect(normalizeHexColor('red')).toBeNull();
      expect(normalizeHexColor('')).toBeNull();
    });

    it('should handle whitespace', () => {
      expect(normalizeHexColor('  #FFF  ')).toBe('#FFFFFF');
    });
  });

  // =========================================================================
  // rgbToHex
  // =========================================================================
  describe('rgbToHex', () => {
    describe('rgb() conversion', () => {
      it('should convert basic rgb to hex', () => {
        expect(rgbToHex('rgb(255, 0, 0)')).toBe('#FF0000');
        expect(rgbToHex('rgb(0, 255, 0)')).toBe('#00FF00');
        expect(rgbToHex('rgb(0, 0, 255)')).toBe('#0000FF');
      });

      it('should convert mid-range values', () => {
        expect(rgbToHex('rgb(128, 128, 128)')).toBe('#808080');
        expect(rgbToHex('rgb(74, 64, 58)')).toBe('#4A403A');
      });

      it('should convert boundary values', () => {
        expect(rgbToHex('rgb(0, 0, 0)')).toBe('#000000');
        expect(rgbToHex('rgb(255, 255, 255)')).toBe('#FFFFFF');
      });

      it('should convert percentage values', () => {
        expect(rgbToHex('rgb(100%, 0%, 0%)')).toBe('#FF0000');
        expect(rgbToHex('rgb(50%, 50%, 50%)')).toBe('#808080');
      });
    });

    describe('rgba() conversion', () => {
      it('should convert rgba with full opacity to 6-digit hex', () => {
        expect(rgbToHex('rgba(255, 0, 0, 1)')).toBe('#FF0000');
      });

      it('should convert rgba with transparency to 8-digit hex', () => {
        expect(rgbToHex('rgba(255, 0, 0, 0.5)')).toBe('#FF000080');
        expect(rgbToHex('rgba(255, 0, 0, 0)')).toBe('#FF000000');
      });

      it('should convert the problematic AI color correctly', () => {
        // rgba(74, 64, 58, 0.03) -> 0.03 * 255 = 7.65 -> 8 -> 08 in hex
        expect(rgbToHex('rgba(74, 64, 58, 0.03)')).toBe('#4A403A08');
      });

      it('should convert percentage alpha', () => {
        expect(rgbToHex('rgba(255, 0, 0, 50%)')).toBe('#FF000080');
        expect(rgbToHex('rgba(255, 0, 0, 100%)')).toBe('#FF0000');
      });
    });

    it('should return null for invalid rgb colors', () => {
      expect(rgbToHex('rgb(300, 0, 0)')).toBeNull();
      expect(rgbToHex('#FF0000')).toBeNull();
      expect(rgbToHex('red')).toBeNull();
      expect(rgbToHex('')).toBeNull();
    });
  });

  // =========================================================================
  // hslToHex
  // =========================================================================
  describe('hslToHex', () => {
    describe('hsl() conversion', () => {
      it('should convert primary colors', () => {
        expect(hslToHex('hsl(0, 100%, 50%)')).toBe('#FF0000'); // Red
        expect(hslToHex('hsl(120, 100%, 50%)')).toBe('#00FF00'); // Green
        expect(hslToHex('hsl(240, 100%, 50%)')).toBe('#0000FF'); // Blue
      });

      it('should convert grayscale (saturation 0)', () => {
        expect(hslToHex('hsl(0, 0%, 0%)')).toBe('#000000'); // Black
        expect(hslToHex('hsl(0, 0%, 100%)')).toBe('#FFFFFF'); // White
        expect(hslToHex('hsl(0, 0%, 50%)')).toBe('#808080'); // Gray
      });

      it('should convert various hues', () => {
        expect(hslToHex('hsl(60, 100%, 50%)')).toBe('#FFFF00'); // Yellow
        expect(hslToHex('hsl(180, 100%, 50%)')).toBe('#00FFFF'); // Cyan
        expect(hslToHex('hsl(300, 100%, 50%)')).toBe('#FF00FF'); // Magenta
      });

      it('should convert with different saturation/lightness', () => {
        // Lower saturation = more gray
        const desaturated = hslToHex('hsl(0, 50%, 50%)');
        expect(desaturated).toBeDefined();
        // Lower lightness = darker
        const darker = hslToHex('hsl(0, 100%, 25%)');
        expect(darker).toBe('#800000');
      });
    });

    describe('hsla() conversion', () => {
      it('should convert hsla with full opacity to 6-digit hex', () => {
        expect(hslToHex('hsla(0, 100%, 50%, 1)')).toBe('#FF0000');
      });

      it('should convert hsla with transparency to 8-digit hex', () => {
        expect(hslToHex('hsla(0, 100%, 50%, 0.5)')).toBe('#FF000080');
        expect(hslToHex('hsla(0, 100%, 50%, 0)')).toBe('#FF000000');
      });

      it('should convert percentage alpha', () => {
        expect(hslToHex('hsla(120, 100%, 50%, 50%)')).toBe('#00FF0080');
      });

      it('should convert complex hsla values', () => {
        const result = hslToHex('hsla(120, 50%, 50%, 0.3)');
        expect(result).toBeDefined();
        expect(result).toMatch(/^#[0-9A-F]{8}$/);
      });
    });

    it('should return null for invalid hsl colors', () => {
      expect(hslToHex('hsl(400, 100%, 50%)')).toBeNull();
      expect(hslToHex('#FF0000')).toBeNull();
      expect(hslToHex('red')).toBeNull();
      expect(hslToHex('')).toBeNull();
    });
  });

  // =========================================================================
  // htmlColorToHex (unified conversion)
  // =========================================================================
  describe('htmlColorToHex', () => {
    it('should convert CSS named colors', () => {
      expect(htmlColorToHex('red')).toBe('#FF0000');
      expect(htmlColorToHex('blue')).toBe('#0000FF');
      expect(htmlColorToHex('transparent')).toBe('#00000000');
      expect(htmlColorToHex('coral')).toBe('#FF7F50');
    });

    it('should be case-insensitive for named colors', () => {
      expect(htmlColorToHex('RED')).toBe('#FF0000');
      expect(htmlColorToHex('Red')).toBe('#FF0000');
    });

    it('should normalize hex colors', () => {
      expect(htmlColorToHex('#fff')).toBe('#FFFFFF');
      expect(htmlColorToHex('#FF0000')).toBe('#FF0000');
      expect(htmlColorToHex('#ff000080')).toBe('#FF000080');
    });

    it('should convert rgb/rgba colors', () => {
      expect(htmlColorToHex('rgb(255, 0, 0)')).toBe('#FF0000');
      expect(htmlColorToHex('rgba(255, 0, 0, 0.5)')).toBe('#FF000080');
      expect(htmlColorToHex('rgba(74, 64, 58, 0.03)')).toBe('#4A403A08');
    });

    it('should convert hsl/hsla colors', () => {
      expect(htmlColorToHex('hsl(0, 100%, 50%)')).toBe('#FF0000');
      expect(htmlColorToHex('hsla(0, 100%, 50%, 0.5)')).toBe('#FF000080');
    });

    it('should return null for invalid colors', () => {
      expect(htmlColorToHex('notacolor')).toBeNull();
      expect(htmlColorToHex('#GGG')).toBeNull();
      expect(htmlColorToHex('')).toBeNull();
    });

    it('should handle whitespace', () => {
      expect(htmlColorToHex('  red  ')).toBe('#FF0000');
      expect(htmlColorToHex('  #FFF  ')).toBe('#FFFFFF');
    });
  });

  // =========================================================================
  // cssNameToHex
  // =========================================================================
  describe('cssNameToHex', () => {
    it('should convert CSS named colors to hex', () => {
      expect(cssNameToHex('red')).toBe('#FF0000');
      expect(cssNameToHex('blue')).toBe('#0000FF');
      expect(cssNameToHex('green')).toBe('#008000');
    });

    it('should be case-insensitive', () => {
      expect(cssNameToHex('RED')).toBe('#FF0000');
      expect(cssNameToHex('Red')).toBe('#FF0000');
    });

    it('should return null for non-named colors', () => {
      expect(cssNameToHex('#FF0000')).toBeNull();
      expect(cssNameToHex('rgb(255,0,0)')).toBeNull();
      expect(cssNameToHex('notacolor')).toBeNull();
    });

    it('should handle whitespace', () => {
      expect(cssNameToHex('  red  ')).toBe('#FF0000');
    });
  });

  // =========================================================================
  // CSS_NAMED_COLORS constant
  // =========================================================================
  describe('CSS_NAMED_COLORS', () => {
    it('should contain all basic colors', () => {
      expect(CSS_NAMED_COLORS['black']).toBe('#000000');
      expect(CSS_NAMED_COLORS['white']).toBe('#FFFFFF');
      expect(CSS_NAMED_COLORS['red']).toBe('#FF0000');
      expect(CSS_NAMED_COLORS['green']).toBe('#008000');
      expect(CSS_NAMED_COLORS['blue']).toBe('#0000FF');
    });

    it('should contain transparent', () => {
      expect(CSS_NAMED_COLORS['transparent']).toBe('#00000000');
    });

    it('should contain extended colors', () => {
      expect(CSS_NAMED_COLORS['coral']).toBe('#FF7F50');
      expect(CSS_NAMED_COLORS['rebeccapurple']).toBe('#663399');
      expect(CSS_NAMED_COLORS['dodgerblue']).toBe('#1E90FF');
    });

    it('should have all keys in lowercase', () => {
      Object.keys(CSS_NAMED_COLORS).forEach((key) => {
        expect(key).toBe(key.toLowerCase());
      });
    });

    it('should have all values as valid hex colors', () => {
      Object.values(CSS_NAMED_COLORS).forEach((value) => {
        expect(value).toMatch(/^#[0-9A-F]{6,8}$/);
      });
    });
  });

  // =========================================================================
  // Edge cases and real-world scenarios
  // =========================================================================
  describe('real-world scenarios', () => {
    it('should handle AI-generated theme colors', () => {
      // Colors that AI models commonly generate
      const aiColors = [
        'rgba(74, 64, 58, 0.03)', // The problematic medieval RPG theme color
        'rgba(255, 255, 255, 0.1)',
        'hsla(210, 50%, 95%, 0.5)',
        '#1A2B3C',
        '#1A2B3C80',
        'transparent',
      ];

      aiColors.forEach((color) => {
        expect(isValidHtmlColor(color)).toBe(true);
        expect(htmlColorToHex(color)).not.toBeNull();
      });
    });

    it('should handle theme palette colors', () => {
      const paletteColors = [
        '#E91E63',
        '#9C27B0',
        '#673AB7',
        '#3F51B5',
        '#2196F3',
        '#00BCD4',
        '#009688',
        '#4CAF50',
        '#8BC34A',
        '#CDDC39',
        '#FFEB3B',
        '#FF9800',
      ];

      paletteColors.forEach((color) => {
        expect(isValidHtmlColor(color)).toBe(true);
        expect(htmlColorToHex(color)).toBe(color);
      });
    });

    it('should handle CSS variables fallback colors', () => {
      // When CSS variables fail, browsers might receive these
      const fallbackColors = ['inherit', 'initial', 'unset', 'currentColor'];

      // These should NOT be valid - they're CSS keywords, not color values
      fallbackColors.forEach((color) => {
        expect(isValidHtmlColor(color)).toBe(false);
      });
    });
  });
});

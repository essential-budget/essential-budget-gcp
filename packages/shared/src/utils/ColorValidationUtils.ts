/**
 * Color Validation Utilities
 *
 * Validates and normalizes CSS color values.
 * Supports:
 * - Hex colors: #RGB, #RGBA, #RRGGBB, #RRGGBBAA
 * - CSS named colors: red, blue, transparent, etc.
 * - RGB/RGBA: rgb(255, 0, 0), rgba(255, 0, 0, 0.5)
 * - HSL/HSLA: hsl(0, 100%, 50%), hsla(0, 100%, 50%, 0.5)
 */

/**
 * Complete list of CSS named colors.
 * https://www.w3.org/TR/css-color-4/#named-colors
 */
export const CSS_NAMED_COLORS: Record<string, string> = {
  // Special values
  transparent: '#00000000',

  // Basic colors
  black: '#000000',
  silver: '#C0C0C0',
  gray: '#808080',
  grey: '#808080',
  white: '#FFFFFF',
  maroon: '#800000',
  red: '#FF0000',
  purple: '#800080',
  fuchsia: '#FF00FF',
  green: '#008000',
  lime: '#00FF00',
  olive: '#808000',
  yellow: '#FFFF00',
  navy: '#000080',
  blue: '#0000FF',
  teal: '#008080',
  aqua: '#00FFFF',

  // Extended colors (CSS Color Level 4)
  aliceblue: '#F0F8FF',
  antiquewhite: '#FAEBD7',
  aquamarine: '#7FFFD4',
  azure: '#F0FFFF',
  beige: '#F5F5DC',
  bisque: '#FFE4C4',
  blanchedalmond: '#FFEBCD',
  blueviolet: '#8A2BE2',
  brown: '#A52A2A',
  burlywood: '#DEB887',
  cadetblue: '#5F9EA0',
  chartreuse: '#7FFF00',
  chocolate: '#D2691E',
  coral: '#FF7F50',
  cornflowerblue: '#6495ED',
  cornsilk: '#FFF8DC',
  crimson: '#DC143C',
  cyan: '#00FFFF',
  darkblue: '#00008B',
  darkcyan: '#008B8B',
  darkgoldenrod: '#B8860B',
  darkgray: '#A9A9A9',
  darkgrey: '#A9A9A9',
  darkgreen: '#006400',
  darkkhaki: '#BDB76B',
  darkmagenta: '#8B008B',
  darkolivegreen: '#556B2F',
  darkorange: '#FF8C00',
  darkorchid: '#9932CC',
  darkred: '#8B0000',
  darksalmon: '#E9967A',
  darkseagreen: '#8FBC8F',
  darkslateblue: '#483D8B',
  darkslategray: '#2F4F4F',
  darkslategrey: '#2F4F4F',
  darkturquoise: '#00CED1',
  darkviolet: '#9400D3',
  deeppink: '#FF1493',
  deepskyblue: '#00BFFF',
  dimgray: '#696969',
  dimgrey: '#696969',
  dodgerblue: '#1E90FF',
  firebrick: '#B22222',
  floralwhite: '#FFFAF0',
  forestgreen: '#228B22',
  gainsboro: '#DCDCDC',
  ghostwhite: '#F8F8FF',
  gold: '#FFD700',
  goldenrod: '#DAA520',
  greenyellow: '#ADFF2F',
  honeydew: '#F0FFF0',
  hotpink: '#FF69B4',
  indianred: '#CD5C5C',
  indigo: '#4B0082',
  ivory: '#FFFFF0',
  khaki: '#F0E68C',
  lavender: '#E6E6FA',
  lavenderblush: '#FFF0F5',
  lawngreen: '#7CFC00',
  lemonchiffon: '#FFFACD',
  lightblue: '#ADD8E6',
  lightcoral: '#F08080',
  lightcyan: '#E0FFFF',
  lightgoldenrodyellow: '#FAFAD2',
  lightgray: '#D3D3D3',
  lightgrey: '#D3D3D3',
  lightgreen: '#90EE90',
  lightpink: '#FFB6C1',
  lightsalmon: '#FFA07A',
  lightseagreen: '#20B2AA',
  lightskyblue: '#87CEFA',
  lightslategray: '#778899',
  lightslategrey: '#778899',
  lightsteelblue: '#B0C4DE',
  lightyellow: '#FFFFE0',
  limegreen: '#32CD32',
  linen: '#FAF0E6',
  magenta: '#FF00FF',
  mediumaquamarine: '#66CDAA',
  mediumblue: '#0000CD',
  mediumorchid: '#BA55D3',
  mediumpurple: '#9370DB',
  mediumseagreen: '#3CB371',
  mediumslateblue: '#7B68EE',
  mediumspringgreen: '#00FA9A',
  mediumturquoise: '#48D1CC',
  mediumvioletred: '#C71585',
  midnightblue: '#191970',
  mintcream: '#F5FFFA',
  mistyrose: '#FFE4E1',
  moccasin: '#FFE4B5',
  navajowhite: '#FFDEAD',
  oldlace: '#FDF5E6',
  olivedrab: '#6B8E23',
  orange: '#FFA500',
  orangered: '#FF4500',
  orchid: '#DA70D6',
  palegoldenrod: '#EEE8AA',
  palegreen: '#98FB98',
  paleturquoise: '#AFEEEE',
  palevioletred: '#DB7093',
  papayawhip: '#FFEFD5',
  peachpuff: '#FFDAB9',
  peru: '#CD853F',
  pink: '#FFC0CB',
  plum: '#DDA0DD',
  powderblue: '#B0E0E6',
  rebeccapurple: '#663399',
  rosybrown: '#BC8F8F',
  royalblue: '#4169E1',
  saddlebrown: '#8B4513',
  salmon: '#FA8072',
  sandybrown: '#F4A460',
  seagreen: '#2E8B57',
  seashell: '#FFF5EE',
  sienna: '#A0522D',
  skyblue: '#87CEEB',
  slateblue: '#6A5ACD',
  slategray: '#708090',
  slategrey: '#708090',
  snow: '#FFFAFA',
  springgreen: '#00FF7F',
  steelblue: '#4682B4',
  tan: '#D2B48C',
  thistle: '#D8BFD8',
  tomato: '#FF6347',
  turquoise: '#40E0D0',
  violet: '#EE82EE',
  wheat: '#F5DEB3',
  whitesmoke: '#F5F5F5',
  yellowgreen: '#9ACD32',
};

/**
 * Regex pattern for valid hex colors.
 * Matches: #RGB, #RGBA, #RRGGBB, #RRGGBBAA
 */
const HEX_COLOR_REGEX =
  /^#([0-9A-Fa-f]{3}|[0-9A-Fa-f]{4}|[0-9A-Fa-f]{6}|[0-9A-Fa-f]{8})$/;

/**
 * Regex pattern for rgb() and rgba() colors.
 * Matches: rgb(255, 0, 0), rgba(255, 0, 0, 0.5), rgb(100%, 0%, 0%)
 */
const RGB_REGEX =
  /^rgba?\(\s*(\d{1,3}%?)\s*,\s*(\d{1,3}%?)\s*,\s*(\d{1,3}%?)\s*(?:,\s*([\d.]+%?)\s*)?\)$/i;

/**
 * Regex pattern for hsl() and hsla() colors.
 * Matches: hsl(0, 100%, 50%), hsla(0, 100%, 50%, 0.5)
 */
const HSL_REGEX =
  /^hsla?\(\s*(\d{1,3}(?:\.\d+)?)\s*,\s*(\d{1,3}(?:\.\d+)?)%\s*,\s*(\d{1,3}(?:\.\d+)?)%\s*(?:,\s*([\d.]+%?)\s*)?\)$/i;

/**
 * Check if a string is a valid CSS named color.
 */
export function isCssNamedColor(value: string): boolean {
  return CSS_NAMED_COLORS[value.toLowerCase().trim()] !== undefined;
}

/**
 * Check if a string is a valid hex color.
 * Supports #RGB, #RGBA, #RRGGBB, and #RRGGBBAA formats.
 */
export function isHexColor(value: string): boolean {
  return HEX_COLOR_REGEX.test(value.trim());
}

/**
 * Check if a string is a valid rgb() or rgba() color.
 */
export function isRgbColor(value: string): boolean {
  const match = RGB_REGEX.exec(value.trim());
  if (!match) return false;

  // Validate RGB values (0-255 or 0-100%)
  for (let i = 1; i <= 3; i++) {
    const val = match[i];
    if (val.endsWith('%')) {
      const num = parseFloat(val);
      if (num < 0 || num > 100) return false;
    } else {
      const num = parseInt(val, 10);
      if (num < 0 || num > 255) return false;
    }
  }

  // Validate alpha if present (0-1 or 0-100%)
  if (match[4]) {
    const alpha = match[4];
    if (alpha.endsWith('%')) {
      const num = parseFloat(alpha);
      if (num < 0 || num > 100) return false;
    } else {
      const num = parseFloat(alpha);
      if (num < 0 || num > 1) return false;
    }
  }

  return true;
}

/**
 * Check if a string is a valid hsl() or hsla() color.
 */
export function isHslColor(value: string): boolean {
  const match = HSL_REGEX.exec(value.trim());
  if (!match) return false;

  // Validate hue (0-360)
  const hue = parseFloat(match[1]);
  if (hue < 0 || hue > 360) return false;

  // Validate saturation and lightness (0-100%)
  const sat = parseFloat(match[2]);
  const light = parseFloat(match[3]);
  if (sat < 0 || sat > 100 || light < 0 || light > 100) return false;

  // Validate alpha if present (0-1 or 0-100%)
  if (match[4]) {
    const alpha = match[4];
    if (alpha.endsWith('%')) {
      const num = parseFloat(alpha);
      if (num < 0 || num > 100) return false;
    } else {
      const num = parseFloat(alpha);
      if (num < 0 || num > 1) return false;
    }
  }

  return true;
}

/**
 * Check if a string is a valid CSS color.
 * Supports hex, CSS named colors, rgb/rgba, and hsl/hsla.
 */
export function isValidHtmlColor(value: string): boolean {
  const trimmed = value.trim();
  return (
    isHexColor(trimmed) ||
    isCssNamedColor(trimmed) ||
    isRgbColor(trimmed) ||
    isHslColor(trimmed)
  );
}

/**
 * Normalize a hex color to uppercase #RRGGBB or #RRGGBBAA format.
 * Expands shorthand: #RGB -> #RRGGBB, #RGBA -> #RRGGBBAA
 * Returns null if not a valid hex color.
 */
export function normalizeHexColor(value: string): string | null {
  const trimmed = value.trim();

  if (!HEX_COLOR_REGEX.test(trimmed)) {
    return null;
  }

  let digits = trimmed.slice(1).toUpperCase();

  // Expand 3-digit to 6-digit
  if (digits.length === 3) {
    digits =
      digits[0] + digits[0] + digits[1] + digits[1] + digits[2] + digits[2];
  }

  // Expand 4-digit to 8-digit (with alpha)
  if (digits.length === 4) {
    digits =
      digits[0] +
      digits[0] +
      digits[1] +
      digits[1] +
      digits[2] +
      digits[2] +
      digits[3] +
      digits[3];
  }

  return '#' + digits;
}

/**
 * Convert rgb() or rgba() to hex format.
 * Returns null if not a valid rgb/rgba color.
 */
export function rgbToHex(value: string): string | null {
  const match = RGB_REGEX.exec(value.trim());
  if (!match) return null;

  // Parse RGB values
  const parseChannel = (val: string): number => {
    if (val.endsWith('%')) {
      return Math.round((parseFloat(val) / 100) * 255);
    }
    return parseInt(val, 10);
  };

  const r = parseChannel(match[1]);
  const g = parseChannel(match[2]);
  const b = parseChannel(match[3]);

  // Validate ranges
  if (r < 0 || r > 255 || g < 0 || g > 255 || b < 0 || b > 255) {
    return null;
  }

  // Parse alpha if present
  let alpha: number | null = null;
  if (match[4]) {
    if (match[4].endsWith('%')) {
      alpha = parseFloat(match[4]) / 100;
    } else {
      alpha = parseFloat(match[4]);
    }
    if (alpha < 0 || alpha > 1) return null;
  }

  const toHex = (n: number) => n.toString(16).padStart(2, '0').toUpperCase();

  if (alpha !== null && alpha < 1) {
    const a = Math.round(alpha * 255);
    return `#${toHex(r)}${toHex(g)}${toHex(b)}${toHex(a)}`;
  }

  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

/**
 * Convert HSL to RGB values.
 */
function hslToRgbValues(
  h: number,
  s: number,
  l: number,
): [number, number, number] {
  // Normalize values
  h = h / 360;
  s = s / 100;
  l = l / 100;

  if (s === 0) {
    const gray = Math.round(l * 255);
    return [gray, gray, gray];
  }

  const hue2rgb = (p: number, q: number, t: number): number => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };

  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;

  return [
    Math.round(hue2rgb(p, q, h + 1 / 3) * 255),
    Math.round(hue2rgb(p, q, h) * 255),
    Math.round(hue2rgb(p, q, h - 1 / 3) * 255),
  ];
}

/**
 * Convert hsl() or hsla() to hex format.
 * Returns null if not a valid hsl/hsla color.
 */
export function hslToHex(value: string): string | null {
  const match = HSL_REGEX.exec(value.trim());
  if (!match) return null;

  const h = parseFloat(match[1]);
  const s = parseFloat(match[2]);
  const l = parseFloat(match[3]);

  // Validate ranges
  if (h < 0 || h > 360 || s < 0 || s > 100 || l < 0 || l > 100) {
    return null;
  }

  // Parse alpha if present
  let alpha: number | null = null;
  if (match[4]) {
    if (match[4].endsWith('%')) {
      alpha = parseFloat(match[4]) / 100;
    } else {
      alpha = parseFloat(match[4]);
    }
    if (alpha < 0 || alpha > 1) return null;
  }

  const [r, g, b] = hslToRgbValues(h, s, l);
  const toHex = (n: number) => n.toString(16).padStart(2, '0').toUpperCase();

  if (alpha !== null && alpha < 1) {
    const a = Math.round(alpha * 255);
    return `#${toHex(r)}${toHex(g)}${toHex(b)}${toHex(a)}`;
  }

  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

/**
 * Convert any valid CSS color to normalized hex format.
 * - CSS named colors are converted to their hex equivalents
 * - Hex colors are normalized to uppercase #RRGGBB or #RRGGBBAA
 * - RGB/RGBA colors are converted to hex
 * - HSL/HSLA colors are converted to hex
 * Returns null if the value is not a valid CSS color.
 */
export function htmlColorToHex(value: string): string | null {
  const trimmed = value.trim();
  const lower = trimmed.toLowerCase();

  // Check for CSS named color first
  if (CSS_NAMED_COLORS[lower]) {
    return CSS_NAMED_COLORS[lower];
  }

  // Try hex
  const hexResult = normalizeHexColor(trimmed);
  if (hexResult) return hexResult;

  // Try rgb/rgba
  const rgbResult = rgbToHex(trimmed);
  if (rgbResult) return rgbResult;

  // Try hsl/hsla
  const hslResult = hslToHex(trimmed);
  if (hslResult) return hslResult;

  return null;
}

/**
 * Get the hex equivalent of a CSS named color.
 * Returns null if not a valid CSS named color.
 */
export function cssNameToHex(name: string): string | null {
  return CSS_NAMED_COLORS[name.toLowerCase().trim()] ?? null;
}

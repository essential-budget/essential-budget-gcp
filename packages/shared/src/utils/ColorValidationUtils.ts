/**
 * Color Validation Utilities
 *
 * Validates and normalizes HTML/CSS color values.
 * Supports hex colors (#RGB, #RRGGBB, #RRGGBBAA) and CSS named colors.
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
 * Matches: #RGB, #RRGGBB, #RRGGBBAA
 */
const HEX_COLOR_REGEX = /^#([0-9A-Fa-f]{3}|[0-9A-Fa-f]{6}|[0-9A-Fa-f]{8})$/;

/**
 * Check if a string is a valid CSS named color.
 */
export function isCssNamedColor(value: string): boolean {
  return CSS_NAMED_COLORS[value.toLowerCase().trim()] !== undefined;
}

/**
 * Check if a string is a valid hex color.
 * Supports #RGB, #RRGGBB, and #RRGGBBAA formats.
 */
export function isHexColor(value: string): boolean {
  return HEX_COLOR_REGEX.test(value.trim());
}

/**
 * Check if a string is a valid HTML color (hex or CSS named color).
 */
export function isValidHtmlColor(value: string): boolean {
  const trimmed = value.trim();
  return isHexColor(trimmed) || isCssNamedColor(trimmed);
}

/**
 * Normalize a hex color to uppercase #RRGGBB or #RRGGBBAA format.
 * Expands shorthand (#RGB -> #RRGGBB, #RGBA -> #RRGGBBAA).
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
    digits = digits[0] + digits[0] + digits[1] + digits[1] + digits[2] + digits[2];
  }

  // Expand 4-digit to 8-digit (with alpha)
  if (digits.length === 4) {
    digits =
      digits[0] + digits[0] + digits[1] + digits[1] + digits[2] + digits[2] + digits[3] + digits[3];
  }

  return '#' + digits;
}

/**
 * Convert any valid HTML color to normalized hex format.
 * - CSS named colors are converted to their hex equivalents
 * - Hex colors are normalized to uppercase #RRGGBB or #RRGGBBAA
 * Returns null if the value is not a valid HTML color.
 */
export function htmlColorToHex(value: string): string | null {
  const trimmed = value.trim().toLowerCase();

  // Check for CSS named color first
  if (CSS_NAMED_COLORS[trimmed]) {
    return CSS_NAMED_COLORS[trimmed];
  }

  // Try to normalize as hex
  return normalizeHexColor(value);
}

/**
 * Get the hex equivalent of a CSS named color.
 * Returns null if not a valid CSS named color.
 */
export function cssNameToHex(name: string): string | null {
  return CSS_NAMED_COLORS[name.toLowerCase().trim()] ?? null;
}

import { z } from 'zod';
import { BudgetingIcons } from '../constants/BudgetingIcons';

/**
 * Central validation helpers for use across all schemas
 */

// Standard HTML color names (CSS Level 1-4)
const HTML_COLOR_NAMES = [
  'aliceblue', 'antiquewhite', 'aqua', 'aquamarine', 'azure', 'beige', 'bisque', 'black',
  'blanchedalmond', 'blue', 'blueviolet', 'brown', 'burlywood', 'cadetblue', 'chartreuse',
  'chocolate', 'coral', 'cornflowerblue', 'cornsilk', 'crimson', 'cyan', 'darkblue', 'darkcyan',
  'darkgoldenrod', 'darkgray', 'darkgrey', 'darkgreen', 'darkkhaki', 'darkmagenta', 'darkolivegreen',
  'darkorange', 'darkorchid', 'darkred', 'darksalmon', 'darkseagreen', 'darkslateblue', 'darkslategray',
  'darkslategrey', 'darkturquoise', 'darkviolet', 'deeppink', 'deepskyblue', 'dimgray', 'dimgrey',
  'dodgerblue', 'firebrick', 'floralwhite', 'forestgreen', 'fuchsia', 'gainsboro', 'ghostwhite',
  'gold', 'goldenrod', 'gray', 'grey', 'green', 'greenyellow', 'honeydew', 'hotpink', 'indianred',
  'indigo', 'ivory', 'khaki', 'lavender', 'lavenderblush', 'lawngreen', 'lemonchiffon', 'lightblue',
  'lightcoral', 'lightcyan', 'lightgoldenrodyellow', 'lightgray', 'lightgrey', 'lightgreen', 'lightpink',
  'lightsalmon', 'lightseagreen', 'lightskyblue', 'lightslategray', 'lightslategrey', 'lightsteelblue',
  'lightyellow', 'lime', 'limegreen', 'linen', 'magenta', 'maroon', 'mediumaquamarine', 'mediumblue',
  'mediumorchid', 'mediumpurple', 'mediumseagreen', 'mediumslateblue', 'mediumspringgreen', 'mediumturquoise',
  'mediumvioletred', 'midnightblue', 'mintcream', 'mistyrose', 'moccasin', 'navajowhite', 'navy',
  'oldlace', 'olive', 'olivedrab', 'orange', 'orangered', 'orchid', 'palegoldenrod', 'palegreen',
  'paleturquoise', 'palevioletred', 'papayawhip', 'peachpuff', 'peru', 'pink', 'plum', 'powderblue',
  'purple', 'rebeccapurple', 'red', 'rosybrown', 'royalblue', 'saddlebrown', 'salmon', 'sandybrown',
  'seagreen', 'seashell', 'sienna', 'silver', 'skyblue', 'slateblue', 'slategray', 'slategrey', 'snow',
  'springgreen', 'steelblue', 'tan', 'teal', 'thistle', 'tomato', 'turquoise', 'violet', 'wheat',
  'white', 'whitesmoke', 'yellow', 'yellowgreen'
];

const validIconNames = Object.values(BudgetingIcons) as string[];

// Icon enum values as a tuple for z.enum() - used in AI/backup schemas for JSON Schema generation
export const iconEnumValues = validIconNames as [string, ...string[]];

// Create a case-insensitive lookup map: lowercase -> correct case
const iconNameMap = new Map<string, string>(
  validIconNames.map((name) => [name.toLowerCase(), name])
);

/**
 * Color validation - accepts hex color (#RRGGBB) or HTML color name
 * Optional - allows empty string
 */
export const colorOptionalSchema = z
  .string()
  .refine(
    (val) => {
      if (!val || val === '') return true;
      // Check if hex color
      if (/^#[0-9A-Fa-f]{6}$/.test(val)) return true;
      // Check if HTML color name (case-insensitive)
      return HTML_COLOR_NAMES.includes(val.toLowerCase());
    },
    'Invalid color format. Must be a 6-digit hex color (e.g., #FF5733) or a standard HTML color name (e.g., red, blue, etc.)',
  )
  .optional();

/**
 * Color validation - accepts hex color (#RRGGBB) or HTML color name
 * Required
 */
export const colorRequiredSchema = z
  .string()
  .refine(
    (val) => {
      // Check if hex color
      if (/^#[0-9A-Fa-f]{6}$/.test(val)) return true;
      // Check if HTML color name (case-insensitive)
      return HTML_COLOR_NAMES.includes(val.toLowerCase());
    },
    'Invalid color format. Must be a 6-digit hex color (e.g., #FF5733) or a standard HTML color name (e.g., red, blue, etc.)',
  );

/**
 * Check if icon name is a custom icon reference (format: "custom:icon-key")
 */
function isCustomIconReference(iconName: string): boolean {
  return iconName.startsWith('custom:');
}

/**
 * Validate custom icon key format (kebab-case, 1-50 chars)
 */
function isValidCustomIconKey(key: string): boolean {
  if (key.length === 0 || key.length > 50) return false;
  return /^[a-z0-9][a-z0-9-]*[a-z0-9]$|^[a-z0-9]$/.test(key);
}

/**
 * Icon name validation - must match BudgetingIcons enum (case-insensitive)
 * or be a valid custom icon reference (format: "custom:icon-key")
 * Optional - transforms to correct case for built-in icons
 */
export const iconNameOptionalSchema = z
  .string()
  .transform((val) => {
    if (!val) return val;
    // Custom icon references pass through unchanged
    if (isCustomIconReference(val)) return val;
    // Case-insensitive lookup and transform to correct case
    const correctCase = iconNameMap.get(val.toLowerCase());
    return correctCase || val; // Return original if not found (will fail refine)
  })
  .refine((val) => {
    if (!val) return true;
    // Custom icon references are valid if they have a valid key
    if (isCustomIconReference(val)) {
      const key = val.substring(7); // Remove "custom:" prefix
      return isValidCustomIconKey(key);
    }
    // Built-in icons must be in the icon map
    return iconNameMap.has(val.toLowerCase());
  }, {
    message: `Invalid icon name. Must be a valid BudgetingIcons name or custom icon reference (custom:icon-key)`,
  })
  .optional();

/**
 * Icon name validation - must match BudgetingIcons enum (case-insensitive)
 * or be a valid custom icon reference (format: "custom:icon-key")
 * Required - transforms to correct case for built-in icons
 */
export const iconNameRequiredSchema = z
  .string()
  .transform((val) => {
    // Custom icon references pass through unchanged
    if (isCustomIconReference(val)) return val;
    // Case-insensitive lookup and transform to correct case
    const correctCase = iconNameMap.get(val.toLowerCase());
    return correctCase || val; // Return original if not found (will fail refine)
  })
  .refine((val) => {
    // Custom icon references are valid if they have a valid key
    if (isCustomIconReference(val)) {
      const key = val.substring(7); // Remove "custom:" prefix
      return isValidCustomIconKey(key);
    }
    // Built-in icons must be in the icon map
    return iconNameMap.has(val.toLowerCase());
  }, {
    message: `Invalid icon name. Must be a valid BudgetingIcons name or custom icon reference (custom:icon-key)`,
  });

/**
 * Name validation - non-empty string with max length of 50 characters
 */
export const nameSchema = z
  .string()
  .min(1, 'Name cannot be empty')
  .max(50, 'Name cannot exceed 50 characters')
  .transform((val) => val.trim())
  .refine((val) => val.length > 0, 'Name cannot be only whitespace');

/**
 * Description validation - optional string with max length of 1000 characters
 */
export const descriptionSchema = z
  .string()
  .max(1000, 'Description cannot exceed 1000 characters')
  .transform((val) => val?.trim() || '')
  .optional();

/**
 * Sort order validation - allows decimals for fractional positioning
 * Matches NUMERIC(15, 8) database type - 8 decimal places precision
 * Fractional positioning algorithm produces values like 0.7890625
 */
export const sortOrderSchema = z
  .number()
  .min(0.00000001, 'Sort order must be positive')
  .max(9999999, 'Sort order too large');

/**
 * Date string validation - ISO format
 */
export const dateStringSchema = z
  .string()
  .regex(
    /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}(\.\d{3})?Z)?$/,
    'Invalid date format',
  );

/**
 * Currency code validation - ISO 4217 format (3 uppercase letters)
 * Examples: USD, EUR, GBP, JPY
 */
export const currencyCodeSchema = z
  .string()
  .regex(/^[A-Z]{3}$/, 'Currency must be 3 uppercase letters');

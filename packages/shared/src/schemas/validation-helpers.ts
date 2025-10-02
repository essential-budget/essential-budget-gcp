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
 * Icon name validation - must match BudgetingIcons enum
 * Optional
 */
export const iconNameOptionalSchema = z
  .string()
  .refine((val) => !val || validIconNames.includes(val), {
    message: `Invalid icon name. Must be one of the valid BudgetingIcons`,
  })
  .optional();

/**
 * Icon name validation - must match BudgetingIcons enum
 * Required
 */
export const iconNameRequiredSchema = z
  .string()
  .refine((val) => validIconNames.includes(val), {
    message: `Invalid icon name. Must be one of the valid BudgetingIcons`,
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
 * Sort order validation - non-negative integer with max constraint
 */
export const sortOrderSchema = z
  .number()
  .int('Sort order must be an integer')
  .min(0, 'Sort order must be non-negative')
  .max(999999, 'Sort order too large');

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

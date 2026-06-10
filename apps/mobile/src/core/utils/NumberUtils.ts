/**
 * Mobile app wrapper for NumberUtils from shared package.
 * Sets up the translation function for currency validation error messages.
 */

import { translate } from '@/translations';
import {
  NumberUtils as SharedNumberUtils,
  setTranslateFunction,
} from '@my-eb-app/shared';

// Initialize the translation function for error messages
setTranslateFunction(translate);

// Re-export NumberUtils from shared package
export const NumberUtils = SharedNumberUtils;

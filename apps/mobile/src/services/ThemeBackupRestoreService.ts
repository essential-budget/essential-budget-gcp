/**
 * ThemeBackupRestoreService - Handles theme backup and restore operations
 *
 * Features:
 * - Export theme to JSON file
 * - Import theme from JSON file
 * - Validate theme backup format
 */

import { format } from 'date-fns';
import { saveFile } from '../utils/fileSaver';
import { DateUtils, validateThemeBackup } from '@my-eb-app/shared';
import type { Theme, ThemeBackup, ThemeBase } from '@my-eb-app/shared/schemas/budget-tracker';

export interface ThemeValidationResult {
  valid: boolean;
  theme?: ThemeBase;
  errors?: string[];
}

export class ThemeBackupRestoreService {
  /**
   * Create a backup file from a theme
   */
  async createBackup(theme: Theme): Promise<void> {
    const backupData: ThemeBackup = {
      backupDate: DateUtils.toDateAtNoon(new Date()).toISOString(),
      backupVersion: 1,
      theme: {
        nm: theme.nm,
        desc: theme.desc,
        icnSetId: theme.icnSetId,
        stylePreset: theme.stylePreset,
        data: theme.data,
        prm: theme.prm,
        ai: theme.ai,
        pub: false, // Always set to false on export - user must re-publish
        cpFrom: theme.cpFrom,
        cpCnt: 0, // Reset copy count on export
        likeCnt: 0, // Reset like count on export
        ver: theme.ver,
      },
    };

    const json = JSON.stringify(backupData, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const fileName = this.generateBackupFileName(theme.nm);

    await saveFile(blob, fileName, 'application/json');
  }

  /**
   * Parse a backup file and return the data
   */
  async parseBackupFile(file: File): Promise<ThemeBackup> {
    const text = await file.text();
    return JSON.parse(text);
  }

  /**
   * Validate backup data using Zod schema
   */
  validateBackupData(data: unknown): ThemeValidationResult {
    const result = validateThemeBackup(data);

    if (result.success && result.data) {
      return {
        valid: true,
        theme: result.data.theme,
      };
    }

    return {
      valid: false,
      errors: result.errors || ['Validation failed'],
    };
  }

  /**
   * Validate a backup file (convenience method that parses then validates)
   */
  async validateBackupFile(file: File): Promise<ThemeValidationResult> {
    try {
      const data = await this.parseBackupFile(file);
      return this.validateBackupData(data);
    } catch (jsonError: unknown) {
      const message = jsonError instanceof Error ? jsonError.message : 'Unknown error';
      return {
        valid: false,
        errors: [`Invalid JSON format: ${message}`],
      };
    }
  }

  private generateBackupFileName(themeName: string): string {
    const date = format(DateUtils.toDateAtNoon(new Date()), 'yyyy-MM-dd');
    const safeName = themeName.replace(/[^a-z0-9]/gi, '_');
    return `${safeName}_theme_${date}.json`;
  }
}

/**
 * ThemeBackupRestoreService - Handles theme backup and restore operations
 *
 * Features:
 * - Export theme to ZIP file (via backend - includes CC license)
 * - Import theme from JSON or ZIP file
 * - Validate theme backup format
 */

import JSZip from 'jszip';
import { saveFile } from '../utils/fileSaver';
import { validateThemeBackup } from '@my-eb-app/shared';
import type {
  Theme,
  ThemeBackup,
  ThemeBase,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { fetchWithAuth } from '@/services/api/fetchWithAuth';
import { buildApiUrl } from '@/config/api';

export interface ThemeValidationResult {
  valid: boolean;
  theme?: ThemeBase;
  errors?: string[];
}

export interface ThemeBackupOptions {
  /** Set to 'community' to include CC license in the download */
  source?: 'community';
}

export class ThemeBackupRestoreService {
  /**
   * Create a backup file from a theme by downloading from backend.
   * Returns a ZIP file containing the theme JSON and optionally CC license.
   * @param theme - The theme to backup
   * @param options - Options including source ('community' includes license)
   */
  async createBackup(
    theme: Theme,
    options?: ThemeBackupOptions,
  ): Promise<void> {
    // Download ZIP from backend
    const queryParams = options?.source ? `?source=${options.source}` : '';
    const response = await fetchWithAuth(
      buildApiUrl(`/api/themes/${theme.id}/download${queryParams}`),
      {
        method: 'GET',
      },
    );

    if (!response.ok) {
      throw new Error(`Failed to download theme: ${response.statusText}`);
    }

    // Get filename from Content-Disposition header or generate one
    const contentDisposition = response.headers.get('Content-Disposition');
    let fileName = this.generateZipFileName(theme.nm);
    if (contentDisposition) {
      const match = contentDisposition.match(/filename="?([^"]+)"?/);
      if (match) {
        fileName = match[1];
      }
    }

    // Get the ZIP data as ArrayBuffer
    const zipData = await response.arrayBuffer();

    // Save the ZIP file
    await saveFile(zipData, fileName, 'application/zip');
  }

  /**
   * Parse a backup file and return the data.
   * Supports both JSON files (legacy) and ZIP files (new format with license).
   */
  async parseBackupFile(file: File): Promise<ThemeBackup> {
    const isZip =
      file.name.toLowerCase().endsWith('.zip') ||
      file.type === 'application/zip' ||
      file.type === 'application/x-zip-compressed';

    if (isZip) {
      return this.extractJsonFromZip(file);
    }

    // Legacy JSON file support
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
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Unknown error';
      return {
        valid: false,
        errors: [`Invalid file format: ${message}`],
      };
    }
  }

  /**
   * Extract the theme JSON from a ZIP file.
   * Looks for a JSON file matching the theme backup pattern.
   */
  private async extractJsonFromZip(file: File): Promise<ThemeBackup> {
    const arrayBuffer = await file.arrayBuffer();
    const zip = await JSZip.loadAsync(arrayBuffer);

    // Find the JSON file in the ZIP (should be *_theme_*.json)
    let jsonFileName: string | null = null;
    for (const fileName of Object.keys(zip.files)) {
      if (
        fileName.toLowerCase().endsWith('.json') &&
        !zip.files[fileName].dir
      ) {
        jsonFileName = fileName;
        break;
      }
    }

    if (!jsonFileName) {
      throw new Error('No JSON file found in ZIP archive');
    }

    const jsonContent = await zip.files[jsonFileName].async('string');
    return JSON.parse(jsonContent);
  }

  private generateZipFileName(themeName: string): string {
    const date = new Date().toISOString().split('T')[0];
    const safeName = themeName.replace(/[^a-z0-9]/gi, '_');
    return `${safeName}_theme_${date}.zip`;
  }
}

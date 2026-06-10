/**
 * IconSetDownloadService - Handles icon set download operations
 *
 * Features:
 * - Download icon set as ZIP (via API)
 */

import { fetchWithAuth } from '@/services/api/fetchWithAuth';
import { buildApiUrl } from '@/config/api';

export interface IconSetDownloadOptions {
  /** Set to 'community' to include CC license in the download */
  source?: 'community';
}

export class IconSetDownloadService {
  /**
   * Download icon set as ZIP via API
   * Triggers browser download of the ZIP file
   * @param iconSetId - The icon set to download
   * @param options - Options including source ('community' includes license)
   */
  async download(
    iconSetId: string,
    options?: IconSetDownloadOptions,
  ): Promise<void> {
    const queryParams = options?.source ? `?source=${options.source}` : '';
    const response = await fetchWithAuth(
      buildApiUrl(`/api/icon-sets/${iconSetId}/download${queryParams}`),
    );

    if (!response.ok) {
      const error = await response
        .json()
        .catch(() => ({ error: 'Download failed' }));
      throw new Error(error.error || 'Failed to download');
    }

    // Get the filename from Content-Disposition header if available
    const contentDisposition = response.headers.get('Content-Disposition');
    let fileName = `icon_set_${new Date().toISOString().split('T')[0]}.zip`;
    if (contentDisposition) {
      const match = contentDisposition.match(/filename="(.+)"/);
      if (match) {
        fileName = match[1];
      }
    }

    // Download the file
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }
}

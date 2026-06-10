import { Hono } from 'hono';
import JSZip from 'jszip';
import { createThemeRepository } from '../repositories';
import { authMiddleware } from '../middleware/auth';
import type { ThemeBackup } from '@my-eb-app/shared/schemas/budget-tracker';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { TraceLogger } from '../utils/logger';
import { getRepositoryOptions } from '../utils/repository-helpers';
import { getCorrelationId } from '../middleware/correlationId';
import { ensurePostgresUser } from '../utils/user-helpers';
import { DateUtils } from '@my-eb-app/shared';

/**
 * CC0 1.0 Universal (CC0 1.0) Public Domain Dedication
 * Full legal text for the license file in the download
 */
const CC0_LICENSE_TEXT = `CC0 1.0 Universal (CC0 1.0) Public Domain Dedication

The person who associated a work with this deed has dedicated the work to
the public domain by waiving all of his or her rights to the work worldwide
under copyright law, including all related and neighboring rights, to the
extent allowed by law.

You can copy, modify, distribute and perform the work, even for commercial
purposes, all without asking permission.

In no way are the patent or trademark rights of any person affected by CC0,
nor are the rights that other persons may have in the work or in how the work
is used, such as publicity or privacy rights.

Unless expressly stated otherwise, the person who associated a work with this
deed makes no warranties about the work, and disclaims liability for all uses
of the work, to the fullest extent permitted by applicable law.

When using or citing the work, you should not imply endorsement by the author
or the affirmer.

For the full legal code, see:
https://creativecommons.org/publicdomain/zero/1.0/legalcode
`;

// Type for user context from auth middleware
interface UserContext {
  user: DecodedIdToken;
  pgUserId: string;
  correlationId?: string;
  startTime?: number;
}

const themeDownloadRoutes = new Hono<{ Variables: UserContext }>();

// Apply auth middleware to all routes
themeDownloadRoutes.use('*', authMiddleware);

// ============================================================================
// DOWNLOAD
// ============================================================================

// GET /api/themes/:id/download - Download theme as ZIP file
themeDownloadRoutes.get('/:id/download', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const themeId = c.req.param('id');
  const options = getRepositoryOptions(c);
  const correlationId = getCorrelationId(c);
  const logger = TraceLogger.create(correlationId, 'themes.download');

  try {
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(
      user.uid,
      user.email,
      options,
      timezone,
    );

    logger.debug('Downloading theme', { themeId });

    const themeRepository = createThemeRepository(options);

    // Get theme details
    const theme = await themeRepository.findById(themeId);
    if (!theme) {
      return c.json({ error: 'Theme not found' }, 404);
    }

    // Check access: user must own the theme OR it must be public
    const isOwnTheme = theme.userId === pgUser.id;
    if (!isOwnTheme && !theme.pub) {
      return c.json({ error: 'Theme not found' }, 404);
    }

    // Check if this is a community download (include license for all community downloads)
    const isCommunityDownload = c.req.query('source') === 'community';

    // Increment download count
    await themeRepository.incrementDownloadCount(themeId);

    // Create backup data
    const backupData: ThemeBackup = {
      backupDate: DateUtils.toDateAtNoon(new Date()).toISOString(),
      backupVersion: 1,
      theme: {
        nm: theme.nm,
        desc: theme.desc,
        stylePreset: theme.stylePreset,
        data: theme.data,
        ai: theme.ai,
        pub: false, // Always set to false on export - user must re-publish
        likeCnt: 0, // Reset like count on export
        dlCnt: 0, // Reset download count on export
        ver: theme.ver,
      },
    };

    // Create ZIP file
    const zip = new JSZip();

    // Generate safe filename for the JSON inside the ZIP
    const safeName = theme.nm.replace(/[^a-z0-9]/gi, '_');
    const date = new Date().toISOString().split('T')[0];
    const jsonFileName = `${safeName}_theme_${date}.json`;

    // Add theme JSON file
    zip.file(jsonFileName, JSON.stringify(backupData, null, 2));

    // Add CC0 license file for community downloads
    if (isCommunityDownload) {
      zip.file('LICENSE.txt', CC0_LICENSE_TEXT);
    }

    // Generate ZIP
    const zipBuffer = await zip.generateAsync({ type: 'nodebuffer' });

    // Generate ZIP filename
    const zipFileName = `${safeName}_theme_${date}.zip`;

    logger.info('Theme download prepared', { themeId, themeName: theme.nm });

    // Return ZIP file
    return new Response(zipBuffer, {
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${zipFileName}"`,
      },
    });
  } catch (error) {
    logger.error('Error downloading theme', error);
    return c.json({ error: 'Failed to download theme' }, 500);
  }
});

export default themeDownloadRoutes;

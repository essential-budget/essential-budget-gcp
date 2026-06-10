import { Hono } from 'hono';
import JSZip from 'jszip';
import { createIconSetRepository } from '../repositories';
import { authMiddleware } from '../middleware/auth';
import type {
  IconSetBackupManifest,
  IconSetBackupIcon,
  IconItem,
} from '@my-eb-app/shared/schemas/budget-tracker';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { TraceLogger } from '../utils/logger';
import { getRepositoryOptions } from '../utils/repository-helpers';
import { getCorrelationId } from '../middleware/correlationId';
import { ensurePostgresUser } from '../utils/user-helpers';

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

/**
 * Escapes HTML special characters to prevent XSS
 */
function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

/**
 * Metadata for the icon set gallery
 */
export interface GalleryMetadata {
  name: string;
  desc?: string;
  style?: string;
  lineThickness: string;
  isPublic: boolean;
  likes: number;
  downloads: number;
  creatorUn?: string;
}

/**
 * Generates an HTML gallery page for the icon set
 */
export function generateGalleryHtml(
  metadata: GalleryMetadata,
  icons: IconItem[],
): string {
  const iconsWithSvg = icons.filter((icon) => icon.svg);
  const escapedName = escapeHtml(metadata.name);
  const escapedDesc = metadata.desc ? escapeHtml(metadata.desc) : '';
  const escapedStyle = metadata.style ? escapeHtml(metadata.style) : '';
  const escapedCreator = metadata.creatorUn
    ? escapeHtml(metadata.creatorUn)
    : '';

  const lineThicknessLabel: Record<string, string> = {
    thin: 'Thin',
    medium: 'Medium',
    thick: 'Thick',
  };

  const UTM_PARAM = 'utm_source=icon_gallery';
  const EB_APP_URL = `https://eb.app?${UTM_PARAM}`;
  const PROFILE_BASE_URL = `https://eb.app/profiles`;

  const iconCards = iconsWithSvg
    .map((icon) => {
      const escapedIconName = escapeHtml(icon.nm);
      const escapedIconDesc = escapeHtml(icon.desc);
      // Escape the key too — it lands in HTML attributes and (for legacy rows)
      // may not yet be charset-constrained (M4 — HTML-attribute injection).
      const escapedIconKey = escapeHtml(icon.key);
      return `
        <div class="icon-card group bg-white dark:bg-gray-800 rounded-xl shadow-sm hover:shadow-lg transition-all duration-300 overflow-hidden border border-gray-100 dark:border-gray-700 hover:border-blue-200 dark:hover:border-blue-600 cursor-pointer" data-icon-src="icons/${escapedIconKey}.svg" data-icon-name="${escapedIconName}" data-icon-desc="${escapedIconDesc}">
          <div class="p-6 flex items-center justify-center bg-gradient-to-br from-gray-50 to-gray-100 dark:from-gray-700 dark:to-gray-800 group-hover:from-blue-50 group-hover:to-blue-100 dark:group-hover:from-blue-900/30 dark:group-hover:to-blue-800/30 transition-colors duration-300">
            <div class="w-16 h-16 text-gray-700 dark:text-gray-300 group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors duration-300">
              <img src="icons/${escapedIconKey}.svg" alt="${escapedIconName}" class="w-full h-full object-contain dark:invert" />
            </div>
          </div>
          <div class="p-4 border-t border-gray-100 dark:border-gray-700">
            <h3 class="font-semibold text-gray-900 dark:text-white text-sm mb-1 truncate" title="${escapedIconName}">${escapedIconName}</h3>
            <p class="text-xs text-gray-500 dark:text-gray-400 line-clamp-2" title="${escapedIconDesc}">${escapedIconDesc}</p>
          </div>
        </div>`;
    })
    .join('\n');

  // Build stats badges for published icon sets
  const statsBadges = metadata.isPublic
    ? `
          <span class="inline-flex items-center gap-1.5 bg-red-50 dark:bg-red-900/50 text-red-700 dark:text-red-300 px-3 py-1.5 rounded-full font-medium" title="Likes">
            <svg class="w-4 h-4" fill="currentColor" viewBox="0 0 24 24">
              <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/>
            </svg>
            ${metadata.likes.toLocaleString()}
          </span>
          <span class="inline-flex items-center gap-1.5 bg-blue-50 dark:bg-blue-900/50 text-blue-700 dark:text-blue-300 px-3 py-1.5 rounded-full font-medium" title="Downloads">
            <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4"/>
            </svg>
            ${metadata.downloads.toLocaleString()}
          </span>`
    : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapedName} - Icon Gallery</title>
  <script src="https://cdn.tailwindcss.com"></script>
  <script>
    tailwind.config = {
      darkMode: 'class',
    }
  </script>
  <style>
    .line-clamp-2 {
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
    }
  </style>
</head>
<body class="bg-gray-50 dark:bg-gray-900 min-h-screen flex flex-col transition-colors duration-200">
  <!-- Header -->
  <header class="bg-white dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700 sticky top-0 z-10">
    <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
      <div class="flex flex-col gap-4">
        <div class="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
          <div class="flex-1">
            <div class="flex items-center gap-3 flex-wrap">
              <h1 class="text-2xl sm:text-3xl font-bold text-gray-900 dark:text-white">${escapedName}</h1>
              ${metadata.isPublic ? '<span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-emerald-100 dark:bg-emerald-900 text-emerald-800 dark:text-emerald-200">Published</span>' : ''}
            </div>
            ${escapedCreator ? `<p class="mt-1 text-sm text-gray-500 dark:text-gray-400">by <a href="${PROFILE_BASE_URL}/${escapedCreator}?${UTM_PARAM}" target="_blank" rel="noopener noreferrer" class="font-medium text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300">@${escapedCreator}</a></p>` : ''}
            ${escapedDesc ? `<p class="mt-2 text-gray-600 dark:text-gray-300 max-w-2xl">${escapedDesc}</p>` : ''}
          </div>
          <!-- Theme Toggle -->
          <button id="theme-toggle" class="p-2 rounded-lg bg-gray-100 dark:bg-gray-700 hover:bg-gray-200 dark:hover:bg-gray-600 transition-colors" title="Toggle theme">
            <svg id="theme-icon-light" class="w-5 h-5 text-gray-600 dark:text-gray-300 hidden dark:block" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 3v1m0 16v1m9-9h-1M4 12H3m15.364 6.364l-.707-.707M6.343 6.343l-.707-.707m12.728 0l-.707.707M6.343 17.657l-.707.707M16 12a4 4 0 11-8 0 4 4 0 018 0z"/>
            </svg>
            <svg id="theme-icon-dark" class="w-5 h-5 text-gray-600 block dark:hidden" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M20.354 15.354A9 9 0 018.646 3.646 9.003 9.003 0 0012 21a9.003 9.003 0 008.354-5.646z"/>
            </svg>
          </button>
        </div>

        <!-- Metadata badges -->
        <div class="flex flex-wrap items-center gap-2 text-sm">
          <span class="inline-flex items-center gap-1.5 bg-blue-50 dark:bg-blue-900/50 text-blue-700 dark:text-blue-300 px-3 py-1.5 rounded-full font-medium">
            <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z"></path>
            </svg>
            ${iconsWithSvg.length} icons
          </span>
          ${escapedStyle ? `<span class="inline-flex items-center gap-1.5 bg-cyan-50 dark:bg-cyan-900/50 text-cyan-700 dark:text-cyan-300 px-3 py-1.5 rounded-full font-medium">${escapedStyle}</span>` : ''}
          <span class="inline-flex items-center gap-1.5 bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300 px-3 py-1.5 rounded-full font-medium" title="Line Thickness">
            <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 6h16M4 12h16M4 18h16"/>
            </svg>
            ${lineThicknessLabel[metadata.lineThickness] || metadata.lineThickness}
          </span>
          ${statsBadges}
        </div>
      </div>
    </div>
  </header>

  <!-- Main Content -->
  <main class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 flex-1">
    <!-- Icon Grid -->
    <div class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
      ${iconCards}
    </div>

    ${
      iconsWithSvg.length === 0
        ? `
    <div class="text-center py-16">
      <div class="w-16 h-16 mx-auto mb-4 text-gray-300 dark:text-gray-600">
        <svg fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z"></path>
        </svg>
      </div>
      <h3 class="text-lg font-medium text-gray-900 dark:text-white mb-1">No icons yet</h3>
      <p class="text-gray-500 dark:text-gray-400">This icon set doesn't have any generated icons.</p>
    </div>
    `
        : ''
    }
  </main>

  <!-- Footer -->
  <footer class="border-t border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 mt-auto">
    <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10">
      <div class="flex flex-col items-center gap-6">
        <!-- Logo and Brand -->
        <a href="${EB_APP_URL}" target="_blank" rel="noopener noreferrer" class="flex items-center gap-3 hover:opacity-90 transition-opacity">
          <img src="https://eb.app/images/logo/eb-logo-main.png" alt="Essential Budget" style="width: 33.22px; height: 32px;" />
          <span class="font-bold text-gray-900 dark:text-white" style="font-size: 1.2rem;">Essential Budget</span>
        </a>

        <!-- Description -->
        <p class="text-center text-base text-gray-600 dark:text-gray-300">
          This icon set was created with the custom AI icon generator at
          <a href="${EB_APP_URL}" target="_blank" rel="noopener noreferrer" class="font-semibold text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 hover:underline">eb.app</a>
        </p>

        <!-- Date -->
        <p class="text-sm text-gray-400 dark:text-gray-500">
          Downloaded on ${new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })}
        </p>
      </div>
    </div>
  </footer>

  <!-- Icon Modal -->
  <div id="icon-modal" class="fixed inset-0 z-50 hidden">
    <div class="absolute inset-0 bg-black/60 backdrop-blur-sm" id="modal-backdrop"></div>
    <div class="absolute inset-0 flex items-center justify-center p-4">
      <div class="relative bg-white dark:bg-gray-800 rounded-2xl shadow-2xl max-w-3xl w-full max-h-[90vh] overflow-hidden">
        <button id="modal-close" class="absolute top-4 right-4 z-10 w-12 h-12 flex items-center justify-center rounded-full bg-gray-100 dark:bg-gray-700 hover:bg-gray-200 dark:hover:bg-gray-600 transition-colors">
          <svg class="w-7 h-7 text-gray-600 dark:text-gray-300" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"/>
          </svg>
        </button>
        <div class="p-12 flex items-center justify-center bg-gradient-to-br from-gray-50 to-gray-100 dark:from-gray-700 dark:to-gray-800">
          <img id="modal-icon" src="" alt="" class="w-96 h-96 object-contain dark:invert" />
        </div>
        <div class="p-8 border-t border-gray-100 dark:border-gray-700">
          <h3 id="modal-name" class="text-2xl font-semibold text-gray-900 dark:text-white mb-3"></h3>
          <p id="modal-desc" class="text-lg text-gray-600 dark:text-gray-300"></p>
        </div>
      </div>
    </div>
  </div>

  <script>
    const modal = document.getElementById('icon-modal');
    const modalIcon = document.getElementById('modal-icon');
    const modalName = document.getElementById('modal-name');
    const modalDesc = document.getElementById('modal-desc');
    const modalClose = document.getElementById('modal-close');
    const modalBackdrop = document.getElementById('modal-backdrop');

    document.querySelectorAll('.icon-card').forEach(card => {
      card.addEventListener('click', () => {
        const src = card.dataset.iconSrc;
        const name = card.dataset.iconName;
        const desc = card.dataset.iconDesc;
        modalIcon.src = src;
        modalIcon.alt = name;
        modalName.textContent = name;
        modalDesc.textContent = desc;
        modal.classList.remove('hidden');
        document.body.style.overflow = 'hidden';
      });
    });

    function closeModal() {
      modal.classList.add('hidden');
      document.body.style.overflow = '';
    }

    modalClose.addEventListener('click', closeModal);
    modalBackdrop.addEventListener('click', closeModal);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !modal.classList.contains('hidden')) {
        closeModal();
      }
    });

    // Theme toggle
    const themeToggle = document.getElementById('theme-toggle');
    const html = document.documentElement;

    // Check for saved preference or system preference
    if (localStorage.getItem('theme') === 'dark' ||
        (!localStorage.getItem('theme') && window.matchMedia('(prefers-color-scheme: dark)').matches)) {
      html.classList.add('dark');
    }

    themeToggle.addEventListener('click', () => {
      html.classList.toggle('dark');
      localStorage.setItem('theme', html.classList.contains('dark') ? 'dark' : 'light');
    });
  </script>
</body>
</html>`;
}

// Type for user context from auth middleware
interface UserContext {
  user: DecodedIdToken;
  pgUserId: string;
  correlationId?: string;
  startTime?: number;
}

const iconSetDownloadRoutes = new Hono<{ Variables: UserContext }>();

// Apply auth middleware to all routes
iconSetDownloadRoutes.use('*', authMiddleware);

// ============================================================================
// DOWNLOAD
// ============================================================================

// GET /api/icon-sets/:id/download - Download icon set as ZIP file
iconSetDownloadRoutes.get('/:id/download', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const iconSetId = c.req.param('id');
  const options = getRepositoryOptions(c);
  const correlationId = getCorrelationId(c);
  const logger = TraceLogger.create(correlationId, 'iconSets.download');

  try {
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(
      user.uid,
      user.email,
      options,
      timezone,
    );

    logger.debug('Downloading icon set', { iconSetId });

    const iconSetRepository = createIconSetRepository(options);

    // Get icon set details
    const iconSet = await iconSetRepository.findById(iconSetId);
    if (!iconSet) {
      return c.json({ error: 'Icon set not found' }, 404);
    }

    // Check access: user must own the icon set OR it must be public
    const isOwnIconSet = iconSet.creatorId === pgUser.id;
    if (!isOwnIconSet && !iconSet.pub) {
      return c.json({ error: 'Icon set not found' }, 404);
    }

    // Check if this is a community download (include license for all community downloads)
    const isCommunityDownload = c.req.query('source') === 'community';

    // Get all icons with SVGs
    const icons = await iconSetRepository.findIconsBySetId(iconSetId);

    // Increment download count and get the new value
    const downloadCount =
      await iconSetRepository.incrementDownloadCount(iconSetId);

    // Create ZIP file
    const zip = new JSZip();

    // Add manifest.json
    const manifest: IconSetBackupManifest = {
      backupDate: new Date().toISOString(), // Keep backupDate for manifest compatibility
      backupVersion: 1, // Keep backupVersion for manifest compatibility
      iconSet: {
        nm: iconSet.nm,
        desc: iconSet.desc,
        icnStyle: iconSet.icnStyle,
        lineThk: iconSet.lineThk,
        cornerSmoothing: iconSet.cornerSmoothing,
        useDef: iconSet.useDef,
      },
      icons: icons.map(
        (icon): IconSetBackupIcon => ({
          key: icon.key,
          nm: icon.nm,
          desc: icon.desc,
          creator: icon.creator ?? undefined,
          crt: icon.crt,
        }),
      ),
    };
    zip.file('manifest.json', JSON.stringify(manifest, null, 2));

    // Add CC0 license file for community downloads
    if (isCommunityDownload) {
      zip.file('LICENSE.txt', CC0_LICENSE_TEXT);
    }

    // Add icons folder with SVGs
    const iconsFolder = zip.folder('icons');
    for (const icon of icons) {
      if (icon.svg) {
        iconsFolder?.file(`${icon.key}.svg`, icon.svg);
      }
    }

    // Add index.html gallery with metadata
    const galleryMetadata: GalleryMetadata = {
      name: iconSet.nm,
      desc: iconSet.desc,
      style: iconSet.icnStyle,
      lineThickness: iconSet.lineThk,
      isPublic: iconSet.pub,
      likes: iconSet.likeCnt,
      downloads: downloadCount,
      creatorUn: iconSet.creatorUn,
    };
    const galleryHtml = generateGalleryHtml(galleryMetadata, icons);
    zip.file('index.html', galleryHtml);

    // Generate ZIP
    const zipBuffer = await zip.generateAsync({ type: 'nodebuffer' });

    // Generate safe filename
    const safeName = iconSet.nm.replace(/[^a-z0-9]/gi, '_');
    const date = new Date().toISOString().split('T')[0];
    const fileName = `${safeName}_icons_${date}.zip`;

    logger.info('Icon set download prepared', {
      iconSetId,
      iconCount: icons.length,
    });

    // Return ZIP file
    return new Response(zipBuffer, {
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${fileName}"`,
      },
    });
  } catch (error) {
    logger.error('Error downloading icon set', error);
    return c.json({ error: 'Failed to download icon set' }, 500);
  }
});

export default iconSetDownloadRoutes;

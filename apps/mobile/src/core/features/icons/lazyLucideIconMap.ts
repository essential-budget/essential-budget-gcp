import type { LucideIcon } from 'lucide-react';

type LucideIconMapModule = typeof import('./generated/LucideIconMap');

/**
 * Lazy loader for the full generated Lucide icon map (~1,600 icons, ~700 KB).
 *
 * The curated BudgetingIconMap (92 icons) covers every icon the app renders
 * at boot; the full map is only needed for user-chosen icons outside that
 * set (icon picker, custom icon sets). Importing it statically put the whole
 * library on the boot critical path (finding F-H3).
 *
 * The module is cached after the first load; getLoadedLucideIcon is
 * synchronous once loaded so icons render without flicker on re-renders.
 */
let loadedModule: LucideIconMapModule | null = null;
let loadPromise: Promise<LucideIconMapModule> | null = null;

export function isLucideMapLoaded(): boolean {
  return loadedModule !== null;
}

export function ensureLucideMapLoaded(): Promise<void> {
  if (loadedModule) {
    return Promise.resolve();
  }
  if (!loadPromise) {
    loadPromise = import('./generated/LucideIconMap').then((mod) => {
      loadedModule = mod;
      return mod;
    });
    // Allow a retry after a transient chunk-load failure instead of caching
    // the rejection forever.
    loadPromise.catch(() => {
      loadPromise = null;
    });
  }
  return loadPromise.then(() => undefined);
}

/**
 * Synchronous lookup; null while the map is still loading. Callers render a
 * dimension-stable placeholder for null and re-render via
 * ensureLucideMapLoaded()'s promise.
 */
export function getLoadedLucideIcon(icon: string): LucideIcon | null {
  if (!loadedModule) {
    return null;
  }
  return loadedModule.getLucideIcon(icon);
}

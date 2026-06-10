/**
 * IconService - Centralized icon management singleton
 *
 * Replaces IconSetContext with a non-React singleton that:
 * - Watches selectedBudget$ for icon set changes
 * - Loads custom icons from API
 * - Subscribes to SSE for real-time updates
 * - Provides icon resolution (custom SVG or Lucide fallback)
 *
 * All icon keys are PascalCase (e.g., "ShoppingCart") to match Lucide.
 */

import { Subscription } from 'rxjs';
import { distinctUntilChanged, map } from 'rxjs/operators';
import { ApiService } from '@/services/api/ApiService';
import { IconSetApiService } from '@/services/api/entities/IconSetApiService';
import { SanitizedApiError } from '@/services/api/ApiClient';
import { dataSyncSSE } from '@/services/DataSyncSSEService';
import { BudgetingIcons } from '@/core/features/icons/generated/BudgetingIcons';
import { getBudgetingIcon } from '@/core/features/icons/generated/BudgetingIconMap';
import type { LucideIcon } from 'lucide-react';
import type { EffectiveIcon } from '@my-eb-app/shared/schemas/budget-tracker';

/** Result of icon resolution */
export interface ResolvedIcon {
  /** The icon key (PascalCase) */
  key: string;
  /** Custom SVG if available */
  svg: string | null;
  /** Lucide component if no custom SVG */
  lucideComponent: LucideIcon | null;
  /** Whether we have a valid icon (either custom or Lucide) */
  found: boolean;
}

type IconChangeCallback = () => void;

class IconServiceClass {
  private static instance: IconServiceClass;

  /** Current icon set ID */
  private iconSetId: string | null = null;

  /** Map of PascalCase key -> custom SVG */
  private customIconMap = new Map<string, string>();

  /** Cache of PascalCase key -> Lucide component */
  private lucideCache = new Map<string, LucideIcon>();

  /** Listeners for icon changes */
  private changeListeners = new Set<IconChangeCallback>();

  /** RxJS subscription for budget changes */
  private budgetSubscription: Subscription | null = null;

  /** SSE unsubscribe function for icon-set events */
  private sseUnsubscribe: (() => void) | null = null;

  /** Whether the service has been initialized */
  private initialized = false;

  /** Loading state */
  private loading = false;

  private constructor() {
    this.buildLucideCache();
  }

  static getInstance(): IconServiceClass {
    if (!IconServiceClass.instance) {
      IconServiceClass.instance = new IconServiceClass();
    }
    return IconServiceClass.instance;
  }

  /**
   * Initialize the service - call once on app startup
   */
  initialize(): void {
    if (this.initialized) return;
    this.initialized = true;

    // Subscribe to budget changes
    const apiService = ApiService.getInstance();
    this.budgetSubscription = apiService.selectedBudget$
      .pipe(
        map((budget) => budget?.icnSetId || null),
        distinctUntilChanged(),
      )
      .subscribe((iconSetId) => {
        this.loadIconSet(iconSetId);
      });

    // Subscribe to SSE events for icon-set updates
    this.sseUnsubscribe = dataSyncSSE.subscribe(
      'icon-set',
      this.handleSSEUpdate,
    );
  }

  /**
   * Cleanup subscriptions - call on app shutdown
   */
  destroy(): void {
    this.budgetSubscription?.unsubscribe();
    this.budgetSubscription = null;
    this.sseUnsubscribe?.();
    this.sseUnsubscribe = null;
    this.initialized = false;
  }

  /**
   * Get the current icon set ID
   */
  getIconSetId(): string | null {
    return this.iconSetId;
  }

  /**
   * Check if currently loading
   */
  isLoading(): boolean {
    return this.loading;
  }

  /**
   * Get custom SVG for a key (if available)
   */
  getCustomSvg(key: string): string | null {
    return this.customIconMap.get(key) ?? null;
  }

  /**
   * Get Lucide component for a key (if it's a default icon)
   */
  getLucideComponent(key: string): LucideIcon | null {
    return this.lucideCache.get(key) ?? null;
  }

  /**
   * Resolve an icon key to either custom SVG or Lucide component
   */
  resolveIcon(key: string): ResolvedIcon {
    // Check for custom SVG first
    const svg = this.customIconMap.get(key);
    if (svg) {
      return { key, svg, lucideComponent: null, found: true };
    }

    // Fall back to Lucide
    const lucideComponent = this.lucideCache.get(key) ?? null;
    return {
      key,
      svg: null,
      lucideComponent,
      found: lucideComponent !== null,
    };
  }

  /**
   * Check if a key has a custom icon
   */
  hasCustomIcon(key: string): boolean {
    return this.customIconMap.has(key);
  }

  /**
   * Check if a key is a valid default icon
   */
  isDefaultIcon(key: string): boolean {
    return this.lucideCache.has(key);
  }

  /**
   * Subscribe to icon changes
   * Returns unsubscribe function
   */
  subscribe(callback: IconChangeCallback): () => void {
    this.changeListeners.add(callback);
    return () => {
      this.changeListeners.delete(callback);
    };
  }

  /**
   * Force refresh icons from API
   */
  async refresh(): Promise<void> {
    if (this.iconSetId) {
      await this.loadIconSet(this.iconSetId, true);
    }
  }

  /**
   * Load icon set from API
   */
  private async loadIconSet(
    iconSetId: string | null,
    force = false,
  ): Promise<void> {
    // Skip if same icon set and not forced
    if (!force && iconSetId === this.iconSetId) {
      return;
    }

    this.iconSetId = iconSetId;

    if (!iconSetId) {
      this.customIconMap.clear();
      this.notifyChange();
      return;
    }

    this.loading = true;
    this.notifyChange();

    try {
      const iconSetApi = IconSetApiService.getInstance();
      const response = await iconSetApi.get(iconSetId);

      // Build icon map (keys are PascalCase)
      this.customIconMap.clear();
      for (const icon of response.icons) {
        if (icon.svg) {
          this.customIconMap.set(icon.key, icon.svg);
        }
      }
    } catch (error) {
      // Handle missing icon sets gracefully - they may have been deleted
      // The budget's icnSetId reference is stale but we can still function with default icons
      if (error instanceof SanitizedApiError && error.code === 'NOT_FOUND') {
        console.warn(
          `[IconService] Icon set ${iconSetId} not found - using default icons. ` +
            `Budget has a stale icon set reference that should be cleared.`,
        );
      } else {
        console.error('[IconService] Failed to load icon set:', error);
      }
      this.customIconMap.clear();
    } finally {
      this.loading = false;
      this.notifyChange();
    }
  }

  /**
   * Handle SSE update for icon-set
   */
  private handleSSEUpdate = (event: {
    operation: string;
    entityId: string;
    data?: { icons?: EffectiveIcon[] };
  }): void => {
    // Only handle updates for the current icon set
    if (event.entityId !== this.iconSetId) {
      return;
    }

    if (event.operation === 'deleted') {
      this.customIconMap.clear();
      this.notifyChange();
      return;
    }

    // For created/updated, if icons are included, use them
    if (event.data?.icons) {
      this.customIconMap.clear();
      for (const icon of event.data.icons) {
        if (icon.svg) {
          this.customIconMap.set(icon.key, icon.svg);
        }
      }
      this.notifyChange();
    } else {
      // Otherwise, refresh from API
      this.refresh();
    }
  };

  /**
   * Build the Lucide component cache
   */
  private buildLucideCache(): void {
    const iconNames = Object.values(BudgetingIcons);
    for (const name of iconNames) {
      try {
        const component = getBudgetingIcon(name);
        this.lucideCache.set(name, component);
      } catch {
        // Icon not found, skip
      }
    }
  }

  /**
   * Notify all listeners of a change
   */
  private notifyChange(): void {
    for (const callback of this.changeListeners) {
      try {
        callback();
      } catch (error) {
        console.error('[IconService] Error in change listener:', error);
      }
    }
  }
}

/** Singleton instance */
export const IconService = IconServiceClass.getInstance();

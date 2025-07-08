// contexts/PlatformIconContext.tsx
import { createContext, useContext, FC, PropsWithChildren } from 'react';
import { isPlatform } from '@ionic/react';

/**
 * Settings for platform-specific icon rendering
 */
export interface PlatformSettings {
  /** Icon size in pixels */
  size: number;
  /** Icon stroke width */
  strokeWidth: number;
  /** Optional CSS transform (used for platform-specific adjustments) */
  transform?: string;
}

/** Supported platforms for icon rendering */
export type Platform = 'ios' | 'android' | 'web';

/**
 * Context interface for platform-specific icon settings
 */
export interface PlatformIconContextType {
  /** Current platform */
  platform: Platform;
  /** Platform-specific settings */
  settings: PlatformSettings;
}

/**
 * Context for managing platform-specific icon settings across the application.
 * Provides default settings for the 'web' platform.
 */
export const PlatformIconContext = createContext<PlatformIconContextType>({
  platform: 'web',
  settings: {
    size: 24,
    strokeWidth: 1.75,
  },
});

/**
 * Provider component that detects the current platform and provides appropriate icon settings.
 * Should be placed near the root of your application.
 *
 * Platform-specific settings:
 * - iOS:
 *   - Larger icons (28px) with thinner strokes (1.5)
 *   - Slight vertical adjustment for alignment
 * - Android:
 *   - Standard Material Design size (24px)
 *   - Thicker strokes (2.0) for better visibility
 * - Web:
 *   - Standard size (24px)
 *   - Balanced stroke width (1.75)
 *
 * @example
 * ```tsx
 * // In your App.tsx
 * const App = () => {
 *   return (
 *     <IonApp>
 *       <PlatformIconProvider>
 *         <App />
 *       </PlatformIconProvider>
 *     </IonApp>
 *   );
 * };
 *
 * // Usage with custom settings (for testing)
 * <PlatformIconProvider>
 *   <YourComponent />
 * </PlatformIconProvider>
 * ```
 */
export const PlatformIconProvider: FC<PropsWithChildren> = ({ children }) => {
  // Detect platform once with explicit typing
  const platform: Platform = isPlatform('ios')
    ? 'ios'
    : isPlatform('android')
      ? 'android'
      : 'web';

  // Define settings based on platform
  const settings: PlatformSettings = {
    ios: {
      size: 28,
      strokeWidth: 1.5,
      transform: 'translateY(1px)', // Slight adjustment for iOS visual alignment
    },
    android: {
      size: 24,
      strokeWidth: 2,
    },
    web: {
      size: 24,
      strokeWidth: 1.75,
    },
  }[platform];

  const value: PlatformIconContextType = { platform, settings };

  return (
    <PlatformIconContext.Provider value={value}>
      {children}
    </PlatformIconContext.Provider>
  );
};

/**
 * Hook for accessing platform-specific icon settings within components.
 * Must be used within a PlatformIconProvider.
 *
 * @returns {PlatformIconContextType} The current platform and its icon settings
 *
 * @example
 * ```tsx
 * const MyComponent = () => {
 *   const { platform, settings } = usePlatformIcon();
 *
 *   return (
 *     <div style={{ fontSize: settings.size }}>
 *       Current platform: {platform}
 *     </div>
 *   );
 * };
 * ```
 *
 * @throws {Error} When used outside of a PlatformIconProvider
 */
export const usePlatformIcon = () => {
  const context = useContext(PlatformIconContext);
  if (!context) {
    throw new Error(
      'usePlatformIcon must be used within a PlatformIconProvider',
    );
  }
  return context;
};

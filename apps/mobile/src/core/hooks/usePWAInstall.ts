import { useState, useEffect, useCallback } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

type Platform = 'ios' | 'android' | 'desktop';

interface PWAInstallState {
  /** Whether the install option should be shown (any supported browser, not already installed) */
  canShowInstall: boolean;
  /** Whether we can trigger a native install prompt (Chromium browsers on Android, desktop, or ChromeOS) */
  canPromptInstall: boolean;
  /** Detected platform */
  platform: Platform;
  /** Whether the app is already installed (standalone mode) */
  isInstalled: boolean;
  /** Trigger the native install prompt (Chromium browsers only) */
  promptInstall: () => Promise<boolean>;
}

/**
 * Hook for PWA installation detection and prompting.
 *
 * - Detects whether the app is already installed (standalone mode)
 * - Captures the beforeinstallprompt event for Chromium browsers (Android, desktop, ChromeOS)
 * - Provides platform detection for showing appropriate install instructions
 */
export function usePWAInstall(): PWAInstallState {
  const [installPrompt, setInstallPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [platform, setPlatform] = useState<Platform>('desktop');

  useEffect(() => {
    // Detect platform
    const userAgent = navigator.userAgent.toLowerCase();
    const isIOS =
      /ipad|iphone|ipod/.test(userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const isAndroid = /android/.test(userAgent);

    if (isIOS) {
      setPlatform('ios');
    } else if (isAndroid) {
      setPlatform('android');
    } else {
      setPlatform('desktop');
    }

    // Check if already installed (standalone mode)
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as { standalone?: boolean }).standalone === true;

    if (isStandalone) {
      setIsInstalled(true);
      return;
    }

    // Listen for the beforeinstallprompt event (Android/Chrome only)
    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault(); // Prevent browser's default mini-infobar
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);

    // Listen for successful install
    const handleAppInstalled = () => {
      setIsInstalled(true);
      setInstallPrompt(null);
    };

    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      window.removeEventListener(
        'beforeinstallprompt',
        handleBeforeInstallPrompt,
      );
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const promptInstall = useCallback(async (): Promise<boolean> => {
    if (!installPrompt) return false;

    await installPrompt.prompt();
    const { outcome } = await installPrompt.userChoice;

    if (outcome === 'accepted') {
      setInstallPrompt(null);
      return true;
    }

    return false;
  }, [installPrompt]);

  // Show the install option whenever the app isn't already running as a PWA.
  // Mobile browsers always get the menu entry (instructions cover the manual
  // path). Desktop browsers get it too: Chromium browsers can prompt
  // directly via beforeinstallprompt, and other browsers show fallback
  // instructions for the address-bar install icon or browser-specific paths.
  const canShowInstall = !isInstalled;

  return {
    canShowInstall,
    canPromptInstall: !!installPrompt,
    platform,
    isInstalled,
    promptInstall,
  };
}

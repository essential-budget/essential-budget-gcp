import { Capacitor } from '@capacitor/core';
import {
  SupportPlatformSchema,
  type SupportPlatform,
} from '@my-eb-app/shared/schemas/support';

export class PlatformService {
  static isNative(): boolean {
    return Capacitor.isNativePlatform();
  }

  static isWeb(): boolean {
    return !Capacitor.isNativePlatform();
  }

  /**
   * Where the client runs, as the support capsule names it (support modal
   * A2, S4). `Capacitor.getPlatform()` is typed `string`, so the value is
   * narrowed with the shared enum's `safeParse`; anything else (a future
   * Capacitor platform, an unexpected string) is reported as `'web'` with a
   * warning rather than thrown, because the modal must still send.
   */
  static getPlatform(): SupportPlatform {
    const raw = Capacitor.getPlatform();
    const parsed = SupportPlatformSchema.safeParse(raw);
    if (parsed.success) return parsed.data;
    console.warn(
      `[PlatformService] Unknown Capacitor platform "${raw}", reporting web`,
    );
    return 'web';
  }

  static supportsAppleSignIn(): boolean {
    // Available on all platforms once Apple Service ID is configured
    // For now, return false until Apple Developer account is set up
    return false;
  }
}

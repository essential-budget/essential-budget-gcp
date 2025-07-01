import { Capacitor } from '@capacitor/core';

export class PlatformService {
  static isNative(): boolean {
    return Capacitor.isNativePlatform();
  }

  static isWeb(): boolean {
    return !Capacitor.isNativePlatform();
  }

  static supportsAppleSignIn(): boolean {
    // Available on all platforms once Apple Service ID is configured
    // For now, return false until Apple Developer account is set up
    return false;
  }
}

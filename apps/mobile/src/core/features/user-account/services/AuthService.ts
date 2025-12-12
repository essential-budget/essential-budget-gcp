import {
  signOut,
  User as FirebaseUser,
  signInWithCredential,
  GoogleAuthProvider,
} from 'firebase/auth';
import { FirebaseAuthentication } from '@capacitor-firebase/authentication';
import { auth } from '@/core/config/firebase-config';
import { PlatformService } from '@/core/features/platform/services/PlatformService';
import { StorageUtils } from '@/core/utils/StorageUtils';

export interface AuthResult {
  success: boolean;
  user?: FirebaseUser;
  error?: string;
}

export class AuthService {
  private static initialized = false;

  static async initialize(): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;
  }

  static async signInWithGoogle(): Promise<AuthResult> {
    try {
      await this.initialize();

      // 1. Get result from Capacitor plugin
      const result = await FirebaseAuthentication.signInWithGoogle();

      if (result.user && result.credential?.idToken) {
        // 2. BRIDGE CODE STARTS HERE - Extract token from plugin
        const credential = GoogleAuthProvider.credential(
          result.credential.idToken,
        );

        // 3. Sign into main Firebase Auth with that token
        const userCredential = await signInWithCredential(auth, credential);

        // 4. Return the main Firebase user (triggers onAuthStateChanged)
        return { success: true, user: userCredential.user };
      } else {
        return { success: false, error: 'Google sign-in failed' };
      }
    } catch (error: any) {
      return { success: false, error: this.getErrorMessage(error) };
    }
  }

  static async signInWithApple(): Promise<AuthResult> {
    try {
      if (!PlatformService.supportsAppleSignIn()) {
        return { success: false, error: 'Apple Sign-In not configured' };
      }

      await this.initialize();
      const result = await FirebaseAuthentication.signInWithApple();

      if (result.user) {
        return { success: true, user: auth.currentUser || undefined };
      } else {
        return { success: false, error: 'Apple sign-in failed' };
      }
    } catch (error: any) {
      return { success: false, error: this.getErrorMessage(error) };
    }
  }

  static async logout(): Promise<void> {
    // Clear cached theme before signing out
    await StorageUtils.clearCachedTheme();
    await signOut(auth);
  }

  private static getErrorMessage(error: any): string {
    console.error('>>> AuthService: Full error object:', JSON.stringify(error));
    switch (error.code) {
      case 'auth/network-request-failed':
        return 'Network error';
      case 'auth/popup-closed-by-user':
        return 'Sign-in was cancelled';
      case 'auth/popup-blocked':
        return 'Popup was blocked by your browser';
      case 'auth/too-many-requests':
        return 'Too many failed attempts';
      default:
        return error.message || 'Authentication failed';
    }
  }
}

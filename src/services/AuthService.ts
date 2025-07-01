import { signOut, User as FirebaseUser } from 'firebase/auth';
import { FirebaseAuthentication } from '@capacitor-firebase/authentication';
import { auth } from '../firebase-config';
import { PlatformService } from './PlatformService';

export interface AuthResult {
  success: boolean;
  user?: FirebaseUser;
  error?: string;
}

export class AuthService {
  private static initialized = false;

  static async initialize(): Promise<void> {
    if (this.initialized) return;
    // No configuration needed for newer versions
    this.initialized = true;
  }

  static async signInWithGoogle(): Promise<AuthResult> {
    try {
      await this.initialize();
      const result = await FirebaseAuthentication.signInWithGoogle();

      // The plugin automatically updates Firebase Auth state
      // We just need to check if the operation was successful
      if (result.user) {
        // Return the current Firebase user (will be updated by onAuthStateChanged)
        return { success: true, user: auth.currentUser || undefined };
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

      // The plugin automatically updates Firebase Auth state
      if (result.user) {
        // Return the current Firebase user (will be updated by onAuthStateChanged)
        return { success: true, user: auth.currentUser || undefined };
      } else {
        return { success: false, error: 'Apple sign-in failed' };
      }
    } catch (error: any) {
      return { success: false, error: this.getErrorMessage(error) };
    }
  }

  static async logout(): Promise<void> {
    await signOut(auth);
  }

  private static getErrorMessage(error: any): string {
    switch (error.code) {
      case 'auth/network-request-failed':
        return 'Network error';
      case 'auth/popup-closed-by-user':
        return 'Sign-in was cancelled';
      case 'auth/popup-blocked':
        return 'Popup was blocked by your browser';
      case 'auth/too-many-requests':
        return 'Too many failed attempts. Please try again later';
      default:
        return error.message || 'Authentication failed';
    }
  }
}

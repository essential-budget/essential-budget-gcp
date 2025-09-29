/**
 * Firestore implementation of UserRepository.
 * Manages user data in Firestore with the following features:
 * - Document path: 'users/{userId}'
 * - Automatic timestamp management
 * - Soft deletion with retention period
 * - Profile updates with merge support
 * - Email lookup via query
 *
 * @remarks
 * User documents include metadata fields:
 * - in: Last login timestamp
 * - up: Sign up timestamp (initial registration)
 * - ddt: Deletion date (for soft deletes)
 * Uses server timestamps for all date fields via DateUtils
 */

import { FirestoreRepository } from '@/core/repositories/FirestoreRepository';
import { UserRepository } from './UserRepository';
import { User } from '@/features/budget-tracker/types';
import { User as FirebaseUser } from 'firebase/auth';
import {
  Firestore,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  DocumentSnapshot,
} from 'firebase/firestore';
import { BehaviorSubject } from 'rxjs';
import { DateUtils } from '@/core/utils/DateUtils';
import { removeUndefined } from '@/core/utils/ObjectUtils';

export class FirestoreUserRepository
  extends FirestoreRepository<User>
  implements UserRepository
{
  private userSubject = new BehaviorSubject<User | null>(null);
  public readonly user$ = this.userSubject.asObservable();

  constructor(protected readonly firestore: Firestore) {
    super(firestore);
  }

  private initialize(): void {
    this.userSubject.next(null);
  }

  protected getCollectionPath(): string {
    return 'users';
  }

  private getCurrentUserId(): string {
    const currentUser = this.userSubject.getValue();
    if (!currentUser) {
      throw new Error('No user is currently logged in');
    }
    return currentUser.id;
  }

  /**
   * Sets the current user, creating or updating user data
   */
  async setUser(fbUser: FirebaseUser): Promise<void> {
    this.initialize();

    // Try to find existing user by uid
    const userDoc = doc(this.getCollectionRef(), fbUser.uid);
    const docSnap = await getDoc(userDoc);

    const userData: Partial<User> = {
      id: fbUser.uid,
      eml: fbUser.email || undefined,
      nm: fbUser.displayName || undefined,
      prv: fbUser.providerId,
      in: DateUtils.getServerTimestamp(),
    };

    // Development bypass for testing premium features
    if (
      import.meta.env.VITE_DEV_BYPASS_SUBSCRIPTION === 'true' &&
      window.location.hostname === 'localhost'
    ) {
      userData.subscription = {
        status: 'premium',
        source: 'stripe',
      };
    }

    if (!docSnap.exists()) {
      // First time login - set sign up timestamp
      userData.up = DateUtils.getServerTimestamp();
    }

    removeUndefined(userDoc);
    await setDoc(userDoc, this.serialize(userData), { merge: true });

    // Update userSubject with either existing or new user data
    const user = this.deserializeDoc(await getDoc(userDoc));
    if (user) {
      // Apply premium bypass to the user object if enabled
      if (
        import.meta.env.VITE_DEV_BYPASS_SUBSCRIPTION === 'true' &&
        window.location.hostname === 'localhost'
      ) {
        user.subscription = {
          status: 'premium',
          source: 'stripe',
        };
      }
      this.userSubject.next(user);
    }
  }

  /**
   * Updates user profile information
   */
  async updateProfile(profile: Partial<User>): Promise<void> {
    const userId = this.getCurrentUserId();

    const data = {
      ...profile,
      id: userId,
    };

    removeUndefined(data);
    await this.update(data);
  }

  /**
   * Soft deletes a user account
   */
  async softDelete(): Promise<void> {
    const userId = this.getCurrentUserId();

    await updateDoc(doc(this.getCollectionRef(), userId), {
      x: true,
      ddt: DateUtils.getServerTimestamp(),
    });
  }

  /**
   * Checks if a user exists and is not deleted
   */
  async exists(): Promise<boolean> {
    const userId = this.getCurrentUserId();

    const docSnap = await getDoc(doc(this.getCollectionRef(), userId));
    if (!docSnap.exists()) return false;

    const userData = docSnap.data();
    return !userData?.x;
  }

  /**
   * Override serialize to handle timestamps
   */
  protected override serialize(item: Partial<User>): Record<string, unknown> {
    const data = super.serialize(item);

    // Convert any Date objects to Firestore Timestamps
    Object.entries(data).forEach(([key, value]) => {
      if (value instanceof Date) {
        data[key] = DateUtils.toTimestamp(value);
      }
    });

    return data;
  }

  /**
   * Override deserializeDoc to handle timestamps
   */
  protected override deserializeDoc(doc: DocumentSnapshot): User | null {
    if (!doc.exists()) return null;

    const data = doc.data();
    const user = {
      ...data,
      id: doc.id,
    } as User;

    // Development bypass for testing premium features
    if (
      import.meta.env.VITE_DEV_BYPASS_SUBSCRIPTION === 'true' &&
      window.location.hostname === 'localhost'
    ) {
      user.subscription = {
        status: 'premium',
        source: 'stripe',
      };
    }

    return user;
  }
}

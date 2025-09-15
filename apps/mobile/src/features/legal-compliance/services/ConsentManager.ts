import { db as firestore, auth } from '@/core/config/firebase-config';
import { doc, setDoc, getDoc, updateDoc } from 'firebase/firestore';

export interface ConsentRecord {
  userId: string;
  termsAccepted: boolean;
  termsVersion: string;
  termsAcceptedAt: number;
  privacyAccepted: boolean;
  privacyVersion: string;
  privacyAcceptedAt: number;
  isOver18: boolean;
  ageVerifiedAt: number;
  ipAddress?: string;
  bankUploadConsent?: boolean;
  bankUploadConsentAt?: number;
  aiFeatureConsent?: boolean;
  aiFeatureConsentAt?: number;
  createdAt: number;
  updatedAt: number;
}

class ConsentManagerService {
  private readonly COLLECTION = 'legal_consents';
  private readonly TERMS_VERSION = '1.0';
  private readonly PRIVACY_VERSION = '1.0';

  /**
   * Records initial consent during signup/login
   */
  async recordInitialConsent(
    userId: string,
    termsAccepted: boolean,
    privacyAccepted: boolean,
    isOver18: boolean
  ): Promise<void> {
    try {
      const consentRecord: ConsentRecord = {
        userId,
        termsAccepted,
        termsVersion: this.TERMS_VERSION,
        termsAcceptedAt: Date.now(),
        privacyAccepted,
        privacyVersion: this.PRIVACY_VERSION,
        privacyAcceptedAt: Date.now(),
        isOver18,
        ageVerifiedAt: Date.now(),
        ipAddress: await this.getHashedIP(),
        createdAt: Date.now(),
        updatedAt: Date.now()
      };

      await setDoc(doc(firestore, this.COLLECTION, userId), consentRecord);
    } catch (error) {
      console.error('Error recording consent:', error);
      throw error;
    }
  }

  /**
   * Records bank upload consent
   */
  async recordBankUploadConsent(userId: string): Promise<void> {
    try {
      await updateDoc(doc(firestore, this.COLLECTION, userId), {
        bankUploadConsent: true,
        bankUploadConsentAt: Date.now(),
        updatedAt: Date.now()
      });
    } catch (error) {
      console.error('Error recording bank upload consent:', error);
      throw error;
    }
  }

  /**
   * Records AI feature consent (premium users only)
   */
  async recordAIFeatureConsent(userId: string): Promise<void> {
    try {
      await updateDoc(doc(firestore, this.COLLECTION, userId), {
        aiFeatureConsent: true,
        aiFeatureConsentAt: Date.now(),
        updatedAt: Date.now()
      });
    } catch (error) {
      console.error('Error recording AI feature consent:', error);
      throw error;
    }
  }

  /**
   * Checks if user has given consent for bank uploads
   */
  async hasBankUploadConsent(userId: string): Promise<boolean> {
    try {
      const docRef = doc(firestore, this.COLLECTION, userId);
      const docSnap = await getDoc(docRef);
      
      if (docSnap.exists()) {
        const data = docSnap.data() as ConsentRecord;
        return data.bankUploadConsent === true;
      }
      
      return false;
    } catch (error) {
      console.error('Error checking bank upload consent:', error);
      return false;
    }
  }

  /**
   * Checks if user has given consent for AI features
   */
  async hasAIFeatureConsent(userId: string): Promise<boolean> {
    try {
      const docRef = doc(firestore, this.COLLECTION, userId);
      const docSnap = await getDoc(docRef);
      
      if (docSnap.exists()) {
        const data = docSnap.data() as ConsentRecord;
        return data.aiFeatureConsent === true;
      }
      
      return false;
    } catch (error) {
      console.error('Error checking AI feature consent:', error);
      return false;
    }
  }

  /**
   * Gets consent record for a user
   */
  async getConsentRecord(userId: string): Promise<ConsentRecord | null> {
    try {
      const docRef = doc(firestore, this.COLLECTION, userId);
      const docSnap = await getDoc(docRef);
      
      if (docSnap.exists()) {
        return docSnap.data() as ConsentRecord;
      }
      
      return null;
    } catch (error) {
      console.error('Error getting consent record:', error);
      return null;
    }
  }

  /**
   * Gets a hashed version of the user's IP address for audit purposes
   * Note: This is a placeholder - actual implementation would need
   * to get real IP from server-side
   */
  private async getHashedIP(): Promise<string> {
    // In production, this should be done server-side
    // For now, return a placeholder
    return 'hashed_ip_placeholder';
  }
}

export const ConsentManager = new ConsentManagerService();
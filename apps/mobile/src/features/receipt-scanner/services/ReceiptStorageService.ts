/**
 * Receipt Storage Service
 * 
 * Handles storing receipt data and images in Firebase
 * Ensures complete user isolation and data security
 */

import { 
  collection,
  doc,
  setDoc,
  getDoc,
  getDocs,
  query,
  where,
  orderBy,
  limit,
  deleteDoc,
  Timestamp,
  serverTimestamp
} from 'firebase/firestore';
import { 
  ref,
  uploadString,
  getDownloadURL,
  deleteObject
} from 'firebase/storage';
import { db, storage, auth } from '@/core/config/firebase-config';
import { Receipt, ReceiptItem } from './ReceiptScannerService';

export interface StoredReceipt extends Omit<Receipt, 'createdAt'> {
  userId: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
  imageStoragePath?: string;
  isDeleted?: boolean;
  tags?: string[];
  notes?: string;
}

export interface ReceiptFilter {
  startDate?: Date;
  endDate?: Date;
  merchant?: string;
  minAmount?: number;
  maxAmount?: number;
  tags?: string[];
}

class ReceiptStorageService {
  private readonly COLLECTION = 'receipts';
  private readonly STORAGE_BUCKET = 'receipt-images';

  /**
   * Get current user ID
   */
  private getCurrentUserId(): string {
    const user = auth.currentUser;
    if (!user) {
      throw new Error('User not authenticated');
    }
    return user.uid;
  }

  /**
   * Save receipt to Firebase
   */
  async saveReceipt(
    receipt: Receipt,
    imageBase64?: string
  ): Promise<StoredReceipt> {
    const userId = this.getCurrentUserId();
    
    try {
      // Generate receipt ID if not provided
      const receiptId = receipt.id || this.generateReceiptId();
      
      // Upload image to Firebase Storage if provided
      let imageUrl = receipt.imageUrl;
      let imageStoragePath: string | undefined;
      
      if (imageBase64) {
        const uploadResult = await this.uploadReceiptImage(
          userId,
          receiptId,
          imageBase64
        );
        imageUrl = uploadResult.url;
        imageStoragePath = uploadResult.path;
      }

      // Prepare receipt data with user isolation
      const storedReceipt: StoredReceipt = {
        ...receipt,
        id: receiptId,
        userId,
        imageUrl,
        imageStoragePath,
        createdAt: serverTimestamp() as Timestamp,
        updatedAt: serverTimestamp() as Timestamp,
        isDeleted: false
      };

      // Store in Firestore with user-scoped path
      const receiptRef = doc(
        db,
        'users',
        userId,
        this.COLLECTION,
        receiptId
      );
      
      await setDoc(receiptRef, {
        ...storedReceipt,
        // Store items as subcollection for better querying
        items: storedReceipt.items.map(item => ({
          ...item,
          id: item.id || this.generateItemId()
        }))
      });

      console.log('Receipt saved successfully:', receiptId);
      return storedReceipt;
    } catch (error) {
      console.error('Failed to save receipt:', error);
      throw new Error('Failed to save receipt');
    }
  }

  /**
   * Get receipt by ID
   */
  async getReceipt(receiptId: string): Promise<StoredReceipt | null> {
    const userId = this.getCurrentUserId();
    
    try {
      const receiptRef = doc(
        db,
        'users',
        userId,
        this.COLLECTION,
        receiptId
      );
      
      const receiptDoc = await getDoc(receiptRef);
      
      if (!receiptDoc.exists()) {
        return null;
      }
      
      const data = receiptDoc.data() as StoredReceipt;
      
      // Verify user ownership
      if (data.userId !== userId) {
        console.error('Unauthorized access attempt to receipt:', receiptId);
        return null;
      }
      
      return data;
    } catch (error) {
      console.error('Failed to get receipt:', error);
      throw new Error('Failed to get receipt');
    }
  }

  /**
   * Get all receipts for current user
   */
  async getUserReceipts(
    filter?: ReceiptFilter,
    maxResults: number = 50
  ): Promise<StoredReceipt[]> {
    const userId = this.getCurrentUserId();
    
    try {
      let q = query(
        collection(db, 'users', userId, this.COLLECTION),
        where('isDeleted', '==', false),
        orderBy('createdAt', 'desc'),
        limit(maxResults)
      );

      // Apply filters if provided
      if (filter) {
        if (filter.startDate) {
          q = query(q, where('transaction.date', '>=', filter.startDate.toISOString()));
        }
        if (filter.endDate) {
          q = query(q, where('transaction.date', '<=', filter.endDate.toISOString()));
        }
        if (filter.merchant) {
          q = query(q, where('merchant.name', '==', filter.merchant));
        }
        if (filter.minAmount !== undefined) {
          q = query(q, where('transaction.total', '>=', filter.minAmount));
        }
        if (filter.maxAmount !== undefined) {
          q = query(q, where('transaction.total', '<=', filter.maxAmount));
        }
        if (filter.tags && filter.tags.length > 0) {
          q = query(q, where('tags', 'array-contains-any', filter.tags));
        }
      }

      const querySnapshot = await getDocs(q);
      const receipts: StoredReceipt[] = [];
      
      querySnapshot.forEach((doc) => {
        const data = doc.data() as StoredReceipt;
        // Double-check user ownership
        if (data.userId === userId) {
          receipts.push(data);
        }
      });
      
      return receipts;
    } catch (error) {
      console.error('Failed to get user receipts:', error);
      throw new Error('Failed to get receipts');
    }
  }

  /**
   * Update receipt
   */
  async updateReceipt(
    receiptId: string,
    updates: Partial<Receipt>
  ): Promise<void> {
    const userId = this.getCurrentUserId();
    
    try {
      const receiptRef = doc(
        db,
        'users',
        userId,
        this.COLLECTION,
        receiptId
      );
      
      // Verify ownership before updating
      const existing = await getDoc(receiptRef);
      if (!existing.exists() || existing.data()?.userId !== userId) {
        throw new Error('Receipt not found or unauthorized');
      }
      
      await setDoc(receiptRef, {
        ...updates,
        updatedAt: serverTimestamp()
      }, { merge: true });
      
      console.log('Receipt updated successfully:', receiptId);
    } catch (error) {
      console.error('Failed to update receipt:', error);
      throw new Error('Failed to update receipt');
    }
  }

  /**
   * Soft delete receipt (mark as deleted)
   */
  async deleteReceipt(receiptId: string): Promise<void> {
    const userId = this.getCurrentUserId();
    
    try {
      const receiptRef = doc(
        db,
        'users',
        userId,
        this.COLLECTION,
        receiptId
      );
      
      // Verify ownership before deleting
      const existing = await getDoc(receiptRef);
      if (!existing.exists() || existing.data()?.userId !== userId) {
        throw new Error('Receipt not found or unauthorized');
      }
      
      // Soft delete - mark as deleted but keep data
      await setDoc(receiptRef, {
        isDeleted: true,
        updatedAt: serverTimestamp()
      }, { merge: true });
      
      console.log('Receipt deleted successfully:', receiptId);
    } catch (error) {
      console.error('Failed to delete receipt:', error);
      throw new Error('Failed to delete receipt');
    }
  }

  /**
   * Permanently delete receipt and its image
   */
  async permanentlyDeleteReceipt(receiptId: string): Promise<void> {
    const userId = this.getCurrentUserId();
    
    try {
      // Get receipt to find image path
      const receipt = await this.getReceipt(receiptId);
      if (!receipt) {
        throw new Error('Receipt not found');
      }
      
      // Delete image from storage if exists
      if (receipt.imageStoragePath) {
        try {
          const imageRef = ref(storage, receipt.imageStoragePath);
          await deleteObject(imageRef);
        } catch (error) {
          console.error('Failed to delete image:', error);
          // Continue even if image deletion fails
        }
      }
      
      // Delete from Firestore
      const receiptRef = doc(
        db,
        'users',
        userId,
        this.COLLECTION,
        receiptId
      );
      await deleteDoc(receiptRef);
      
      console.log('Receipt permanently deleted:', receiptId);
    } catch (error) {
      console.error('Failed to permanently delete receipt:', error);
      throw new Error('Failed to permanently delete receipt');
    }
  }

  /**
   * Upload receipt image to Firebase Storage
   */
  private async uploadReceiptImage(
    userId: string,
    receiptId: string,
    imageBase64: string
  ): Promise<{ url: string; path: string }> {
    try {
      // Create storage path with user isolation
      const timestamp = Date.now();
      const storagePath = `${this.STORAGE_BUCKET}/${userId}/${receiptId}_${timestamp}.jpg`;
      const storageRef = ref(storage, storagePath);
      
      // Upload image
      await uploadString(storageRef, imageBase64, 'base64', {
        contentType: 'image/jpeg'
      });
      
      // Get download URL
      const url = await getDownloadURL(storageRef);
      
      return { url, path: storagePath };
    } catch (error) {
      console.error('Failed to upload receipt image:', error);
      throw new Error('Failed to upload image');
    }
  }

  /**
   * Get receipt statistics for user
   */
  async getReceiptStats(): Promise<{
    totalReceipts: number;
    totalAmount: number;
    averageAmount: number;
    topMerchants: { name: string; count: number }[];
  }> {
    const receipts = await this.getUserReceipts(undefined, 1000);
    
    const totalReceipts = receipts.length;
    const totalAmount = receipts.reduce((sum, r) => sum + r.transaction.total, 0);
    const averageAmount = totalReceipts > 0 ? totalAmount / totalReceipts : 0;
    
    // Calculate top merchants
    const merchantCounts = new Map<string, number>();
    receipts.forEach(r => {
      const count = merchantCounts.get(r.merchant.name) || 0;
      merchantCounts.set(r.merchant.name, count + 1);
    });
    
    const topMerchants = Array.from(merchantCounts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);
    
    return {
      totalReceipts,
      totalAmount,
      averageAmount,
      topMerchants
    };
  }

  /**
   * Generate unique receipt ID
   */
  private generateReceiptId(): string {
    return `receipt_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }

  /**
   * Generate unique item ID
   */
  private generateItemId(): string {
    return `item_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }

  /**
   * Search receipts by text
   */
  async searchReceipts(searchText: string): Promise<StoredReceipt[]> {
    // For now, get all receipts and filter client-side
    // In production, consider using Algolia or similar for full-text search
    const receipts = await this.getUserReceipts(undefined, 100);
    
    const searchLower = searchText.toLowerCase();
    return receipts.filter(receipt => {
      // Search in merchant name
      if (receipt.merchant.name.toLowerCase().includes(searchLower)) {
        return true;
      }
      
      // Search in items
      if (receipt.items.some(item => 
        item.name.toLowerCase().includes(searchLower)
      )) {
        return true;
      }
      
      // Search in tags
      if (receipt.tags?.some(tag => 
        tag.toLowerCase().includes(searchLower)
      )) {
        return true;
      }
      
      // Search in notes
      if (receipt.notes?.toLowerCase().includes(searchLower)) {
        return true;
      }
      
      return false;
    });
  }
}

// Export singleton instance
export const receiptStorage = new ReceiptStorageService();

// Export class for testing
export default ReceiptStorageService;
/**
 * Receipt Scanner Service - Frontend Implementation
 * 
 * This service handles receipt scanning for the mobile app.
 * It uses the centralized AIClientService to communicate with the backend.
 * 
 * NO AI PROVIDER LOGIC should exist here - all AI processing happens on the backend.
 */

import { aiClient } from '@/shared/services/AIClientService';
import { Camera, CameraResultType, CameraSource } from '@capacitor/camera';

export interface Receipt {
  id: string;
  merchant: {
    name: string;
    address?: string;
    category?: string;
  };
  transaction: {
    date: string;
    time?: string;
    total: number;
  };
  items: ReceiptItem[];
  imageUrl: string;
  confidence: number;
  createdAt: Date;
}

export interface ReceiptItem {
  id: string;
  name: string;
  quantity: number;
  price: number;
  category?: string;
  brand?: string;
}

export interface ScanOptions {
  shareAnonymously?: boolean;
  reasoningLevel?: 'minimal' | 'low' | 'medium' | 'high';
}

class ReceiptScannerService {
  /**
   * Capture receipt image using device camera
   */
  async captureReceipt(): Promise<string> {
    try {
      const image = await Camera.getPhoto({
        quality: 90,
        allowEditing: false,
        resultType: CameraResultType.Base64,
        source: CameraSource.Camera,
        width: 1024, // Optimize for OCR
        preserveAspectRatio: true
      });

      if (!image.base64String) {
        throw new Error('Failed to capture image');
      }

      return image.base64String;
    } catch (error) {
      console.error('Camera capture failed:', error);
      throw new Error('Failed to capture receipt image');
    }
  }

  /**
   * Scan and process a receipt using the backend AI service
   * All OCR and AI processing happens on the backend
   */
  async scanReceipt(
    imageBase64: string,
    options: ScanOptions = {}
  ): Promise<Receipt> {
    try {
      // Use centralized AI client service
      const response = await aiClient.scanReceipt({
        imageBase64,
        shareAnonymously: options.shareAnonymously || false,
        settings: {
          reasoningLevel: options.reasoningLevel || 'medium'
        }
      });

      // Backend returns fully processed receipt data
      return response.receipt;
    } catch (error) {
      console.error('Receipt scan failed:', error);
      throw error;
    }
  }

  /**
   * Get receipt from gallery
   */
  async selectFromGallery(): Promise<string> {
    try {
      const image = await Camera.getPhoto({
        quality: 90,
        allowEditing: false,
        resultType: CameraResultType.Base64,
        source: CameraSource.Photos,
        width: 1024,
        preserveAspectRatio: true
      });

      if (!image.base64String) {
        throw new Error('Failed to select image');
      }

      return image.base64String;
    } catch (error) {
      console.error('Gallery selection failed:', error);
      throw new Error('Failed to select receipt from gallery');
    }
  }

  /**
   * Process multiple receipts in batch
   */
  async batchScanReceipts(
    images: string[],
    options: ScanOptions = {}
  ): Promise<Receipt[]> {
    // Process receipts sequentially to avoid rate limits
    const receipts: Receipt[] = [];
    
    for (const imageBase64 of images) {
      try {
        const receipt = await this.scanReceipt(imageBase64, options);
        receipts.push(receipt);
        
        // Add small delay between requests
        await this.delay(500);
      } catch (error) {
        console.error('Failed to scan receipt in batch:', error);
        // Continue with next receipt
      }
    }

    return receipts;
  }

  /**
   * Match receipt items to budget categories
   * This happens locally - no AI needed
   */
  matchToBudgetItems(receipt: Receipt, budgetItems: any[]): Map<string, string> {
    const matches = new Map<string, string>();
    
    // Simple keyword matching - can be enhanced
    for (const item of receipt.items) {
      const category = this.categorizeItem(item);
      if (category) {
        matches.set(item.id, category);
      }
    }

    return matches;
  }

  /**
   * Simple local categorization
   */
  private categorizeItem(item: ReceiptItem): string | null {
    const name = item.name.toLowerCase();
    
    // Basic category mapping
    if (name.includes('milk') || name.includes('cheese') || name.includes('yogurt')) {
      return 'dairy';
    }
    if (name.includes('bread') || name.includes('bagel') || name.includes('roll')) {
      return 'bakery';
    }
    if (name.includes('apple') || name.includes('banana') || name.includes('orange')) {
      return 'produce';
    }
    if (name.includes('chicken') || name.includes('beef') || name.includes('pork')) {
      return 'meat';
    }
    
    return null;
  }

  private delay(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}

// Export singleton instance
export const receiptScanner = new ReceiptScannerService();

// Export class for testing
export default ReceiptScannerService;
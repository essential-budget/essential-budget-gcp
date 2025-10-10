/**
 * Generic OCR Service
 * 
 * This service provides OCR (Optical Character Recognition) capabilities
 * that can be used by any feature needing to extract text from images.
 * 
 * It communicates with the backend OCR API which uses Google Cloud Vision.
 * This is a SHARED service - any feature can use it.
 */

import { auth } from '@/core/config/firebase-config';

export interface OCRResult {
  text: string;
  confidence: number;
  blocks?: TextBlock[];
  language?: string;
  boundingBoxes?: BoundingBox[];
}

export interface TextBlock {
  text: string;
  confidence: number;
  boundingBox?: {
    vertices: Point[];
  };
  blockType?: 'TEXT' | 'TABLE' | 'PICTURE' | 'BARCODE';
}

export interface BoundingBox {
  text: string;
  vertices: Point[];
  confidence?: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface OCROptions {
  language?: string;        // Language hint (e.g., 'en', 'es', 'fr')
  detectHandwriting?: boolean;
  detectDocumentText?: boolean;  // Better for dense text documents
  enhanceImage?: boolean;   // Apply image enhancement before OCR
}

class OCRService {
  private baseUrl: string;

  constructor() {
    // VITE_BACKEND_URL is required, but empty string is valid for local dev with proxy
    if (import.meta.env.VITE_BACKEND_URL === undefined) {
      throw new Error('VITE_BACKEND_URL environment variable is required. Please set it in your .env file.');
    }
    // Empty string means use Vite proxy (same origin for local dev)
    this.baseUrl = import.meta.env.VITE_BACKEND_URL || '';
  }

  /**
   * Get authorization header with Firebase token
   */
  private async getAuthHeader(): Promise<HeadersInit> {
    const user = auth.currentUser;
    if (!user) {
      throw new Error('User not authenticated');
    }
    
    const token = await user.getIdToken();
    return {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json'
    };
  }

  /**
   * Extract text from an image using OCR
   * This is the main method for OCR extraction
   */
  async extractText(
    imageBase64: string,
    options: OCROptions = {}
  ): Promise<OCRResult> {
    try {
      const headers = await this.getAuthHeader();
      
      const response = await fetch(`${this.baseUrl}/ocr/extract`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          image: imageBase64,
          options: {
            language: options.language || 'en',
            detectHandwriting: options.detectHandwriting || false,
            detectDocumentText: options.detectDocumentText || false,
            enhanceImage: options.enhanceImage || false
          }
        })
      });

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.message || 'OCR extraction failed');
      }

      return response.json();
    } catch (error) {
      console.error('OCR extraction failed:', error);
      throw error;
    }
  }

  /**
   * Extract text specifically from a document (optimized for documents)
   * Better for PDFs, letters, forms, etc.
   */
  async extractDocumentText(
    imageBase64: string,
    options: Omit<OCROptions, 'detectDocumentText'> = {}
  ): Promise<OCRResult> {
    return this.extractText(imageBase64, {
      ...options,
      detectDocumentText: true
    });
  }

  /**
   * Extract handwritten text
   * Optimized for handwriting recognition
   */
  async extractHandwriting(
    imageBase64: string,
    options: Omit<OCROptions, 'detectHandwriting'> = {}
  ): Promise<OCRResult> {
    return this.extractText(imageBase64, {
      ...options,
      detectHandwriting: true
    });
  }

  /**
   * Batch process multiple images
   * Useful for processing multiple pages or receipts
   */
  async batchExtract(
    images: string[],
    options: OCROptions = {}
  ): Promise<OCRResult[]> {
    try {
      const headers = await this.getAuthHeader();
      
      const response = await fetch(`${this.baseUrl}/ocr/batch`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          images,
          options
        })
      });

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.message || 'Batch OCR extraction failed');
      }

      return response.json();
    } catch (error) {
      console.error('Batch OCR extraction failed:', error);
      throw error;
    }
  }

  /**
   * Detect specific types of content in an image
   * Useful for detecting barcodes, QR codes, logos, etc.
   */
  async detectContent(
    imageBase64: string,
    contentTypes: ('barcode' | 'qrcode' | 'logo' | 'face')[]
  ): Promise<any> {
    try {
      const headers = await this.getAuthHeader();
      
      const response = await fetch(`${this.baseUrl}/ocr/detect`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          image: imageBase64,
          contentTypes
        })
      });

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.message || 'Content detection failed');
      }

      return response.json();
    } catch (error) {
      console.error('Content detection failed:', error);
      throw error;
    }
  }

  /**
   * Preprocess image for better OCR results
   * This happens on the backend but can be requested
   */
  async preprocessImage(
    imageBase64: string,
    operations: ('deskew' | 'denoise' | 'binarize' | 'enhance')[]
  ): Promise<string> {
    try {
      const headers = await this.getAuthHeader();
      
      const response = await fetch(`${this.baseUrl}/ocr/preprocess`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          image: imageBase64,
          operations
        })
      });

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.message || 'Image preprocessing failed');
      }

      const result = await response.json();
      return result.processedImage;
    } catch (error) {
      console.error('Image preprocessing failed:', error);
      throw error;
    }
  }

  /**
   * Get supported languages for OCR
   */
  async getSupportedLanguages(): Promise<string[]> {
    try {
      const headers = await this.getAuthHeader();
      
      const response = await fetch(`${this.baseUrl}/ocr/languages`, {
        method: 'GET',
        headers
      });

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.message || 'Failed to get supported languages');
      }

      return response.json();
    } catch (error) {
      console.error('Failed to get supported languages:', error);
      throw error;
    }
  }

  /**
   * Utility method to check if an image is likely to contain text
   * Useful for pre-validation before sending to OCR
   */
  isImageValid(imageBase64: string): boolean {
    try {
      // Basic validation - check if it's a valid base64 image
      const matches = imageBase64.match(/^data:image\/(png|jpg|jpeg|gif|webp);base64,/);
      if (!matches) {
        // Try without data URL prefix
        const decoded = atob(imageBase64);
        return decoded.length > 0;
      }
      return true;
    } catch (error) {
      return false;
    }
  }

  /**
   * Estimate the cost of OCR processing (for premium features)
   * This is a client-side estimate
   */
  estimateCost(imageCount: number, options?: OCROptions): number {
    // Basic cost estimation (can be refined based on actual pricing)
    let costPerImage = 0.001; // $0.001 per image base cost
    
    if (options?.detectHandwriting) {
      costPerImage += 0.002; // Handwriting is more expensive
    }
    
    if (options?.enhanceImage) {
      costPerImage += 0.001; // Image enhancement adds cost
    }
    
    return imageCount * costPerImage;
  }
}

// Export singleton instance
export const ocrService = new OCRService();

// Export class for testing
export default OCRService;
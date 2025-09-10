/**
 * Enhanced Camera Service for Receipt Scanning
 * 
 * Provides camera functionality optimized for receipt OCR with:
 * - Image quality assessment
 * - Permission handling
 * - Multi-platform support (native + web)
 */

import { Camera, CameraResultType, CameraSource, CameraPermissionState } from '@capacitor/camera';
import { Capacitor } from '@capacitor/core';

export interface CaptureResult {
  original: string;
  quality: QualityAssessment;
  captureTime: number;
  metadata: ImageMetadata;
}

export interface QualityAssessment {
  score: number;
  issues: string[];
  dimensions: Dimensions;
  fileSize: number;
  recommendation: string;
}

export interface ImageMetadata {
  size: number;
  type: string;
  timestamp: string;
  dimensions: Dimensions;
}

export interface Dimensions {
  width: number;
  height: number;
}

export class CameraError extends Error {
  constructor(message: string, public cause?: any) {
    super(message);
    this.name = 'CameraError';
  }
}

export class ImageQualityError extends Error {
  constructor(message: string, public quality: QualityAssessment) {
    super(message);
    this.name = 'ImageQualityError';
  }
}

export class PermissionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PermissionError';
  }
}

class CameraService {
  /**
   * Capture receipt image using device camera
   */
  async captureReceipt(): Promise<string> {
    try {
      // Check if running on native platform
      if (!Capacitor.isNativePlatform()) {
        // For web, use file input
        return this.captureFromWeb();
      }

      const image = await Camera.getPhoto({
        quality: 90,
        allowEditing: false,
        resultType: CameraResultType.Base64,
        source: CameraSource.Camera,
        // Optimize for text recognition
        width: 1920,
        height: 2560,
        correctOrientation: true
      });

      if (!image.base64String) {
        throw new Error('No image data received');
      }

      return image.base64String;
    } catch (error) {
      console.error('Camera capture failed:', error);
      throw new CameraError('Failed to capture receipt', error);
    }
  }

  /**
   * Capture and optimize receipt with quality assessment
   */
  async captureAndOptimizeReceipt(): Promise<CaptureResult> {
    const startTime = Date.now();
    
    try {
      // Ensure permissions first
      await this.ensurePermissions();
      
      // Capture image
      const base64Image = await this.captureReceipt();
      
      // Validate image quality
      const quality = await this.assessQuality(base64Image);
      
      if (quality.score < 0.5) {
        throw new ImageQualityError(
          'Image quality too low. Please ensure good lighting and focus.',
          quality
        );
      }
      
      // Extract metadata
      const metadata = await this.extractImageMetadata(base64Image);
      
      return {
        original: base64Image,
        quality: quality,
        captureTime: Date.now() - startTime,
        metadata: metadata
      };
    } catch (error) {
      if (error instanceof ImageQualityError || error instanceof PermissionError) {
        throw error;
      }
      throw new CameraError('Failed to capture receipt', error);
    }
  }

  /**
   * Select receipt from gallery
   */
  async selectFromGallery(): Promise<string> {
    try {
      // Check permissions first
      await this.ensurePermissions();
      
      const image = await Camera.getPhoto({
        quality: 90,
        allowEditing: false,
        resultType: CameraResultType.Base64,
        source: CameraSource.Photos,
        width: 1920,
        height: 2560,
        correctOrientation: true
      });

      if (!image.base64String) {
        throw new Error('No image selected');
      }

      return image.base64String;
    } catch (error) {
      console.error('Gallery selection failed:', error);
      throw new CameraError('Failed to select image from gallery', error);
    }
  }

  /**
   * Capture from web using file input
   */
  private async captureFromWeb(): Promise<string> {
    return new Promise((resolve, reject) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'image/*';
      input.capture = 'environment';
      
      input.onchange = async (event: any) => {
        const file = event.target.files[0];
        if (!file) {
          reject(new Error('No file selected'));
          return;
        }

        // Check file size (max 10MB)
        if (file.size > 10 * 1024 * 1024) {
          reject(new Error('File size too large. Maximum 10MB allowed.'));
          return;
        }

        const reader = new FileReader();
        reader.onload = (e: any) => {
          const base64 = e.target.result.split(',')[1];
          resolve(base64);
        };
        reader.onerror = () => reject(new Error('Failed to read file'));
        reader.readAsDataURL(file);
      };

      input.click();
    });
  }

  /**
   * Assess image quality for OCR
   */
  async assessQuality(base64Image: string): Promise<QualityAssessment> {
    const dimensions = await this.getImageDimensions(base64Image);
    const size = this.getImageSize(base64Image);
    
    let score = 1.0;
    const issues = [];
    
    // Check dimensions
    if (dimensions.width < 800 || dimensions.height < 600) {
      score -= 0.3;
      issues.push('Resolution too low');
    }
    
    // Check file size (too small might mean low quality)
    if (size < 50000) { // Less than 50KB
      score -= 0.2;
      issues.push('Image size too small');
    }
    
    // Check if too large
    if (size > 5000000) { // More than 5MB
      score -= 0.1;
      issues.push('Image size very large');
    }
    
    // Check aspect ratio (receipts are typically tall)
    const aspectRatio = dimensions.height / dimensions.width;
    if (aspectRatio < 1.2) {
      score -= 0.1;
      issues.push('Unusual aspect ratio for receipt');
    }
    
    return {
      score: Math.max(0, score),
      issues,
      dimensions,
      fileSize: size,
      recommendation: score < 0.5 ? 'Retake photo with better lighting' : 'Good quality'
    };
  }

  /**
   * Extract image metadata
   */
  private async extractImageMetadata(base64: string): Promise<ImageMetadata> {
    const dimensions = await this.getImageDimensions(base64);
    const size = this.getImageSize(base64);
    
    return {
      size,
      type: 'image/jpeg', // Default for camera captures
      timestamp: new Date().toISOString(),
      dimensions
    };
  }

  /**
   * Get image dimensions
   */
  private async getImageDimensions(base64: string): Promise<Dimensions> {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        resolve({
          width: img.width,
          height: img.height
        });
      };
      img.onerror = () => reject(new Error('Failed to load image'));
      img.src = `data:image/jpeg;base64,${base64}`;
    });
  }

  /**
   * Calculate approximate size of base64 string
   */
  private getImageSize(base64: string): number {
    const padding = (base64.match(/=/g) || []).length;
    return Math.floor((base64.length * 3) / 4) - padding;
  }

  /**
   * Check camera permissions
   */
  async checkPermissions(): Promise<{
    camera: CameraPermissionState;
    photos: CameraPermissionState;
  }> {
    try {
      const permissions = await Camera.checkPermissions();
      return {
        camera: permissions.camera,
        photos: permissions.photos
      };
    } catch (error) {
      console.error('Failed to check permissions:', error);
      return {
        camera: 'prompt',
        photos: 'prompt'
      };
    }
  }

  /**
   * Request camera permissions
   */
  async requestPermissions(): Promise<boolean> {
    try {
      const permissions = await Camera.requestPermissions();
      return permissions.camera === 'granted' && permissions.photos === 'granted';
    } catch (error) {
      console.error('Failed to request permissions:', error);
      return false;
    }
  }

  /**
   * Ensure permissions are granted
   */
  async ensurePermissions(): Promise<void> {
    // Skip permission check for web
    if (!Capacitor.isNativePlatform()) {
      return;
    }
    
    const status = await this.checkPermissions();
    
    if (status.camera !== 'granted' || status.photos !== 'granted') {
      const granted = await this.requestPermissions();
      
      if (!granted) {
        throw new PermissionError(
          'Camera permissions are required to scan receipts. Please enable them in settings.'
        );
      }
    }
  }
}

// Export singleton instance
export const cameraService = new CameraService();

// Export class for testing
export default CameraService;
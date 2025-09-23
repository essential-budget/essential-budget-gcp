/**
 * Google Cloud Vision OCR Service
 *
 * Backend implementation for OCR using Google Cloud Vision API
 * This service handles all actual OCR processing
 */

import * as vision from '@google-cloud/vision';

// Google Cloud Vision API response types
interface VisionAnnotation {
  description?: string | null;
  boundingPoly?: {
    vertices: Array<{ x?: number; y?: number }>;
  } | null;
  confidence?: number | null;
}

interface VisionPage {
  confidence?: number;
  blocks?: VisionBlock[];
}

interface VisionBlock {
  blockType?: string;
  confidence?: number;
  boundingBox?: {
    vertices: Array<{ x?: number; y?: number }>;
  };
  paragraphs?: Array<{
    confidence?: number;
    boundingBox?: {
      vertices: Array<{ x?: number; y?: number }>;
    };
    words?: Array<{
      confidence?: number;
      boundingBox?: {
        vertices: Array<{ x?: number; y?: number }>;
      };
      symbols?: Array<{
        text?: string;
        confidence?: number;
      }>;
    }>;
  }>;
}

interface VisionResult {
  textAnnotations?: VisionAnnotation[] | null;
  fullTextAnnotation?: {
    text?: string;
    pages?: VisionPage[];
  } | null;
  error?: {
    message: string;
    code: number;
  };
}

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
  confidence?: number | null;
}

export interface Point {
  x?: number;
  y?: number;
}

export interface OCROptions {
  language?: string;
  detectHandwriting?: boolean;
  detectDocumentText?: boolean;
  enhanceImage?: boolean;
}

export class OCRExtractionError extends Error {
  constructor(
    message: string,
    public cause?: unknown,
  ) {
    super(message);
    this.name = 'OCRExtractionError';
  }
}

class VisionService {
  private client: vision.ImageAnnotatorClient | null = null;
  private initialized = false;

  constructor() {
    // Initialize lazily to avoid errors if API key not set
  }

  /**
   * Initialize the Vision client
   */
  private async initialize() {
    if (this.initialized) return;

    try {
      // Check if running with Google Cloud credentials
      if (process.env.GOOGLE_CLOUD_KEYFILE) {
        this.client = new vision.ImageAnnotatorClient({
          keyFilename: process.env.GOOGLE_CLOUD_KEYFILE,
        });
      } else if (process.env.GOOGLE_CLOUD_CREDENTIALS) {
        // Support for JSON credentials in environment variable
        const credentials = JSON.parse(process.env.GOOGLE_CLOUD_CREDENTIALS);
        this.client = new vision.ImageAnnotatorClient({
          credentials,
        });
      } else {
        // Fallback to mock implementation for development
        console.warn(
          'Google Cloud Vision API not configured. Using mock OCR service.',
        );
        this.client = null;
      }

      this.initialized = true;
    } catch (error) {
      console.error('Failed to initialize Vision API client:', error);
      this.client = null;
      this.initialized = true;
    }
  }

  /**
   * Extract text from an image
   */
  async extractText(
    imageBase64: string,
    options: OCROptions = {},
  ): Promise<OCRResult> {
    await this.initialize();

    // If no client available, use mock implementation
    if (!this.client) {
      return this.mockExtractText(imageBase64, options);
    }

    try {
      // Determine which detection method to use
      let result;

      if (options.detectDocumentText) {
        // Better for dense text documents like receipts
        [result] = await this.client.documentTextDetection({
          image: {
            content: imageBase64,
          },
          imageContext: {
            languageHints: options.language ? [options.language] : ['en'],
          },
        });
      } else if (options.detectHandwriting) {
        // For handwritten text
        [result] = await this.client.documentTextDetection({
          image: {
            content: imageBase64,
          },
          imageContext: {
            languageHints: options.language ? [options.language] : ['en'],
          },
        });
      } else {
        // Standard text detection
        [result] = await this.client.textDetection({
          image: {
            content: imageBase64,
          },
          imageContext: {
            languageHints: options.language ? [options.language] : ['en'],
          },
        });
      }

      const fullTextAnnotation = result.fullTextAnnotation;
      const firstTextAnnotation = result.textAnnotations?.[0];

      if (!fullTextAnnotation && !firstTextAnnotation) {
        throw new Error('No text detected in image');
      }

      // Calculate overall confidence
      const confidence = this.calculateConfidence(result as VisionResult);

      // Extract structured blocks for better parsing
      const blocks = this.extractTextBlocks(result as VisionResult);

      // Get the full text
      let text = '';
      if (fullTextAnnotation && 'text' in fullTextAnnotation) {
        text = fullTextAnnotation.text || '';
      } else if (firstTextAnnotation && 'description' in firstTextAnnotation) {
        text = firstTextAnnotation.description || '';
      }

      return {
        text,
        confidence,
        blocks,
        language:
          result.textAnnotations?.[0]?.locale || options.language || 'en',
        boundingBoxes: this.extractBoundingBoxes(result as VisionResult),
      };
    } catch (error) {
      console.error('OCR extraction failed:', error);
      throw new OCRExtractionError('Failed to extract text from image', error);
    }
  }

  /**
   * Batch process multiple images
   */
  async batchExtract(
    images: string[],
    options: OCROptions = {},
  ): Promise<OCRResult[]> {
    const results: OCRResult[] = [];

    // Process sequentially to avoid rate limits
    for (const image of images) {
      try {
        const result = await this.extractText(image, options);
        results.push(result);

        // Small delay to avoid rate limiting
        await this.delay(100);
      } catch (error) {
        console.error('Failed to process image in batch:', error);
        // Add error result but continue processing
        results.push({
          text: '',
          confidence: 0,
          blocks: [],
          language: options.language || 'en',
        });
      }
    }

    return results;
  }

  /**
   * Calculate confidence score from Vision API result
   */
  private calculateConfidence(result: VisionResult): number {
    const annotations = result.textAnnotations || [];
    if (annotations.length === 0) return 0;

    // If we have page-level confidence from document text detection
    if (result.fullTextAnnotation?.pages?.[0]?.confidence) {
      return result.fullTextAnnotation.pages[0].confidence;
    }

    // Otherwise calculate from individual annotations
    const confidences = annotations
      .filter((a: VisionAnnotation) => a.confidence !== undefined)
      .map((a: VisionAnnotation) => a.confidence as number);

    if (confidences.length === 0) return 0.75; // Default confidence

    // Calculate average confidence
    const sum = confidences.reduce(
      (acc: number, conf: number) => acc + conf,
      0,
    );
    return sum / confidences.length;
  }

  /**
   * Extract text blocks from Vision API result
   */
  private extractTextBlocks(result: VisionResult): TextBlock[] {
    const blocks: TextBlock[] = [];

    // If we have structured document text
    if (result.fullTextAnnotation?.pages) {
      for (const page of result.fullTextAnnotation.pages) {
        for (const block of page.blocks || []) {
          const blockText = this.extractBlockText(block);
          blocks.push({
            text: blockText,
            confidence: block.confidence || 0.75,
            boundingBox: {
              vertices: (block.boundingBox?.vertices || []).map((v) => ({
                x: v.x,
                y: v.y,
              })),
            },
            blockType: this.detectBlockType(blockText),
          });
        }
      }
    } else if (result.textAnnotations) {
      // Fallback to simple annotations
      for (let i = 1; i < Math.min(result.textAnnotations.length, 50); i++) {
        const annotation = result.textAnnotations[i];
        blocks.push({
          text: annotation.description || '',
          confidence: annotation.confidence || 0.75,
          boundingBox: {
            vertices: (annotation.boundingPoly?.vertices || []).map((v) => ({
              x: v.x,
              y: v.y,
            })),
          },
          blockType: 'TEXT',
        });
      }
    }

    return blocks;
  }

  /**
   * Extract text from a block structure
   */
  private extractBlockText(block: VisionBlock): string {
    const words: string[] = [];

    for (const paragraph of block.paragraphs || []) {
      for (const word of paragraph.words || []) {
        const wordText = word.symbols?.map((s) => s.text || '').join('') || '';
        if (wordText) {
          words.push(wordText);
        }
      }
    }

    return words.join(' ');
  }

  /**
   * Detect the type of text block
   */
  private detectBlockType(text: string): 'TEXT' | 'TABLE' | 'BARCODE' {
    // Simple heuristics for block type detection
    if (
      text.includes('\t') ||
      text.split('\n').every((line) => line.includes('$'))
    ) {
      return 'TABLE';
    }
    if (/^[0-9]{8,}$/.test(text.replace(/\s/g, ''))) {
      return 'BARCODE';
    }
    return 'TEXT';
  }

  /**
   * Extract bounding boxes for UI overlay
   */
  private extractBoundingBoxes(result: VisionResult): BoundingBox[] {
    const boxes: BoundingBox[] = [];

    if (result.textAnnotations) {
      // Skip the first annotation (full text)
      for (let i = 1; i < result.textAnnotations.length; i++) {
        const annotation = result.textAnnotations[i];
        if (annotation.boundingPoly?.vertices) {
          boxes.push({
            text: annotation.description || '',
            vertices: annotation.boundingPoly.vertices.map((v) => ({
              x: v.x,
              y: v.y,
            })),
            confidence: annotation.confidence,
          });
        }
      }
    }

    return boxes;
  }

  /**
   * Mock implementation for development
   */
  private async mockExtractText(
    imageBase64: string,
    options: OCROptions,
  ): Promise<OCRResult> {
    // Simulate processing delay
    await this.delay(500);

    // Return mock receipt text
    const mockText = `GROCERY STORE
123 Main Street
City, State 12345
Date: ${new Date().toLocaleDateString()}
Time: ${new Date().toLocaleTimeString()}

RECEIPT
------------------------
Milk 2% Gallon         $3.99
Bread Whole Wheat      $2.49
Eggs Large Dozen       $4.99
Chicken Breast 1lb     $7.99
Apples 3lb Bag         $9.99
Bananas 2lb            $1.98
------------------------
Subtotal:             $27.43
Tax:                   $2.19
Total:                $29.62

Thank you for shopping!`;

    return {
      text: mockText,
      confidence: 0.85,
      blocks: [
        {
          text: 'GROCERY STORE',
          confidence: 0.95,
          blockType: 'TEXT',
        },
        {
          text: '123 Main Street\nCity, State 12345',
          confidence: 0.9,
          blockType: 'TEXT',
        },
      ],
      language: options.language || 'en',
      boundingBoxes: [],
    };
  }

  /**
   * Utility delay function
   */
  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /**
   * Detect specific content types in an image
   */
  async detectContent(
    imageBase64: string,
    contentTypes: ('barcode' | 'qrcode' | 'logo' | 'face')[],
  ): Promise<{ detected: unknown[]; message?: string }> {
    await this.initialize();

    if (!this.client) {
      return { detected: [], message: 'Vision API not configured' };
    }

    const features = contentTypes
      .map((type) => {
        switch (type) {
          case 'barcode':
          case 'qrcode':
            return { type: 'PRODUCT_SEARCH' };
          case 'logo':
            return { type: 'LOGO_DETECTION' };
          case 'face':
            return { type: 'FACE_DETECTION' };
          default:
            return null;
        }
      })
      .filter(Boolean);

    try {
      const [result] = await this.client.annotateImage({
        image: { content: imageBase64 },
        features: features as Array<{ type: string }>,
      });

      return { detected: [result], message: 'Content detection completed' };
    } catch (error) {
      console.error('Content detection failed:', error);
      throw new OCRExtractionError('Failed to detect content', error);
    }
  }

  /**
   * Get supported languages
   */
  async getSupportedLanguages(): Promise<string[]> {
    // Google Cloud Vision supports many languages
    return [
      'en',
      'es',
      'fr',
      'de',
      'it',
      'pt',
      'nl',
      'sv',
      'fi',
      'da',
      'no',
      'pl',
      'ru',
      'uk',
      'cs',
      'sk',
      'hu',
      'ro',
      'bg',
      'hr',
      'sr',
      'sl',
      'zh',
      'ja',
      'ko',
      'ar',
      'he',
      'hi',
      'th',
      'vi',
      'id',
      'ms',
      'tl',
    ];
  }
}

// Export singleton instance
export const visionService = new VisionService();

// Export class for testing
export default VisionService;

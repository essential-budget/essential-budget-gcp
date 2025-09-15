import { z } from 'zod';

export const OCRBoundingBoxSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
});

export const OCRTextBlockSchema = z.object({
  text: z.string(),
  confidence: z.number().min(0).max(1),
  boundingBox: OCRBoundingBoxSchema.optional(),
  type: z.enum(['line', 'word', 'paragraph', 'block']).optional(),
});

export const OCRResultSchema = z.object({
  fullText: z.string(),
  textBlocks: z.array(OCRTextBlockSchema),
  language: z.string().optional(),
  confidence: z.number().min(0).max(1),
  processingTime: z.number().optional(),
  provider: z.enum(['google-vision', 'tesseract', 'manual']),
});

export const OCRRequestSchema = z.object({
  imageBase64: z.string(),
  mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
  enhanceImage: z.boolean().optional(),
  language: z.string().optional(),
});

export type OCRBoundingBox = z.infer<typeof OCRBoundingBoxSchema>;
export type OCRTextBlock = z.infer<typeof OCRTextBlockSchema>;
export type OCRResult = z.infer<typeof OCRResultSchema>;
export type OCRRequest = z.infer<typeof OCRRequestSchema>;
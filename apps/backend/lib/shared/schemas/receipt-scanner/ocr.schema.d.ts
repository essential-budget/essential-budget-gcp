import { z } from 'zod';
export declare const OCRBoundingBoxSchema: z.ZodObject<{
    x: z.ZodNumber;
    y: z.ZodNumber;
    width: z.ZodNumber;
    height: z.ZodNumber;
}, "strip", z.ZodTypeAny, {
    x: number;
    y: number;
    width: number;
    height: number;
}, {
    x: number;
    y: number;
    width: number;
    height: number;
}>;
export declare const OCRTextBlockSchema: z.ZodObject<{
    text: z.ZodString;
    confidence: z.ZodNumber;
    boundingBox: z.ZodOptional<z.ZodObject<{
        x: z.ZodNumber;
        y: z.ZodNumber;
        width: z.ZodNumber;
        height: z.ZodNumber;
    }, "strip", z.ZodTypeAny, {
        x: number;
        y: number;
        width: number;
        height: number;
    }, {
        x: number;
        y: number;
        width: number;
        height: number;
    }>>;
    type: z.ZodOptional<z.ZodEnum<["line", "word", "paragraph", "block"]>>;
}, "strip", z.ZodTypeAny, {
    confidence: number;
    text: string;
    type?: "line" | "word" | "paragraph" | "block" | undefined;
    boundingBox?: {
        x: number;
        y: number;
        width: number;
        height: number;
    } | undefined;
}, {
    confidence: number;
    text: string;
    type?: "line" | "word" | "paragraph" | "block" | undefined;
    boundingBox?: {
        x: number;
        y: number;
        width: number;
        height: number;
    } | undefined;
}>;
export declare const OCRResultSchema: z.ZodObject<{
    fullText: z.ZodString;
    textBlocks: z.ZodArray<z.ZodObject<{
        text: z.ZodString;
        confidence: z.ZodNumber;
        boundingBox: z.ZodOptional<z.ZodObject<{
            x: z.ZodNumber;
            y: z.ZodNumber;
            width: z.ZodNumber;
            height: z.ZodNumber;
        }, "strip", z.ZodTypeAny, {
            x: number;
            y: number;
            width: number;
            height: number;
        }, {
            x: number;
            y: number;
            width: number;
            height: number;
        }>>;
        type: z.ZodOptional<z.ZodEnum<["line", "word", "paragraph", "block"]>>;
    }, "strip", z.ZodTypeAny, {
        confidence: number;
        text: string;
        type?: "line" | "word" | "paragraph" | "block" | undefined;
        boundingBox?: {
            x: number;
            y: number;
            width: number;
            height: number;
        } | undefined;
    }, {
        confidence: number;
        text: string;
        type?: "line" | "word" | "paragraph" | "block" | undefined;
        boundingBox?: {
            x: number;
            y: number;
            width: number;
            height: number;
        } | undefined;
    }>, "many">;
    language: z.ZodOptional<z.ZodString>;
    confidence: z.ZodNumber;
    processingTime: z.ZodOptional<z.ZodNumber>;
    provider: z.ZodEnum<["google-vision", "tesseract", "manual"]>;
}, "strip", z.ZodTypeAny, {
    confidence: number;
    fullText: string;
    textBlocks: {
        confidence: number;
        text: string;
        type?: "line" | "word" | "paragraph" | "block" | undefined;
        boundingBox?: {
            x: number;
            y: number;
            width: number;
            height: number;
        } | undefined;
    }[];
    provider: "manual" | "google-vision" | "tesseract";
    language?: string | undefined;
    processingTime?: number | undefined;
}, {
    confidence: number;
    fullText: string;
    textBlocks: {
        confidence: number;
        text: string;
        type?: "line" | "word" | "paragraph" | "block" | undefined;
        boundingBox?: {
            x: number;
            y: number;
            width: number;
            height: number;
        } | undefined;
    }[];
    provider: "manual" | "google-vision" | "tesseract";
    language?: string | undefined;
    processingTime?: number | undefined;
}>;
export declare const OCRRequestSchema: z.ZodObject<{
    imageBase64: z.ZodString;
    mimeType: z.ZodEnum<["image/jpeg", "image/png", "image/webp"]>;
    enhanceImage: z.ZodOptional<z.ZodBoolean>;
    language: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    imageBase64: string;
    mimeType: "image/jpeg" | "image/png" | "image/webp";
    language?: string | undefined;
    enhanceImage?: boolean | undefined;
}, {
    imageBase64: string;
    mimeType: "image/jpeg" | "image/png" | "image/webp";
    language?: string | undefined;
    enhanceImage?: boolean | undefined;
}>;
export type OCRBoundingBox = z.infer<typeof OCRBoundingBoxSchema>;
export type OCRTextBlock = z.infer<typeof OCRTextBlockSchema>;
export type OCRResult = z.infer<typeof OCRResultSchema>;
export type OCRRequest = z.infer<typeof OCRRequestSchema>;
//# sourceMappingURL=ocr.schema.d.ts.map
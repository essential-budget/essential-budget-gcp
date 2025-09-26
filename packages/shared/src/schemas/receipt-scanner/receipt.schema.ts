import { z } from 'zod';

export const ReceiptItemSchema = z.object({
  id: z.string(),
  name: z.string(),
  quantity: z.number().min(0),
  unitPrice: z.number().min(0),
  totalPrice: z.number().min(0),
  category: z.string().optional(),
  budgetCategoryId: z.string().optional(),
  confidence: z.number().min(0).max(1).optional(),
});

export const ReceiptSchema = z.object({
  id: z.string(),
  userId: z.string(),
  merchantName: z.string(),
  merchantAddress: z.string().optional(),
  transactionDate: z.string().datetime(),
  totalAmount: z.number().min(0),
  taxAmount: z.number().min(0).optional(),
  subtotalAmount: z.number().min(0).optional(),
  paymentMethod: z.enum(['cash', 'credit', 'debit', 'digital', 'other']).optional(),
  items: z.array(ReceiptItemSchema),
  imageUrl: z.string().url().optional(),
  ocrText: z.string().optional(),
  status: z.enum(['pending', 'processing', 'processed', 'failed', 'manual']),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  budgetId: z.string().optional(),
  confidence: z.number().min(0).max(1).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const ReceiptCreateSchema = ReceiptSchema.omit({
  id: true,
  userId: true,
  createdAt: true,
  updatedAt: true,
});

export const ReceiptUpdateSchema = ReceiptSchema.partial().omit({
  id: true,
  userId: true,
  createdAt: true,
});

export type Receipt = z.infer<typeof ReceiptSchema>;
export type ReceiptItem = z.infer<typeof ReceiptItemSchema>;
export type ReceiptCreate = z.infer<typeof ReceiptCreateSchema>;
export type ReceiptUpdate = z.infer<typeof ReceiptUpdateSchema>;
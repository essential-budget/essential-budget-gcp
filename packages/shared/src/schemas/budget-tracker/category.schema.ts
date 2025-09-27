import { z } from 'zod';

// Base category schema (for backups - no ID, no bgt)
export const CategoryBaseSchema = z.object({
  typ: z.enum(['I', 'E']), // Income or Expense
  nm: z.string().min(1, 'Category name is required'),
  des: z.string().optional(),
  par: z.string().optional(), // parent category ID
  on: z.boolean().default(true),
  icn: z.string().optional(), // icon
  sort: z.number().default(0),
  clr: z.string().optional(), // hex color
  bg: z.string().optional(), // background color
});

// Type exports (defined before schema to avoid circular reference)
export type CategoryBase = z.infer<typeof CategoryBaseSchema>;
export interface Category extends CategoryBase {
  id: string;
  bgt: string;
  children?: Category[];
}

// Runtime category schema (includes ID and bgt)
export const CategorySchema: z.ZodType<Category> = CategoryBaseSchema.extend({
  id: z.string(),
  bgt: z.string(), // budget ID
  children: z.lazy((): z.ZodType<Category[]> => z.array(CategorySchema)).optional(), // recursive for hierarchy
}) as any;

// Category creation schema (for API)
export const CreateCategorySchema = CategoryBaseSchema;

// Category update schema (for API)
export const UpdateCategorySchema = CategoryBaseSchema.partial();

export type CreateCategory = z.infer<typeof CreateCategorySchema>;
export type UpdateCategory = z.infer<typeof UpdateCategorySchema>;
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
// Allow both 'tp' and 'typ' for compatibility
export const CreateCategorySchema = z.union([
  z.object({
    typ: z.enum(['I', 'E']),
    nm: z.string().min(1, 'Category name is required'),
    des: z.string().optional(),
    par: z.string().optional(),
    on: z.boolean().optional().default(true),
    icn: z.string().optional(),
    sort: z.number().optional(),
    clr: z.string().optional(),
    bg: z.string().optional(),
  }),
  z.object({
    tp: z.enum(['I', 'E']),
    nm: z.string().min(1, 'Category name is required'),
    des: z.string().optional(),
    par: z.string().optional(),
    on: z.boolean().optional().default(true),
    icn: z.string().optional(),
    sort: z.number().optional(),
    clr: z.string().optional(),
    bg: z.string().optional(),
  })
]).transform((data) => ({
  nm: data.nm,
  typ: 'typ' in data ? data.typ : data.tp,
  des: data.des,
  par: data.par,
  on: data.on !== undefined ? data.on : true,
  icn: data.icn,
  sort: data.sort,
  clr: data.clr,
  bg: data.bg
}));

// Category update schema (for API)
export const UpdateCategorySchema = CategoryBaseSchema.partial();

export type CreateCategory = z.infer<typeof CreateCategorySchema>;
export type UpdateCategory = z.infer<typeof UpdateCategorySchema>;
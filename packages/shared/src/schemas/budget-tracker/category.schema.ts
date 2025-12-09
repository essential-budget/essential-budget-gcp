import { z } from 'zod';
import {
  nameSchema,
  descriptionSchema,
  colorOptionalSchema,
  iconNameOptionalSchema,
  sortOrderSchema,
} from '../validation-helpers';

/**
 * Category Schema - Matches Category interface from budget-tracker.ts
 */

// Base category schema (for backups - no ID, no bgt)
export const CategoryBaseSchema = z.object({
  // "I" (income), "E" (expense), or "T" (transfer)
  typ: z.enum(['I', 'E', 'T']),
  // The display name of the category
  nm: nameSchema,
  // Optional description for the category
  des: descriptionSchema,
  // The name of the icon from the BudgetingIcons enum
  icn: iconNameOptionalSchema,
  // The color for the icon foreground (hex or HTML color name)
  clr: colorOptionalSchema,
  // The color for the icon background (hex or HTML color name)
  // bg: colorOptionalSchema,
  // The sort order of the category
  // If it has a parent, the sort applies only within the parent
  sort: sortOrderSchema,
  // The category id of the parent category or undefined if it's a top level category
  par: z.string().optional(),
});

// Type exports (defined before schema to avoid circular reference)
export type CategoryBase = z.infer<typeof CategoryBaseSchema>;
export interface Category extends CategoryBase {
  // The category id
  id: string;
  // The budget id
  bgt: string;
  // Updated at timestamp (ISO 8601 string from database)
  upd: string;
  // If par is undefined, search other categories that reference this
  // category with the par property, then add them to this array.
  // This array is for runtime use only, it is not persisted to the database.
  children?: Category[];
}

// Runtime category schema (includes ID, bgt, and timestamp)
export const CategorySchema: z.ZodType<Category> = CategoryBaseSchema.extend({
  id: z.string(),
  bgt: z.string(),
  upd: z.string(),
  children: z
    .lazy((): z.ZodType<Category[]> => z.array(CategorySchema))
    .optional(),
}) as any;

// Category creation schema (for API)
// Allow both 'tp' and 'typ' for compatibility
export const CreateCategorySchema = z
  .union([
    z.object({
      typ: z.enum(['I', 'E', 'T']),
      nm: z.string().min(1, 'Category name is required'),
      des: z.string().optional(),
      par: z.string().optional(),
      on: z.boolean().optional().default(true),
      icn: z.string().optional(),
      sort: z.number().optional(),
      clr: z.string().optional(),
      // bg: z.string().optional(),
    }),
    z.object({
      tp: z.enum(['I', 'E', 'T']),
      nm: z.string().min(1, 'Category name is required'),
      des: z.string().optional(),
      par: z.string().optional(),
      on: z.boolean().optional().default(true),
      icn: z.string().optional(),
      sort: z.number().optional(),
      clr: z.string().optional(),
      // bg: z.string().optional(),
    }),
  ])
  .transform((data) => ({
    nm: data.nm,
    typ: 'typ' in data ? data.typ : data.tp,
    des: data.des,
    par: data.par,
    on: data.on !== undefined ? data.on : true,
    icn: data.icn,
    sort: data.sort,
    clr: data.clr,
    // bg: data.bg,
  }));

// Category update schema (for API)
export const UpdateCategorySchema = CategoryBaseSchema.partial();

export type CreateCategory = z.infer<typeof CreateCategorySchema>;
export type UpdateCategory = z.infer<typeof UpdateCategorySchema>;

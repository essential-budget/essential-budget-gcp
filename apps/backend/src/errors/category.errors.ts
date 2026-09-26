/**
 * Typed errors for category deletion.
 *
 * Deleting a category used to delete every flow filed under it whenever the
 * client sent no replacement, and trusted whatever replacement it did send.
 * A category now only goes away once nothing depends on it: its flows move to
 * a valid replacement, and its subcategories must be moved or deleted first.
 * Each refusal has its own status and code so a route can map it with an
 * instanceof check (the same shape as account.errors.ts), never by matching a
 * message.
 */

/** Base class for category errors that carry an HTTP status code. */
export abstract class CategoryError extends Error {
  abstract readonly statusCode: 400 | 409;
  abstract readonly code: string;

  constructor(message: string) {
    super(message);
    this.name = this.constructor.name;
  }

  /** The JSON body a route answers with. */
  toResponseBody(): Record<string, unknown> {
    return { error: this.message, code: this.code };
  }
}

/**
 * Flows still use the category and no replacement was named. Nothing is
 * deleted: the flows, their schedules and their transactions stay.
 */
export class CategoryReplacementRequiredError extends CategoryError {
  readonly statusCode = 409;
  readonly code = 'CATEGORY_REPLACEMENT_REQUIRED';

  constructor(readonly flowCount: number) {
    super(
      `This category is used by ${flowCount} flow${flowCount === 1 ? '' : 's'}. Choose a replacement category to move ${flowCount === 1 ? 'it' : 'them'} to.`,
    );
  }

  override toResponseBody(): Record<string, unknown> {
    return { ...super.toResponseBody(), flowCount: this.flowCount };
  }
}

/**
 * The named replacement is not a valid destination. One shape covers every
 * reason (the category itself, missing, another budget, a budget the caller
 * cannot edit, a different type, or a child of the category), so the answer
 * never tells a caller whether an id exists in a budget they cannot see.
 */
export class InvalidReplacementCategoryError extends CategoryError {
  readonly statusCode = 400;
  readonly code = 'INVALID_REPLACEMENT_CATEGORY';

  constructor() {
    super(
      'The replacement must be another category of the same type in this budget, and not one of its subcategories.',
    );
  }
}

/** Subcategories are never deleted or promoted as a side effect. */
export class CategoryHasSubcategoriesError extends CategoryError {
  readonly statusCode = 409;
  readonly code = 'CATEGORY_HAS_SUBCATEGORIES';

  constructor() {
    super("Move or delete this category's subcategories before deleting it.");
  }
}

export function isCategoryError(error: unknown): error is CategoryError {
  return error instanceof CategoryError;
}

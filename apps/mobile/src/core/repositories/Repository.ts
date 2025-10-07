/**
 * Base repository interface defining common CRUD operations
 * All entity-specific repositories extend this interface
 */
export interface Repository<T extends { id: string }> {
  /**
   * Generates a new unique ID for a new record
   */
  generateId(): string;

  /**
   * Gets all records
   */
  getAll(): Promise<T[]>;

  /**
   * Gets a single record by ID
   */
  getById(id: string): Promise<T | null>;

  /**
   * Creates a new record
   * @param item Item to create
   */
  create(item: T): Promise<void>;

  /**
   * Updates an existing record
   * @param item Item to update (must include id)
   */
  update(item: Partial<T> & { id: string }): Promise<void>;

  /**
   * Deletes a record
   * @param id ID of item to delete
   */
  delete(id: string): Promise<void>;

  /**
   * Releases any resources used by the repository
   */
  dispose(): void;
}

import { WriteBatch } from 'firebase/firestore';

/**
 * Base repository interface defining common CRUD operations
 * All entity-specific repositories extend this interface
 */
export interface Repository<T extends { id: string }> {
  /**
   * Generates a new Firestore uid for a new document.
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
   * @param batch Optional write batch for transactions
   */
  create(item: T, batch?: WriteBatch): Promise<void>;

  /**
   * Updates an existing record
   * @param item Item to update (must include id)
   * @param batch Optional write batch for transactions
   */
  update(item: Partial<T> & { id: string }, batch?: WriteBatch): Promise<void>;

  /**
   * Deletes a record
   * @param id ID of item to delete
   * @param batch Optional write batch for transactions
   */
  delete(id: string, batch?: WriteBatch): Promise<void>;

  /**
   * Releases any resources used by the repository
   */
  dispose(): void;
}

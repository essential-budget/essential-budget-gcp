/**
 * Utility class for generating consistent hashes of any object.
 * Completely generic and reusable across different applications.
 * Works in both browser (Web Crypto API) and Node.js (crypto module).
 */
export class EntityHasher {
  /**
   * Generates a hash for any object with optional key exclusion.
   * Recursively sorts all object keys and excludes specified keys at all nesting levels.
   * Automatically excludes keys with null values, empty strings, or empty arrays.
   *
   * @param obj - The object to hash
   * @param excludeKeys - Array of key names or paths to exclude from hashing.
   *                     Supports dot notation for nested keys (e.g., 'account.bal', 'user.profile.avatar')
   * @returns Promise<string> - SHA-256 hash as hex string
   *
   * @example
   * // Hash an object excluding specific keys
   * const hash1 = await EntityHasher.hash(item, ['metadata', 'cache']);
   *
   * // Hash an object with all properties (automatically excludes null, empty strings, empty arrays)
   * const hash2 = await EntityHasher.hash(user);
   *
   * // Hash with nested path exclusions
   * const hash3 = await EntityHasher.hash(document, ['tempData', 'account.bal', 'user.profile.lastLogin']);
   */
  static async hash(obj: any, excludeKeys?: string[]): Promise<string> {
    // First exclude unwanted keys, then sort remaining keys
    const cleanedData = this.excludeKeys(obj, excludeKeys || [], '');
    const sortedData = this.sortObjectKeys(cleanedData);
    const hashValue = await this.createHash(sortedData);
    return hashValue;
  }

  /**
   * Recursively excludes specified keys from an object at all nesting levels.
   * Also automatically excludes keys with null values, empty strings, or empty arrays.
   * Supports both simple key names and dot notation paths for nested exclusion.
   * Preserves arrays and handles null values safely.
   */
  private static excludeKeys(
    obj: any,
    keysToExclude: string[],
    currentPath: string = '',
  ): any {
    if (obj === null || typeof obj !== 'object') {
      return obj;
    }

    if (Array.isArray(obj)) {
      const filteredArray = obj
        .map((item) => this.excludeKeys(item, keysToExclude, currentPath))
        .filter((item) => !this.isEmptyValue(item));

      // Return the filtered array (could be empty, which is fine)
      return filteredArray;
    }

    const filtered: Record<string, any> = {};
    Object.keys(obj).forEach((key) => {
      const value = obj[key];
      const keyPath = currentPath ? `${currentPath}.${key}` : key;

      // Skip if key or path is explicitly excluded
      if (this.shouldExcludeKey(key, keyPath, keysToExclude)) {
        return;
      }

      // Skip if value is null, empty string, or empty array
      if (this.isEmptyValue(value)) {
        return;
      }

      // Recursively process the value with updated path
      const processedValue = this.excludeKeys(value, keysToExclude, keyPath);

      // Only include the processed value if it's not empty after processing
      if (!this.isEmptyValue(processedValue)) {
        filtered[key] = processedValue;
      }
    });

    return filtered;
  }

  /**
   * Determines if a key should be excluded based on simple key names or dot notation paths.
   * Safely handles path traversal without throwing null reference exceptions.
   */
  private static shouldExcludeKey(
    key: string,
    currentPath: string,
    keysToExclude: string[],
  ): boolean {
    // Check for exact key match (simple key exclusion)
    if (keysToExclude.includes(key)) {
      return true;
    }

    // Check for exact path match (nested path exclusion)
    if (keysToExclude.includes(currentPath)) {
      return true;
    }

    // Check if any exclusion path starts with current path (for nested objects)
    // This allows excluding 'account.bal' when we're at 'account'
    for (const excludePath of keysToExclude) {
      if (excludePath.includes('.')) {
        // If the exclude path starts with the current path, check if we should exclude
        if (
          excludePath.startsWith(`${currentPath}.`) ||
          excludePath === currentPath
        ) {
          return true;
        }
      }
    }

    return false;
  }

  /**
   * Determines if a value should be considered "empty" and excluded from hashing.
   * Returns true for null, empty strings, and empty arrays.
   */
  private static isEmptyValue(value: any): boolean {
    if (value === null) {
      return true;
    }

    if (typeof value === 'string' && value === '') {
      return true;
    }

    if (Array.isArray(value) && value.length === 0) {
      return true;
    }

    return false;
  }

  /**
   * Recursively sorts object keys at all nesting levels for deterministic serialization.
   * Preserves arrays and handles null values safely.
   */
  private static sortObjectKeys(obj: any): any {
    if (obj === null || typeof obj !== 'object') {
      return obj;
    }

    if (Array.isArray(obj)) {
      return obj.map((item) => this.sortObjectKeys(item));
    }

    const sorted: Record<string, any> = {};
    Object.keys(obj)
      .sort()
      .forEach((key) => {
        sorted[key] = this.sortObjectKeys(obj[key]);
      });
    return sorted;
  }

  /**
   * Creates a consistent hash from any data object.
   * Works in both browser (Web Crypto API) and Node.js (crypto module).
   * Assumes the input data has already been cleaned and sorted.
   */
  private static async createHash(data: any): Promise<string> {
    // Create deterministic JSON string (data should already be sorted)
    const jsonString = JSON.stringify(data);

    // Check if we're in a browser environment
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      // Browser: Use Web Crypto API
      const encoder = new TextEncoder();
      const dataBuffer = encoder.encode(jsonString);
      const hashBuffer = await crypto.subtle.digest('SHA-256', dataBuffer);
      const hashArray = Array.from(new Uint8Array(hashBuffer));
      return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
    } else {
      // Node.js: Use crypto module
      // @ts-ignore - Node.js crypto module
      const cryptoModule = await import('crypto');
      const hash = cryptoModule.createHash('sha256');
      hash.update(jsonString);
      return hash.digest('hex');
    }
  }
}

export interface SearchableField {
  field: string;
}

export interface SearchOptions {
  fields: SearchableField[];
}

export class SearchUtils {
  /**
   * Creates a search index for an array of items
   * @param items Array of items to index
   * @param options Search configuration options
   * @returns A function that can be used to search the indexed items
   */
  static createSearchIndex<T>(
    items: T[],
    options: SearchOptions,
  ): (query: string) => T[] {
    // Cache field values for performance
    const indexCache = new Map<string, string[]>();

    // Create a cache of searchable text for each item (lowercase for case-insensitive search)
    items.forEach((item, idx) => {
      const searchableTexts: string[] = [];

      for (const { field } of options.fields) {
        // Get the field value using dot notation (e.g., 'user.name')
        const fieldValue = field
          .split('.')
          .reduce(
            (obj, path) =>
              obj && typeof obj === 'object'
                ? (obj as Record<string, unknown>)[path]
                : undefined,
            item as unknown,
          );

        if (fieldValue) {
          // Convert to string and lowercase for case-insensitive matching
          const text = String(fieldValue).toLowerCase();
          searchableTexts.push(text);
        }
      }

      indexCache.set(`item_${idx}`, searchableTexts);
    });

    // Return a search function that supports unicode
    return (query: string): T[] => {
      if (!query || query.trim() === '') {
        return [...items]; // Return a copy of all items if query is empty
      }

      // Case-insensitive search - convert query to lowercase
      const searchQuery = query.toLowerCase();

      // Filter items with case-insensitive matches
      const matchedItems = items.filter((item, idx) => {
        const itemTexts = indexCache.get(`item_${idx}`) || [];

        // Check if any field contains the search query (case-insensitive)
        return itemTexts.some((text) => text.includes(searchQuery));
      });

      return matchedItems;
    };
  }

  /**
   * Create a debounced function
   * @param func Function to debounce
   * @param wait Wait time in milliseconds
   */
  static debounce<T extends unknown[], R>(
    func: (...args: T) => R,
    wait: number,
  ): (...args: T) => void {
    let timeout: ReturnType<typeof setTimeout> | null = null;

    return function (...args: T): void {
      const later = () => {
        timeout = null;
        func(...args);
      };

      if (timeout !== null) {
        clearTimeout(timeout);
      }
      timeout = setTimeout(later, wait);
    };
  }

  /**
   * Create a throttled function
   * @param func Function to throttle
   * @param limit Maximum calls per time period
   */
  static throttle<T extends unknown[], R>(
    func: (...args: T) => R,
    limit: number,
  ): (...args: T) => void {
    let inThrottle = false;
    let lastArgs: T | null = null;

    return function (...args: T): void {
      // Store the latest arguments
      lastArgs = args;

      // If not currently throttled, execute immediately
      if (!inThrottle) {
        func(...args);
        inThrottle = true;

        // Set timeout to reset throttle flag
        setTimeout(() => {
          inThrottle = false;

          // If there were calls during throttle period, execute with latest args
          if (lastArgs !== null) {
            const argsToUse = lastArgs;
            lastArgs = null;
            func(...argsToUse);
          }
        }, limit);
      }
    };
  }
}

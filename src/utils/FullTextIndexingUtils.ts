/**
 * Utility for generating full-text search indexes for Firestore documents.
 * Creates an array of substrings that enable efficient text search using array-contains.
 */
export const FullTextIndexingUtils = {
  /**
   * Generates an array of search terms from multiple field values.
   * Ensures exact match containment for any field.
   *
   * @param fields - Array of field values to index
   * @param maxTerms - Maximum number of terms to include in the index (default: 50)
   * @returns Array of unique search terms
   */
  generateSearchIndex(fields: string[], maxTerms = 50): string[] {
    if (!fields || fields.length === 0) return [];

    // Use a Set to automatically eliminate duplicates
    const indexSet = new Set<string>();

    // Process each field
    fields.forEach((fieldText) => {
      if (!fieldText) return;

      // Normalize the field text
      const normalizedText = fieldText
        .replace(/\s\s+/g, ' ')
        .trim()
        .toLowerCase();
      if (normalizedText.length === 0) return;

      // Split into words
      const words = normalizedText.split(' ').filter((w) => w.length > 0);

      // Add all individual words
      words.forEach((word) => {
        if (word.length > 0) {
          indexSet.add(word);
        }
      });

      // Add word prefixes for searchability
      words.forEach((word) => {
        // Generate prefixes for words - limit prefix generation for very long words
        const maxPrefixLength = Math.min(word.length, 8);
        for (let i = 1; i < maxPrefixLength; i++) {
          indexSet.add(word.substring(0, i));
        }
      });

      // Add bigrams (pairs of adjacent words)
      for (let i = 0; i < words.length - 1; i++) {
        const bigram = `${words[i]} ${words[i + 1]}`;
        // Only add reasonably sized bigrams
        if (bigram.length < 30) {
          indexSet.add(bigram);
        }
      }

      // Add fragments that cross word boundaries
      if (words.length > 1 && normalizedText.length < 100) {
        for (let i = 0; i < words.length - 1; i++) {
          const wordPos = normalizedText.indexOf(words[i]);
          if (wordPos >= 0) {
            // Add a few key fragments that span across words
            const nextWordStart = normalizedText.indexOf(words[i + 1], wordPos);
            if (nextWordStart > wordPos) {
              // Add the span from the current word to the start of the next word
              const span = normalizedText.substring(wordPos, nextWordStart + 2);
              if (span.length > words[i].length && span.length < 20) {
                indexSet.add(span);
              }

              // Add the span from the current word to the end of the next word
              if (i + 1 < words.length) {
                const fullSpan = normalizedText.substring(
                  wordPos,
                  nextWordStart + words[i + 1].length,
                );
                if (fullSpan.length < 30) {
                  indexSet.add(fullSpan);
                }
              }
            }
          }
        }
      }
    });

    // Convert to array and limit size
    const indexArray = Array.from(indexSet);

    // Sort by length (shorter first) to prioritize more commonly searched terms
    return indexArray.sort((a, b) => a.length - b.length).slice(0, maxTerms);
  },

  /**
   * Prepares search text for querying by normalizing format.
   * Ensures query text matches the format of indexed terms.
   *
   * @param searchText - The text to search for
   * @returns Normalized search term
   */
  normalizeSearchText(searchText: string): string {
    return searchText.replace(/\s\s+/g, ' ').trim().toLowerCase();
  },
};

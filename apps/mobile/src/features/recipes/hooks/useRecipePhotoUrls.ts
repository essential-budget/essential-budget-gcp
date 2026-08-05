/**
 * Resolve displayable URLs for a recipe's photos (recipe photos plan, P.10).
 *
 * The serve route is authenticated, so the API path cannot be used as an
 * `<img src>` directly: a browser image request carries no bearer token and the
 * gallery renders broken images. This fetches each photo with the token and
 * hands back object URLs, the same shape the receipt viewer uses.
 *
 * Returns a map, and `ready` only once EVERY photo has resolved. The gallery
 * shows nothing until then rather than filling in one picture at a time, which
 * would make the "N / total" counter climb while the user watched.
 */

import { useEffect, useState } from 'react';
import { recipeApiService } from '../services/RecipeApiService';

export interface RecipePhotoUrls {
  urls: Record<string, string>;
  ready: boolean;
}

export function useRecipePhotoUrls(
  budgetId: string,
  recipeId: string,
  imageIds: string[],
): RecipePhotoUrls {
  const [urls, setUrls] = useState<Record<string, string>>({});
  // The ids as ONE string, and the effect reads only this. `imageIds` is a new
  // array on every render, so depending on it directly re-runs the effect, which
  // sets state, which renders again: an unbounded refetch loop that exhausts the
  // heap. Joining first makes the dependency the ids themselves rather than the
  // array's identity, and keeps the effect honest about what it reads.
  const key = imageIds.join(',');

  useEffect(() => {
    const ids = key === '' ? [] : key.split(',');
    if (ids.length === 0) {
      setUrls({});
      return;
    }
    let cancelled = false;
    void (async () => {
      const resolved = await Promise.all(
        ids.map(async (id) => [
          id,
          await recipeApiService.imageObjectUrl(
            budgetId,
            recipeId,
            id,
            'image',
          ),
        ]),
      );
      // A response that arrives after the recipe changed must not paint over
      // the new one's photos.
      if (cancelled) return;
      setUrls(
        Object.fromEntries(
          resolved.filter((e): e is [string, string] => e[1] !== null),
        ),
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [budgetId, recipeId, key]);

  return {
    urls,
    ready: imageIds.length > 0 && imageIds.every((id) => urls[id]),
  };
}

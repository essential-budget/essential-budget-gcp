export interface PlaceholderCommentMatch {
  comment: string;
  start: number;
  end: number;
}

export function findMatchingPlaceholderComments(
  markdown: string,
  match: string,
): PlaceholderCommentMatch[] {
  const matches: PlaceholderCommentMatch[] = [];

  for (const result of markdown.matchAll(/<!-- SCREENSHOT: ([\s\S]*?) -->/g)) {
    if (result[1].includes(match) && result.index !== undefined) {
      matches.push({
        comment: result[0],
        start: result.index,
        end: result.index + result[0].length,
      });
    }
  }

  return matches;
}

export function replacePlaceholder(
  markdown: string,
  match: string,
  imageMarkdown: string,
): string {
  const matches = findMatchingPlaceholderComments(markdown, match);

  if (matches.length > 1) {
    throw new Error(`Ambiguous screenshot placeholder match: ${match}`);
  }
  if (matches.length === 0) {
    const appliedImages = markdown
      .split(/\r?\n/)
      .filter((line) => line.trim() === imageMarkdown);
    if (appliedImages.length > 1) {
      throw new Error(`Ambiguous applied screenshot image: ${imageMarkdown}`);
    }
    if (appliedImages.length === 1) return markdown;
    throw new Error(`Missing screenshot placeholder match: ${match}`);
  }

  const [found] = matches;
  return `${markdown.slice(0, found.start)}${imageMarkdown}${markdown.slice(found.end)}`;
}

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
  /** An earlier applied form of the same shot (the bare phone image before a
   * desktop capture existed); when found on its own line it is upgraded to
   * `imageMarkdown` in place. */
  upgradeFrom?: string,
): string {
  const matches = findMatchingPlaceholderComments(markdown, match);

  if (matches.length > 1) {
    throw new Error(`Ambiguous screenshot placeholder match: ${match}`);
  }
  if (matches.length === 0) {
    const lines = markdown.split(/\r?\n/);
    const appliedImages = lines.filter((line) => line.trim() === imageMarkdown);
    if (appliedImages.length > 1) {
      throw new Error(`Ambiguous applied screenshot image: ${imageMarkdown}`);
    }
    if (appliedImages.length === 1) return markdown;
    if (upgradeFrom !== undefined && upgradeFrom !== imageMarkdown) {
      const upgradable = lines.filter((line) => line.trim() === upgradeFrom);
      if (upgradable.length > 1) {
        throw new Error(`Ambiguous applied screenshot image: ${upgradeFrom}`);
      }
      if (upgradable.length === 1) {
        return lines
          .map((line) => (line.trim() === upgradeFrom ? imageMarkdown : line))
          .join('\n');
      }
    }
    throw new Error(`Missing screenshot placeholder match: ${match}`);
  }

  const [found] = matches;
  return `${markdown.slice(0, found.start)}${imageMarkdown}${markdown.slice(found.end)}`;
}

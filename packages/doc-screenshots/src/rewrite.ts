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
    // No placeholder left, so this shot is already applied, is applied in its
    // older bare-phone form, or is genuinely missing.
    //
    // A repeated APPLIED image is not ambiguity. The user-docs style guide
    // asks every page to open with a showcase image and says reusing one of
    // the page's detail captures for it "is expected", so the identical image
    // line legitimately appears twice (accessibility.md does exactly that).
    // Treating that as an error aborted the entire apply run for every page,
    // not just the offending one (D-025). Repetition is safe to act on here
    // because the test is exact line equality, unlike the substring match used
    // for placeholder comments above, where two different comments really can
    // be ambiguous.
    const lines = markdown.split(/\r?\n/);
    const canUpgrade =
      upgradeFrom !== undefined && upgradeFrom !== imageMarkdown;
    const isUpgradable = (line: string) =>
      canUpgrade && line.trim() === upgradeFrom;

    // Upgrade EVERY still-bare occurrence, so a page that reuses the shot
    // cannot end up half upgraded.
    if (lines.some(isUpgradable)) {
      return lines
        .map((line) => (isUpgradable(line) ? imageMarkdown : line))
        .join('\n');
    }
    if (lines.some((line) => line.trim() === imageMarkdown)) return markdown;

    throw new Error(`Missing screenshot placeholder match: ${match}`);
  }

  const [found] = matches;
  return `${markdown.slice(0, found.start)}${imageMarkdown}${markdown.slice(found.end)}`;
}

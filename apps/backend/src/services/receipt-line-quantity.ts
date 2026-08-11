/**
 * What a receipt line PRINTS about how much was bought (scan accuracy S6,
 * decision D7).
 *
 * A quantity is not a description of the package; it is what the register
 * recorded. The difference is the defect this module exists for: `GV PREM 6M`
 * is a 2-roll pack of paper towels whose printed `6M` means "six mega rolls
 * worth", a MARKETING EQUIVALENCE, and a parse that reads it as 6 units files a
 * unit price three times too low. `quantity` and `unit` leave the budget - the
 * community rollups price a line per canonical unit and skip anything they
 * cannot - so a wrong count is a wrong price for every user of that product,
 * while a null count simply prices the package (D7: silence beats a confident
 * wrong value).
 *
 * This module reads only what is printed. It answers one question - does the
 * line itself state this number as a count or a measure? - and the policy built
 * on the answer (which quantities are judged, and what money corroboration
 * counts) lives in the repair seam, `normalizeParseLineOutput`.
 *
 * The SHAPES it reads (what a count looks like, what a measure looks like, and
 * the multi-buy offer that must never be read as either) are the shared printed
 * line vocabulary in `packages/shared/src/utils/receiptPrintedLine.ts`, because
 * the identity key reads the same line for a different purpose and the two
 * readings must not drift apart. This module is the D7 POLICY over that
 * vocabulary.
 *
 * Pure and fixture-testable: no I/O, no provider, no database.
 */

import {
  printedNumbersMatch,
  readPrintedQuantityTokens,
  tokenizePrintedLine,
} from '@my-eb-app/shared';

/**
 * Every number the line states as a count or a measure, in printed order.
 *
 * See `readPrintedQuantityTokens` for the shapes accepted and the two refused
 * (a package descriptor such as `6M`, and a multi-buy offer's own terms).
 */
export function readPrintedQuantities(rawText: string): number[] {
  return readPrintedQuantityTokens(tokenizePrintedLine(rawText)).map(
    (printed) => printed.value,
  );
}

/**
 * Does the printed line state this quantity? Compared numerically, so the
 * printed `2.34` and a parsed `2.34` are the same number however each was
 * written.
 */
export function printedQuantitySupports(
  rawText: unknown,
  quantity: number,
): boolean {
  if (typeof rawText !== 'string') return false;
  return readPrintedQuantities(rawText).some((printed) =>
    printedNumbersMatch(printed, quantity),
  );
}

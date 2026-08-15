/**
 * What a receipt line PRINTS about whether it is an item at all, or the tail of
 * the description printed above it (barcode identity R21).
 *
 * WHY THIS EXISTS. A register's description column has a fixed width, and a
 * description too wide for it WRAPS onto the lines beneath. The committed
 * auto-parts fixture rings up a single item and prints it across three lines,
 * with the money on the first and nothing but words on the two below it. A
 * parse that takes each printed line as an item returns three line items for
 * one purchase, two of them priced at nothing, and keys the real one on a
 * truncated abbreviation while the words that actually identify it sit on lines
 * of their own.
 *
 * The prompt asks the model to fold a wrap into one line item. This module is
 * the deterministic half of that rule, and its point is CONVERGENCE: the stored
 * result is the same whether the model folded the wrap or split it, so the
 * identity key built from `rawText` does not move between two visits to the
 * same store because one response happened to split what the other joined. A
 * key that moves between visits remembers a correction against nothing, which
 * is the failure `receiptPrintedLine.ts` exists to prevent one layer down.
 *
 * WHAT COUNTS AS A CONTINUATION, and why the test is drawn this tightly. Every
 * line a register RANG UP carries a number it worked out: an amount, a count, a
 * rate, a product code, or the multiplier on a points line. A printed line
 * carrying no number at all cannot be any of those, and it is the shape a
 * wrapped description takes. So anything with a digit on it is left exactly
 * where it was: a quantity continuation (`2 @ 3.97`), a weighed rate
 * (`2.34 lb @ 0.58 /lb`), a zero-amount ledger line (`0.00 F`) and a coded line
 * each state something the register computed, and a rule that swallowed them
 * would move a printed value into another line's text.
 *
 * It is deliberately CONSERVATIVE in one direction. A wrap whose tail happens
 * to print a digit is left split, and the prompt is what folds it. Refusing a
 * real wrap costs the identity key some words; folding a line that was never a
 * wrap moves printed text onto a product it does not belong to, and canonical
 * prices leave the budget, so that lands on every user of that product.
 *
 * A continuation attaches UPWARDS and never downwards. A receipt prints the
 * money first and the overflow after it, so a line joined to the one BELOW
 * would take the tail of one product onto the next.
 *
 * Pure and fixture-testable: no I/O, no provider, no database.
 */

import { tokenizePrintedLine } from '@my-eb-app/shared';

/**
 * The longest `rawText` the parse contract accepts.
 *
 * Declared here because the merge below is the one thing in the pipeline that
 * BUILDS a `rawText` rather than transcribing one, and a merged line the schema
 * then rejected would fail the whole parse instead of the line.
 * `receipt-parse.schema.ts` reads this constant for its own bound, so the
 * builder and the bound cannot drift apart.
 */
export const RECEIPT_RAW_TEXT_MAX_LENGTH = 200;

/** One raw line item, before Zod has seen any of its fields. */
type RawParseLine = Record<string, unknown>;

function isRawParseLine(value: unknown): value is RawParseLine {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Absent, or explicitly nothing. Any other value - a non-zero amount, or a
 * shape that is not a number at all - means the line claims money, and a line
 * claiming money is never folded away.
 */
function isZeroOrAbsentMoney(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  return value === 0;
}

/** Does this line claim no money of its own? */
function carriesNoMoney(line: RawParseLine): boolean {
  return (
    isZeroOrAbsentMoney(line['totalPriceCents']) &&
    isZeroOrAbsentMoney(line['unitPriceCents'])
  );
}

/**
 * Is this a line the register PRICED - one a continuation can attach to?
 *
 * Its own `rawText` has to be readable text for a merge to produce anything,
 * and its total has to be real money. Requiring both stops a continuation from
 * chaining onto another moneyless line, so a run of them cannot accumulate onto
 * something that was never an item.
 */
function isPricedLine(line: RawParseLine): boolean {
  const total = line['totalPriceCents'];
  return (
    typeof line['rawText'] === 'string' &&
    typeof total === 'number' &&
    Number.isFinite(total) &&
    total !== 0
  );
}

/**
 * Is this printed text the tail of the description above it?
 *
 * True only for a line of WORDS: it prints something, at least one letter of it
 * is a letter, and no character on it is a digit. The digit is the whole test,
 * for the reason given in the module comment.
 */
export function isPrintedDescriptionContinuation(rawText: unknown): boolean {
  if (typeof rawText !== 'string') return false;
  if (tokenizePrintedLine(rawText).length === 0) return false;
  return /[A-Za-z]/.test(rawText) && !/\d/.test(rawText);
}

/**
 * The wrap as one printed line, clamped to what the contract accepts. Joined
 * with a space: the shared tokenizer splits on any whitespace, so every reader
 * below sees the same tokens whichever way a register's overflow was joined.
 */
function joinPrintedLines(head: string, tail: string): string {
  return `${head} ${tail}`.slice(0, RECEIPT_RAW_TEXT_MAX_LENGTH);
}

/**
 * Restate the printed order over the surviving lines, so the positions stay
 * contiguous after a fold removed one.
 *
 * A line the model gave no `lineNo` at all keeps none: inventing one would
 * repair a malformed response instead of letting the contract reject it.
 */
function renumberPrintedOrder(lines: unknown[]): void {
  let printedOrder = 0;
  for (const line of lines) {
    printedOrder += 1;
    if (isRawParseLine(line) && typeof line['lineNo'] === 'number') {
      line['lineNo'] = printedOrder;
    }
  }
}

/**
 * Fold every wrapped description into the priced line it belongs to, and return
 * the lines that survive.
 *
 * The array it was given is returned unchanged when nothing folded, so a parse
 * with no wrap in it is not rewritten at all.
 */
export function mergeWrappedDescriptionLines(lineItems: unknown[]): unknown[] {
  const kept: unknown[] = [];
  let folded = false;
  for (const item of lineItems) {
    const into = kept[kept.length - 1];
    if (
      isRawParseLine(item) &&
      carriesNoMoney(item) &&
      isPrintedDescriptionContinuation(item['rawText']) &&
      isRawParseLine(into) &&
      isPricedLine(into)
    ) {
      into['rawText'] = joinPrintedLines(
        into['rawText'] as string,
        item['rawText'] as string,
      );
      folded = true;
      continue;
    }
    kept.push(item);
  }
  if (!folded) return lineItems;
  renumberPrintedOrder(kept);
  return kept;
}

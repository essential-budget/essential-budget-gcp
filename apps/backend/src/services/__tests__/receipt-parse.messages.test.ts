/**
 * Unit tests: buildParseMessages (Plan 4 Milestone A) - the PDF document
 * branch, the distinct-pages (oversized-PDF fallback) branch, and the existing
 * single-image / overlapping-long-receipt branches. Pure prompt assembly.
 */

import { describe, it, expect } from 'bun:test';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  buildParseMessages,
  buildPdfParseMessagesForEval,
} from '../receipt-parse.service';
import {
  PRINTED_SECTION_HEADINGS,
  STORE_NAMES,
} from '../../scripts/__tests__/helpers/printed-sections';
import type { AIMessage } from '../../lib/ai-providers';

const systemOf = (messages: AIMessage[]): string =>
  messages.find((m) => m.role === 'system')?.content ?? '';
const usersOf = (messages: AIMessage[]): AIMessage[] =>
  messages.filter((m) => m.role === 'user');

describe('buildParseMessages - PDF document', () => {
  it('sends the PDF as a document part with no image parts', () => {
    const messages = buildParseMessages(false, {
      kind: 'pdf',
      pdfBase64: 'PDF',
    });
    const users = usersOf(messages);
    expect(users).toHaveLength(1);
    expect(users[0].fileBase64).toBe('PDF');
    expect(users[0].fileMimeType).toBe('application/pdf');
    expect(users[0].imageBase64).toBeUndefined();
    expect(systemOf(messages)).toContain('PDF document');
  });

  it('the golden-eval PDF seam reuses the production document prompt (plan 12.2)', () => {
    // buildPdfParseMessagesForEval must be byte-identical to the non-strict
    // production PDF path, so the golden suite measures what users get.
    const eval_ = buildPdfParseMessagesForEval('PDF');
    const prod = buildParseMessages(false, { kind: 'pdf', pdfBase64: 'PDF' });
    expect(eval_).toEqual(prod);
    const users = usersOf(eval_);
    expect(users).toHaveLength(1);
    expect(users[0].fileMimeType).toBe('application/pdf');
    expect(users[0].imageBase64).toBeUndefined();
  });
});

describe('buildParseMessages - reduction/credit classification (Plan 5 Phase 0)', () => {
  // Deduction accuracy depends on credits being classified before any
  // netting. The single discount rule is extended to name credits,
  // prorations, returns, store credit, and rebates so Gemini tags them
  // isDiscount (a mis-tag breaks line-sum reconciliation and lands the
  // receipt in review - the deterministic backstop).
  const REDUCTION_TERMS = [
    'discount',
    'coupon',
    'credit',
    'proration',
    'return',
    'rebate',
  ];

  it('names every reduction type and keeps the isDiscount/positive-magnitude contract', () => {
    const system = systemOf(
      buildParseMessages(false, { kind: 'image', imageBase64: 'IMG' }),
    );
    const lower = system.toLowerCase();
    for (const term of REDUCTION_TERMS) {
      expect(lower).toContain(term);
    }
    expect(system).toContain('isDiscount true');
    expect(system).toContain('positive magnitude');
  });

  it('applies the same reduction rule on the PDF document path', () => {
    const system = systemOf(
      buildParseMessages(false, { kind: 'pdf', pdfBase64: 'PDF' }),
    );
    const lower = system.toLowerCase();
    for (const term of REDUCTION_TERMS) {
      expect(lower).toContain(term);
    }
    expect(system).toContain('isDiscount true');
  });

  it('keeps the reduction rule in strict (retry) mode', () => {
    const system = systemOf(
      buildParseMessages(true, { kind: 'image', imageBase64: 'IMG' }),
    );
    const lower = system.toLowerCase();
    for (const term of REDUCTION_TERMS) {
      expect(lower).toContain(term);
    }
    expect(system).toContain('isDiscount true');
  });
});

describe('buildParseMessages - printed product code (D1)', () => {
  // The prompt used to say "drop UPC/PLU digits", which threw away the one
  // exact identifier printed on the line and left the model guessing a product
  // from a 10-character abbreviation. Every variant of the prompt (image, PDF,
  // strict retry) must now ask for the digits and forbid them in the name.
  const VARIANTS: Array<[string, Parameters<typeof buildParseMessages>]> = [
    ['single image', [false, { kind: 'image', imageBase64: 'IMG' }]],
    ['pdf document', [false, { kind: 'pdf', pdfBase64: 'PDF' }]],
    ['strict retry', [true, { kind: 'image', imageBase64: 'IMG' }]],
    [
      'long receipt',
      [
        false,
        { kind: 'image', imageBase64: 'A', additionalImagesBase64: ['B'] },
      ],
    ],
  ];

  for (const [label, args] of VARIANTS) {
    it(`asks for the code and keeps digits out of the name (${label})`, () => {
      const system = systemOf(buildParseMessages(...args));
      expect(system).toContain('upc is the product code printed on the line');
      expect(system).toContain('transcribed EXACTLY as printed');
      expect(system).toContain(
        'never invent, correct, complete or pad them, and set upc null',
      );
      expect(system).toContain(
        'Never let UPC/PLU digits, taxability codes, or prices into name',
      );
      // The instruction that caused the defect must be gone.
      expect(system).not.toContain('drop UPC/PLU digits');
    });
  }

  it('tells the model the code identifies the product, not the abbreviation', () => {
    const system = systemOf(
      buildParseMessages(false, { kind: 'image', imageBase64: 'IMG' }),
    );
    expect(system).toContain('Read the code BEFORE naming the line');
    expect(system).toContain('the printed abbreviation is only a hint');
  });
});

describe('buildParseMessages - per-line taxability (D-072, E.1)', () => {
  // The prompt used to define taxability as a fixed two-value code
  // ("T = taxable, F = not"). A Walmart line prints TWO independent marks -
  // a food/SNAP flag before the price and the real tax code (X/N/O) after it -
  // so the model read the food column and `is_taxable` recorded food
  // eligibility. The mark is now INTERPRETED, because no fixed enum can hold
  // every register's notation, and the receipt's own tax arithmetic is what
  // says which letters mean what: transcribed receipts print the mark after
  // the price, between the description and the price, and to the LEFT of the
  // description, and print up to two of them on one line.
  const VARIANTS: Array<[string, Parameters<typeof buildParseMessages>]> = [
    ['single image', [false, { kind: 'image', imageBase64: 'IMG' }]],
    ['pdf document', [false, { kind: 'pdf', pdfBase64: 'PDF' }]],
    ['strict retry', [true, { kind: 'image', imageBase64: 'IMG' }]],
    [
      'long receipt',
      [
        false,
        { kind: 'image', imageBase64: 'A', additionalImagesBase64: ['B'] },
      ],
    ],
  ];

  for (const [label, args] of VARIANTS) {
    it(`decides taxability from the mark and the receipt's own arithmetic (${label})`, () => {
      const system = systemOf(buildParseMessages(...args));
      expect(system).toContain('INTERPRET the mark rather than transcribing');
      expect(system).toContain(
        'work out what the letters mean on THIS receipt from its own arithmetic',
      );
      expect(system).toContain(
        'the lines you call taxed must add up to the taxable base the receipt prints, or reproduce the printed tax at a single rate',
      );
      // D-072 itself: the two-mark line, where only the second one is the tax
      // mark. The rule can no longer be "read the one after the price" alone,
      // because Target and Trader Joe's print theirs before it.
      expect(system).toContain(
        'the one AFTER the price is the tax mark and the one before it is a food / SNAP-eligibility flag',
      );
      expect(system).toContain(
        'Set isTaxable null when the receipt gives you nothing to decide it with',
      );
      // The definition that caused the defect must be gone: a fixed pair of
      // letters cannot express X/N/O, and naming only T and F is what sent the
      // model to the F column.
      expect(system).not.toContain('T = taxable, F = not');
      expect(system).not.toContain('taxabilityCode');
    });
  }

  it('asks for every tax block the receipt prints about itself', () => {
    // The corroboration prefers the base and rate the receipt states over any
    // it would have to derive, so those figures have to survive the parse.
    const system = systemOf(
      buildParseMessages(false, { kind: 'image', imageBase64: 'IMG' }),
    );
    expect(system).toContain(
      'printedTaxBlocks: one entry per tax line the receipt prints about ITSELF',
    );
    expect(system).toContain('transcribed and never calculated');
    expect(system).toContain(
      'Empty array when the receipt prints no tax line at all',
    );
  });

  it('tells the model a savings ledger is not a reduction', () => {
    // Both Fry's receipts print a per-line savings ledger under the item it
    // applied to, and the printed line amount is ALREADY net of it. Emitting
    // those as reduction lines subtracts them a second time.
    const system = systemOf(
      buildParseMessages(false, { kind: 'image', imageBase64: 'IMG' }),
    );
    expect(system).toContain(
      'is INFORMATIONAL when the amount printed for that item is already the reduced price',
    );
    expect(system).toContain('never subtract it again');
  });

  it('asks for the line exactly as printed, marks included', () => {
    // The deterministic contradiction check reads the tax code back out of
    // rawText, so a rawText with the marks stripped would silently disable it.
    const system = systemOf(
      buildParseMessages(false, { kind: 'image', imageBase64: 'IMG' }),
    );
    expect(system).toContain(
      'rawText is the line EXACTLY as printed, including any marks printed before or after the price',
    );
  });
});

describe('buildParseMessages - classification follows identity (D6, D-073)', () => {
  // The prompt used to carry ONE line about the category: "canonicalProduct
  // MUST be one of this taxonomy". Nothing said what to classify, so the model
  // classified the printed shorthand - "KG SLTD STX" (salted pretzel sticks)
  // was filed as `buns and rolls` from the letters "STX". That key is what the
  // community price rollups aggregate on, so the bucket is the one line field
  // whose error leaves the user's budget.
  const VARIANTS: Array<[string, Parameters<typeof buildParseMessages>]> = [
    ['single image', [false, { kind: 'image', imageBase64: 'IMG' }]],
    ['pdf document', [false, { kind: 'pdf', pdfBase64: 'PDF' }]],
    ['strict retry', [true, { kind: 'image', imageBase64: 'IMG' }]],
    [
      'long receipt',
      [
        false,
        { kind: 'image', imageBase64: 'A', additionalImagesBase64: ['B'] },
      ],
    ],
  ];

  for (const [label, args] of VARIANTS) {
    it(`classifies the resolved product, not the abbreviation (${label})`, () => {
      const system = systemOf(buildParseMessages(...args));
      expect(system).toContain(
        'canonicalProduct is the shopping category of the product you RESOLVED above',
      );
      expect(system).toContain(
        'never a category read off the printed abbreviation',
      );
      expect(system).toContain(
        'Set canonicalProduct null when you could not identify the line',
      );
      // The taxonomy itself is still handed over, so the field stays clamped to
      // the keys the rollups aggregate on.
      expect(system).toContain('It MUST be one of this taxonomy (or "other")');
      expect(system).toContain('pretzels');
      // The bare rule that carried the defect must be gone: it named the field
      // and the list, and said nothing about what to classify.
      expect(system).not.toContain(
        '- canonicalProduct MUST be one of this taxonomy',
      );
    });

    it(`fixes identity before it asks for a category (${label})`, () => {
      // The same ordering trick as `upc` before `name` (S1): structured output
      // is generated in key order, and the prompt is read in reading order, so
      // the three identity rules must PRECEDE the classification rule. If a
      // future edit moves the category rule up, the model is back to
      // classifying letters.
      const system = systemOf(buildParseMessages(...args));
      const at = (rule: string): number => {
        const index = system.indexOf(rule);
        expect(index).toBeGreaterThanOrEqual(0);
        return index;
      };
      expect(at('- upc is the product code')).toBeLessThan(at('- name is the'));
      expect(at('- name is the')).toBeLessThan(at('- brand is the maker'));
      expect(at('- brand is the maker')).toBeLessThan(
        at('- canonicalProduct is the shopping category'),
      );
    });

    it(`asks for a brand only where one is supported (${label})`, () => {
      const system = systemOf(buildParseMessages(...args));
      expect(system).toContain(
        'brand is the maker of the product you resolved',
      );
      expect(system).toContain(
        'set brand null when neither of them tells you who made the item',
      );
      expect(system).toContain('a guessed brand is worse than none');
    });
  }

  it('teaches the rule on a case no fixture measures', () => {
    // The worked example is deliberately NOT the golden fixture's own line
    // ("KG SLTD STX" -> pretzels). Putting the measured case in the prompt
    // would raise the number the suite reports without teaching the model
    // anything general, which is measuring the answer key rather than the
    // parser.
    const system = systemOf(
      buildParseMessages(false, { kind: 'image', imageBase64: 'IMG' }),
    );
    expect(system).toContain('CHKN NDL SP');
    expect(system).not.toContain('KG SLTD STX');
    expect(system).not.toContain('SLTD');
  });
});

describe('buildParseMessages - the count the register rang up (D7)', () => {
  // Two regressions in sequence, and this block now guards against both.
  //
  // First the prompt said NOTHING about quantity, so the model filled it from
  // the package: `GV PREM 6M` (a 2-roll pack, "six mega rolls worth") came
  // back as 6 units, a unit price three times too low in data that leaves the
  // budget. Then the rule written to stop that said quantity applied "only
  // when the line states it" and closed by asking for a null, and the model
  // resolved it toward null on EVERY single-item line: quantity accuracy fell
  // from 7/8 to 2/8 on the live measurement of 2026-08-10.
  //
  // The corrected D7 has three parts, and a test that checks only the pack
  // descriptor passes while the default silently collapses again.
  const VARIANTS: Array<[string, Parameters<typeof buildParseMessages>]> = [
    ['single image', [false, { kind: 'image', imageBase64: 'IMG' }]],
    ['pdf document', [false, { kind: 'pdf', pdfBase64: 'PDF' }]],
    ['strict retry', [true, { kind: 'image', imageBase64: 'IMG' }]],
    [
      'long receipt',
      [
        false,
        { kind: 'image', imageBase64: 'A', additionalImagesBase64: ['B'] },
      ],
    ],
  ];

  for (const [label, args] of VARIANTS) {
    it(`asks for the count the register rang up, defaulting to 1 (${label})`, () => {
      const system = systemOf(buildParseMessages(...args));
      expect(system).toContain(
        'quantity is HOW MANY THE REGISTER RANG UP on that line',
      );

      // 1. An unmarked line is 1. This is the clause whose absence caused the
      //    2/8 collapse, and it is stated as the DEFAULT rather than as an
      //    aside, because the aside is what the model resolved away from.
      expect(system).toContain('the DEFAULT is 1');
      expect(system).toContain(
        'a line that prints no count at all is quantity 1 with unit null',
      );

      // 2. A stated count is that count, in both printed forms.
      expect(system).toContain('"2 @ 3.97" is quantity 2');
      expect(system).toContain('"2.34 lb @ 0.58 /lb" is quantity 2.34');

      // 3. A pack descriptor is never a count: the three shapes from the
      //    receipt that opened the defect.
      expect(system).toContain(
        'A size or pack descriptor printed in the description is NOT a count',
      );
      expect(system).toContain('"6M" on a paper-towel pack');
      expect(system).toContain('"4X" is a pack claim');
      expect(system).toContain('"8OZ" describes the package');

      // The multi-buy offer, verified at three of six sampled chains. It is
      // the one shape where the wrong count is printed on the line, so the
      // prompt has to name it: the deterministic seam can only refuse a count
      // the line does not state, and this line states it.
      expect(system).toContain('"1 @ 2 FOR 3.00"');
      expect(system).toContain('the count is the number BEFORE the @');
    });

    it(`never reintroduces the framing that collapsed quantity (${label})`, () => {
      const system = systemOf(buildParseMessages(...args));
      // The exact wording of the regression. "Only when the line states it",
      // followed by a closing instruction to null, is what the model resolved
      // into a null on every single-item line.
      expect(system).not.toContain('only when the line states it');
      expect(system).not.toContain('leave quantity and unit null instead');
    });
  }

  it('states the cost of a guessed count, so the default has a reason', () => {
    const system = systemOf(
      buildParseMessages(false, { kind: 'image', imageBase64: 'IMG' }),
    );
    expect(system).toContain(
      'a guessed count becomes a unit price wrong by that factor',
    );
    // And what the default buys, which is the half the old wording lost: a
    // count of 1 is not a concession, it is what the receipt recorded.
    expect(system).toContain('Quantity 1 prices the package');
  });

  it('asks for quantity after it has asked what the product is', () => {
    // Same ordering discipline as the identity keys: the schema declares
    // quantity after canonicalProduct, and structured output follows key order.
    const system = systemOf(
      buildParseMessages(false, { kind: 'image', imageBase64: 'IMG' }),
    );
    expect(
      system.indexOf('- canonicalProduct is the shopping category'),
    ).toBeLessThan(system.indexOf('- quantity is HOW MANY'));
  });
});

describe('buildParseMessages - the code names the maker, not the letters (E.10)', () => {
  // Measured, not supposed. Eight live runs of the committed Walmart
  // reconstruction on 2026-08-13 lost the name on ONE product - printed twice,
  // as two lines - in five of them, and its brand in three: the model read the
  // register's three letters as a nationally famous brand and never placed the
  // printed code, which is D-073 arriving through the name instead of through
  // the category. It is systematic rather than a bad draw (a control run with
  // E.2's and E.3's prose removed lost the same two lines in four of eight),
  // so the rule it needs is a rule, not a retry.
  //
  // The rule is general and names no store and no product (R20): a code's
  // leading digits are the maker's registered prefix, which is true of every
  // GTIN, and it is the same fact `companyPrefixOf` uses to detect a brand
  // contradiction between two lines.
  const VARIANTS: Array<[string, Parameters<typeof buildParseMessages>]> = [
    ['single image', [false, { kind: 'image', imageBase64: 'IMG' }]],
    ['pdf document', [false, { kind: 'pdf', pdfBase64: 'PDF' }]],
    ['strict retry', [true, { kind: 'image', imageBase64: 'IMG' }]],
    [
      'long receipt',
      [
        false,
        { kind: 'image', imageBase64: 'A', additionalImagesBase64: ['B'] },
      ],
    ],
  ];

  for (const [label, args] of VARIANTS) {
    it(`resolves the maker from the code before reading a letter (${label})`, () => {
      const system = systemOf(buildParseMessages(...args));
      expect(system).toContain(
        "The leading digits of a code are the MAKER's own registered prefix",
      );
      // The tie-break, stated as a decision and not as a preference: the
      // failing runs had both signals and took the letters.
      expect(system).toContain('Letters never overrule it');
      expect(system).toContain(
        'the same few letters belong to a different company at the next store',
      );
      // And the way out, so the rule cannot be satisfied by inventing a maker
      // for a code the model cannot place.
      expect(system).toContain(
        'name what the line supports and leave the maker out of it rather than inventing one',
      );
    });

    it(`asks the name to carry the maker it resolved (${label})`, () => {
      // The other half of the same measurement: in one run of the eight the
      // model stripped the maker out of EVERY name ("Dishwasher Detergent
      // Gel") while filling `brand` correctly, which fails a name assertion on
      // every line whose product is only identifiable with its maker. Nothing
      // in the prompt had ever said the two fields agree.
      const system = systemOf(buildParseMessages(...args));
      expect(system).toContain('the name BEGINS with it');
      expect(system).toContain(
        'Whatever you put in brand belongs at the front of name too',
      );
      // Stated as what a shopper reads, because `name` is what the budget
      // shows and `brand` is what matching keys on.
      expect(system).toContain('no longer says which product was bought');
    });

    it(`counts a printed unit on a counted-out line, not just a weighed one (${label})`, () => {
      // E.6 measured `unit` at 0 of 1 on a line that prints a count of one
      // against a per-unit rate, in all five runs. The prompt already scoped
      // `unit` to a measure the line "weighed or counted out", so the
      // assertion was right and only the worked examples were weighed-only.
      const system = systemOf(buildParseMessages(...args));
      expect(system).toContain(
        'a counted-out line prints it beside the count in the register',
      );
      expect(system).toContain('"2.00 @ 1.25/EA" is quantity 2, unit EA');
      expect(system).toContain(
        'A count printed WITH its unit is still a counted-out measure when the count is one',
      );
      // The package-size exclusion survives the addition: it is the clause
      // that keeps "8OZ" out of `unit`, and this rule is the one edit that
      // could plausibly have loosened it.
      expect(system).toContain(
        'A package size printed in the description is not a unit',
      );
    });

    it(`teaches the counted-out unit on a line no fixture prints (${label})`, () => {
      // Same discipline as the heading and classification rules: the corpus's
      // own counted-out line is the thing being measured, so putting it in the
      // prompt would raise that fixture's number without teaching anything
      // general - measuring the answer key instead of the parser.
      const system = systemOf(buildParseMessages(...args));
      expect(system).not.toContain('4.99/EA');
      expect(system).not.toContain('MD CUPS');
      expect(system).not.toContain('PINEAPPL');
    });
  }

  for (const [label, args] of VARIANTS) {
    it(`asks for the store's own printed name, not the chain behind it (${label})`, () => {
      // Fallout from the naming rules above, measured on the way through: with
      // them and without a merchant rule, the same eight runs returned the
      // parent chain instead of the printed header in seven of eight, against
      // two of eight before. The prompt had never said anything about
      // `merchant` at all, so the field was free to drift - and it is the key
      // an uncoded line's remembered name is stored under, and what the store
      // comparison groups by.
      const system = systemOf(buildParseMessages(...args));
      expect(system).toContain(
        '- merchant is the store as the receipt names ITSELF at the head of the page',
      );
      expect(system).toContain('Keep every word of that printed name');
      expect(system).toContain(
        'Never substitute a shorter or more familiar spelling of your own',
      );
      // And the words around the name are not the name.
      expect(system).toContain(
        'never build the name out of a slogan, a phone number, a manager line or the street address',
      );
      // Measured too: "keep every word" on its own pulled the branch number
      // into the name in five runs of five, and a merchant that changes shape
      // between two receipts of one chain splits that store's prices in two.
      expect(system).toContain(
        'A store, register or transaction number printed beside the name is an identifier for that one branch and never part of the name',
      );
    });
  }

  for (const [label, args] of VARIANTS) {
    it(`says which subtotal a receipt printing two of them means (${label})`, () => {
      // The second piece of fallout, measured the same way: a receipt printing
      // both a subtotal and a DISCOUNTED subtotal came back with the
      // pre-reduction one in three of six runs under the new rules, against
      // none of three before them. Both numbers are printed, so the prompt had
      // to say which one the field means - and it is the one the receipt's own
      // arithmetic already picks, which is what the closing sum rule asks for.
      const system = systemOf(buildParseMessages(...args));
      expect(system).toContain(
        '- subtotalCents is the basket total the REST OF THE RECEIPT reconciles against',
      );
      expect(system).toContain(
        'take the one the printed tax and the printed total were computed from',
      );
      expect(system).toContain('never compute one the paper does not show');
    });
  }

  it('still asks for the code before the name, and the name before the brand', () => {
    // The additions sit inside the existing bullets, so the generation order
    // the schema declares is unchanged: a maker resolved from the code is only
    // useful if it is resolved BEFORE the name is written.
    const system = systemOf(
      buildParseMessages(false, { kind: 'image', imageBase64: 'IMG' }),
    );
    expect(system.indexOf('The leading digits of a code')).toBeLessThan(
      system.indexOf('- name is the'),
    );
    expect(system.indexOf('the name BEGINS with it')).toBeLessThan(
      system.indexOf('- brand is the maker'),
    );
  });
});

describe('buildParseMessages - printed section headings (E.2, R20)', () => {
  // Registers group their lines under printed department headings, and the
  // heading says something no abbreviation on the line does: "PEN" under a
  // stationery heading is a pen, and "MSC PEASANT" is only identifiable as
  // clothing because of the heading it prints under. The rule is written as a
  // SHAPE ("if the lines are grouped under printed headings, use them") and
  // never as a list of stores or of their departments - a per-store list would
  // be a table to maintain, wrong the first time a register changed its
  // wording, and useless on every store not in it (R20).
  //
  // What the rule must NOT do is decide taxability. The Phoenix Sprouts
  // receipt transcribed in the ground truth prints a heading whose own words
  // name tax, and TWO of its three taxable lines print under no heading at
  // all: a heading-only taxability rule gets two of the three wrong. E.1
  // already derives taxability from the receipt's own arithmetic, and the
  // golden-runner suite proves that counter-example against the real function.
  const VARIANTS: Array<[string, Parameters<typeof buildParseMessages>]> = [
    ['single image', [false, { kind: 'image', imageBase64: 'IMG' }]],
    ['pdf document', [false, { kind: 'pdf', pdfBase64: 'PDF' }]],
    ['strict retry', [true, { kind: 'image', imageBase64: 'IMG' }]],
    [
      'long receipt',
      [
        false,
        { kind: 'image', imageBase64: 'A', additionalImagesBase64: ['B'] },
      ],
    ],
  ];

  /** The heading rule itself: from its first word to the taxonomy list. */
  const headingRuleOf = (system: string): string => {
    const start = system.indexOf('Many registers group their lines');
    const end = system.indexOf('It MUST be one of this taxonomy');
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    return system.slice(start, end);
  };

  for (const [label, args] of VARIANTS) {
    it(`constrains the category with the printed heading (${label})`, () => {
      const system = systemOf(buildParseMessages(...args));
      expect(system).toContain(
        'Many registers group their lines under printed SECTION HEADINGS',
      );
      expect(system).toContain('treat it as a CONSTRAINT on the category');
      expect(system).toContain(
        'pick the entry that fits both the product you resolved and the section it was printed under',
      );
      expect(system).toContain(
        'Read the nearest heading printed ABOVE the line',
      );
      // Only a heading that is actually printed. The failure mode of a rule
      // like this is a model that supplies the heading it expects a store of
      // that kind to print, which is a per-store list arrived at by the back
      // door.
      expect(system).toContain('use only headings the receipt actually prints');
      expect(system).toContain(
        'never invent the heading you would expect a store of that kind to print',
      );
    });

    it(`leaves a receipt without headings alone (${label})`, () => {
      // Most receipts print none (of the nine transcribed, six do not), and a
      // sectioned receipt still prints lines outside every section - four bag
      // charges on one fixture, two taxable lines on the Arizona receipt. The
      // rule has to be conditional in both directions or it invents a heading
      // for lines that have none.
      const system = systemOf(buildParseMessages(...args));
      expect(system).toContain('Not every line has one');
      expect(system).toContain('many receipts print no headings at all');
      expect(system).toContain(
        'a line printed under none simply has no heading evidence',
      );
      expect(system).toContain(
        'a heading never carries past the section it opens',
      );
    });

    it(`keeps the heading out of taxability and out of the line (${label})`, () => {
      const system = systemOf(buildParseMessages(...args));
      expect(system).toContain('A heading is a department and nothing else');
      expect(system).toContain('never emit one as a line item');
      expect(system).toContain('never copy one into name or brand');
      // The Arizona counter-example, stated generally: a heading naming tax
      // does not label the receipt's taxable set, because lines outside it are
      // taxed too.
      expect(system).toContain('never read taxability off one');
      expect(system).toContain(
        'not even off a heading whose own words mention tax',
      );
      expect(system).toContain(
        'because lines printed outside such a section are taxed too',
      );
    });
  }

  it('binds the rule to canonicalProduct, before the taxonomy list', () => {
    // Structure, not wording: the heading rule constrains ONE field, so it
    // lives inside that field's rule (after it names the field, before it
    // hands over the taxonomy) rather than floating anywhere in the prompt.
    // Structured output follows key order and the prompt is read in reading
    // order, so a heading rule that drifted below `quantity` would arrive
    // after the category had already been generated.
    const system = systemOf(
      buildParseMessages(false, { kind: 'image', imageBase64: 'IMG' }),
    );
    const at = (rule: string): number => {
      const index = system.indexOf(rule);
      expect(index).toBeGreaterThanOrEqual(0);
      return index;
    };
    expect(at('- canonicalProduct is the shopping category')).toBeLessThan(
      at('Many registers group their lines'),
    );
    expect(at('Many registers group their lines')).toBeLessThan(
      at('It MUST be one of this taxonomy'),
    );
    expect(at('It MUST be one of this taxonomy')).toBeLessThan(
      at('- quantity is HOW MANY'),
    );
  });

  it('teaches the rule on headings no receipt in the corpus prints', () => {
    // Same discipline as the classification example: the worked case is one
    // the corpus does not measure. A rule illustrated with "PRODUCE" over a
    // fixture line would raise that fixture's number without teaching the
    // model anything general, which measures the answer key instead of the
    // parser.
    const rule = headingRuleOf(
      systemOf(
        buildParseMessages(false, { kind: 'image', imageBase64: 'IMG' }),
      ),
    );
    const quoted = [...rule.matchAll(/"([^"]+)"/g)].map((match) => match[1]!);
    expect(quoted.length).toBeGreaterThan(0);
    for (const heading of PRINTED_SECTION_HEADINGS) {
      expect(rule.toLowerCase()).not.toContain(heading.toLowerCase());
    }
    expect(PRINTED_SECTION_HEADINGS.length).toBeGreaterThan(5);
  });

  it('names no store, in any variant of the prompt (R20)', () => {
    // The acceptance evidence for R20, over every prompt a user can get. The
    // list covers every merchant the corpus and the ground truth name plus
    // chains they do not, so this proves a general rule rather than the
    // absence of five particular names.
    for (const [label, args] of VARIANTS) {
      const system = systemOf(buildParseMessages(...args)).toLowerCase();
      const named = STORE_NAMES.filter((store) =>
        system.includes(store.toLowerCase()),
      );
      expect({ label, named }).toEqual({ label, named: [] });
    }
  });

  it('names no store in the parse logic either (R20)', () => {
    // The other half of the grep: the code that turns a model response into
    // stored rows. Comments are stripped first and deliberately so - the
    // taxability code CITES receipts as the evidence for its rules, which is
    // provenance and belongs there. What R20 forbids is executable code that
    // branches on who the merchant is. Bun's transpiler does the stripping, so
    // a `//` inside a string literal cannot be mistaken for a comment.
    const transpiler = new Bun.Transpiler({ loader: 'ts' });
    const here = join(import.meta.dir, '..');
    for (const file of [
      'receipt-parse.service.ts',
      'receipt-parse.schema.ts',
      'receipt-line-wrap.ts',
    ]) {
      const code = transpiler
        .transformSync(readFileSync(join(here, file), 'utf8'))
        .toLowerCase();
      const named = STORE_NAMES.filter((store) =>
        code.includes(store.toLowerCase()),
      );
      expect({ file, named }).toEqual({ file, named: [] });
    }
  });
});

describe('buildParseMessages - a wrapped description is ONE item (E.3, R21)', () => {
  // A register's description column has a fixed width, and a description too
  // wide for it wraps onto the lines beneath. The committed auto-parts fixture
  // rings up one item and prints it over three lines. A parse that reads each
  // printed line as an item returns three, two priced at nothing, and keys the
  // real one on a truncated abbreviation.
  const VARIANTS: Array<[string, Parameters<typeof buildParseMessages>]> = [
    ['image', [false, { kind: 'image', imageBase64: 'IMG' }]],
    ['strict', [true, { kind: 'image', imageBase64: 'IMG' }]],
    ['pdf', [false, { kind: 'pdf', pdfBase64: 'PDF' }]],
    [
      'long receipt',
      [
        false,
        { kind: 'image', imageBase64: 'A', additionalImagesBase64: ['B'] },
      ],
    ],
  ];

  it('asks for one line item per wrap, read from all of its printed lines', () => {
    for (const [label, args] of VARIANTS) {
      const system = systemOf(buildParseMessages(...args));
      const missing = [
        // The shape: a wrap is one item, and the continuation carries no
        // number because the money was already printed above it.
        'WRAPS onto the lines beneath it, and the whole wrap is ONE item',
        'A continuation line states no number of its own',
        'put every printed line of it into rawText in printed order',
        // The identity half, which is why R21 is in this milestone at all: a
        // name read off the first line alone is a truncation.
        'read upc, name and brand from all of them TOGETHER',
        'a name taken from the first line alone is a truncation',
        // The two failure modes a rule like this produces if left unsaid.
        'Never emit a continuation as a line item of its own',
        'never give one a price of 0',
      ].filter((clause) => !system.includes(clause));
      expect({ label, missing }).toEqual({ label, missing: [] });
    }
  });

  it('keeps a line that states a number out of the wrap, and attaches it upwards', () => {
    // The counter-example the ground truth records: a quantity continuation
    // also prints below its item, and so does a savings or points line. They
    // state something the register worked out, so they are not description
    // tails - and neither is ever joined to the line BELOW it, which would
    // take one product's words onto the next.
    for (const [label, args] of VARIANTS) {
      const system = systemOf(buildParseMessages(...args));
      const missing = [
        'A line that DOES state a number is not a continuation',
        '"2 @ 3.97"',
        '"2.34 lb @ 0.58 /lb"',
        'a points or savings line',
        'they attach upwards and are never joined to the line below',
      ].filter((clause) => !system.includes(clause));
      expect({ label, missing }).toEqual({ label, missing: [] });
    }
  });

  it('states the wrap before every field it decides', () => {
    // Structure, not wording. The wrap decides which LINES exist, so it has to
    // arrive before the fields read off them: structured output is generated
    // in key order (upc, then name, then brand), and a rule reaching the model
    // after those were emitted cannot change what they were read from.
    const system = systemOf(
      buildParseMessages(false, { kind: 'image', imageBase64: 'IMG' }),
    );
    const at = (rule: string): number => {
      const index = system.indexOf(rule);
      expect(index).toBeGreaterThanOrEqual(0);
      return index;
    };
    expect(at('- rawText is the line EXACTLY as printed')).toBeLessThan(
      at('- A printed description too wide for the register'),
    );
    expect(
      at('- A printed description too wide for the register'),
    ).toBeLessThan(at('- upc is the product code printed on the line'));
    expect(at('- upc is the product code printed on the line')).toBeLessThan(
      at('- name is the human-readable product name'),
    );
  });
});

describe('buildParseMessages - images', () => {
  it('single image: one user image message', () => {
    const messages = buildParseMessages(false, {
      kind: 'image',
      imageBase64: 'IMG',
    });
    const users = usersOf(messages);
    expect(users).toHaveLength(1);
    expect(users[0].imageBase64).toBe('IMG');
    expect(users[0].fileBase64).toBeUndefined();
  });

  it('overlapping long receipt: overlap-merge instruction and Photo labels', () => {
    const messages = buildParseMessages(false, {
      kind: 'image',
      imageBase64: 'A',
      additionalImagesBase64: ['B'],
    });
    expect(systemOf(messages)).toContain('OVERLAPPING');
    expect(usersOf(messages)[1].content).toContain('Photo 2');
  });

  it('distinct pages (oversized-PDF fallback): concatenate instruction and Page labels', () => {
    const messages = buildParseMessages(false, {
      kind: 'image',
      imageBase64: 'A',
      additionalImagesBase64: ['B'],
      distinctPages: true,
    });
    const system = systemOf(messages);
    expect(system).toContain('NON-overlapping pages');
    expect(system).not.toContain('OVERLAPPING photos');
    expect(usersOf(messages)[1].content).toContain('Page 2');
  });
});

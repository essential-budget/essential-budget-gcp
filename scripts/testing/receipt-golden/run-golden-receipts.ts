#!/usr/bin/env bun
/**
 * Golden-receipt regression suite (receipt plan 1, section 8).
 *
 * Runs the REAL vision parse (Gemini 3.5 Flash, real tokens) against a
 * checked-in set of receipt images and diffs key fields against each
 * image's expected JSON. This is the parse-quality eval: run it on demand
 * or scheduled when the prompt, taxonomy, or model changes - NEVER
 * per-commit (it spends AI tokens; e2e and CI use the stubbed parse).
 *
 * Layout (this directory):
 *   golden/<name>.jpg            - a real receipt image
 *   golden/<name>.pdf            - a real electronic-receipt PDF (parsed as a
 *                                  document via the production PDF prompt)
 *   golden/<name>.expected.json  - the expected parse, shape below
 *
 * PDF fixtures must be REAL receipt PDFs (the suite calls real Gemini): at
 * minimum a native-text e-receipt and an online-order PDF whose expected JSON
 * has all store geography null (validates the null-geo prompt rule).
 *
 * Private receipts: drop your own real receipts in a gitignored `golden-local/`
 * (same `<name>.{jpg,pdf}` + `<name>.expected.json` format). The suite reads it
 * if present, so you get real-world coverage without committing receipt PII.
 *
 * Expected JSON: any subset of the parse result; only the fields present
 * are asserted. Line items are matched by lineNo and compared on the
 * fields provided. Numeric money fields allow EXACT match only (a wrong
 * digit is a regression, not noise); confidence asserts a minimum.
 *
 *   {
 *     "merchant": "Walmart",
 *     "receiptDate": "2026-06-08",
 *     "totalCents": 1493,
 *     "taxCents": 112,
 *     "minConfidence": 0.85,
 *     "lineItems": [
 *       { "lineNo": 1, "totalPriceCents": 348, "canonicalProduct": "milk" }
 *     ]
 *   }
 *
 * Usage:
 *   cd apps/backend && bun ../../scripts/testing/receipt-golden/run-golden-receipts.ts
 *   (requires GEMINI_API_KEY and the usual backend env)
 *
 * Seeding the set: add ~12 real receipts covering the hard cases - faded
 * thermal paper, crumples, restaurant tips, weighed produce, discounts,
 * tax-exempt lines, non-US formats. Correction telemetry
 * ([receipt.telemetry] correction_diff log lines) points at the receipts
 * users had to fix; add those here over time.
 */

import { readdir, readFile } from 'fs/promises';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const ROOT = dirname(fileURLToPath(import.meta.url));
// The committed MIT golden set, plus an OPTIONAL gitignored `golden-local/`
// for your own real receipts. Same fixture format; keeping it gitignored
// keeps receipt PII (emails, card digits, addresses) out of git while still
// giving the suite real-world coverage on your machine.
const GOLDEN_DIRS = [join(ROOT, 'golden'), join(ROOT, 'golden-local')];

interface ExpectedLine {
  lineNo: number;
  [key: string]: unknown;
}
interface Expected {
  minConfidence?: number;
  /** Exact merged line count - the long-receipt dedup assertion */
  lineItemCount?: number;
  lineItems?: ExpectedLine[];
  [key: string]: unknown;
}

async function main(): Promise<void> {
  if (process.env.E2E_STUB_PARSE === '1') {
    console.error('Refusing to run: E2E_STUB_PARSE=1 would test the stub.');
    process.exit(2);
  }

  // Import lazily so env validation happens after the stub check
  const { receiptParseResultSchema } = await import(
    '../../../apps/backend/src/services/receipt-parse.schema'
  );
  // A fixture is either a single image (<name>.jpg, optionally with
  // <name>.segN.jpg overlapping photos merged by ONE parse call like
  // production) or a PDF document (<name>.pdf). Segment files are not
  // fixtures of their own. Each fixture remembers the directory it came
  // from so its expected.json and segments resolve in the same place.
  const nameFilter = process.argv[2];
  type Fixture = {
    name: string;
    kind: 'image' | 'pdf';
    file: string;
    dir: string;
  };
  const fixtures: Fixture[] = [];
  const entriesByDir = new Map<string, string[]>();
  for (const dir of GOLDEN_DIRS) {
    let entries: string[];
    try {
      entries = await readdir(dir);
    } catch {
      continue; // golden-local/ is optional
    }
    entriesByDir.set(dir, entries);
    for (const f of entries) {
      const isFixture =
        (f.endsWith('.jpg') && !/\.seg\d+\.jpg$/.test(f)) || f.endsWith('.pdf');
      if (!isFixture || (nameFilter && !f.includes(nameFilter))) continue;
      fixtures.push({
        name: f.replace(/\.(jpg|pdf)$/, ''),
        kind: f.endsWith('.pdf') ? 'pdf' : 'image',
        file: f,
        dir,
      });
    }
  }
  if (fixtures.length === 0) {
    console.error(
      `No matching .jpg or .pdf fixtures in ${GOLDEN_DIRS.join(' or ')}.`,
    );
    process.exit(2);
  }

  // Use the model-call seam directly (no DB row needed for an eval)
  const { GeminiProvider } = await import(
    '../../../apps/backend/src/lib/ai-providers/gemini.provider'
  );
  const { receiptParseJsonSchema } = await import(
    '../../../apps/backend/src/services/receipt-parse.schema'
  );
  const {
    buildParseMessagesForEval,
    buildPdfParseMessagesForEval,
    RECEIPT_PARSE_THINKING_BUDGET,
  } = await import('../../../apps/backend/src/services/receipt-parse.service');

  const provider = new GeminiProvider();
  let failures = 0;

  for (const fixture of fixtures) {
    const { name, kind, file, dir } = fixture;
    const expectedPath = join(dir, `${name}.expected.json`);
    let expected: Expected;
    try {
      expected = JSON.parse(await readFile(expectedPath, 'utf8'));
    } catch {
      console.error(`✗ ${name}: missing or invalid ${name}.expected.json`);
      failures++;
      continue;
    }

    let messages;
    if (kind === 'pdf') {
      const pdfBase64 = (await readFile(join(dir, file))).toString('base64');
      console.log(`  (${name}: PDF document)`);
      messages = buildPdfParseMessagesForEval(pdfBase64);
    } else {
      const imageBase64 = (await readFile(join(dir, file))).toString('base64');
      const segmentFiles = (entriesByDir.get(dir) ?? [])
        .filter((f) => f.startsWith(`${name}.seg`) && f.endsWith('.jpg'))
        .sort();
      const additionalImagesBase64 = await Promise.all(
        segmentFiles.map(async (segment) =>
          (await readFile(join(dir, segment))).toString('base64'),
        ),
      );
      if (segmentFiles.length > 0) {
        console.log(
          `  (${name}: ${1 + segmentFiles.length}-photo long receipt)`,
        );
      }
      messages = buildParseMessagesForEval(imageBase64, additionalImagesBase64);
    }
    const response = await provider.getCompletion(messages, 'medium', {
      // Mirror the production parse config exactly, including the
      // thinking cap, so the eval measures what users get
      temperature: 0.2,
      responseSchema: receiptParseJsonSchema as Record<string, unknown>,
      thinkingBudget: RECEIPT_PARSE_THINKING_BUDGET,
    });
    const parsed = receiptParseResultSchema.safeParse(
      JSON.parse(response.content),
    );
    if (!parsed.success) {
      console.error(`✗ ${name}: output failed schema validation`);
      failures++;
      continue;
    }
    const result = parsed.data as Record<string, unknown>;

    const problems: string[] = [];
    for (const [key, value] of Object.entries(expected)) {
      if (
        key === 'lineItems' ||
        key === 'minConfidence' ||
        key === 'lineItemCount'
      )
        continue;
      // Merchant display casing is nondeterministic run to run
      // ("Landfall Restaurant" vs "LANDFALL RESTAURANT"); matching uses
      // the uppercased normalized form, so compare case-insensitively
      const isMatch =
        key === 'merchant' &&
        typeof value === 'string' &&
        typeof result[key] === 'string'
          ? (result[key] as string).toUpperCase() === value.toUpperCase()
          : JSON.stringify(result[key]) === JSON.stringify(value);
      if (!isMatch) {
        problems.push(
          `${key}: expected ${JSON.stringify(value)}, got ${JSON.stringify(result[key])}`,
        );
      }
    }
    if (
      expected.minConfidence !== undefined &&
      (result.confidence as number) < expected.minConfidence
    ) {
      problems.push(
        `confidence ${result.confidence} below floor ${expected.minConfidence}`,
      );
    }
    if (expected.lineItemCount !== undefined) {
      const actualCount = (result.lineItems as unknown[]).length;
      if (actualCount !== expected.lineItemCount) {
        problems.push(
          `lineItemCount: expected ${expected.lineItemCount}, got ${actualCount} (overlap dedup failure?)`,
        );
      }
    }
    for (const expectedLine of expected.lineItems ?? []) {
      const actualLine = (
        result.lineItems as Array<Record<string, unknown>>
      ).find((l) => l.lineNo === expectedLine.lineNo);
      if (!actualLine) {
        problems.push(`line ${expectedLine.lineNo}: missing`);
        continue;
      }
      for (const [key, value] of Object.entries(expectedLine)) {
        if (key === 'lineNo') continue;
        if (JSON.stringify(actualLine[key]) !== JSON.stringify(value)) {
          problems.push(
            `line ${expectedLine.lineNo} ${key}: expected ${JSON.stringify(value)}, got ${JSON.stringify(actualLine[key])}`,
          );
        }
      }
    }

    if (problems.length === 0) {
      console.log(`✓ ${name}`);
    } else {
      failures++;
      console.error(`✗ ${name}`);
      for (const problem of problems) console.error(`    ${problem}`);
    }
  }

  console.log(
    `\n${fixtures.length - failures}/${fixtures.length} golden receipts passed`,
  );
  process.exit(failures > 0 ? 1 : 0);
}

void main();

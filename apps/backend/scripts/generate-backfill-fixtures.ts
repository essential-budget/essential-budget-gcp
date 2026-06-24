/**
 * Generate the e2e fixtures the bulk-backfill spec needs (Plan 3 B-3).
 *
 * The B-2 spec is exact-sha (re-upload identical bytes); B-3 plants a true
 * NEAR-duplicate (different bytes, perceptually identical -> server holds it)
 * and a confident NO-MATCH receipt (parses but matches no event -> Saved).
 *
 * Derives both from the existing committed samples via sharp and verifies the
 * dHash distances against the real PHASH_DUPLICATE_DISTANCE so the outcomes
 * are deterministic:
 *   - receipt-near-dup.jpg : re-encode of receipt-sample.jpg -> distance <= 6
 *   - receipt-nomatch.jpg  : flipped receipt-sample-2.jpg -> distance > 6 from
 *                            both samples (never held)
 *
 * Run from apps/backend:  bun scripts/generate-backfill-fixtures.ts
 * Prints each file's raw sha256 (the key the parse stub uses) and the phash
 * distances. Commit the emitted jpgs; add receipt-nomatch.jpg's sha to
 * e2e/fixtures/receipt-parse-fixtures.json.
 */

import sharp from 'sharp';
import crypto from 'crypto';
import { readFileSync, writeFileSync } from 'fs';
import { resolve } from 'path';
import {
  computeImageDHash,
  processReceiptImage,
  dHashDistance,
  PHASH_DUPLICATE_DISTANCE,
} from '../src/services/receipt-image.service';

const FIX = resolve(import.meta.dir, '../../../e2e/fixtures');
const sha = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex');

async function main() {
  const sampleA = readFileSync(resolve(FIX, 'receipt-sample.jpg'));
  const sampleB = readFileSync(resolve(FIX, 'receipt-sample-2.jpg'));

  // Near-duplicate of A: same pixels, re-encoded at a different quality so the
  // bytes (and sha) differ while the normalized perceptual hash stays put.
  const nearDup = await sharp(sampleA).jpeg({ quality: 55 }).toBuffer();
  writeFileSync(resolve(FIX, 'receipt-near-dup.jpg'), nearDup);

  // No-match: a visibly distinct image (flip + brightness) so its phash is far
  // from both samples and the server never holds it.
  const noMatch = await sharp(sampleB)
    .flop()
    .modulate({ brightness: 1.08 })
    .jpeg({ quality: 82 })
    .toBuffer();
  writeFileSync(resolve(FIX, 'receipt-nomatch.jpg'), noMatch);

  // Verify against the SAME normalized phash the server computes on upload.
  const pA = (await processReceiptImage(sampleA)).phash;
  const pB = (await processReceiptImage(sampleB)).phash;
  const pNear = await computeImageDHash(
    (await processReceiptImage(nearDup)).imageBuffer,
  );
  const pNo = (await processReceiptImage(noMatch)).phash;

  const out = {
    'receipt-near-dup.jpg': {
      sha: sha(nearDup),
      distanceToSampleA: dHashDistance(pA, pNear),
      heldAgainstA: dHashDistance(pA, pNear) <= PHASH_DUPLICATE_DISTANCE,
    },
    'receipt-nomatch.jpg': {
      sha: sha(noMatch),
      distanceToSampleA: dHashDistance(pA, pNo),
      distanceToSampleB: dHashDistance(pB, pNo),
      heldAgainstAnySample:
        dHashDistance(pA, pNo) <= PHASH_DUPLICATE_DISTANCE ||
        dHashDistance(pB, pNo) <= PHASH_DUPLICATE_DISTANCE,
    },
    'receipt-sample.jpg': { sha: sha(sampleA) },
    'receipt-sample-2.jpg': {
      sha: sha(sampleB),
      distanceToSampleA: dHashDistance(pA, pB),
    },
    threshold: PHASH_DUPLICATE_DISTANCE,
  };
  console.log(JSON.stringify(out, null, 2));
}

void main();

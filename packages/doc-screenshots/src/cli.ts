// coverage-ignore-file: thin filesystem and process wrapper around tested pure modules.
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { resolve } from 'node:path';
import sharp from 'sharp';
import { assertNoEmDash } from './emdash';
import { applyMarketingCopy, buildMarketingApplyPlan } from './marketing';
import { docShots, marketingShots } from './manifest';
import {
  appliedImageMarkdown,
  expectedImageMarkdown,
  reconcileDocShots,
} from './reconcile';
import { replacePlaceholder } from './rewrite';

const repoRoot = resolve(import.meta.dirname, '../../..');
const docsRoot = resolve(repoRoot, 'docs/user-documentation');
const captureRoot = resolve(repoRoot, 'e2e/screenshots/docs');
const destinationRoot = resolve(docsRoot, 'screenshots');
const marketingAssetsRoot = resolve(repoRoot, '../eb-app/public/assets');
const command = process.argv[2];
const target = process.argv
  .find((arg) => arg.startsWith('--target='))
  ?.slice(9);

if (
  (command !== 'check' && command !== 'apply') ||
  (target && target !== 'marketing') ||
  (command === 'check' && target)
) {
  throw new Error('Usage: cli.ts <check|apply> [--target=marketing]');
}

const capturedIds = existsSync(captureRoot)
  ? readdirSync(captureRoot)
      .filter((name) => name.endsWith('.png'))
      .map((name) => name.slice(0, -4))
  : [];
const marketingIds = new Set(marketingShots.map((shot) => shot.id));
const helpCapturedIds = capturedIds.filter((id) => !marketingIds.has(id));
const docs = Object.fromEntries(
  [...new Set(docShots.map((shot) => shot.doc))].map((doc) => [
    doc,
    readFileSync(resolve(docsRoot, doc), 'utf8'),
  ]),
);

for (const shot of docShots)
  assertNoEmDash(shot.alt, `Alt text for ${shot.id}`);

if (command === 'check') {
  const report = reconcileDocShots({
    shots: docShots,
    capturedIds: helpCapturedIds,
    docs,
  });
  for (const entry of report) console.log(`${entry.status} ${entry.id}`);
  if (report.some((entry) => entry.status !== 'ok')) process.exitCode = 1;
} else if (target === 'marketing') {
  const plan = buildMarketingApplyPlan(
    marketingShots,
    new Set(capturedIds),
    captureRoot,
    marketingAssetsRoot,
  );
  for (const copy of plan) {
    await applyMarketingCopy(copy, async (source, destination) => {
      await sharp(source)
        .jpeg({ quality: 88, chromaSubsampling: '4:4:4' })
        .toFile(destination);
    });
  }
  console.log(`Applied ${plan.length} marketing screenshot captures.`);
} else {
  const captured = new Set(helpCapturedIds);
  const plannedDocs = new Map<string, string>();
  const plannedCopies: { source: string; destination: string }[] = [];

  for (const shot of docShots) {
    if (shot.status !== 'capturable' || !captured.has(shot.id)) continue;
    const variantIds = [`${shot.id}-dark`];
    if (!shot.phoneOnly) {
      variantIds.push(`${shot.id}-desktop`, `${shot.id}-desktop-dark`);
    }
    for (const variantId of variantIds) {
      if (!captured.has(variantId)) {
        throw new Error(`Missing screenshot capture ${variantId}`);
      }
    }
    const current = plannedDocs.get(shot.doc) ?? docs[shot.doc];
    const imageMarkdown = appliedImageMarkdown(shot);
    assertNoEmDash(imageMarkdown, `Image markdown for ${shot.id}`);
    // The plan is built across every shot before anything is written, so a
    // throw here aborts the whole run. Name the shot and the page it came
    // from, otherwise the failure reads as a generic pipeline error with no
    // indication of which of a hundred captures to look at (D-025).
    try {
      plannedDocs.set(
        shot.doc,
        replacePlaceholder(
          current,
          shot.match,
          imageMarkdown,
          // Docs applied before desktop capture existed carry the bare phone
          // image; upgrade it to the paired form in place.
          expectedImageMarkdown(shot),
        ),
      );
    } catch (error) {
      throw new Error(
        `Applying screenshot '${shot.id}' to ${shot.doc} failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
    for (const id of [shot.id, ...variantIds]) {
      plannedCopies.push({
        source: resolve(captureRoot, `${id}.png`),
        destination: resolve(destinationRoot, `${id}.png`),
      });
    }
  }

  mkdirSync(destinationRoot, { recursive: true });
  for (const copy of plannedCopies) copyFileSync(copy.source, copy.destination);
  for (const [doc, markdown] of plannedDocs) {
    writeFileSync(resolve(docsRoot, doc), markdown);
  }
  console.log(`Applied ${plannedCopies.length} screenshot captures.`);
}

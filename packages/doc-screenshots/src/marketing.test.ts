import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { DocShot } from './manifest';
import {
  applyMarketingCopy,
  buildMarketingApplyPlan,
  resolveMarketingAssetPath,
} from './marketing';

const marketingShot: DocShot = {
  id: 'marketing-planner-light-desktop',
  doc: '',
  match: '',
  alt: '',
  status: 'capturable',
  target: { kind: 'marketing', assetPath: 'LightMode/PlannerGrid.jpg' },
};

describe('resolveMarketingAssetPath', () => {
  it('allows JPG files below the assets root', () => {
    expect(
      resolveMarketingAssetPath('/site/public/assets', 'DarkMode/Grid.jpg'),
    ).toBe(resolve('/site/public/assets/DarkMode/Grid.jpg'));
  });

  it.each(['../outside.jpg', '/tmp/outside.jpg', 'DarkMode/Grid.png'])(
    'rejects an unsafe target: %s',
    (assetPath) => {
      expect(() =>
        resolveMarketingAssetPath('/site/public/assets', assetPath),
      ).toThrow();
    },
  );
});

describe('buildMarketingApplyPlan', () => {
  it('routes captured marketing PNGs to allowlisted JPG destinations', () => {
    const helpShot: DocShot = {
      ...marketingShot,
      id: 'help-shot',
      target: { kind: 'help' },
    };
    expect(
      buildMarketingApplyPlan(
        [marketingShot, helpShot],
        new Set([marketingShot.id, helpShot.id]),
        '/repo/e2e/screenshots/docs',
        '/site/public/assets',
      ),
    ).toEqual([
      {
        source: resolve(
          '/repo/e2e/screenshots/docs/marketing-planner-light-desktop.png',
        ),
        destination: resolve('/site/public/assets/LightMode/PlannerGrid.jpg'),
      },
    ]);
  });
});

describe('applyMarketingCopy', () => {
  it('creates the destination folder and invokes JPG conversion', async () => {
    const root = mkdtempSync(join(tmpdir(), 'doc-screenshot-marketing-'));
    const source = join(root, 'capture.png');
    const destination = join(root, 'assets/LightMode/PlannerGrid.jpg');
    writeFileSync(source, 'png bytes');
    const convert = vi.fn(async (input: string, output: string) => {
      expect(readFileSync(input, 'utf8')).toBe('png bytes');
      writeFileSync(output, 'jpg bytes');
    });

    await applyMarketingCopy({ source, destination }, convert);

    expect(convert).toHaveBeenCalledWith(source, destination);
    expect(readFileSync(destination, 'utf8')).toBe('jpg bytes');
  });
});

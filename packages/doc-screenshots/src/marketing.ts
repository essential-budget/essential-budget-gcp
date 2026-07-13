import { mkdirSync } from 'node:fs';
import {
  dirname,
  extname,
  isAbsolute,
  relative,
  resolve,
  sep,
} from 'node:path';
import type { DocShot } from './manifest';

export interface MarketingCopy {
  source: string;
  destination: string;
}

export type ImageConverter = (
  source: string,
  destination: string,
) => Promise<void>;

export function resolveMarketingAssetPath(
  assetsRoot: string,
  assetPath: string,
): string {
  if (extname(assetPath).toLowerCase() !== '.jpg') {
    throw new Error(`Marketing target must be a JPG: ${assetPath}`);
  }
  const root = resolve(assetsRoot);
  const destination = resolve(root, assetPath);
  const fromRoot = relative(root, destination);
  if (!fromRoot || isAbsolute(fromRoot) || fromRoot.startsWith(`..${sep}`)) {
    throw new Error(
      `Marketing target escapes the assets allowlist: ${assetPath}`,
    );
  }
  return destination;
}

export function buildMarketingApplyPlan(
  shots: readonly DocShot[],
  capturedIds: ReadonlySet<string>,
  captureRoot: string,
  assetsRoot: string,
): MarketingCopy[] {
  return shots.flatMap((shot) => {
    if (
      shot.status !== 'capturable' ||
      shot.target?.kind !== 'marketing' ||
      !capturedIds.has(shot.id)
    ) {
      return [];
    }
    return [
      {
        source: resolve(captureRoot, `${shot.id}.png`),
        destination: resolveMarketingAssetPath(
          assetsRoot,
          shot.target.assetPath,
        ),
      },
    ];
  });
}

export async function applyMarketingCopy(
  copy: MarketingCopy,
  convert: ImageConverter,
): Promise<void> {
  mkdirSync(dirname(copy.destination), { recursive: true });
  await convert(copy.source, copy.destination);
}

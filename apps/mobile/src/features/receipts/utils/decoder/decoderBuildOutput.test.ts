/**
 * R8, asserted against actual build output.
 *
 * WHY A BUILD AND NOT A SPY. The regression that matters here is the decoder
 * fetching its 1 MB binary from `fastly.jsdelivr.net`, which the production
 * CSP blocks. A unit-test network spy cannot see it: jsdom never instantiates
 * the WebAssembly module, so zxing's default `locateFile` never runs, and a
 * build that dropped the override entirely would pass. Only the emitted
 * bundle says where the binary is fetched from, so this test builds and reads
 * it.
 *
 * It is a SCOPED build (one entry that reaches the decoder), not the whole
 * app, so it runs in seconds. What a scoped build cannot see is whether the
 * decoder was swept into the `vendor` chunk that the app's boot path imports
 * statically, because this entry has no boot path. That half is asserted
 * directly against the real `vite.config.ts` chunking function instead.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { Buffer } from 'node:buffer';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Rollup } from 'vite';

import { WASM_DECODER_CHUNK_NAME } from './loadWasmBarcodeDecoder';

// jsdom installs its own `Uint8Array`, and esbuild (which Vite uses to load a
// TypeScript config and to transform) refuses to start unless
// `new TextEncoder().encode('') instanceof Uint8Array` holds. Node's typed
// array is reachable as `Buffer`'s superclass. The environment cannot be
// switched to `node` for this one file instead: the suite's shared
// `setupTests.ts` patches jsdom gaps and needs a `window`.
Object.defineProperty(globalThis, 'Uint8Array', {
  value: Object.getPrototypeOf(Buffer) as Uint8ArrayConstructor,
  configurable: true,
  writable: true,
});

// Imported after that repair, because loading Vite loads esbuild.
const { build, loadConfigFromFile } = await import('vite');

const HERE = dirname(fileURLToPath(import.meta.url));
const MOBILE_ROOT = resolve(HERE, '../../../../..');

/** The binary `barcode-detector` 3.2.1 is built against, byte for byte. */
const ZXING_READER_WASM_BYTES = 1_065_634;

type ManualChunks = (id: string) => string | undefined;

let output: Array<Rollup.OutputChunk | Rollup.OutputAsset> = [];
let manualChunks: ManualChunks;
let chunkFileNames: unknown;
let workDir = '';

async function realOutputOptions(): Promise<Rollup.OutputOptions> {
  const loaded = await loadConfigFromFile(
    { command: 'build', mode: 'production' },
    join(MOBILE_ROOT, 'vite.config.ts'),
  );
  const chunker = loaded?.config.build?.rollupOptions?.output;
  const options = chunker && !Array.isArray(chunker) ? chunker : undefined;
  if (typeof options?.manualChunks !== 'function') {
    throw new Error('vite.config.ts no longer defines a manualChunks function');
  }
  return options;
}

beforeAll(async () => {
  const options = await realOutputOptions();
  manualChunks = options.manualChunks as ManualChunks;
  chunkFileNames = options.chunkFileNames;

  workDir = mkdtempSync(join(tmpdir(), 'decoder-build-'));
  const entry = join(workDir, 'entry.js');
  writeFileSync(
    entry,
    `export { loadWasmBarcodeDecoder } from ${JSON.stringify(
      join(HERE, 'loadWasmBarcodeDecoder.ts'),
    )};\n`,
  );

  const result = await build({
    configFile: false,
    root: MOBILE_ROOT,
    logLevel: 'error',
    resolve: {
      alias: {
        '@': join(MOBILE_ROOT, 'src'),
        '@my-eb-app/shared': resolve(MOBILE_ROOT, '../../packages/shared/dist'),
      },
    },
    build: {
      outDir: join(workDir, 'dist'),
      emptyOutDir: true,
      minify: false,
      rollupOptions: {
        input: entry,
        preserveEntrySignatures: 'exports-only',
        output: {
          entryFileNames: 'assets/[name].[hash].js',
          chunkFileNames: 'assets/[name].[hash].js',
          assetFileNames: 'assets/[name].[hash].[ext]',
          manualChunks,
        },
      },
    },
  });

  const builds = Array.isArray(result) ? result : [result];
  output = [...(builds[0] as Rollup.RollupOutput).output];
}, 180_000);

afterAll(() => {
  if (workDir) rmSync(workDir, { recursive: true, force: true });
});

const chunks = () =>
  output.filter((part): part is Rollup.OutputChunk => part.type === 'chunk');

/** The emitted chunk that carries the decoder, whatever it ended up named. */
const decoderChunk = () =>
  chunks().find(
    (chunk) =>
      !chunk.isEntry &&
      Object.keys(chunk.modules).some((id) => id.includes('barcode-detector')),
  );

describe('decoder build output', () => {
  it('emits the .wasm and references it by a same-origin URL', () => {
    const wasm = output.filter(
      (part): part is Rollup.OutputAsset =>
        part.type === 'asset' && part.fileName.endsWith('.wasm'),
    );
    expect(wasm).toHaveLength(1);
    expect(wasm[0]!.source).toHaveLength(ZXING_READER_WASM_BYTES);

    // Vite rewrites the `?url` import to the emitted asset's path. Root
    // relative means same origin: no scheme, no host, nothing for the CSP's
    // connect-src to refuse.
    const emittedUrl = `/${wasm[0]!.fileName}`;
    expect(emittedUrl).toMatch(/^\/assets\/[^/]+\.wasm$/);
    expect(
      chunks().filter((chunk) => chunk.code.includes(emittedUrl)),
    ).toHaveLength(1);
  });

  it('puts the decoder in its own chunk, reached only by dynamic import', () => {
    const entry = chunks().find((chunk) => chunk.isEntry);
    expect(entry).toBeDefined();

    const decoder = decoderChunk();
    expect(decoder).toBeDefined();

    // Statically reachable from the entry would defeat the whole point.
    expect(entry!.code).not.toContain('barcode-detector');
    expect(entry!.imports).not.toContain(decoder!.fileName);
    expect(entry!.dynamicImports).toContain(decoder!.fileName);
  });

  it('names the chunk what the recovery claim claims (D-083)', () => {
    // The claim that keeps a failed decoder fetch from reloading the whole app
    // is matched against the failed request's URL, so it can only work if the
    // emitted file name carries the chunk NAME. Neither half is assumed here:
    // the name comes off real build output, and the pattern that keeps it in
    // the file name comes off the real config.
    expect(decoderChunk()!.fileName).toContain(WASM_DECODER_CHUNK_NAME);
    expect(String(chunkFileNames)).toContain('[name]');
  });

  it('exempts the decoder from the vendor catch-all in vite.config.ts', () => {
    // The scoped build above has no boot path, so only the real chunking
    // function can say this: named into `vendor`, which the app imports
    // statically, the decoder would ship to every user on every load.
    expect(
      manualChunks('/repo/node_modules/barcode-detector/dist/es/ponyfill.js'),
    ).toBeUndefined();
    expect(
      manualChunks('/repo/node_modules/zxing-wasm/dist/es/reader/index.js'),
    ).toBeUndefined();

    // And the catch-all it is exempt FROM is still there, so this stays a
    // real exemption rather than a rule that stopped applying to anything.
    expect(manualChunks('/repo/node_modules/react-is/index.js')).toBe('vendor');
  });
});

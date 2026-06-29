/**
 * secret-scan.test.ts - proves the secret scanner still catches what it claims
 * to catch. secret-scan.sh runs this before trusting a clean result, so a
 * detector that quietly stops matching (a "rotted gate") fails the leg loudly
 * instead of reading as green.
 *
 * Secrets here are assembled by concatenation on purpose: the test source must
 * never contain a contiguous credential, or the gate's own secret scan would
 * flag this very file when it changes.
 *
 * Runner: bun test (see scripts/dev/secret-scan.sh self-test + the gate's G7).
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SCANNER = join(import.meta.dir, 'secret-scan.sh');
let dir: string;
let seq = 0;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'secret-scan-'));
});
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** Write `content` to a temp file and scan it via the git-independent --paths mode. */
function scan(content: string): { code: number; out: string } {
  const file = join(dir, `case-${seq++}.txt`);
  writeFileSync(file, content);
  const r = Bun.spawnSync(['bash', SCANNER, '--paths', file]);
  return {
    code: r.exitCode ?? -1,
    out: r.stdout.toString() + r.stderr.toString(),
  };
}

// Credential literals, assembled so no full secret appears in this source.
const AKIA = 'AKIA' + 'ABCDEFGHIJKLMNOP'; // AWS access key id (AKIA + 16)
const PEM = '-----BEGIN ' + 'RSA PRIVATE KEY-----';
const GHP = 'ghp' + '_' + 'a'.repeat(36); // GitHub token
const SK_LIVE = 'sk' + '_live_' + '0123456789abcdefABCD'; // Stripe live secret
const GOOGLE = 'AIza' + '0123456789abcdefghij0123456789ABCDE'; // Google API key (AIza + 35)
const SLACK = 'xoxb' + '-' + '1234567890-abcdefGHIJ'; // Slack bot token

describe('HARD tier: unmistakable credentials fail the gate', () => {
  for (const [name, secret] of [
    ['AWS access key', AKIA],
    ['PEM private key', PEM],
    ['GitHub token', GHP],
    ['Stripe live key', SK_LIVE],
    ['Google API key', GOOGLE],
    ['Slack token', SLACK],
  ] as const) {
    test(`${name} -> exit 1`, () => {
      const { code, out } = scan(`const key = "${secret}"\n`);
      expect(code).toBe(1);
      expect(out).toContain('HARD');
    });
  }

  test('matched secret is REDACTED in output (never echoed in full)', () => {
    const { out } = scan(`const key = "${AKIA}"\n`);
    expect(out).not.toContain(AKIA); // the full token must not leak into logs
    expect(out).toContain('AKIA***'); // prefix-only redaction is shown
  });
});

describe('clean / safe content does not fail the gate', () => {
  test('ordinary code -> exit 0', () => {
    const { code } = scan(
      'export function add(a: number, b: number) {\n  return a + b\n}\n',
    );
    expect(code).toBe(0);
  });

  test('placeholder value -> exit 0, no warning', () => {
    const { code, out } = scan('const API_KEY = "your-key-here-please"\n');
    expect(code).toBe(0);
    expect(out).not.toContain('WARN');
  });

  test('env-var reference (unquoted) -> exit 0', () => {
    const { code } = scan('const apiKey = process.env.SECRET_KEY\n');
    expect(code).toBe(0);
  });

  test('allowlist pragma suppresses a real-format hit -> exit 0', () => {
    const { code } = scan(`const k = "${GHP}" // pragma: allowlist secret\n`);
    expect(code).toBe(0);
  });
});

describe('WARN tier: fuzzy secret is flagged but does not fail', () => {
  test('keyword = high-entropy literal -> exit 0 with WARN', () => {
    const { code, out } = scan(
      'const dbPassword = "s3cr3tP@ssw0rdLongEnough"\n',
    );
    expect(code).toBe(0);
    expect(out).toContain('WARN');
  });
});

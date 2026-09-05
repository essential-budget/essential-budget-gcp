import { z } from 'zod';

// The server-side environment contract (milestone S6). Read and validated
// ONCE, at first use, never at module load: `next build` in CI runs with no
// admin environment at all and must not touch this (R1).
//
// Emulator mode (slice plan, representation decision 2) needs BOTH the public
// flag and a local backend. Unsigned emulator tokens against a remote backend
// would be an identity bypass, so that combination is a startup error (S9,
// fail closed).

const ServerEnvSchema = z.object({
  FIREBASE_PROJECT_ID: z.string().trim().min(1),
  // Empty allows nobody (R6); the allowlist module does the parsing.
  ADMIN_ALLOWED_EMAILS: z.string().default(''),
  ADMIN_API_BASE_URL: z.url(),
  ADMIN_API_KEY_SECRET: z.string().trim().min(1),
  NEXT_PUBLIC_FIREBASE_API_KEY: z.string().trim().min(1),
  NEXT_PUBLIC_USE_FIREBASE_EMULATOR: z.enum(['true', 'false']).default('false'),
});

export type ServerEnv = z.infer<typeof ServerEnvSchema>;

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1']);

let cached: ServerEnv | null = null;

function isLocalUrl(url: string): boolean {
  return LOCAL_HOSTS.has(new URL(url).hostname);
}

function readRaw(): Record<keyof ServerEnv, string | undefined> {
  return {
    FIREBASE_PROJECT_ID: process.env.FIREBASE_PROJECT_ID,
    ADMIN_ALLOWED_EMAILS: process.env.ADMIN_ALLOWED_EMAILS,
    ADMIN_API_BASE_URL: process.env.ADMIN_API_BASE_URL,
    ADMIN_API_KEY_SECRET: process.env.ADMIN_API_KEY_SECRET,
    NEXT_PUBLIC_FIREBASE_API_KEY: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
    NEXT_PUBLIC_USE_FIREBASE_EMULATOR:
      process.env.NEXT_PUBLIC_USE_FIREBASE_EMULATOR,
  };
}

/**
 * The validated server environment. Throws one descriptive error naming every
 * missing or malformed key. Decides the identity mode once and logs it as a
 * single line.
 */
export function getServerEnv(): ServerEnv {
  if (cached) return cached;

  const parsed = ServerEnvSchema.safeParse(readRaw());
  if (!parsed.success) {
    const problems = parsed.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ');
    throw new Error(
      `admin env: invalid or missing configuration (${problems}). ` +
        'Copy apps/admin/.env.example to apps/admin/.env.local and fill it in.',
    );
  }

  const env = parsed.data;
  const emulator = env.NEXT_PUBLIC_USE_FIREBASE_EMULATOR === 'true';
  if (emulator && !isLocalUrl(env.ADMIN_API_BASE_URL)) {
    throw new Error(
      'admin env: NEXT_PUBLIC_USE_FIREBASE_EMULATOR=true requires ' +
        'ADMIN_API_BASE_URL on localhost or 127.0.0.1. Unsigned emulator ' +
        'tokens are never accepted for a remote backend.',
    );
  }

  console.info(
    `admin: identity mode is ${
      emulator
        ? 'emulator (unsigned tokens, Auth emulator on 127.0.0.1:9099)'
        : "production (RS256 against Google's x509 keys)"
    }`,
  );
  cached = env;
  return env;
}

/** True only when the emulator flag is on AND the backend is local. */
export function isEmulatorMode(): boolean {
  return getServerEnv().NEXT_PUBLIC_USE_FIREBASE_EMULATOR === 'true';
}

export function _resetForTesting(): void {
  cached = null;
}

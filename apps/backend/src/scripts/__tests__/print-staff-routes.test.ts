/**
 * `print-staff-routes.ts` is the seam between the staff router and the R16
 * security e2e: the e2e runs it as a child process and trusts its marked
 * stdout line as the live route list. This test runs it the same way (a real
 * `bun` child, no mocking) and holds the output to the fourteen concrete routes
 * the router carries (the seven of spec §7, support desk C's four macro
 * routes, and the three consultant routes), so a script that stopped printing, printed something else, or
 * left the process hanging on the pool fails here, before the e2e finds out.
 *
 * It deliberately does NOT import the router module, statically or
 * dynamically. `routes/__tests__/admin-support.routes.test.ts` asserts the
 * chain by middleware identity, and any reference to the router's path from
 * this file changed the module evaluation order enough for that assertion to
 * see two different `requireAuth` bindings once a later routes-phase file
 * `mock.module`s `middleware/auth` process-wide (the D-034/D-035 class; the
 * failure reproduced with a static import and with a literal `import()`, and
 * vanished with neither). The link is closed transitively instead: that file
 * pins `staffRouteList()` to the same fourteen routes, and this one pins the
 * script's output to them. The marker literal is `STAFF_ROUTES_MARKER` from
 * `routes/admin-support.routes.ts`, repeated here for the same reason.
 */

import { describe, expect, it } from 'bun:test';
import { resolve } from 'path';

const BACKEND_DIR = resolve(import.meta.dir, '..', '..', '..');
const SCRIPT = 'src/scripts/print-staff-routes.ts';

/** `STAFF_ROUTES_MARKER` in `routes/admin-support.routes.ts`, verbatim. */
const STAFF_ROUTES_MARKER = 'staff-routes: ';

/**
 * Every route the staff router carries, the set `admin-support.routes.test.ts`
 * pins: the seven of spec §7 plus support desk C's four macro routes and
 * the three consultant routes, which are registered on that same router so
 * they inherit its chain.
 */
const ALL_ROUTES = [
  'GET /tickets',
  'GET /tickets/:id',
  'POST /tickets/:id/messages',
  'PATCH /tickets/:id',
  'GET /users/:userId/tickets',
  'GET /stats',
  'GET /tickets/:id/attachments/:aid',
  'GET /macros',
  'POST /macros',
  'PATCH /macros/:id',
  'DELETE /macros/:id',
  'GET /consultants',
  'POST /consultants',
  'GET /consultants/:id/equity',
];

async function runScript(): Promise<{
  exitCode: number;
  stdout: string;
  stderr: string;
}> {
  // An explicit environment, the e2e util's rule (`e2e/utils/backend-script.ts`):
  // the preload's `process.env` writes do not reach a child's default
  // environment (bun hands it the original block, `NODE_ENV=test` included,
  // under which `.env.local` is not loaded), so the child needs the same
  // module-load placeholders the preload gives this process. The script opens
  // no connection; `DATABASE_URL` only has to exist.
  const proc = Bun.spawn(['bun', 'run', SCRIPT], {
    cwd: BACKEND_DIR,
    stdout: 'pipe',
    stderr: 'pipe',
    env: {
      PATH: process.env.PATH ?? '',
      HOME: process.env.HOME ?? '',
      NODE_ENV: 'development',
      DATABASE_URL:
        process.env.DATABASE_URL ?? 'postgresql://localhost:5432/test',
      FIREBASE_PROJECT_ID: process.env.FIREBASE_PROJECT_ID ?? 'test-project',
      FRONTEND_URL: process.env.FRONTEND_URL ?? 'http://localhost:4000',
    },
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { exitCode, stdout, stderr };
}

/** The e2e's parse rule, verbatim: the one line that starts with the marker. */
function markedLine(stdout: string): string | undefined {
  return stdout
    .split('\n')
    .find((line) => line.startsWith(STAFF_ROUTES_MARKER))
    ?.slice(STAFF_ROUTES_MARKER.length);
}

describe('print-staff-routes.ts', () => {
  it('exits 0 and prints the fourteen staff routes on the marked stdout line', async () => {
    const { exitCode, stdout, stderr } = await runScript();

    expect(exitCode, stderr).toBe(0);

    const marked = markedLine(stdout);
    expect(
      marked,
      `no "${STAFF_ROUTES_MARKER}" line. stdout:\n${stdout}`,
    ).toBeDefined();
    const printed = JSON.parse(marked!) as Array<{
      method: string;
      path: string;
    }>;

    // Exactly the fourteen, each once, in the shape the e2e substitutes params
    // into; never one of the `ALL /*` middleware entries.
    const keys = printed.map((r) => `${r.method} ${r.path}`);
    expect([...keys].sort()).toEqual([...ALL_ROUTES].sort());
    expect(new Set(keys).size).toBe(keys.length);
    for (const route of printed) {
      expect(Object.keys(route).sort()).toEqual(['method', 'path']);
    }

    // Exactly one marked line: a second list would be ambiguous to a consumer.
    expect(
      stdout.split('\n').filter((l) => l.startsWith(STAFF_ROUTES_MARKER)),
    ).toHaveLength(1);
  }, 30_000);
});

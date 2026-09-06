// coverage-ignore-file: process shim. `src/scripts/__tests__/print-staff-routes.test.ts`
// runs it as a child process and checks its output; the in-process coverage
// tool cannot attribute a child process's lines.
/**
 * Prints the staff router's concrete routes as one JSON line (support tickets
 * A1, milestone R16).
 *
 *   bun run src/scripts/print-staff-routes.ts
 *   -> staff-routes: [{"method":"GET","path":"/tickets"}, ...]
 *
 * The R16 security e2e (`e2e/tests/security/staff-routes.spec.ts`) cannot
 * import a backend runtime module (`middleware/auth` initialises firebase-admin
 * and `db/config` the postgres client at import), so it runs this script with
 * `execFile('bun', ...)` and reads the list the router itself reports
 * (`staffRouteList()`, built from the Hono registry). A route registered on
 * `/api/admin/support` is therefore in the e2e's list the moment it exists;
 * there is no hand-maintained copy to forget.
 *
 * Those imports log to stdout on their way in ("Firebase Admin: Initialized
 * ...", "[Database] Connecting ...") and the pool logs again as it closes, so
 * the contract is ONE MARKED LINE, `STAFF_ROUTES_MARKER` followed by the JSON,
 * wherever it sits in the stream; a consumer never parses "the last line".
 * Nothing here opens a connection: the pool is created lazily and released
 * explicitly so the process exits instead of waiting on an idle handle.
 */

import {
  STAFF_ROUTES_MARKER,
  staffRouteList,
} from '../routes/admin-support.routes';

console.log(`${STAFF_ROUTES_MARKER}${JSON.stringify(staffRouteList())}`);

const { closeConnection } = await import('../db/config');
await closeConnection().catch((error) => {
  console.error('Failed to close the database pool:', error);
});

process.exit(0);

/**
 * Staff routes security (support tickets A1, milestone R16; support desk plan
 * D76 #3).
 *
 * Every `/api/admin/support` route sits behind the same three-link chain, in
 * this order: `requireAdminKey` (the `X-Admin-Key` second factor), then
 * `requireAuth` (a Firebase token), then `requireStaff` (`users.is_staff`,
 * read per request). This spec proves the chain on EVERY route of the running
 * backend, not on a list someone typed: the route list comes from the staff
 * router's own Hono registry, printed by `print-staff-routes.ts` in a `bun`
 * child process, so a route registered on the router is covered the moment
 * it exists. A route registered elsewhere is not on this router and cannot be
 * reached through this mount.
 *
 * Support desk C's slice A.2 added the four macro routes to the same router
 * (`GET/POST /macros`, `PATCH/DELETE /macros/:id`), so the loops below cover
 * them without a change. Consultants added three routes the same way, so
 * the bound is now `>= 14` with each consultant route asserted by name.
 *
 * Personas: `TEST_USER` is an ordinary signed-in user (never flagged);
 * `STAFF_USER` is seeded and flagged through `fn_set_staff` by the seed
 * script's owner connection (S12). The e2e admin key comes from
 * `fixtures/test-env.ts`, the same module the playwright config gives the
 * backend.
 *
 * Runs in the pre-push critical suite (`bun run test:e2e:critical`, this
 * directory). API-only: no browser page.
 */

import { test, expect, request as playwrightRequest } from '@playwright/test';
import type { APIRequestContext, APIResponse } from '@playwright/test';
import { E2E_ADMIN_API_KEY, E2E_BACKEND_URL } from '../../fixtures/test-env';
import { STAFF_USER, TEST_USER } from '../../fixtures/test-users';
import { createApiClient } from '../../utils/api-factory';
import { runBackendScript } from '../../utils/backend-script';

const MOUNT = '/api/admin/support';
const ADMIN_KEY_HEADER = 'X-Admin-Key';
/** Well-formed (RFC 4122 v4 nibbles) so a parameter never fails for its shape. */
const SOME_UUID = '00000000-0000-4000-8000-0000000000ff';

interface StaffRoute {
  method: string;
  path: string;
}

/**
 * The prefix of the one stdout line the script prints the list on. The
 * backend exports it as `STAFF_ROUTES_MARKER` beside `staffRouteList()`
 * (`routes/admin-support.routes.ts`); this tree cannot import that module, so
 * the literal is repeated here and the script's unit test pins the other side.
 */
const STAFF_ROUTES_MARKER = 'staff-routes: ';

/**
 * The live route list: `staffRouteList()` from the router module, printed by
 * the script on the marked line (its imports and the pool log around it).
 */
async function loadStaffRouteList(): Promise<StaffRoute[]> {
  const stdout = await runBackendScript(
    'src/scripts/print-staff-routes.ts',
    [],
    'print-staff-routes.ts',
  );
  const marked = stdout
    .split('\n')
    .find((line) => line.startsWith(STAFF_ROUTES_MARKER));
  if (!marked) {
    throw new Error(
      `print-staff-routes.ts printed no "${STAFF_ROUTES_MARKER}" line:\n${stdout}`,
    );
  }
  const parsed = JSON.parse(
    marked.slice(STAFF_ROUTES_MARKER.length),
  ) as unknown;
  if (!Array.isArray(parsed)) {
    throw new Error(`print-staff-routes.ts did not print a list: ${marked}`);
  }
  return parsed as StaffRoute[];
}

/** `/tickets/:id/attachments/:aid` -> `/api/admin/support/tickets/<uuid>/attachments/<uuid>` */
function urlFor(route: StaffRoute): string {
  return `${MOUNT}${route.path.replace(/:[A-Za-z]+/g, SOME_UUID)}`;
}

/** One request through the chain; a JSON body for the two write methods. */
function call(
  api: APIRequestContext,
  route: StaffRoute,
  headers: Record<string, string>,
): Promise<APIResponse> {
  const writes = route.method === 'POST' || route.method === 'PATCH';
  return api.fetch(urlFor(route), {
    method: route.method,
    headers: { 'Content-Type': 'application/json', ...headers },
    ...(writes ? { data: {} } : {}),
  });
}

async function expectRefusal(
  res: APIResponse,
  route: StaffRoute,
  status: number,
  code: string,
): Promise<void> {
  const label = `${route.method} ${urlFor(route)}`;
  const text = await res.text();
  expect(res.status(), `${label}: ${text}`).toBe(status);
  const body = JSON.parse(text) as { code?: string };
  expect(body.code, `${label}: ${text}`).toBe(code);
}

test.describe('Staff routes security (R16)', () => {
  let routes: StaffRoute[];
  let userToken: string;
  let staffToken: string;
  let api: APIRequestContext;

  test.beforeAll(async () => {
    const [list, user, staff] = await Promise.all([
      loadStaffRouteList(),
      createApiClient(TEST_USER.EMAIL, TEST_USER.PASSWORD),
      createApiClient(STAFF_USER.EMAIL, STAFF_USER.PASSWORD),
    ]);
    routes = list;
    userToken = user.idToken;
    staffToken = staff.idToken;
    await Promise.all([user.dispose(), staff.dispose()]);
    // A bare context: every test says exactly which headers it sends.
    api = await playwrightRequest.newContext({ baseURL: E2E_BACKEND_URL });
  });

  test.afterAll(async () => {
    await api?.dispose();
  });

  test('the live route list is the staff router registry, not a typed copy', async () => {
    // Not vacuous: an empty list would pass every "on every route" loop, and
    // a bound that never moves would pass with a whole feature's routes
    // missing. A1 registered seven; support desk C's slice A.2 registered the
    // four macro routes ON THIS SAME ROUTER, which is the only way they
    // inherit the three-link chain - so the bound moves to fourteen and the
    // list must contain `GET /consultants` by name. Mounted anywhere else, the
    // consultant routes would still answer, this list would not carry them, and
    // every loop below would pass while nothing had proved their chain.
    expect(routes.length).toBeGreaterThanOrEqual(14);
    const listed = routes.map((r) => `${r.method} ${r.path}`);
    expect(listed).toContain('GET /tickets');
    expect(listed).toContain('GET /macros');
    expect(listed).toContain('POST /macros');
    expect(listed).toContain('PATCH /macros/:id');
    expect(listed).toContain('DELETE /macros/:id');
    expect(listed).toContain('GET /consultants');
    expect(listed).toContain('POST /consultants');
    expect(listed).toContain('GET /consultants/:id/equity');
    for (const route of routes) {
      expect(route.method, JSON.stringify(route)).not.toBe('ALL');
      expect(route.path, JSON.stringify(route)).toMatch(/^\//);
    }
  });

  test('an ordinary user with the key is 403 NOT_STAFF on every route', async () => {
    for (const route of routes) {
      const res = await call(api, route, {
        Authorization: `Bearer ${userToken}`,
        [ADMIN_KEY_HEADER]: E2E_ADMIN_API_KEY,
      });
      await expectRefusal(res, route, 403, 'NOT_STAFF');
    }
  });

  test('a token without the key is 401 ADMIN_KEY_REQUIRED on every route, staff token included', async () => {
    for (const route of routes) {
      for (const token of [userToken, staffToken]) {
        const res = await call(api, route, {
          Authorization: `Bearer ${token}`,
        });
        await expectRefusal(res, route, 401, 'ADMIN_KEY_REQUIRED');
      }
    }
  });

  test('neither token nor key is 401 ADMIN_KEY_REQUIRED on every route (the mount order)', async () => {
    // Mounted after the wildcard-auth sub-apps, a stranger's `requireAuth`
    // would answer AUTH_REQUIRED first; the key check must be the first link.
    for (const route of routes) {
      const res = await call(api, route, {});
      await expectRefusal(res, route, 401, 'ADMIN_KEY_REQUIRED');
    }
  });

  test('the key without a token reaches requireAuth: 401 AUTH_REQUIRED on every route', async () => {
    for (const route of routes) {
      const res = await call(api, route, {
        [ADMIN_KEY_HEADER]: E2E_ADMIN_API_KEY,
      });
      await expectRefusal(res, route, 401, 'AUTH_REQUIRED');
    }
  });

  test('a wrong key is 401 ADMIN_KEY_REQUIRED even with the staff token', async () => {
    const queue = routes.find(
      (r) => r.method === 'GET' && r.path === '/tickets',
    )!;
    const res = await call(api, queue, {
      Authorization: `Bearer ${staffToken}`,
      [ADMIN_KEY_HEADER]: `${E2E_ADMIN_API_KEY}-wrong`,
    });
    await expectRefusal(res, queue, 401, 'ADMIN_KEY_REQUIRED');
  });

  test('the seeded staff persona with the key reads the queue', async () => {
    const res = await api.get(`${MOUNT}/tickets`, {
      headers: {
        Authorization: `Bearer ${staffToken}`,
        [ADMIN_KEY_HEADER]: E2E_ADMIN_API_KEY,
      },
    });
    const text = await res.text();
    expect(res.status(), text).toBe(200);
    const body = JSON.parse(text) as {
      rows?: unknown;
      nextCursor?: unknown;
    };
    expect(Array.isArray(body.rows), text).toBe(true);
    expect(
      body.nextCursor === null || typeof body.nextCursor === 'string',
      text,
    ).toBe(true);
  });
});

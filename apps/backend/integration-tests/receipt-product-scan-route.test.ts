/**
 * The route half of R5, end to end against the real API: real Firebase
 * emulator auth, the REAL `requireBudgetAccess` middleware, a real budget
 * shared with a real read-only member (barcode identity milestone, slice A.5).
 *
 * R5 asks for two pieces of evidence and they are not the same claim. The
 * repository half - a foreign `pgUserId` affects 0 rows - is proven DB-direct
 * in `receipt-product-scan.test.ts`, and it is the layer that holds when
 * something reaches the repository without passing a route. This file proves
 * the other layer: a `view` member of a shared budget is refused the WRITE with
 * 403 before the handler runs at all.
 *
 * Both are needed, and neither substitutes for the other. A route test alone
 * would pass against a repository with no checks in it; a repository test alone
 * would pass against a route that let a viewer through to a write that then
 * silently did nothing, which reports success to the user.
 *
 * The gate ORDER is asserted too: access is decided before the payload is
 * validated, so a stale client is never told its body was wrong when the real
 * answer is that it may not write here.
 *
 * C.5 adds the front-of-package ask to the same list. That route makes the
 * EXISTENCE of a private photograph reachable, so a stranger and a read-only
 * member are both refused it, with an editor's answer as the positive control
 * that makes those refusals about permission rather than about the route.
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import {
  createTestUser,
  cleanupTestUsers,
  type TestUser,
} from './utils/test-auth';
import {
  setUsernameForTestUser,
  acceptBudgetInvite,
  apiRequest,
  db,
} from './utils/test-helpers';

/** Coca-Cola, whose check digit holds (gtin ground truth section 2). */
const COKE = '00049000028911';

/** A receipt id that does not exist: enough to reach - or be refused by - the
 * route, without a parse. */
const ABSENT_RECEIPT = '77777777-7777-4777-8777-777777777777';

interface ErrorShape {
  error?: string;
}

describe('Product scan route access (R5)', () => {
  let owner: TestUser;
  let editor: TestUser;
  let viewer: TestUser;
  let outsider: TestUser;
  let budgetId: string;

  const scanPath = (id: string) =>
    `/api/budgets/${id}/receipts/${ABSENT_RECEIPT}/lines/1/product-record`;
  const readPath = (id: string) =>
    `/api/budgets/${id}/receipts/${ABSENT_RECEIPT}/product-records`;
  /** The visibility ask a scan session makes before it asks for a photo (C.5). */
  const photoAskPath = (id: string) =>
    `/api/budgets/${id}/receipts/product-records/${COKE}`;

  beforeAll(async () => {
    // Same opening as the other route-level receipt suites: a previous run's
    // rows for these fixed emails would otherwise carry a budget-creation
    // count and a stale share into this one.
    await db.cleanupTestUsers();
    owner = await createTestUser({
      email: 'product-scan-owner@test.com',
      displayName: 'Product Scan Owner',
    });
    editor = await createTestUser({
      email: 'product-scan-editor@test.com',
      displayName: 'Product Scan Editor',
    });
    viewer = await createTestUser({
      email: 'product-scan-viewer@test.com',
      displayName: 'Product Scan Viewer',
    });
    outsider = await createTestUser({
      email: 'product-scan-outsider@test.com',
      displayName: 'Product Scan Outsider',
    });
    await setUsernameForTestUser(owner);
    await setUsernameForTestUser(editor);
    await setUsernameForTestUser(viewer);
    await setUsernameForTestUser(outsider);
    await db.clearBudgetCreationLog(owner.uid);
    // Sharing a budget is a premium action, so the owner needs premium to set
    // the fixture up at all. Nothing here tests the subscription gate.
    await db.grantPremiumByFirebaseUid(owner.uid);

    const budget = await apiRequest<{ id: string }>({
      method: 'POST',
      path: '/api/budgets',
      user: owner,
      body: { nm: 'Product Scan Budget', cur: 'USD', receiptsFirst: true },
      testName: 'product-scan-budget',
    });
    expect(budget.status).toBe(201);
    budgetId = budget.data.id;

    const shareWithEditor = await apiRequest({
      method: 'POST',
      path: `/api/budgets/${budgetId}/share`,
      user: owner,
      body: { email: editor.email, permission: 'edit' },
    });
    expect(shareWithEditor.status).toBe(201);
    const shareWithViewer = await apiRequest({
      method: 'POST',
      path: `/api/budgets/${budgetId}/share`,
      user: owner,
      body: { email: viewer.email, permission: 'view' },
    });
    expect(shareWithViewer.status).toBe(201);
    expect(await acceptBudgetInvite(editor, budgetId)).toBe(true);
    expect(await acceptBudgetInvite(viewer, budgetId)).toBe(true);
  });

  afterAll(async () => {
    await db.close();
    await cleanupTestUsers([owner, editor, viewer, outsider]);
  });

  it('refuses a read-only member the scan write with 403', async () => {
    const res = await apiRequest<ErrorShape>({
      method: 'POST',
      path: scanPath(budgetId),
      user: viewer,
      body: { gtin: COKE, gtinSrc: 'decoder_verified' },
      testName: 'product-scan-viewer-write',
    });
    expect(res.status).toBe(403);
  });

  it('refuses the viewer BEFORE validating the payload', async () => {
    // Gate order. A stale client sending a body this schema would reject must
    // still be told the truth - that it may not write here - rather than a 400
    // that sends it off fixing the wrong thing.
    const res = await apiRequest<ErrorShape>({
      method: 'POST',
      path: scanPath(budgetId),
      user: viewer,
      body: { gtin: 'nonsense' },
      testName: 'product-scan-viewer-invalid',
    });
    expect(res.status).toBe(403);
  });

  it('refuses a non-member both the write and the read', async () => {
    const write = await apiRequest<ErrorShape>({
      method: 'POST',
      path: scanPath(budgetId),
      user: outsider,
      body: { gtin: COKE, gtinSrc: 'decoder_verified' },
      testName: 'product-scan-outsider-write',
    });
    expect(write.status).toBe(403);

    const read = await apiRequest<ErrorShape>({
      method: 'GET',
      path: readPath(budgetId),
      user: outsider,
      testName: 'product-scan-outsider-read',
    });
    expect(read.status).toBe(403);
  });

  it('lets an EDITOR through to the handler', async () => {
    // The positive control, and what makes the 403s above about permission
    // rather than about the route existing: the same request from a member who
    // may write reaches the repository, which answers that the line is not
    // there. A 403 here too would have proven nothing.
    const res = await apiRequest<ErrorShape>({
      method: 'POST',
      path: scanPath(budgetId),
      user: editor,
      body: { gtin: COKE, gtinSrc: 'decoder_verified' },
      testName: 'product-scan-editor-write',
    });
    expect(res.status).toBe(404);
    expect(res.data.error).toBe('Receipt line not found');
  });

  it('answers an editor a malformed scan with the contract’s own words', async () => {
    // Past the gate, the shared product-record contract is what refuses a
    // payload - at the boundary, in words a client can show, rather than at a
    // database constraint.
    const res = await apiRequest<{ details?: Array<{ message: string }> }>({
      method: 'POST',
      path: scanPath(budgetId),
      user: editor,
      // Shape-valid 14 digits whose check digit computes 9 against a printed 0:
      // the hummus fixture used across this feature (gtin ground truth 4).
      body: { gtin: '00040822346130', gtinSrc: 'decoder_verified' },
      testName: 'product-scan-editor-bad-gtin',
    });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.data)).toContain('check digit');
  });

  it('refuses a NON-MEMBER the front-of-package ask (C.5, R11)', async () => {
    // This route makes a private photograph's EXISTENCE reachable, so it is
    // the one on this file's tripwire list. A stranger learns nothing about
    // what this household has photographed - not the path, which the route
    // never returns to anyone, and not even whether there is one.
    const res = await apiRequest<ErrorShape>({
      method: 'GET',
      path: photoAskPath(budgetId),
      user: outsider,
      testName: 'product-photo-ask-outsider',
    });
    expect(res.status).toBe(403);
  });

  it('refuses a read-only member the front-of-package ask (C.5, R11)', async () => {
    // Gated on edit rather than on membership, matching the repository read's
    // own embedded check: the only use of this answer is deciding whether to
    // write bytes for a scan, and a member who may not record one has no
    // business being told a photograph is there to upload over.
    const res = await apiRequest<ErrorShape>({
      method: 'GET',
      path: photoAskPath(budgetId),
      user: viewer,
      testName: 'product-photo-ask-viewer',
    });
    expect(res.status).toBe(403);
  });

  it('answers an EDITOR that an unphotographed trade item needs a photo (C.5, R11)', async () => {
    // The positive control that makes the two refusals above about permission:
    // the same request from a member who may record a scan is answered, and
    // answered with the shape the scan session decides on. Nothing in this
    // budget has been photographed, so the answer is false, which is what
    // makes a session ask for the front of the package.
    const res = await apiRequest<{ photographed: boolean }>({
      method: 'GET',
      path: photoAskPath(budgetId),
      user: editor,
      testName: 'product-photo-ask-editor',
    });
    expect(res.status).toBe(200);
    expect(res.data).toEqual({ photographed: false });
  });

  it('lets a read-only member READ what a line resolves to', async () => {
    // Seeing what a line IS is a read; recording it is the write above. A
    // viewer of a household budget is not shut out of the household's own
    // product knowledge.
    const res = await apiRequest<{ products: unknown[] }>({
      method: 'GET',
      path: readPath(budgetId),
      user: viewer,
      testName: 'product-scan-viewer-read',
    });
    expect(res.status).toBe(200);
    expect(res.data.products).toEqual([]);
  });
});

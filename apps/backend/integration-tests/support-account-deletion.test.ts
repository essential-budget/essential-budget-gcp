/**
 * What an account deletion takes from the support desk and what it leaves
 * behind, proved against a real Postgres (support tickets A1, requirement
 * R3; migration 148; slice plan representation decision 7: this is a test
 * of the cascade, not a service change).
 *
 * The act is the real `UserRepository.delete`, the same call
 * `runAccountDeletion` makes as its `deleteUserData` step (it runs
 * `fn_delete_user`, which is `DELETE FROM users`; ground truth §12), so the
 * proof is of the foreign keys and triggers migration 148 laid down and not
 * of a cleanup routine that could be called from somewhere the cascade never
 * reaches. Three claims, which fail separately:
 *
 *   - The customer's rows GO: their tickets, every message and event on them,
 *     every attachment of theirs (the staged one included), and each
 *     attachment's Storage object is queued in `pending_storage_deletions`
 *     by `trg_support_attachments_storage_delete`, one row per object.
 *   - Another customer is not collateral damage: their ticket, messages,
 *     events and attachment are untouched, and the staff reply on it still
 *     names its author.
 *   - A departed STAFF member's work STAYS: their replies on other people's
 *     tickets survive with `author_user_id NULL` (a departed staff member's
 *     replies must stay in customers' threads), their `viewed_by_staff`
 *     event survives with `actor_user_id NULL`, their `staff_audit_log`
 *     row survives with `target_user_id NULL` and the email kept, and - added
 *     with support desk C's migration 149 - the CANNED REPLIES they authored
 *     survive with `created_by` and `updated_by` NULL. The wrong
 *     implementation R3 names, `ON DELETE CASCADE` on
 *     `support_messages.author_user_id`, fails the first of these; the same
 *     mistake on `support_macros.created_by` would take the team's macro
 *     library with a departing colleague, which is the whole reason both
 *     columns are written `ON DELETE SET NULL`.
 *
 * DB-direct (real Postgres, no HTTP/emulator), the `receipt-product-deletion`
 * shape: users inserted straight into `users`, fixture rows inserted directly
 * (the user-side and staff-side repositories arrive with B.2, and the cascade
 * does not care who wrote the rows), the SSE publish spied so the deletion's
 * fan-out never needs Redis.
 *
 *   DATABASE_URL=postgresql://localhost:5432/my_eb_app_e2e \
 *     bun test --preload ./test-preload.ts integration-tests/support-account-deletion.test.ts
 */

import { describe, test, expect, beforeAll, afterAll, spyOn } from 'bun:test';
import { randomUUID } from 'crypto';
import { sql } from '../src/db/config';
import { createUserRepository } from '../src/repositories/user.repository';
import { redisService } from '../src/services/redis';

const RUN = randomUUID().slice(0, 8);
const FIREBASE_UID = (id: string) => `firebase_${id}`;
const EMAIL = (label: string) => `support-deletion-${label}-${RUN}@example.com`;

/** The person who deletes their account. */
let customerId: string;
/** The staff member who replied to both customers and then leaves. */
let staffId: string;
/** Another customer, whose thread must survive both deletions. */
let otherId: string;

let customerTicketIds: string[];
let otherTicketId: string;
/** The three objects the customer's attachments name (two bound, one staged). */
let customerPaths: string[];
let otherPath: string;
let staffReplyOnOtherId: string;
let staffViewEventOnOtherId: string;
/** A canned reply the departing staff member authored (C, migration 149). */
let staffMacroId: string;

let publishSpy: ReturnType<typeof spyOn>;

const createdUserIds: string[] = [];

async function makeUser(label: string): Promise<string> {
  const id = randomUUID();
  await sql`
    INSERT INTO users (id, firebase_uid, email)
    VALUES (${id}, ${FIREBASE_UID(id)}, ${EMAIL(label)})
  `;
  createdUserIds.push(id);
  return id;
}

async function makeTicket(userId: string, subject: string): Promise<string> {
  const id = randomUUID();
  // row-security-ignore: fixture rows written as the test owner
  await sql`
    INSERT INTO support_tickets (id, user_id, category, subject, context)
    VALUES (${id}, ${userId}, 'bug', ${subject}, '{}'::jsonb)
  `;
  await addEvent(id, userId, 'created');
  return id;
}

async function addMessage(
  ticketId: string,
  authorId: string,
  role: 'user' | 'staff',
  visibility: 'public' | 'internal',
  body: string,
): Promise<string> {
  const id = randomUUID();
  // row-security-ignore: fixture rows written as the test owner
  await sql`
    INSERT INTO support_messages (id, ticket_id, author_user_id, author_role, visibility, body)
    VALUES (${id}, ${ticketId}, ${authorId}, ${role}, ${visibility}, ${body})
  `;
  return id;
}

async function addEvent(
  ticketId: string,
  actorId: string,
  kind: string,
): Promise<string> {
  const id = randomUUID();
  // row-security-ignore: fixture rows written as the test owner
  await sql`
    INSERT INTO support_ticket_events (id, ticket_id, actor_user_id, kind)
    VALUES (${id}, ${ticketId}, ${actorId}, ${kind})
  `;
  return id;
}

/** An attachment row naming the path the storage layer would derive. */
async function addAttachment(
  userId: string,
  ticketId: string | null,
  messageId: string | null,
): Promise<string> {
  const id = randomUUID();
  const path = `support/${userId}/${id}.png`;
  // row-security-ignore: fixture rows written as the test owner
  await sql`
    INSERT INTO support_attachments (id, user_id, ticket_id, message_id, gcs_path, mime, size_bytes)
    VALUES (${id}, ${userId}, ${ticketId}, ${messageId}, ${path}, 'image/png', 1234)
  `;
  return path;
}

/**
 * A canned reply authored by `authorId` (C, R2, migration 149). Written
 * DB-direct like every other fixture here: the cascade does not care who
 * wrote the row, only how the foreign keys were declared.
 */
async function addMacro(authorId: string, title: string): Promise<string> {
  const id = randomUUID();
  // row-security-ignore: fixture rows written as the test owner
  await sql`
    INSERT INTO support_macros (id, category, title, body, created_by, updated_by)
    VALUES (${id}, 'bug', ${title}, 'Please tell us your app version.', ${authorId}, ${authorId})
  `;
  return id;
}

/** Every object path queued for this run's users, sorted in JavaScript. */
async function queuedPaths(): Promise<string[]> {
  const rows = await sql<{ object_path: string }[]>`
    SELECT object_path FROM pending_storage_deletions
    WHERE object_path LIKE ANY(${createdUserIds.map((id) => `support/${id}/%`)})
  `;
  return rows.map((r) => r.object_path).sort();
}

async function countRows(
  table: 'tickets' | 'messages' | 'attachments' | 'events',
  ticketIds: string[],
): Promise<number> {
  // row-security-ignore: read-back of fixture rows by their ticket ids
  const [{ n }] =
    table === 'tickets'
      ? await sql<
          [{ n: number }]
        >`SELECT count(*)::int AS n FROM support_tickets WHERE id = ANY(${ticketIds}::uuid[])`
      : table === 'messages'
        ? await sql<
            [{ n: number }]
          >`SELECT count(*)::int AS n FROM support_messages WHERE ticket_id = ANY(${ticketIds}::uuid[])`
        : table === 'attachments'
          ? await sql<
              [{ n: number }]
            >`SELECT count(*)::int AS n FROM support_attachments WHERE ticket_id = ANY(${ticketIds}::uuid[])`
          : await sql<
              [{ n: number }]
            >`SELECT count(*)::int AS n FROM support_ticket_events WHERE ticket_id = ANY(${ticketIds}::uuid[])`;
  return n;
}

beforeAll(async () => {
  publishSpy = spyOn(redisService, 'publish').mockImplementation(
    () => Promise.resolve() as Promise<never>,
  );

  customerId = await makeUser('customer');
  staffId = await makeUser('staff');
  otherId = await makeUser('other');
  await sql`SELECT * FROM fn_set_staff(${EMAIL('staff')}, true, 'test', 'R3 fixture')`;

  // The customer: two tickets, a staff reply and an internal note on the
  // first, an attachment bound to each, and one staged upload.
  const t1 = await makeTicket(customerId, 'first ticket');
  const t1Opening = await addMessage(
    t1,
    customerId,
    'user',
    'public',
    'it broke',
  );
  await addMessage(t1, staffId, 'staff', 'public', 'looking into it');
  await addMessage(t1, staffId, 'staff', 'internal', 'probably the cache');
  await addEvent(t1, staffId, 'viewed_by_staff');
  await addEvent(t1, staffId, 'message_added');
  const t2 = await makeTicket(customerId, 'second ticket');
  const t2Opening = await addMessage(
    t2,
    customerId,
    'user',
    'public',
    'and this too',
  );
  customerTicketIds = [t1, t2];
  customerPaths = [
    await addAttachment(customerId, t1, t1Opening),
    await addAttachment(customerId, t2, t2Opening),
    await addAttachment(customerId, null, null),
  ].sort();

  // The other customer: one ticket the same staff member replied to and read.
  otherTicketId = await makeTicket(otherId, 'someone else');
  const otherOpening = await addMessage(
    otherTicketId,
    otherId,
    'user',
    'public',
    'hello',
  );
  staffReplyOnOtherId = await addMessage(
    otherTicketId,
    staffId,
    'staff',
    'public',
    'hi there',
  );
  staffViewEventOnOtherId = await addEvent(
    otherTicketId,
    staffId,
    'viewed_by_staff',
  );
  otherPath = await addAttachment(otherId, otherTicketId, otherOpening);

  // The team's canned reply library: one macro this staff member authored.
  staffMacroId = await addMacro(staffId, `ask for the version ${RUN}`);
});

afterAll(async () => {
  publishSpy.mockRestore();
  // The other customer goes through the same cascade (queuing their object);
  // then the queue rows and the audit rows this run produced are swept.
  await sql`DELETE FROM users WHERE id = ANY(${createdUserIds}::uuid[])`;
  await sql`
    DELETE FROM pending_storage_deletions
    WHERE object_path LIKE ANY(${createdUserIds.map((id) => `support/${id}/%`)})
  `;
  await sql`DELETE FROM staff_audit_log WHERE target_email LIKE ${'%' + RUN + '%'}`;
  // The macro outlives its author by design, so the sweep must remove it.
  await sql`DELETE FROM support_macros WHERE id = ${staffMacroId}::uuid`;
});

describe('deleting a customer (R3)', () => {
  test('takes every support row of theirs and queues one Storage deletion per attachment; the other customer is untouched', async () => {
    expect(await countRows('tickets', customerTicketIds)).toBe(2);
    expect(await queuedPaths()).toEqual([]);

    await createUserRepository({
      firebaseUid: FIREBASE_UID(customerId),
    }).delete(customerId);

    const [{ n: users }] = await sql<[{ n: number }]>`
      SELECT count(*)::int AS n FROM users WHERE id = ${customerId}
    `;
    expect(users).toBe(0);
    expect(await countRows('tickets', customerTicketIds)).toBe(0);
    expect(await countRows('messages', customerTicketIds)).toBe(0);
    expect(await countRows('events', customerTicketIds)).toBe(0);
    expect(await countRows('attachments', customerTicketIds)).toBe(0);
    // The staged upload had no ticket: it goes with the user, not the ticket.
    // row-security-ignore: read-back by the deleted user's id
    const [{ n: staged }] = await sql<[{ n: number }]>`
      SELECT count(*)::int AS n FROM support_attachments WHERE user_id = ${customerId}
    `;
    expect(staged).toBe(0);

    // One queue row per object, the staged one included; nothing of the other
    // customer's.
    expect(await queuedPaths()).toEqual(customerPaths);
    expect(customerPaths).toHaveLength(3);
    expect(customerPaths).not.toContain(otherPath);

    // The other customer's thread is whole and its staff reply still signed.
    expect(await countRows('tickets', [otherTicketId])).toBe(1);
    expect(await countRows('messages', [otherTicketId])).toBe(2);
    expect(await countRows('attachments', [otherTicketId])).toBe(1);
    // row-security-ignore: read-back of a fixture row by id
    const [reply] = await sql<[{ author_user_id: string | null }]>`
      SELECT author_user_id FROM support_messages WHERE id = ${staffReplyOnOtherId}
    `;
    expect(reply.author_user_id).toBe(staffId);
  });
});

describe('deleting a staff member (R3)', () => {
  test('keeps their replies and actions on other tickets, unsigned, and their audit row', async () => {
    await createUserRepository({ firebaseUid: FIREBASE_UID(staffId) }).delete(
      staffId,
    );

    // row-security-ignore: read-back of a fixture row by id
    const [reply] = await sql<
      [
        {
          author_user_id: string | null;
          author_role: string;
          visibility: string;
          body: string;
        },
      ]
    >`
      SELECT author_user_id, author_role, visibility, body
      FROM support_messages WHERE id = ${staffReplyOnOtherId}
    `;
    expect(reply).toEqual({
      author_user_id: null,
      author_role: 'staff',
      visibility: 'public',
      body: 'hi there',
    });

    // row-security-ignore: read-back of a fixture row by id
    const [view] = await sql<[{ actor_user_id: string | null; kind: string }]>`
      SELECT actor_user_id, kind FROM support_ticket_events WHERE id = ${staffViewEventOnOtherId}
    `;
    expect(view).toEqual({ actor_user_id: null, kind: 'viewed_by_staff' });

    const audit = await sql<
      Array<{
        target_user_id: string | null;
        target_email: string;
        is_staff: boolean;
        reason: string;
      }>
    >`
      SELECT target_user_id, target_email, is_staff, reason
      FROM staff_audit_log WHERE target_email = ${EMAIL('staff')}
    `;
    expect([...audit]).toEqual([
      {
        target_user_id: null,
        target_email: EMAIL('staff'),
        is_staff: true,
        reason: 'R3 fixture',
      },
    ]);

    // The thread itself is untouched, and nothing more was queued: the staff
    // member owned no attachments.
    expect(await countRows('tickets', [otherTicketId])).toBe(1);
    expect(await countRows('messages', [otherTicketId])).toBe(2);
    expect(await queuedPaths()).toEqual(customerPaths);
  });

  test('keeps the canned replies they authored, unsigned: the team library is not one person’s (C, R2)', async () => {
    // The staff member was deleted by the test above; the macro they wrote
    // must still be here, with both author columns nulled by the FKs'
    // ON DELETE SET NULL rather than the row taken by a CASCADE.
    // row-security-ignore: read-back of a fixture row by id
    const [macro] = await sql<
      Array<{
        title: string;
        body: string;
        category: string | null;
        created_by: string | null;
        updated_by: string | null;
      }>
    >`
      SELECT title, body, category, created_by, updated_by
      FROM support_macros WHERE id = ${staffMacroId}::uuid
    `;
    expect(macro).toEqual({
      title: `ask for the version ${RUN}`,
      body: 'Please tell us your app version.',
      category: 'bug',
      created_by: null,
      updated_by: null,
    });
  });
});

describe('the deletion path is unchanged', () => {
  test('fn_delete_user is still DELETE FROM users, so every support table cascades from it', async () => {
    const [{ def }] = await sql<[{ def: string }]>`
      SELECT pg_get_functiondef('fn_delete_user(uuid, varchar, text, varchar)'::regprocedure) AS def
    `;
    expect(def).toContain('DELETE FROM users WHERE id = p_user_id');
  });
});

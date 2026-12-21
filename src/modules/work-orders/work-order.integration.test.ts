import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Server } from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import { createApp } from '../../app.js';
import { createPool } from '../../db/pool.js';
import { migrate } from '../../db/migrate.js';
import { transactionFor } from '../../db/transaction.js';
import type { Owner } from '../owners/owner.types.js';
import type { Page } from '../../shared/pagination.js';
import { PgWorkOrderRepository } from './work-order.repository.js';
import { WorkOrderService } from './work-order.service.js';
import type { StatusHistory, WorkOrder } from './work-order.types.js';

// Fail rather than silently skip the required database verification.
const databaseUrl = process.env.TEST_DATABASE_URL;
const schema = `test_${randomUUID().replaceAll('-', '')}`;
let admin: Pool;
let pool: Pool;
let server: Server;
let baseUrl: string;
const input = { title: 'Repair pump', description: 'Replace the leaking seal', priority: 'high' };
interface ErrorBody { error: { code: string; message: string; details?: { path: string; message: string }[] } }

async function api<T = WorkOrder>(path: string, method = 'GET', body?: unknown) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  return { status: response.status, headers: response.headers, body: await response.json() as T };
}
const create = async (overrides: Record<string, unknown> = {}) => api('/work-orders', 'POST', { ...input, ...overrides });
const owner = async (email = 'owner@example.com') => api<Owner>('/owners', 'POST', { name: 'Alex', email });

beforeAll(async () => {
  if (!databaseUrl) throw new Error('TEST_DATABASE_URL is required; use a dedicated PostgreSQL test database');
  admin = createPool(databaseUrl);
  // Identifier is generated internally from a UUID, never from request input.
  await admin.query(`CREATE SCHEMA "${schema}"`);
  pool = createPool(databaseUrl, { searchPath: schema });
  await migrate(pool);
  server = createApp(pool).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected TCP listener');
  baseUrl = `http://127.0.0.1:${address.port}`;
}, 20000);

beforeEach(async () => {
  await pool.query('TRUNCATE work_order_status_history, work_orders, owners');
});
afterAll(async () => {
  if (server) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  if (pool) await pool.end();
  if (admin) {
    try { await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`); }
    finally { await admin.end(); }
  }
});

describe('owners API', () => {
  it('normalizes email, gets details, and rejects case-insensitive duplicates', async () => {
    const created = await owner('  Alex@Example.COM  ');
    expect(created.status).toBe(201);
    expect(created.body.email).toBe('alex@example.com');
    expect(created.headers.get('location')).toBe(`/owners/${created.body.id}`);
    expect((await api<Owner>(`/owners/${created.body.id}`)).body).toEqual(created.body);
    expect((await owner('ALEX@example.com')).status).toBe(409);
    expect((await api<ErrorBody>(`/owners/${randomUUID()}`)).status).toBe(404);
  });
  it('validates owner input', async () => {
    for (const body of [{ name: '', email: 'a@example.com' }, { name: 'Alex', email: 'invalid' }, { name: 'Alex' }, { name: 'Alex', email: 'a@example.com', extra: true }]) {
      expect((await api('/owners', 'POST', body)).status).toBe(400);
    }
  });
  it('paginates owners and rejects a work-order cursor', async () => {
    await owner('a@example.com'); await owner('b@example.com');
    const first = await api<Page<Owner>>('/owners?limit=1');
    expect(first.body.data).toHaveLength(1);
    expect(first.body.nextCursor).toBeTypeOf('string');
    const second = await api<Page<Owner>>(`/owners?limit=1&cursor=${first.body.nextCursor}`);
    expect(second.body.data[0]?.id).not.toBe(first.body.data[0]?.id);
    expect(second.body.nextCursor).toBeNull();
    expect((await api(`/work-orders?cursor=${first.body.nextCursor}`)).status).toBe(400);
  });
  it('enforces unique emails under concurrent creation', async () => {
    const results = await Promise.all([owner('Race@example.com'), owner('RACE@example.com')]);
    expect(results.map((result) => result.status).sort()).toEqual([201, 409]);
    expect((await pool.query('SELECT * FROM owners')).rowCount).toBe(1);
  });
});

describe('work-order requests and validation', () => {
  it('creates an unassigned order and initial history, then retrieves detail', async () => {
    const created = await create();
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ ...input, ownerId: null, status: 'open', statusVersion: 0 });
    expect(created.headers.get('location')).toBe(`/work-orders/${created.body.id}`);
    expect(created.headers.get('x-request-id')).toBeTruthy();
    expect((await api(`/work-orders/${created.body.id}`)).body).toEqual(created.body);
    const history = await api<Page<StatusHistory>>(`/work-orders/${created.body.id}/history`);
    expect(history.body.data).toEqual([expect.objectContaining({ fromStatus: null, toStatus: 'open', version: 0 })]);
  });
  it.each(['title', 'description', 'priority'])('requires %s', async (field) => {
    const body: Record<string, unknown> = { ...input }; delete body[field];
    const response = await api<ErrorBody>('/work-orders', 'POST', body);
    expect(response.status).toBe(400);
    expect(response.body.error.details?.some((detail) => detail.path === `body.${field}`)).toBe(true);
  });
  it('rejects invalid bodies and unknown fields', async () => {
    for (const body of [
      { title: ' ' }, { description: '' }, { description: null }, { priority: 'urgent' },
      { title: 'a'.repeat(201) }, { description: 'a'.repeat(5001) }, { ownerId: 'bad-id' },
      { status: 'completed' }, { extra: true }, { title: 123 },
    ]) expect((await create(body)).status).toBe(400);
    const malformed = await fetch(`${baseUrl}/work-orders`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{' });
    expect(malformed.status).toBe(400);
    expect((await api('/work-orders/not-a-uuid')).status).toBe(400);
  });
  it('returns 404 for unknown records and routes', async () => {
    const id = randomUUID();
    expect((await api(`/work-orders/${id}`)).status).toBe(404);
    expect((await api(`/work-orders/${id}/status`, 'PATCH', { status: 'open' })).status).toBe(404);
    expect((await api(`/work-orders/${id}/owner`, 'PATCH', { ownerId: null })).status).toBe(404);
    expect((await api(`/work-orders/${id}/history`)).status).toBe(404);
    expect((await api('/missing')).status).toBe(404);
  });
  it('supports create with owner, assign, reassign, unassign, and repeated assignment', async () => {
    const a = (await owner('a@example.com')).body;
    const b = (await owner('b@example.com')).body;
    const created = (await create({ ownerId: a.id })).body;
    const path = `/work-orders/${created.id}/owner`;
    expect((await api(path, 'PATCH', { ownerId: b.id })).body.ownerId).toBe(b.id);
    expect((await api(path, 'PATCH', { ownerId: b.id })).status).toBe(200);
    expect((await api(path, 'PATCH', { ownerId: null })).body.ownerId).toBeNull();
    expect((await api(path, 'PATCH', {})).status).toBe(400);
    expect((await api(path, 'PATCH', { ownerId: randomUUID() })).status).toBe(409);
    expect((await api(`/work-orders/${created.id}`)).body.ownerId).toBeNull();
    expect((await create({ ownerId: randomUUID() })).status).toBe(409);
    await api(`/work-orders/${created.id}/status`, 'PATCH', { status: 'cancelled' });
    expect((await api(path, 'PATCH', { ownerId: a.id })).status).toBe(200);
    expect((await pool.query('SELECT * FROM work_order_status_history')).rowCount).toBe(2);
  });
});

describe('status updates and concurrency', () => {
  it('enforces transitions and terminal states and paginates history', async () => {
    const created = (await create()).body;
    const path = `/work-orders/${created.id}/status`;
    expect((await api(path, 'PATCH', { status: 'open' })).status).toBe(409);
    expect((await api(path, 'PATCH', { status: 'completed' })).status).toBe(409);
    expect((await api(path, 'PATCH', { status: 'unknown' })).status).toBe(400);
    expect((await api(path, 'PATCH', { status: 'in_progress' })).status).toBe(200);
    expect((await api(path, 'PATCH', { status: 'completed' })).body.statusVersion).toBe(2);
    expect((await api(path, 'PATCH', { status: 'cancelled' })).status).toBe(409);
    const history = await api<Page<StatusHistory>>(`/work-orders/${created.id}/history?limit=2`);
    expect(history.body.data.map((row) => row.version)).toEqual([0, 1]);
    const next = await api<Page<StatusHistory>>(`/work-orders/${created.id}/history?cursor=${history.body.nextCursor}`);
    expect(next.body.data.map((row) => row.version)).toEqual([2]);
    const other = (await create()).body;
    expect((await api(`/work-orders/${other.id}/history?cursor=${history.body.nextCursor}`)).status).toBe(400);
    expect((await api(`/work-orders/${created.id}/history?cursor=bad!`)).status).toBe(400);
  });
  it('serializes concurrent transitions without duplicate history', async () => {
    const created = (await create()).body;
    const results = await Promise.all(Array.from({ length: 5 }, () => api(`/work-orders/${created.id}/status`, 'PATCH', { status: 'in_progress' })));
    expect(results.filter((result) => result.status === 200)).toHaveLength(1);
    expect(results.filter((result) => result.status === 409)).toHaveLength(4);
    const rows = (await pool.query<{ version: number; from_status: string | null; to_status: string }>('SELECT * FROM work_order_status_history ORDER BY version')).rows;
    expect(rows.map((row) => row.version)).toEqual([0, 1]);
    expect(rows[1]).toMatchObject({ from_status: 'open', to_status: 'in_progress' });
    expect((await api(`/work-orders/${created.id}`)).body.statusVersion).toBe(1);
  });
  it('preserves both assignment and status during concurrent writes', async () => {
    const assignedOwner = (await owner()).body;
    const created = (await create()).body;
    const results = await Promise.all([
      api(`/work-orders/${created.id}/status`, 'PATCH', { status: 'in_progress' }),
      api(`/work-orders/${created.id}/owner`, 'PATCH', { ownerId: assignedOwner.id }),
    ]);
    expect(results.map((result) => result.status)).toEqual([200, 200]);
    expect((await api(`/work-orders/${created.id}`)).body).toMatchObject({ status: 'in_progress', ownerId: assignedOwner.id });
  });
});

describe('cursor pagination and filters', () => {
  it('uses microsecond timestamps and ID tie-breakers without gaps or duplicates', async () => {
    const orders = await Promise.all(Array.from({ length: 5 }, () => create()));
    const ids = orders.map((result) => result.body.id).sort().reverse();
    // Equal timestamps exercise the UUID tie-breaker; adjacent microseconds catch JS Date rounding.
    await pool.query("UPDATE work_orders SET created_at = '2020-01-01T00:00:00.123456Z'");
    await pool.query("UPDATE work_orders SET created_at = '2020-01-01T00:00:00.123457Z' WHERE id = $1", [ids[4]]);
    const expected = [ids[4], ...ids.slice(0, 4)];
    let cursor: string | null = null;
    const seen: string[] = [];
    do {
      const response: Awaited<ReturnType<typeof api<Page<WorkOrder>>>> = await api<Page<WorkOrder>>(`/work-orders?limit=1${cursor ? `&cursor=${cursor}` : ''}`);
      expect(response.status).toBe(200);
      seen.push(...response.body.data.map((row) => row.id));
      cursor = response.body.nextCursor;
      expect(seen.length).toBeLessThanOrEqual(5);
    } while (cursor);
    expect(seen).toEqual(expected);
  });
  it('combines status, priority and owner filters and binds every filter to the cursor', async () => {
    const a = (await owner()).body;
    await create({ ownerId: a.id }); await create({ ownerId: a.id });
    await create({ ownerId: a.id, priority: 'low' });
    await create();
    const changed = (await create({ ownerId: a.id })).body;
    await api(`/work-orders/${changed.id}/status`, 'PATCH', { status: 'cancelled' });
    const filters = `status=open&priority=high&ownerId=${a.id}`;
    const first = await api<Page<WorkOrder>>(`/work-orders?limit=1&${filters}`);
    expect(first.body.nextCursor).toBeTypeOf('string');
    expect(first.body.data[0]).toMatchObject({ status: 'open', priority: 'high', ownerId: a.id });
    const second = await api<Page<WorkOrder>>(`/work-orders?limit=1&${filters}&cursor=${first.body.nextCursor}`);
    expect(second.status).toBe(200);
    expect(second.body.nextCursor).toBeNull();
    expect(second.body.data[0]?.id).not.toBe(first.body.data[0]?.id);
    for (const different of [
      `status=cancelled&priority=high&ownerId=${a.id}`, `status=open&priority=low&ownerId=${a.id}`,
      'status=open&priority=high&ownerId=unassigned', 'status=open&priority=high',
      `priority=high&ownerId=${a.id}`, `status=open&ownerId=${a.id}`,
    ]) expect((await api(`/work-orders?${different}&cursor=${first.body.nextCursor}`)).status).toBe(400);
    const unassigned = await api<Page<WorkOrder>>('/work-orders?ownerId=unassigned');
    expect(unassigned.body.data).toHaveLength(1);
    expect(unassigned.body.data[0]?.ownerId).toBeNull();
    expect((await api<Page<WorkOrder>>('/work-orders')).body.data).toHaveLength(5);
    const normalized = await api<Page<WorkOrder>>(`/work-orders?limit=1&status=open&priority=high&ownerId=${a.id.toUpperCase()}&cursor=${first.body.nextCursor}`);
    expect(normalized.status).toBe(200);
  });
  it('rejects invalid queries and malformed cursors', async () => {
    for (const query of ['limit=0', 'limit=101', 'limit=1.5', 'limit=', 'limit=abc', 'limit=1&limit=2', 'status=unknown', 'priority=urgent', 'ownerId=invalid', 'cursor=bad!', 'cursor=e30', 'search=pump', 'sort=title']) {
      expect((await api(`/work-orders?${query}`)).status).toBe(400);
    }
    expect((await api<Page<WorkOrder>>('/work-orders')).body).toEqual({ data: [], nextCursor: null });
  });
});

describe('developer-facing validation responses', () => {
  function expectValidation(response: { status: number; body: ErrorBody }, path: string, message: string) {
    expect(response.status).toBe(400);
    expect(response.body.error).toEqual({
      code: 'VALIDATION_ERROR',
      message: 'Request validation failed; check the field errors in details.',
      details: expect.arrayContaining([{ path, message }]),
    });
    for (const detail of response.body.error.details ?? []) {
      expect(Object.keys(detail).sort()).toEqual(['message', 'path']);
    }
  }

  it('returns actionable owner field messages and preserves the error envelope', async () => {
    const missing = await api<ErrorBody>('/owners', 'POST', {});
    expectValidation(missing, 'body.name', 'name is required; provide a string between 1 and 120 characters after trimming.');
    expectValidation(missing, 'body.email', 'email is required; provide an email address such as alex@example.com.');
    expectValidation(await api<ErrorBody>('/owners', 'POST', { name: 'Alex', email: 'not-an-email' }),
      'body.email', 'email must be a valid email address, such as alex@example.com.');
  });

  it('reports each unexpected body/query field at its exact path', async () => {
    const body = await api<ErrorBody>('/work-orders', 'POST', { ...input, owner_id: null, extra: true });
    expectValidation(body, 'body.owner_id', 'Unexpected field; remove it from the request body.');
    expectValidation(body, 'body.extra', 'Unexpected field; remove it from the request body.');
    const query = await api<ErrorBody>('/work-orders?sort=title&search=pump');
    expectValidation(query, 'query.sort', 'Unexpected field; remove it from the request query.');
    expectValidation(query, 'query.search', 'Unexpected field; remove it from the request query.');
  });

  it('describes missing JSON objects and empty update bodies', async () => {
    const created = (await create()).body;
    expectValidation(await api<ErrorBody>('/owners', 'POST'), 'body', 'Request body must be a JSON object with name and email.');
    expectValidation(await api<ErrorBody>('/work-orders', 'POST'), 'body', 'Request body must be a JSON object with title, description, and priority; ownerId is optional.');
    expectValidation(await api<ErrorBody>(`/work-orders/${created.id}/status`, 'PATCH'),
      'body', 'Request body must be a JSON object with status: open, in_progress, completed, or cancelled.');
    expectValidation(await api<ErrorBody>(`/work-orders/${created.id}/owner`, 'PATCH'),
      'body', 'Request body must be a JSON object with ownerId: a UUID to assign, or null to unassign.');
    expectValidation(await api<ErrorBody>(`/work-orders/${created.id}/status`, 'PATCH', {}),
      'body.status', 'status is required; provide one of: open, in_progress, completed, cancelled.');
    expectValidation(await api<ErrorBody>(`/work-orders/${created.id}/owner`, 'PATCH', {}),
      'body.ownerId', 'ownerId is required; provide a valid UUID or null.');
  });

  it('returns field-specific UUID, priority, and limit messages', async () => {
    expectValidation(await api<ErrorBody>('/owners/not-a-uuid'), 'params.id', 'id must be a valid UUID.');
    expectValidation(await api<ErrorBody>('/work-orders/not-a-uuid'), 'params.id', 'id must be a valid UUID.');
    expectValidation(await api<ErrorBody>('/work-orders', 'POST', { ...input, ownerId: 'bad' }),
      'body.ownerId', 'ownerId must be a valid UUID or null.');
    const { priority: _priority, ...withoutPriority } = input;
    expectValidation(await api<ErrorBody>('/work-orders', 'POST', withoutPriority),
      'body.priority', 'priority is required; provide one of: low, medium, high. There is no default.');
    expectValidation(await api<ErrorBody>('/work-orders?limit=101'), 'query.limit', 'limit must be a whole number from 1 to 100.');
    expectValidation(await api<ErrorBody>('/work-orders?ownerId=bad'), 'query.ownerId',
      "ownerId filter must be a valid UUID or 'unassigned'; omit it to include all owners.");
  });

  it('points malformed and mismatched list/history cursors to query.cursor', async () => {
    await create(); const created = (await create()).body;
    const first = await api<Page<WorkOrder>>('/work-orders?limit=1&status=open');
    const message = 'cursor is invalid or does not match this endpoint and its active filters; copy nextCursor from the previous response and keep the same filters.';
    expectValidation(await api<ErrorBody>('/work-orders?cursor=bad!'), 'query.cursor', message);
    expectValidation(await api<ErrorBody>(`/work-orders?limit=1&status=cancelled&cursor=${first.body.nextCursor}`), 'query.cursor', message);
    expectValidation(await api<ErrorBody>(`/owners?cursor=${first.body.nextCursor}`), 'query.cursor', message);
    await api(`/work-orders/${created.id}/status`, 'PATCH', { status: 'in_progress' });
    const history = await api<Page<StatusHistory>>(`/work-orders/${created.id}/history?limit=1`);
    const other = (await create()).body;
    const historyMessage = 'cursor is invalid for this status history; copy nextCursor from the history response for the same work order.';
    expectValidation(await api<ErrorBody>(`/work-orders/${other.id}/history?cursor=${history.body.nextCursor}`), 'query.cursor', historyMessage);
    expectValidation(await api<ErrorBody>(`/work-orders/${created.id}/history?cursor=bad!`), 'query.cursor', historyMessage);
  });

  it('returns readable INVALID_BODY errors for malformed JSON and a body over exactly 32 KB', async () => {
    const malformed = await fetch(`${baseUrl}/work-orders`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"title":',
    });
    expect(malformed.status).toBe(400);
    expect(await malformed.json()).toEqual({ error: {
      code: 'INVALID_BODY',
      message: 'Request body is not valid JSON; send a JSON object using double quotes for field names and strings, without trailing commas.',
    } });
    const overhead = JSON.stringify({ ...input, description: '' }).length;
    for (const bytes of [32 * 1024, 32 * 1024 + 1]) {
      const payload = JSON.stringify({ ...input, description: 'x'.repeat(bytes - overhead) });
      expect(Buffer.byteLength(payload)).toBe(bytes);
      const response = await fetch(`${baseUrl}/work-orders`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: payload,
      });
      expect(response.status).toBe(400);
      const body = await response.json() as ErrorBody;
      if (bytes > 32 * 1024) {
        expect(body).toEqual({ error: { code: 'INVALID_BODY', message: 'Request body is too large; send at most 32 KB of JSON.' } });
      } else {
        expectValidation({ status: response.status, body }, 'body.description', 'description must be at most 5000 characters after trimming.');
      }
    }
  });
});

describe('database integrity, rollback, and migrations', () => {
  it('enforces required fields, checks and foreign keys directly in PostgreSQL', async () => {
    for (const [column, value, code] of [
      ['title', '', '23514'], ['description', null, '23502'], ['description', ' ', '23514'],
      ['priority', 'urgent', '23514'], ['status', 'unknown', '23514'],
      ['owner_id', randomUUID(), '23503'], ['status_version', -1, '23514'],
    ] as const) {
      // Column identifiers are from the fixed test cases above.
      const created = (await create()).body;
      await expect(pool.query(`UPDATE work_orders SET ${column} = $1 WHERE id = $2`, [value, created.id])).rejects.toMatchObject({ code });
    }
    await expect(pool.query('INSERT INTO owners (id,name,email) VALUES ($1,$2,$3)', [randomUUID(), 'Alex', 'UPPER@example.com'])).rejects.toMatchObject({ code: '23514' });
    await expect(pool.query('INSERT INTO owners (id,name,email) VALUES ($1,$2,$3)', [randomUUID(), ' ', 'a@example.com'])).rejects.toMatchObject({ code: '23514' });
    const created = (await create()).body;
    for (const [version, from, to, code] of [
      [-1, null, 'open', '23514'], [1, null, 'completed', '23514'], [1, 'open', 'completed', '23514'],
      [1, 'open', 'open', '23514'], [1, 'unknown', 'open', '23514'], [0, null, 'open', '23505'],
    ] as const) {
      await expect(pool.query('INSERT INTO work_order_status_history (id,work_order_id,version,from_status,to_status) VALUES ($1,$2,$3,$4,$5)', [randomUUID(), created.id, version, from, to])).rejects.toMatchObject({ code });
    }
    const assignedOwner = (await owner()).body;
    await create({ ownerId: assignedOwner.id });
    await expect(pool.query('DELETE FROM owners WHERE id = $1', [assignedOwner.id])).rejects.toMatchObject({ code: expect.stringMatching(/^(23503|23001)$/) });
  });
  it('rolls back creation and status updates if history insertion fails', async () => {
    const repo = new PgWorkOrderRepository(pool);
    const service = new WorkOrderService(repo, transactionFor(pool));
    const spy = vi.spyOn(repo, 'insertHistory');
    spy.mockRejectedValueOnce(new Error('Injected history failure'));
    await expect(service.create({ ...input, priority: 'high' })).rejects.toThrow('Injected history failure');
    expect((await pool.query('SELECT * FROM work_orders')).rowCount).toBe(0);
    const created = (await create()).body;
    spy.mockRejectedValueOnce(new Error('Injected history failure'));
    await expect(service.changeStatus(created.id, 'in_progress')).rejects.toThrow('Injected history failure');
    expect((await api(`/work-orders/${created.id}`)).body).toMatchObject({ status: 'open', statusVersion: 0 });
    expect((await pool.query('SELECT * FROM work_order_status_history')).rowCount).toBe(1);
    // A subsequent transaction succeeds; the connection is not left in an aborted transaction.
    await expect(service.changeStatus(created.id, 'in_progress')).resolves.toMatchObject({ statusVersion: 1 });
    spy.mockRestore();
  });
  it('rolls back a failed multi-statement transaction', async () => {
    await expect(transactionFor(pool)(async (client) => {
      await client.query('INSERT INTO owners (id,name,email) VALUES ($1,$2,$3)', [randomUUID(), 'Alex', 'a@example.com']);
      await client.query('INSERT INTO owners (id,name,email) VALUES ($1,$2,$3)', [randomUUID(), 'Alex', 'a@example.com']);
    })).rejects.toMatchObject({ code: '23505' });
    expect((await pool.query('SELECT * FROM owners')).rowCount).toBe(0);
  });
  it('applies migrations once and atomically rolls back failed migrations', async () => {
    await Promise.all([migrate(pool), migrate(pool)]);
    expect((await pool.query('SELECT * FROM schema_migrations')).rowCount).toBe(1);
    const directory = await mkdtemp(join(tmpdir(), 'work-order-migrations-'));
    try {
      await writeFile(join(directory, '002_failure.sql'), 'CREATE TABLE should_rollback (id integer); SELECT * FROM table_that_does_not_exist;');
      await expect(migrate(pool, directory)).rejects.toMatchObject({ code: '42P01' });
      expect((await pool.query<{ name: string | null }>("SELECT to_regclass('should_rollback') AS name")).rows[0]?.name).toBeNull();
      expect((await pool.query('SELECT * FROM schema_migrations')).rowCount).toBe(1);
    } finally { await rm(directory, { recursive: true, force: true }); }
  });
});

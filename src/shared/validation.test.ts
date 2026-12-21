import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { ownerCreateSchema, ownerDetailSchema, ownerListSchema } from '../modules/owners/owner.schemas.js';
import { workOrderCreateSchema, workOrderDetailSchema, workOrderHistorySchema, workOrderListSchema, workOrderOwnerSchema, workOrderStatusSchema } from '../modules/work-orders/work-order.schemas.js';

const order = { title: 'Repair pump', description: 'Replace seal', priority: 'high' };
const owner = { name: 'Alex', email: 'alex@example.com' };
const id = '00000000-0000-4000-8000-000000000001';
function expectIssue(schema: z.ZodType, input: unknown, path: string, message: string) {
  const result = schema.safeParse(input);
  expect(result.success).toBe(false);
  if (!result.success) {
    expect(result.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })))
      .toContainEqual({ path, message });
  }
}

describe('helpful owner validation', () => {
  it.each([
    [{ name: undefined }, 'name', 'name is required; provide a string between 1 and 120 characters after trimming.'],
    [{ name: null }, 'name', 'name must be a string between 1 and 120 characters after trimming.'],
    [{ name: 1 }, 'name', 'name must be a string between 1 and 120 characters after trimming.'],
    [{ name: '  ' }, 'name', 'name must contain at least 1 non-whitespace character.'],
    [{ name: 'x'.repeat(121) }, 'name', 'name must be at most 120 characters after trimming.'],
    [{ email: undefined }, 'email', 'email is required; provide an email address such as alex@example.com.'],
    [{ email: null }, 'email', 'email must be a string containing an email address such as alex@example.com.'],
    [{ email: 1 }, 'email', 'email must be a string containing an email address such as alex@example.com.'],
    [{ email: '' }, 'email', 'email must be a valid email address, such as alex@example.com.'],
    [{ email: 'alex.example.com' }, 'email', 'email must be a valid email address, such as alex@example.com.'],
    [{ email: `${'x'.repeat(243)}@example.com` }, 'email', 'email must be at most 254 characters after trimming.'],
  ])('%j reports %s', (overrides, field, message) => {
    expectIssue(ownerCreateSchema, { body: { ...owner, ...overrides } }, `body.${field}`, message);
  });
  it('preserves trimming, lowercasing, and valid boundary lengths', () => {
    expect(ownerCreateSchema.parse({ body: { name: ` ${'x'.repeat(120)} `, email: ' Alex@Example.COM ' } }).body)
      .toEqual({ name: 'x'.repeat(120), email: 'alex@example.com' });
  });
});

describe('helpful work-order validation', () => {
  it.each([
    [{ title: undefined }, 'title', 'title is required; provide a string between 1 and 200 characters after trimming.'],
    [{ title: null }, 'title', 'title must be a string between 1 and 200 characters after trimming.'],
    [{ title: '  ' }, 'title', 'title must contain at least 1 non-whitespace character.'],
    [{ title: 'x'.repeat(201) }, 'title', 'title must be at most 200 characters after trimming.'],
    [{ description: undefined }, 'description', 'description is required; provide a string between 1 and 5000 characters after trimming.'],
    [{ description: 42 }, 'description', 'description must be a string between 1 and 5000 characters after trimming.'],
    [{ description: '  ' }, 'description', 'description must contain at least 1 non-whitespace character.'],
    [{ description: 'x'.repeat(5001) }, 'description', 'description must be at most 5000 characters after trimming.'],
    [{ priority: undefined }, 'priority', 'priority is required; provide one of: low, medium, high. There is no default.'],
    [{ priority: 'urgent' }, 'priority', 'priority must be one of: low, medium, high.'],
    [{ priority: null }, 'priority', 'priority must be one of: low, medium, high.'],
    [{ ownerId: 'invalid' }, 'ownerId', 'ownerId must be a valid UUID or null.'],
    [{ ownerId: 42 }, 'ownerId', 'ownerId must be a valid UUID or null.'],
  ])('%j reports %s', (overrides, field, message) => {
    expectIssue(workOrderCreateSchema, { body: { ...order, ...overrides } }, `body.${field}`, message);
  });
  it('preserves valid boundary lengths and optional/null owner assignment', () => {
    const body = { ...order, title: ` ${'x'.repeat(200)} `, description: ` ${'x'.repeat(5000)} ` };
    expect(workOrderCreateSchema.parse({ body }).body).toMatchObject({ title: 'x'.repeat(200), description: 'x'.repeat(5000) });
    expect(workOrderCreateSchema.parse({ body: { ...order, ownerId: null } }).body.ownerId).toBeNull();
    expect(workOrderCreateSchema.parse({ body: { ...order, ownerId: id.toUpperCase() } }).body.ownerId).toBe(id);
  });
  it('requires the assignment field while allowing explicit null', () => {
    expectIssue(workOrderOwnerSchema, { params: { id }, body: {} }, 'body.ownerId', 'ownerId is required; provide a valid UUID or null.');
    expect(workOrderOwnerSchema.parse({ params: { id }, body: { ownerId: null } }).body.ownerId).toBeNull();
  });
  it('lists valid status values for missing and invalid status updates', () => {
    expectIssue(workOrderStatusSchema, { params: { id }, body: {} }, 'body.status', 'status is required; provide one of: open, in_progress, completed, cancelled.');
    expectIssue(workOrderStatusSchema, { params: { id }, body: { status: 'pending' } }, 'body.status', 'status must be one of: open, in_progress, completed, cancelled.');
  });
  it.each([ownerDetailSchema, workOrderDetailSchema])('uses a readable route UUID error', (schema) => {
    expectIssue(schema, { params: { id: 'bad' } }, 'params.id', 'id must be a valid UUID.');
  });
  it.each([undefined, null, [], 'text', 123])('rejects a non-object work-order body: %j', (body) => {
    expectIssue(workOrderCreateSchema, { body }, 'body', 'Request body must be a JSON object with title, description, and priority; ownerId is optional.');
  });
});

describe('helpful query validation', () => {
  it.each(['0', '101', '-1', '1.5', 'abc', '', '1e2', '9'.repeat(400), ['1', '2']])('rejects invalid limit %j consistently', (limit) => {
    for (const schema of [ownerListSchema, workOrderListSchema]) {
      expectIssue(schema, { query: { limit } }, 'query.limit', 'limit must be a whole number from 1 to 100.');
    }
    expectIssue(workOrderHistorySchema, { params: { id }, query: { limit } }, 'query.limit', 'limit must be a whole number from 1 to 100.');
  });
  it('preserves default and boundary limits', () => {
    expect(workOrderListSchema.parse({ query: {} }).query.limit).toBe(20);
    expect(workOrderListSchema.parse({ query: { limit: '1' } }).query.limit).toBe(1);
    expect(workOrderListSchema.parse({ query: { limit: '100' } }).query.limit).toBe(100);
  });
  it('describes valid filters, including unassigned owners', () => {
    expectIssue(workOrderListSchema, { query: { status: 'pending' } }, 'query.status', 'status must be one of: open, in_progress, completed, cancelled.');
    expectIssue(workOrderListSchema, { query: { priority: 'urgent' } }, 'query.priority', 'priority must be one of: low, medium, high.');
    expectIssue(workOrderListSchema, { query: { ownerId: 'bad' } }, 'query.ownerId', "ownerId filter must be a valid UUID or 'unassigned'; omit it to include all owners.");
  });
  it('explains empty, oversized and repeated cursors', () => {
    expectIssue(workOrderListSchema, { query: { cursor: '' } }, 'query.cursor', 'cursor must not be empty; omit it for the first page.');
    expectIssue(workOrderListSchema, { query: { cursor: 'x'.repeat(2049) } }, 'query.cursor', 'cursor must be at most 2048 characters; copy nextCursor from the previous response.');
    expectIssue(workOrderListSchema, { query: { cursor: ['a', 'b'] } }, 'query.cursor', 'cursor must be a single string copied from nextCursor.');
  });
});

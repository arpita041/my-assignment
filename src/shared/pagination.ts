import { z } from 'zod';
import { cursorError, uuidField } from './validation.js';

export const uuid = uuidField('id');
export const pageQuery = {
  limit: z.string({ error: 'limit must be a whole number from 1 to 100.' })
    .regex(/^[1-9]\d*$/, 'limit must be a whole number from 1 to 100.')
    .transform(Number)
    .pipe(z.number({ error: 'limit must be a whole number from 1 to 100.' })
      .int('limit must be a whole number from 1 to 100.')
      .min(1, 'limit must be a whole number from 1 to 100.')
      .max(100, 'limit must be a whole number from 1 to 100.')).default(20),
  cursor: z.string({ error: 'cursor must be a single string copied from nextCursor.' })
    .min(1, 'cursor must not be empty; omit it for the first page.')
    .max(2048, 'cursor must be at most 2048 characters; copy nextCursor from the previous response.').optional(),
};
export interface PagePosition { createdAt: string; id: string }
export interface Page<T> { data: T[]; nextCursor: string | null }
const cursorSchema = z.object({
  v: z.literal(1), scope: z.string(), sort: z.literal('created_at_desc_id_desc'),
  filters: z.record(z.string(), z.string()),
  position: z.object({ createdAt: z.iso.datetime({ precision: 6 }), id: uuid }).strict(),
}).strict();

export function timestamp(column: string): string {
  // Call only with internal SQL identifiers, never request values.
  return `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
}

function sameFilters(a: Record<string, string>, b: Record<string, string>): boolean {
  return Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([key, value]) => b[key] === value);
}

export function decodeCursor(value: string | undefined, scope: string, filters: Record<string, string>): PagePosition | undefined {
  if (value === undefined) return undefined;
  try {
    if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error('Invalid encoding');
    const decoded = cursorSchema.parse(JSON.parse(Buffer.from(value, 'base64url').toString('utf8')));
    if (decoded.scope !== scope || !sameFilters(decoded.filters, filters)) throw new Error('Cursor context mismatch');
    return decoded.position;
  } catch {
    throw cursorError('cursor is invalid or does not match this endpoint and its active filters; copy nextCursor from the previous response and keep the same filters.');
  }
}

export function page<T extends PagePosition>(rows: T[], limit: number, scope: string, filters: Record<string, string>): Page<T> {
  const data = rows.slice(0, limit);
  const last = data.at(-1);
  const nextCursor = rows.length > limit && last ? Buffer.from(JSON.stringify({
    v: 1, scope, sort: 'created_at_desc_id_desc', filters,
    position: { createdAt: last.createdAt, id: last.id },
  })).toString('base64url') : null;
  return { data, nextCursor };
}

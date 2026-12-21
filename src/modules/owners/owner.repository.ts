import { randomUUID } from 'node:crypto';
import type { QueryExecutor } from '../../db/pool.js';
import { timestamp, type PagePosition } from '../../shared/pagination.js';
import type { CreateOwner, Owner, OwnerRepository } from './owner.types.js';

const columns = `id, name, email, ${timestamp('created_at')} AS "createdAt"`;
export class PgOwnerRepository implements OwnerRepository {
  constructor(private readonly db: QueryExecutor) {}
  async create(input: CreateOwner): Promise<Owner> {
    const result = await this.db.query<Owner>(`INSERT INTO owners (id, name, email) VALUES ($1,$2,$3) RETURNING ${columns}`, [randomUUID(), input.name, input.email]);
    return result.rows[0]!;
  }
  async find(id: string): Promise<Owner | undefined> {
    return (await this.db.query<Owner>(`SELECT ${columns} FROM owners WHERE id = $1`, [id])).rows[0];
  }
  async list(limit: number, after?: PagePosition): Promise<Owner[]> {
    const values: unknown[] = [limit + 1];
    const where = after ? 'WHERE (created_at, id) < ($2::timestamptz, $3::uuid)' : '';
    if (after) values.push(after.createdAt, after.id);
    return (await this.db.query<Owner>(`SELECT ${columns} FROM owners ${where} ORDER BY created_at DESC, id DESC LIMIT $1`, values)).rows;
  }
}

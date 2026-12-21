import { randomUUID } from 'node:crypto';
import type { QueryExecutor } from '../../db/pool.js';
import { timestamp, type PagePosition } from '../../shared/pagination.js';
import type { CreateWorkOrder, ListWorkOrders, Status, StatusHistory, WorkOrder, WorkOrderRepository } from './work-order.types.js';

const columns = `id, owner_id AS "ownerId", title, description, priority, status,
  status_version AS "statusVersion", ${timestamp('created_at')} AS "createdAt", ${timestamp('updated_at')} AS "updatedAt"`;
export class PgWorkOrderRepository implements WorkOrderRepository {
  constructor(private readonly db: QueryExecutor) {}
  async create(input: CreateWorkOrder, db: QueryExecutor): Promise<WorkOrder> {
    return (await db.query<WorkOrder>(`INSERT INTO work_orders (id, owner_id, title, description, priority)
      VALUES ($1,$2,$3,$4,$5) RETURNING ${columns}`, [randomUUID(), input.ownerId ?? null, input.title, input.description, input.priority])).rows[0]!;
  }
  async find(id: string, db: QueryExecutor = this.db, lock = false): Promise<WorkOrder | undefined> {
    return (await db.query<WorkOrder>(`SELECT ${columns} FROM work_orders WHERE id = $1 ${lock ? 'FOR UPDATE' : ''}`, [id])).rows[0];
  }
  async list(input: ListWorkOrders, after?: PagePosition): Promise<WorkOrder[]> {
    const values: unknown[] = [];
    const where: string[] = [];
    const bind = (value: unknown): string => { values.push(value); return `$${values.length}`; };
    if (input.status) where.push(`status = ${bind(input.status)}`);
    if (input.priority) where.push(`priority = ${bind(input.priority)}`);
    if (input.ownerId === 'unassigned') where.push('owner_id IS NULL');
    else if (input.ownerId) where.push(`owner_id = ${bind(input.ownerId)}::uuid`);
    if (after) where.push(`(created_at, id) < (${bind(after.createdAt)}::timestamptz, ${bind(after.id)}::uuid)`);
    const limit = bind(input.limit + 1);
    return (await this.db.query<WorkOrder>(`SELECT ${columns} FROM work_orders
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at DESC, id DESC LIMIT ${limit}`, values)).rows;
  }
  async updateStatus(id: string, status: Status, db: QueryExecutor): Promise<WorkOrder> {
    return (await db.query<WorkOrder>(`UPDATE work_orders SET status = $2, status_version = status_version + 1,
      updated_at = clock_timestamp() WHERE id = $1 RETURNING ${columns}`, [id, status])).rows[0]!;
  }
  async updateOwner(id: string, ownerId: string | null): Promise<WorkOrder | undefined> {
    return (await this.db.query<WorkOrder>(`UPDATE work_orders SET owner_id = $2,
      updated_at = clock_timestamp() WHERE id = $1 RETURNING ${columns}`, [id, ownerId])).rows[0];
  }
  async insertHistory(order: WorkOrder, from: Status | null, db: QueryExecutor): Promise<void> {
    await db.query(`INSERT INTO work_order_status_history (id, work_order_id, version, from_status, to_status, changed_at)
      VALUES ($1,$2,$3,$4,$5,$6::timestamptz)`, [randomUUID(), order.id, order.statusVersion, from, order.status, order.updatedAt]);
  }
  async history(id: string, limit: number, afterVersion: number): Promise<StatusHistory[]> {
    return (await this.db.query<StatusHistory>(`SELECT id, work_order_id AS "workOrderId", version,
      from_status AS "fromStatus", to_status AS "toStatus", ${timestamp('changed_at')} AS "changedAt"
      FROM work_order_status_history WHERE work_order_id = $1 AND version > $2 ORDER BY version ASC LIMIT $3`, [id, afterVersion, limit + 1])).rows;
  }
}

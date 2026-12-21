import { z } from 'zod';
import type { Transaction } from '../../db/transaction.js';
import { AppError, notFound } from '../../shared/errors.js';
import { cursorError } from '../../shared/validation.js';
import { decodeCursor, page, type Page } from '../../shared/pagination.js';
import type { CreateWorkOrder, ListWorkOrders, Status, StatusHistory, WorkOrder, WorkOrderRepository } from './work-order.types.js';

export const transitions: Readonly<Record<Status, readonly Status[]>> = {
  open: ['in_progress', 'cancelled'], in_progress: ['completed', 'cancelled'], completed: [], cancelled: [],
};
const historyCursorSchema = z.object({ v: z.literal(1), scope: z.literal('history'), workOrderId: z.uuid(), version: z.number().int().min(0) }).strict();

export class WorkOrderService {
  constructor(private readonly repo: WorkOrderRepository, private readonly transaction: Transaction) {}
  create(input: CreateWorkOrder): Promise<WorkOrder> {
    return this.transaction(async (db) => {
      const order = await this.repo.create(input, db);
      await this.repo.insertHistory(order, null, db);
      return order;
    });
  }
  async detail(id: string): Promise<WorkOrder> {
    const order = await this.repo.find(id);
    if (!order) throw notFound('Work order');
    return order;
  }
  async list(input: ListWorkOrders): Promise<Page<WorkOrder>> {
    const filters: Record<string, string> = {};
    if (input.status) filters.status = input.status;
    if (input.priority) filters.priority = input.priority;
    if (input.ownerId) filters.ownerId = input.ownerId;
    const after = decodeCursor(input.cursor, 'work-orders', filters);
    return page(await this.repo.list(input, after), input.limit, 'work-orders', filters);
  }
  changeStatus(id: string, next: Status): Promise<WorkOrder> {
    return this.transaction(async (db) => {
      const order = await this.repo.find(id, db, true);
      if (!order) throw notFound('Work order');
      if (!transitions[order.status].includes(next)) {
        throw new AppError(409, 'INVALID_TRANSITION', `Cannot transition from ${order.status} to ${next}`);
      }
      const updated = await this.repo.updateStatus(id, next, db);
      await this.repo.insertHistory(updated, order.status, db);
      return updated;
    });
  }
  async changeOwner(id: string, ownerId: string | null): Promise<WorkOrder> {
    const order = await this.repo.updateOwner(id, ownerId);
    if (!order) throw notFound('Work order');
    return order;
  }
  async history(id: string, limit: number, cursor?: string): Promise<Page<StatusHistory>> {
    let afterVersion = -1;
    if (cursor !== undefined) {
      try {
        if (!/^[A-Za-z0-9_-]+$/.test(cursor)) throw new Error('Invalid encoding');
        const parsed = historyCursorSchema.parse(JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')));
        if (parsed.workOrderId !== id) throw new Error('Wrong work order');
        afterVersion = parsed.version;
      } catch {
        throw cursorError('cursor is invalid for this status history; copy nextCursor from the history response for the same work order.');
      }
    }
    await this.detail(id);
    const rows = await this.repo.history(id, limit, afterVersion);
    const data = rows.slice(0, limit);
    const last = data.at(-1);
    return { data, nextCursor: rows.length > limit && last ? Buffer.from(JSON.stringify({ v: 1, scope: 'history', workOrderId: id, version: last.version })).toString('base64url') : null };
  }
}

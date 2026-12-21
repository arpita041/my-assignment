import type { z } from 'zod';
import type { QueryExecutor } from '../../db/pool.js';
import type { PagePosition } from '../../shared/pagination.js';
import type { prioritySchema, statusSchema, workOrderCreateSchema, workOrderListSchema } from './work-order.schemas.js';

export type Status = z.output<typeof statusSchema>;
export type Priority = z.output<typeof prioritySchema>;
export interface WorkOrder {
  id: string; ownerId: string | null; title: string; description: string;
  priority: Priority; status: Status; statusVersion: number; createdAt: string; updatedAt: string;
}
export interface StatusHistory {
  id: string; workOrderId: string; version: number; fromStatus: Status | null; toStatus: Status; changedAt: string;
}
export type CreateWorkOrder = z.output<typeof workOrderCreateSchema>['body'];
export type ListWorkOrders = z.output<typeof workOrderListSchema>['query'];
export interface WorkOrderRepository {
  create(input: CreateWorkOrder, db: QueryExecutor): Promise<WorkOrder>;
  find(id: string, db?: QueryExecutor, lock?: boolean): Promise<WorkOrder | undefined>;
  list(input: ListWorkOrders, after?: PagePosition): Promise<WorkOrder[]>;
  updateStatus(id: string, status: Status, db: QueryExecutor): Promise<WorkOrder>;
  updateOwner(id: string, ownerId: string | null): Promise<WorkOrder | undefined>;
  insertHistory(order: WorkOrder, from: Status | null, db: QueryExecutor): Promise<void>;
  history(id: string, limit: number, afterVersion: number): Promise<StatusHistory[]>;
}

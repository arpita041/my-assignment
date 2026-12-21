import { Router } from 'express';
import { route } from '../../shared/route.js';
import type { WorkOrderController } from './work-order.controller.js';
import { workOrderCreateSchema, workOrderDetailSchema, workOrderHistorySchema, workOrderListSchema, workOrderOwnerSchema, workOrderStatusSchema } from './work-order.schemas.js';

export function workOrderRoutes(controller: WorkOrderController): Router {
  const router = Router();
  router.post('/', route(workOrderCreateSchema, controller.create));
  router.get('/', route(workOrderListSchema, controller.list));
  router.get('/:id', route(workOrderDetailSchema, controller.detail));
  router.patch('/:id/status', route(workOrderStatusSchema, controller.changeStatus));
  router.patch('/:id/owner', route(workOrderOwnerSchema, controller.changeOwner));
  router.get('/:id/history', route(workOrderHistorySchema, controller.history));
  return router;
}

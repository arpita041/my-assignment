import type { Response } from 'express';
import type { z } from 'zod';
import type { workOrderCreateSchema, workOrderDetailSchema, workOrderHistorySchema, workOrderListSchema, workOrderOwnerSchema, workOrderStatusSchema } from './work-order.schemas.js';
import type { WorkOrderService } from './work-order.service.js';

export class WorkOrderController {
  constructor(private readonly service: WorkOrderService) {}
  create = async (input: z.output<typeof workOrderCreateSchema>, res: Response): Promise<void> => {
    const order = await this.service.create(input.body);
    res.location(`/work-orders/${order.id}`).status(201).json(order);
  };
  list = async (input: z.output<typeof workOrderListSchema>, res: Response): Promise<void> => {
    res.json(await this.service.list(input.query));
  };
  detail = async (input: z.output<typeof workOrderDetailSchema>, res: Response): Promise<void> => {
    res.json(await this.service.detail(input.params.id));
  };
  changeStatus = async (input: z.output<typeof workOrderStatusSchema>, res: Response): Promise<void> => {
    res.json(await this.service.changeStatus(input.params.id, input.body.status));
  };
  changeOwner = async (input: z.output<typeof workOrderOwnerSchema>, res: Response): Promise<void> => {
    res.json(await this.service.changeOwner(input.params.id, input.body.ownerId));
  };
  history = async (input: z.output<typeof workOrderHistorySchema>, res: Response): Promise<void> => {
    res.json(await this.service.history(input.params.id, input.query.limit, input.query.cursor));
  };
}

import { randomUUID } from 'node:crypto';
import express from 'express';
import type { Pool } from 'pg';
import { transactionFor } from './db/transaction.js';
import { OwnerController } from './modules/owners/owner.controller.js';
import { PgOwnerRepository } from './modules/owners/owner.repository.js';
import { ownerRoutes } from './modules/owners/owner.routes.js';
import { OwnerService } from './modules/owners/owner.service.js';
import { WorkOrderController } from './modules/work-orders/work-order.controller.js';
import { PgWorkOrderRepository } from './modules/work-orders/work-order.repository.js';
import { workOrderRoutes } from './modules/work-orders/work-order.routes.js';
import { WorkOrderService } from './modules/work-orders/work-order.service.js';
import { errorHandler } from './shared/error-handler.js';
import { notFound } from './shared/errors.js';

export function createApp(pool: Pool): express.Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('query parser', 'simple');
  app.use((_req, res, next) => {
    const requestId = randomUUID();
    res.locals.requestId = requestId;
    res.setHeader('X-Request-Id', requestId);
    next();
  });
  app.use(express.json({ limit: '32kb' }));
  app.use('/owners', ownerRoutes(new OwnerController(new OwnerService(new PgOwnerRepository(pool)))));
  app.use('/work-orders', workOrderRoutes(new WorkOrderController(new WorkOrderService(new PgWorkOrderRepository(pool), transactionFor(pool)))));
  app.use(() => { throw notFound('Route'); });
  app.use(errorHandler);
  return app;
}

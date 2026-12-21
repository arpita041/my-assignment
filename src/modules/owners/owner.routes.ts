import { Router } from 'express';
import { route } from '../../shared/route.js';
import type { OwnerController } from './owner.controller.js';
import { ownerCreateSchema, ownerDetailSchema, ownerListSchema } from './owner.schemas.js';

export function ownerRoutes(controller: OwnerController): Router {
  const router = Router();
  router.post('/', route(ownerCreateSchema, controller.create));
  router.get('/', route(ownerListSchema, controller.list));
  router.get('/:id', route(ownerDetailSchema, controller.detail));
  return router;
}

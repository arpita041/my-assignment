import type { Response } from 'express';
import type { z } from 'zod';
import type { ownerCreateSchema, ownerDetailSchema, ownerListSchema } from './owner.schemas.js';
import type { OwnerService } from './owner.service.js';

export class OwnerController {
  constructor(private readonly service: OwnerService) {}
  create = async (input: z.output<typeof ownerCreateSchema>, res: Response): Promise<void> => {
    const owner = await this.service.create(input.body);
    res.location(`/owners/${owner.id}`).status(201).json(owner);
  };
  detail = async (input: z.output<typeof ownerDetailSchema>, res: Response): Promise<void> => {
    res.json(await this.service.detail(input.params.id));
  };
  list = async (input: z.output<typeof ownerListSchema>, res: Response): Promise<void> => {
    res.json(await this.service.list(input.query));
  };
}

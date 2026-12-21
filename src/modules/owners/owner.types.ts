import type { z } from 'zod';
import type { ownerCreateSchema, ownerListSchema } from './owner.schemas.js';
import type { PagePosition } from '../../shared/pagination.js';

export interface Owner { id: string; name: string; email: string; createdAt: string }
export type CreateOwner = z.output<typeof ownerCreateSchema>['body'];
export type ListOwners = z.output<typeof ownerListSchema>['query'];
export interface OwnerRepository {
  create(input: CreateOwner): Promise<Owner>;
  find(id: string): Promise<Owner | undefined>;
  list(limit: number, after?: PagePosition): Promise<Owner[]>;
}

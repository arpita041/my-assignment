import { notFound } from '../../shared/errors.js';
import { decodeCursor, page, type Page } from '../../shared/pagination.js';
import type { CreateOwner, ListOwners, Owner, OwnerRepository } from './owner.types.js';

export class OwnerService {
  constructor(private readonly repo: OwnerRepository) {}
  create(input: CreateOwner): Promise<Owner> { return this.repo.create(input); }
  async detail(id: string): Promise<Owner> {
    const owner = await this.repo.find(id);
    if (!owner) throw notFound('Owner');
    return owner;
  }
  async list(input: ListOwners): Promise<Page<Owner>> {
    const after = decodeCursor(input.cursor, 'owners', {});
    return page(await this.repo.list(input.limit, after), input.limit, 'owners', {});
  }
}

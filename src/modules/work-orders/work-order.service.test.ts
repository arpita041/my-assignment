import { describe, expect, it, vi } from 'vitest';
import type { QueryExecutor } from '../../db/pool.js';
import type { Transaction } from '../../db/transaction.js';
import { WorkOrderService } from './work-order.service.js';
import type { Status, WorkOrder, WorkOrderRepository } from './work-order.types.js';

const order: WorkOrder = {
  id: '00000000-0000-4000-8000-000000000001', ownerId: null,
  title: 'Repair pump', description: 'Replace seal', priority: 'high', status: 'open', statusVersion: 0,
  createdAt: '2026-01-01T00:00:00.000001Z', updatedAt: '2026-01-01T00:00:00.000001Z',
};
function setup(status: Status = 'open') {
  const db: QueryExecutor = { query: vi.fn() };
  const repo = {
    create: vi.fn<WorkOrderRepository['create']>().mockResolvedValue(order),
    find: vi.fn<WorkOrderRepository['find']>().mockResolvedValue({ ...order, status }),
    list: vi.fn<WorkOrderRepository['list']>().mockResolvedValue([]),
    updateStatus: vi.fn<WorkOrderRepository['updateStatus']>().mockImplementation(async (_id, next) => ({ ...order, status: next, statusVersion: 1 })),
    updateOwner: vi.fn<WorkOrderRepository['updateOwner']>().mockResolvedValue(order),
    insertHistory: vi.fn<WorkOrderRepository['insertHistory']>().mockResolvedValue(undefined),
    history: vi.fn<WorkOrderRepository['history']>().mockResolvedValue([]),
  } satisfies WorkOrderRepository;
  const transaction: Transaction = async (operation) => operation(db);
  return { db, repo, service: new WorkOrderService(repo, transaction) };
}

const statuses: Status[] = ['open', 'in_progress', 'completed', 'cancelled'];
// Independent expected pairs ensure changing the implementation matrix breaks the tests.
const allowed = new Set(['open:in_progress', 'open:cancelled', 'in_progress:completed', 'in_progress:cancelled']);
describe('status transition rules', () => {
  for (const from of statuses) for (const to of statuses) {
    it(`${from} → ${to}`, async () => {
      const { service, repo, db } = setup(from);
      if (allowed.has(`${from}:${to}`)) {
        await expect(service.changeStatus(order.id, to)).resolves.toMatchObject({ status: to });
        expect(repo.find).toHaveBeenCalledWith(order.id, db, true);
        expect(repo.insertHistory).toHaveBeenCalledWith(expect.objectContaining({ status: to }), from, db);
      } else {
        await expect(service.changeStatus(order.id, to)).rejects.toMatchObject({ status: 409, code: 'INVALID_TRANSITION' });
        expect(repo.updateStatus).not.toHaveBeenCalled();
        expect(repo.insertHistory).not.toHaveBeenCalled();
      }
    });
  }
  it('returns 404 before checking transitions for an unknown order', async () => {
    const { service, repo } = setup();
    repo.find.mockResolvedValue(undefined);
    await expect(service.changeStatus(order.id, 'open')).rejects.toMatchObject({ status: 404 });
  });
});

describe('work order service', () => {
  it('creates the initial history entry on the same transaction client', async () => {
    const { service, repo, db } = setup();
    const input = { title: order.title, description: order.description, priority: order.priority };
    await service.create(input);
    expect(repo.create).toHaveBeenCalledWith(input, db);
    expect(repo.insertHistory).toHaveBeenCalledWith(order, null, db);
  });
  it('propagates history failure to the transaction boundary', async () => {
    const { service, repo } = setup();
    repo.insertHistory.mockRejectedValue(new Error('History failed'));
    await expect(service.changeStatus(order.id, 'in_progress')).rejects.toThrow('History failed');
  });
  it('returns 404 for detail and assignment on missing orders', async () => {
    const { service, repo } = setup();
    repo.find.mockResolvedValue(undefined);
    repo.updateOwner.mockResolvedValue(undefined);
    await expect(service.detail(order.id)).rejects.toMatchObject({ status: 404 });
    await expect(service.changeOwner(order.id, null)).rejects.toMatchObject({ status: 404 });
  });
  it('rejects invalid cursors before querying the repository', async () => {
    const { service, repo } = setup();
    await expect(service.list({ limit: 20, cursor: 'bad!' })).rejects.toMatchObject({
      issues: [expect.objectContaining({ path: ['query', 'cursor'], message: expect.stringContaining('keep the same filters') })],
    });
    expect(repo.list).not.toHaveBeenCalled();
  });
});

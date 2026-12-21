import { describe, expect, it, vi } from 'vitest';
import { Pool } from 'pg';
import { transactionFor } from './transaction.js';

// Use a real Pool object and replace only connection acquisition; no database needed.
function setup(failingStatement?: string) {
  const query = vi.fn(async (sql: string) => {
    if (sql === failingStatement) throw new Error('Connection failed');
    return { rows: [] };
  });
  const release = vi.fn();
  const pool = new Pool();
  vi.spyOn(pool, 'connect').mockResolvedValue({ query, release } as unknown as Awaited<ReturnType<Pool['connect']>>);
  return { query, release, run: transactionFor(pool) };
}
describe('transaction lifecycle', () => {
  it('commits successful operations and releases the client', async () => {
    const { run, query, release } = setup();
    await expect(run(async () => 42)).resolves.toBe(42);
    expect(query.mock.calls.map(([sql]) => sql)).toEqual(['BEGIN', 'COMMIT']);
    expect(release).toHaveBeenCalledWith(false);
  });
  it('rolls back failures and preserves the original error', async () => {
    const { run, query, release } = setup();
    const original = new Error('Operation failed');
    await expect(run(async () => { throw original; })).rejects.toBe(original);
    expect(query.mock.calls.map(([sql]) => sql)).toEqual(['BEGIN', 'ROLLBACK']);
    expect(release).toHaveBeenCalledWith(false);
  });
  it('discards a broken client when rollback fails', async () => {
    const { run, release } = setup('ROLLBACK');
    const original = new Error('Operation failed');
    await expect(run(async () => { throw original; })).rejects.toBe(original);
    expect(release).toHaveBeenCalledWith(true);
  });
  it('attempts rollback after commit failure', async () => {
    const { run, query, release } = setup('COMMIT');
    await expect(run(async () => 42)).rejects.toThrow('Connection failed');
    expect(query.mock.calls.map(([sql]) => sql)).toEqual(['BEGIN', 'COMMIT', 'ROLLBACK']);
    expect(release).toHaveBeenCalledWith(false);
  });
});

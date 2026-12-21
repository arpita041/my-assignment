import type { Pool } from 'pg';
import type { QueryExecutor } from './pool.js';

export type Transaction = <T>(operation: (client: QueryExecutor) => Promise<T>) => Promise<T>;

export function transactionFor(pool: Pool): Transaction {
  return async (operation) => {
    const client = await pool.connect();
    let discard = false;
    try {
      await client.query('BEGIN');
      const result = await operation(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch {
        discard = true;
      }
      throw error;
    } finally {
      client.release(discard);
    }
  };
}

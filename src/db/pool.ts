import { Pool } from 'pg';

export type QueryExecutor = Pick<Pool, 'query'>;

export function createPool(connectionString: string, options: { searchPath?: string } = {}): Pool {
  const pool = new Pool({
    connectionString,
    max: 10,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 30000,
    ...(options.searchPath ? { options: `-c search_path=${options.searchPath}` } : {}),
  });
  pool.on('error', (error) => console.error('Idle PostgreSQL connection error', error));
  return pool;
}

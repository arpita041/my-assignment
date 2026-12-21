import { createApp } from './app.js';
import { createPool } from './db/pool.js';

async function main(): Promise<void> {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
  const port = Number(process.env.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be an integer from 1 to 65535');
  const pool = createPool(process.env.DATABASE_URL);
  try {
    await pool.query('SELECT 1');
  } catch (error) {
    await pool.end();
    throw error;
  }
  const server = createApp(pool).listen(port, () => console.log(`Listening on port ${port}`));
  server.on('error', (error) => {
    console.error('HTTP server error', error);
    void pool.end().finally(() => { process.exitCode = 1; });
  });
  let stopping = false;
  const shutdown = (): void => {
    if (stopping) return;
    stopping = true;
    const timeout = setTimeout(() => process.exit(1), 10000);
    timeout.unref();
    server.close(() => {
      void pool.end().then(() => clearTimeout(timeout)).catch((error: unknown) => {
        console.error('Shutdown failed', error);
        process.exitCode = 1;
      });
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
main().catch((error: unknown) => { console.error('Startup failed', error); process.exitCode = 1; });

import { Pool, neon, type PoolClient } from '@neondatabase/serverless';
import { ensureServerEnv } from './env';

ensureServerEnv();

const useTestDatabase =
  process.env.NODE_ENV === 'test' && Boolean(process.env.TEST_DATABASE_URL);
const connectionString = useTestDatabase
  ? process.env.TEST_DATABASE_URL
  : process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error('DATABASE_URL is not set');
}

export const sql = neon(connectionString);

let sharedPool: Pool | null = null;

function getPool(): Pool {
  if (!sharedPool) {
    sharedPool = new Pool({ connectionString });
  }
  return sharedPool;
}

export async function withTransaction<T>(
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // Ignore rollback error
    }
    throw err;
  } finally {
    client.release();
  }
}

export async function checkDatabaseHealth() {
  const rows = await sql`SELECT 1 AS ok, current_database() AS database`;
  return rows[0] as { ok: number; database: string };
}

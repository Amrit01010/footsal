import { neon } from '@neondatabase/serverless';
import { ensureServerEnv } from './env';

ensureServerEnv();

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL is not set');
}

export const sql = neon(process.env.DATABASE_URL);

export async function checkDatabaseHealth() {
  const rows = await sql`SELECT 1 AS ok, current_database() AS database`;
  return rows[0] as { ok: number; database: string };
}

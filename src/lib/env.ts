/**
 * Loads `.env.local` on the server when running outside a platform that
 * injects environment variables automatically (e.g. `srvx --prod`).
 */
let loaded = false;

export function ensureServerEnv(): void {
  if (loaded || typeof process === 'undefined') {
    return;
  }
  loaded = true;
  if (!process.env.DATABASE_URL && typeof process.loadEnvFile === 'function') {
    try {
      process.loadEnvFile('.env.local');
    } catch {
      // Ignore if .env.local is absent (e.g. production env already injected).
    }
  }
}

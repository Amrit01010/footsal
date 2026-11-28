import { createFileRoute } from '@tanstack/react-router';
import { checkDatabaseHealth } from '../../lib/db';
import { ensureServerEnv } from '../../lib/env';
import { assetsBucket } from '../../lib/storage';

export const Route = createFileRoute('/api/health')({
  server: {
    handlers: {
      GET: async () => {
        ensureServerEnv();

        const db = await checkDatabaseHealth();

        const probeKey = `healthchecks/probe-${Date.now()}.txt`;
        await assetsBucket.upload(probeKey, 'neon-storage-ok', {
          contentType: 'text/plain',
        });
        const exists = await assetsBucket.exists(probeKey);
        const presignedUrl = await assetsBucket.url(probeKey, {
          expiresIn: 60,
        });
        const downloaded = await assetsBucket.download(probeKey);
        const content = await downloaded.text();
        await assetsBucket.delete(probeKey);

        const authBaseUrl = process.env.NEON_AUTH_BASE_URL;
        const jwksRes = await fetch(`${authBaseUrl}/.well-known/jwks.json`);
        const jwksOk = jwksRes.ok;
        const jwks = (await jwksRes.json()) as { keys?: unknown[] };

        return Response.json({
          ok: db.ok === 1 && exists && content === 'neon-storage-ok' && jwksOk,
          postgres: db,
          storage: {
            bucket: 'assets',
            exists,
            content,
            presignedUrlGenerated: Boolean(presignedUrl),
          },
          auth: {
            jwksOk,
            keyCount: Array.isArray(jwks.keys) ? jwks.keys.length : 0,
          },
        });
      },
    },
  },
});

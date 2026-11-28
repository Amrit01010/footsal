import { createFileRoute } from '@tanstack/react-router';
import { ensureServerEnv } from '../../../lib/env';

async function proxyAuthRequest(request: Request, splat: string) {
  ensureServerEnv();

  const authBaseUrl = process.env.NEON_AUTH_BASE_URL;
  if (!authBaseUrl) {
    return Response.json(
      { error: 'NEON_AUTH_BASE_URL is not configured' },
      { status: 500 },
    );
  }

  const incomingUrl = new URL(request.url);
  const proto =
    request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim() ||
    incomingUrl.protocol.replace(':', '');
  const host =
    request.headers.get('x-forwarded-host')?.split(',')[0]?.trim() ||
    request.headers.get('host') ||
    incomingUrl.host;
  const publicOrigin = `${proto}://${host}`;

  const targetPath = splat ? `/${splat.replace(/^\/+/, '')}` : '';
  const targetUrl = new URL(`${authBaseUrl}${targetPath}${incomingUrl.search}`);

  const forwardHeaders = new Headers();
  for (const [key, value] of request.headers.entries()) {
    const lower = key.toLowerCase();
    if (
      lower === 'host' ||
      lower === 'connection' ||
      lower === 'content-length' ||
      lower === 'transfer-encoding' ||
      lower === 'keep-alive' ||
      lower === 'te' ||
      lower === 'trailer' ||
      lower === 'upgrade' ||
      lower === 'proxy-connection' ||
      lower === 'x-forwarded-host' ||
      lower === 'x-forwarded-proto' ||
      lower === 'x-forwarded-for' ||
      lower === 'forwarded' ||
      lower.startsWith('x-vercel-')
    ) {
      continue;
    }
    forwardHeaders.set(key, value);
  }
  forwardHeaders.set('origin', publicOrigin);

  const method = request.method.toUpperCase();
  const body =
    method === 'GET' || method === 'HEAD'
      ? undefined
      : await request.arrayBuffer();

  const upstream = await fetch(targetUrl, {
    method,
    headers: forwardHeaders,
    body,
    redirect: 'manual',
  });

  const responseHeaders = new Headers();
  for (const [key, value] of upstream.headers.entries()) {
    const lower = key.toLowerCase();
    if (
      lower === 'set-cookie' ||
      lower === 'content-encoding' ||
      lower === 'content-length' ||
      lower === 'transfer-encoding'
    ) {
      continue;
    }
    responseHeaders.set(key, value);
  }

  for (const rawCookie of upstream.headers.getSetCookie()) {
    const firstPartyCookie = rawCookie
      .replace(/;\s*Domain=[^;]*/gi, '')
      .replace(/;\s*Partitioned/gi, '')
      .replace(/;\s*SameSite=None/gi, '; SameSite=Lax');
    responseHeaders.append('set-cookie', firstPartyCookie);
  }

  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: responseHeaders,
  });
}

export const Route = createFileRoute('/api/auth/$')({
  server: {
    handlers: {
      GET: async ({ request, params }) => proxyAuthRequest(request, params._splat ?? ''),
      POST: async ({ request, params }) => proxyAuthRequest(request, params._splat ?? ''),
      PUT: async ({ request, params }) => proxyAuthRequest(request, params._splat ?? ''),
      PATCH: async ({ request, params }) => proxyAuthRequest(request, params._splat ?? ''),
      DELETE: async ({ request, params }) => proxyAuthRequest(request, params._splat ?? ''),
    },
  },
});

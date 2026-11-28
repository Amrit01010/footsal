import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, constants as zlibConstants, gzip } from 'node:zlib';
import { serve } from 'srvx';
import serverEntry from './dist/server/index.js';

const compressBrotli = promisify(brotliCompress);
const compressGzip = promisify(gzip);

const CLIENT_DIR = path.resolve('dist/client');
const COMPRESSIBLE_RE =
  /^(text\/|application\/(javascript|json|xml|wasm)|image\/svg\+xml)/i;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ico': 'image/x-icon',
};

const staticCache = new Map();

function resolveStaticFile(pathname) {
  const safePath = path.normalize(pathname).replace(/^(\.\.[/\\])+/, '');
  const fullPath = path.join(CLIENT_DIR, safePath);
  if (!fullPath.startsWith(CLIENT_DIR)) return null;
  try {
    const stat = fs.statSync(fullPath);
    if (!stat.isFile()) return null;
    const ext = path.extname(fullPath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    const isHashedAsset = pathname.startsWith('/assets/');
    return { fullPath, stat, contentType, isHashedAsset };
  } catch {
    return null;
  }
}

async function compressBody(bytes, acceptEncoding, contentType) {
  if (!COMPRESSIBLE_RE.test(contentType) || bytes.byteLength < 1024) {
    return { body: bytes, encoding: null };
  }
  if (acceptEncoding.includes('br')) {
    const body = await compressBrotli(bytes, {
      params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 4 },
    });
    return { body, encoding: 'br' };
  }
  if (acceptEncoding.includes('gzip')) {
    const body = await compressGzip(bytes, { level: 6 });
    return { body, encoding: 'gzip' };
  }
  return { body: bytes, encoding: null };
}

const port = Number(process.env.PORT || 3000);

serve({
  port,
  async fetch(request) {
    const url = new URL(request.url);
    const acceptEncoding = request.headers.get('accept-encoding') || '';

    if (request.method === 'GET' || request.method === 'HEAD') {
      const staticFile = resolveStaticFile(url.pathname);
      if (staticFile) {
        const etag = `"${staticFile.stat.size.toString(16)}-${Math.floor(staticFile.stat.mtimeMs).toString(16)}"`;
        const cacheControl = staticFile.isHashedAsset
          ? 'public, max-age=31536000, immutable'
          : 'public, max-age=3600';

        if (request.headers.get('if-none-match') === etag) {
          return new Response(null, {
            status: 304,
            headers: { ETag: etag, 'Cache-Control': cacheControl },
          });
        }

        let cached = staticCache.get(staticFile.fullPath);
        if (!cached || cached.etag !== etag) {
          const raw = fs.readFileSync(staticFile.fullPath);
          cached = { etag, raw };
          if (raw.byteLength <= 2 * 1024 * 1024) {
            staticCache.set(staticFile.fullPath, cached);
          }
        }

        const { body, encoding } = await compressBody(
          cached.raw,
          acceptEncoding,
          staticFile.contentType,
        );
        const headers = new Headers({
          'Content-Type': staticFile.contentType,
          'Cache-Control': cacheControl,
          ETag: etag,
          Vary: 'Accept-Encoding',
        });
        if (encoding) headers.set('Content-Encoding', encoding);

        return new Response(request.method === 'HEAD' ? null : body, {
          status: 200,
          headers,
        });
      }
    }

    let ssrResponse;
    try {
      ssrResponse = await serverEntry.fetch(request);
    } catch (err) {
      if (
        request.signal?.aborted ||
        err?.code === 'ECONNRESET' ||
        err?.name === 'AbortError'
      ) {
        return new Response(null, { status: 499 });
      }
      throw err;
    }
    const contentType = ssrResponse.headers.get('content-type') || '';
    const headers = new Headers(ssrResponse.headers);

    if (!headers.has('Cache-Control')) {
      if (url.pathname === '/' || url.pathname === '/book') {
        headers.set(
          'Cache-Control',
          'public, max-age=30, stale-while-revalidate=120',
        );
      } else {
        headers.set('Cache-Control', 'private, no-cache');
      }
    }

    if (
      ssrResponse.body &&
      COMPRESSIBLE_RE.test(contentType) &&
      !headers.has('Content-Encoding')
    ) {
      const raw = Buffer.from(await ssrResponse.arrayBuffer());
      const { body, encoding } = await compressBody(
        raw,
        acceptEncoding,
        contentType,
      );
      headers.set('Vary', 'Accept-Encoding');
      headers.delete('content-length');
      if (encoding) headers.set('Content-Encoding', encoding);
      return new Response(body, {
        status: ssrResponse.status,
        statusText: ssrResponse.statusText,
        headers,
      });
    }

    return new Response(ssrResponse.body, {
      status: ssrResponse.status,
      statusText: ssrResponse.statusText,
      headers,
    });
  },
});

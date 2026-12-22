import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { createAviationHandler } from './aviationPreview';
import { hostedBilling } from './hostedBilling';
import { stripeBillingState } from './stripeBillingState';
import { createStripeHandler } from './stripePreview';

const env = process.env as Record<string, string>;
const configuration = stripeBillingState(env, null);
const billing = hostedBilling(env, configuration);
if (env.VITE_PREMIUM_HOSTED !== 'true' || !env.VITE_PRIVATE_PREVIEW_EMAIL ||
    !env.VITE_SUPABASE_URL?.startsWith('https://') || !env.VITE_SUPABASE_PUBLISHABLE_KEY) {
  throw new Error('Configure hosted Premium and its Supabase project before starting this server.');
}
if (!billing.ready) throw new Error('Configure Stripe and the Supabase billing secret before starting hosted Premium.');
if (env.PREMIUM_ACCESS === 'public' && (!billing.publicOffers || env.VITE_PREMIUM_PUBLIC !== 'true' || !env.PREMIUM_SITE_URL?.startsWith('https://') ||
    !env.FLYITALYADSB_API_KEY || !env.SUPABASE_PREMIUM_CACHE_SECRET_KEY)) {
  throw new Error('Public Premium requires live billing, a secure site URL, and the aviation provider and cache.');
}

const checkout = createStripeHandler(env, configuration, billing);
const aviation = createAviationHandler(env, billing.hasPremium, billing.eligible);
const contentRoot = resolve('dist');
const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png',
  '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.mp3': 'audio/mpeg', '.txt': 'text/plain', '.xml': 'application/xml',
};

const server = createServer(async (req, res) => {
  try {
    if (!billing.publicOffers) res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    const url = new URL(req.url ?? '/', 'http://localhost');
    for (const [prefix, service] of [['/__preview/checkout', checkout], ['/__preview/aviation', aviation]] as const) {
      if (!url.pathname.startsWith(prefix + '/')) continue;
      req.url = url.pathname.slice(prefix.length) + url.search;
      await service.handle(req, res);
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405).end();
      return;
    }
    const pathname = decodeURIComponent(url.pathname);
    if (pathname.startsWith('//') || pathname.includes('\\') || /[\x00-\x1f]/.test(pathname)) {
      res.writeHead(404).end();
      return;
    }
    const path = resolve(contentRoot, '.' + pathname);
    if (path !== contentRoot && !path.startsWith(contentRoot + sep)) {
      res.writeHead(404).end();
      return;
    }
    const info = await stat(path);
    if (info.isDirectory() && !pathname.endsWith('/')) {
      res.writeHead(308, { Location: encodeURI(pathname) + '/' + url.search }).end();
      return;
    }
    const file = info.isDirectory() ? resolve(path, 'index.html') : path;
    const details = info.isDirectory() ? await stat(file) : info;
    if (!details.isFile()) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, {
      'Content-Type': types[extname(file)] ?? 'application/octet-stream',
      'Content-Length': details.size,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    });
    if (req.method === 'HEAD') res.end();
    else createReadStream(file).on('error', () => res.destroy()).pipe(res);
  } catch (cause) {
    if (!res.headersSent) {
      const missing = (cause as NodeJS.ErrnoException).code === 'ENOENT';
      res.writeHead(missing ? 404 : 500, { 'Cache-Control': 'no-store' }).end();
    } else res.destroy();
  }
});

server.on('close', aviation.close);
aviation.start();
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => server.close());
server.listen(Number(env.PORT || 3000), '0.0.0.0');

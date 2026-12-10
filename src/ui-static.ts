import { readFile } from 'node:fs/promises';
import type { ServerResponse } from 'node:http';

const mime = {
  html: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  woff2: 'font/woff2',
  woff: 'font/woff',
} as const;

export async function serveUi(pathname: string, method: string | undefined, res: ServerResponse) {
  if (method !== 'GET' && method !== 'HEAD') return false;
  const asset = /^\/assets\/[\w-]+\.(css|js|woff2?)$/.exec(pathname);
  if (pathname !== '/' && !asset) return false;

  const file = pathname === '/' ? 'index.html' : pathname.slice(1);
  try {
    const body = await readFile(new URL(`../ui/dist/${file}`, import.meta.url));
    res.writeHead(200, {
      'Content-Type': mime[(asset?.[1] ?? 'html') as keyof typeof mime],
      'Content-Length': body.byteLength,
      'Cache-Control': asset ? 'public, max-age=31536000, immutable' : 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(method === 'HEAD' ? undefined : body);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

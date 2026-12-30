import type { Context, Next } from 'hono';
import { getSupabase } from '../db/supabase';
import type { Env } from '../types';

const BLOCKED_QUERY_PARAMS = new Set(['utm_source', 'utm_medium', 'utm_campaign', 'fbclid', 'gclid', 'ref']);

export async function seoMiddleware(c: Context<{ Bindings: Env }>, next: Next) {
  const url = new URL(c.req.url);
  const path = url.pathname;

  // 1. Enforce HTTPS in production (skip localhost/127.0.0.1)
  if (
    url.protocol === 'http:' &&
    url.hostname !== 'localhost' &&
    url.hostname !== '127.0.0.1'
  ) {
    url.protocol = 'https:';
    return c.redirect(url.toString(), 301);
  }

  // 2. Trailing slash normalization (except '/') to prevent duplicate URLs
  if (path.length > 1 && path.endsWith('/')) {
    url.pathname = path.slice(0, -1);
    return c.redirect(url.toString(), 301);
  }

  // 3. Strip tracking params (utm_*, fbclid, etc.) via 301 canonical redirect on public GET routes
  if (c.req.method === 'GET' && !path.startsWith('/admin') && !path.startsWith('/api')) {
    let changed = false;
    for (const key of Array.from(url.searchParams.keys())) {
      if (BLOCKED_QUERY_PARAMS.has(key.toLowerCase())) {
        url.searchParams.delete(key);
        changed = true;
      }
    }
    if (changed) {
      return c.redirect(url.toString(), 301);
    }
  }

  // 4. DB-backed 301 / 302 / 410 Redirect Engine (for public routes)
  if (!path.startsWith('/admin') && !path.startsWith('/api') && !path.startsWith('/sitemap')) {
    try {
      const sb = getSupabase(c.env);
      const { data: rule } = await sb
        .from('seo_redirects')
        .select('id, target_url, status_code, hits')
        .eq('source_path', path)
        .maybeSingle();

      if (rule) {
        c.executionCtx.waitUntil(
          Promise.resolve(
            sb.from('seo_redirects').update({ hits: (rule.hits || 0) + 1 }).eq('id', rule.id)
          )
        );

        if (rule.status_code === 410) {
          c.header('X-Robots-Tag', 'noindex, nofollow');
          return c.html(
            '<!DOCTYPE html><html><head><title>410 Gone</title><meta name="robots" content="noindex"></head><body style="background:#0b0b0f;color:#fff;font-family:sans-serif;padding:40px;text-align:center;"><h1>410 Gone</h1><p>This content has been permanently removed.</p><a href="/" style="color:#e11d48;">Return Home</a></body></html>',
            410
          );
        }

        if (rule.target_url) {
          return c.redirect(rule.target_url, rule.status_code as 301 | 302);
        }
      }
    } catch {
      // Fail-open if redirect check hits transient error
    }
  }

  await next();

  // 5. Prevent accidental indexing of admin, login, api, search, or filtered query URLs
  const hasFilterParams =
    url.searchParams.has('sort') ||
    url.searchParams.has('filter') ||
    url.searchParams.has('duration');

  if (
    path.startsWith('/admin') ||
    path.startsWith('/login') ||
    path.startsWith('/api') ||
    path === '/search' ||
    hasFilterParams
  ) {
    c.header('X-Robots-Tag', 'noindex, nofollow, noarchive');
  }

  // 6. Enterprise Security & Caching Headers
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('X-Frame-Options', 'SAMEORIGIN');
  c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
}

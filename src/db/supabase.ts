import { createClient, SupabaseClient } from '@supabase/supabase-js';
import type { Env, PostItem, SiteSettings } from '../types';

export const POSTS_PER_PAGE = 20; // Internal feed size — never displayed in UI

export function getSupabase(env: Env): SupabaseClient {
  return createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
}

export async function getSiteSettings(sb: SupabaseClient, env?: Env): Promise<SiteSettings> {
  const { data } = await sb.from('site_settings').select('*').eq('id', 1).maybeSingle();

  const defaultName = env?.SITE_NAME?.trim() || 'VelvetX';
  const defaultDomain = env?.SITE_DOMAIN?.trim() || 'https://example.com';

  if (!data) {
    return {
      site_name: defaultName,
      site_domain: defaultDomain,
      gsc_verification_code: env?.GSC_VERIFICATION_CODE?.trim() || '',
      rta_enabled: true,
      robots_extra_rules: '',
      contact_email: env?.CONTACT_EMAIL?.trim() || 'dmca@example.com'
    };
  }

  return {
    site_name: data.site_name === 'VelvetX' && env?.SITE_NAME ? env.SITE_NAME.trim() : data.site_name,
    site_domain: data.site_domain === 'https://example.com' && env?.SITE_DOMAIN ? env.SITE_DOMAIN.trim() : data.site_domain,
    gsc_verification_code: data.gsc_verification_code || env?.GSC_VERIFICATION_CODE?.trim() || '',
    rta_enabled: Boolean(data.rta_enabled),
    robots_extra_rules: data.robots_extra_rules || '',
    contact_email: data.contact_email === 'dmca@example.com' && env?.CONTACT_EMAIL ? env.CONTACT_EMAIL.trim() : data.contact_email
  };
}

export async function getDrawerNavigation(sb: SupabaseClient) {
  const [cats, tags] = await Promise.all([
    sb.from('categories').select('name, slug').order('name'),
    sb.from('tags').select('name, slug').order('name').limit(50)
  ]);
  return {
    categories: (cats.data || []) as { name: string; slug: string }[],
    tags: (tags.data || []) as { name: string; slug: string }[]
  };
}

/**
 * Fetches exactly 20 posts using LIMIT + 1 (21 rows).
 * Zero COUNT(*) queries => Total post count is NEVER computed or exposed anywhere.
 */
export async function getPostsPage(
  sb: SupabaseClient,
  opts: { page: number; categoryId?: string; tagId?: string; query?: string }
): Promise<{ posts: PostItem[]; hasNext: boolean; hasPrev: boolean }> {
  const safePage = Math.max(1, opts.page);
  const offset = (safePage - 1) * POSTS_PER_PAGE;

  let q = sb
    .from('posts')
    .select('*, categories(name, slug)')
    .eq('status', 'published')
    .order('published_at', { ascending: false })
    .order('id', { ascending: false });

  if (opts.categoryId) {
    q = q.eq('category_id', opts.categoryId);
  }

  if (opts.tagId) {
    const { data: tagRows } = await sb
      .from('post_tags')
      .select('post_id')
      .eq('tag_id', opts.tagId);
    const ids = (tagRows || []).map((r) => r.post_id);
    if (ids.length === 0) {
      return { posts: [], hasNext: false, hasPrev: safePage > 1 };
    }
    q = q.in('id', ids);
  }

  if (opts.query && opts.query.trim()) {
    const clean = opts.query.trim().replace(/[%_,()]/g, ' ');
    q = q.or(`title.ilike.%${clean}%,description.ilike.%${clean}%`);
  }

  // Range is inclusive: offset to offset + 20 fetches 21 rows
  const { data, error } = await q.range(offset, offset + POSTS_PER_PAGE);
  if (error || !data) {
    return { posts: [], hasNext: false, hasPrev: safePage > 1 };
  }

  const hasNext = data.length > POSTS_PER_PAGE;
  const posts: PostItem[] = data.slice(0, POSTS_PER_PAGE).map((row: any) => ({
    ...row,
    category_name: row.categories?.name,
    category_slug: row.categories?.slug
  }));

  return {
    posts,
    hasNext,
    hasPrev: safePage > 1
  };
}

/**
 * Purges Cloudflare Edge Cache for Sitemaps & Homepage immediately after Admin updates
 */
export async function purgePublicEdgeCache(baseDomain: string) {
  try {
    const cache = (caches as unknown as { default: Cache }).default;
    if (!cache) return;
    const base = baseDomain.replace(/\/$/, '');
    const urls = [
      `${base}/`,
      `${base}/robots.txt`,
      `${base}/sitemap.xml`,
      `${base}/sitemap-pages.xml`,
      `${base}/sitemap-categories.xml`,
      `${base}/sitemap-tags.xml`,
      `${base}/sitemap-videos-1.xml`,
      `${base}/sitemap-images-1.xml`
    ];
    await Promise.allSettled(urls.map((u) => cache.delete(u)));
  } catch {
    // Safe no-op in local wrangler dev
  }
}

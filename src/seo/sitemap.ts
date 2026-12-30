import { SupabaseClient } from '@supabase/supabase-js';
import type { SiteSettings } from '../types';
import { escapeHtml } from './engine';

const SHARD_SIZE = 2000;

export function renderRobotsTxt(settings: SiteSettings): string {
  const base = settings.site_domain.replace(/\/$/, '');
  return [
    'User-agent: *',
    'Allow: /',
    'Disallow: /admin',
    'Disallow: /admin/*',
    'Disallow: /login',
    'Disallow: /api/',
    'Disallow: /search',
    'Disallow: /*?sort=*',
    'Disallow: /*?filter=*',
    'Disallow: /*?duration=*',
    settings.robots_extra_rules ? settings.robots_extra_rules : '',
    '',
    `Sitemap: ${base}/sitemap.xml`
  ]
    .filter(Boolean)
    .join('\n');
}

export async function getSitemapSyncVersion(sb: SupabaseClient): Promise<string> {
  const { data } = await sb.from('sitemap_sync_state').select('section, sync_version, last_modified');
  const sum = (data || []).reduce((acc, r) => acc + Number(r.sync_version || 1), 0);
  return `W/"sm-v${sum}"`;
}

export async function renderSitemapIndex(sb: SupabaseClient, settings: SiteSettings): Promise<string> {
  const base = settings.site_domain.replace(/\/$/, '');
  const { data: states } = await sb.from('sitemap_sync_state').select('*');

  const stateMap: Record<string, { lastmod: string; active: number }> = {};
  for (const s of states || []) {
    stateMap[s.section] = {
      lastmod: new Date(s.last_modified).toISOString(),
      active: Number(s.active_urls || 0)
    };
  }

  const nowIso = new Date().toISOString();
  const postShards = Math.max(1, Math.ceil((stateMap.posts?.active || 1) / SHARD_SIZE));

  const entries: { loc: string; lastmod: string }[] = [
    { loc: `${base}/sitemap-pages.xml`, lastmod: stateMap.pages?.lastmod || nowIso },
    { loc: `${base}/sitemap-categories.xml`, lastmod: stateMap.categories?.lastmod || nowIso }
  ];

  if ((stateMap.tags?.active || 0) > 0) {
    entries.push({ loc: `${base}/sitemap-tags.xml`, lastmod: stateMap.tags?.lastmod || nowIso });
  }

  for (let i = 1; i <= postShards; i++) {
    entries.push({ loc: `${base}/sitemap-videos-${i}.xml`, lastmod: stateMap.posts?.lastmod || nowIso });
    entries.push({ loc: `${base}/sitemap-images-${i}.xml`, lastmod: stateMap.images?.lastmod || nowIso });
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries.map((e) => `  <sitemap><loc>${escapeHtml(e.loc)}</loc><lastmod>${e.lastmod}</lastmod></sitemap>`).join('\n')}
</sitemapindex>`;
}

export async function renderPagesSitemap(settings: SiteSettings): Promise<string> {
  const base = settings.site_domain.replace(/\/$/, '');
  const staticPaths = [
    { path: '', priority: '1.0', freq: 'hourly' },
    { path: '/privacy-policy', priority: '0.3', freq: 'monthly' },
    { path: '/copyright', priority: '0.3', freq: 'monthly' },
    { path: '/dmca', priority: '0.3', freq: 'monthly' },
    { path: '/terms', priority: '0.3', freq: 'monthly' },
    { path: '/2257-compliance', priority: '0.3', freq: 'monthly' },
    { path: '/removal-request', priority: '0.3', freq: 'monthly' }
  ];

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${staticPaths
  .map(
    (p) =>
      `  <url><loc>${escapeHtml(base + p.path)}</loc><changefreq>${p.freq}</changefreq><priority>${p.priority}</priority></url>`
  )
  .join('\n')}
</urlset>`;
}

export async function renderCategoriesSitemap(sb: SupabaseClient, settings: SiteSettings): Promise<string> {
  const base = settings.site_domain.replace(/\/$/, '');
  const { data: cats } = await sb
    .from('categories')
    .select('slug, updated_at')
    .eq('is_indexable', true)
    .order('name');

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${(cats || [])
  .map(
    (c) =>
      `  <url><loc>${escapeHtml(`${base}/category/${c.slug}`)}</loc><lastmod>${new Date(c.updated_at).toISOString()}</lastmod><changefreq>daily</changefreq><priority>0.8</priority></url>`
  )
  .join('\n')}
</urlset>`;
}

export async function renderTagsSitemap(sb: SupabaseClient, settings: SiteSettings): Promise<string> {
  const base = settings.site_domain.replace(/\/$/, '');
  const { data: tags } = await sb
    .from('tags')
    .select('slug, updated_at')
    .eq('is_indexable', true)
    .order('name');

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${(tags || [])
  .map(
    (t) =>
      `  <url><loc>${escapeHtml(`${base}/tag/${t.slug}`)}</loc><lastmod>${new Date(t.updated_at).toISOString()}</lastmod><changefreq>weekly</changefreq><priority>0.6</priority></url>`
  )
  .join('\n')}
</urlset>`;
}

export async function renderVideoSitemapShard(
  sb: SupabaseClient,
  settings: SiteSettings,
  shardPage: number
): Promise<string> {
  const base = settings.site_domain.replace(/\/$/, '');
  const from = (Math.max(1, shardPage) - 1) * SHARD_SIZE;
  const to = from + SHARD_SIZE - 1;

  const { data: posts } = await sb
    .from('posts')
    .select('title, slug, description, thumbnail_url, video_url, duration_seconds, published_at, updated_at')
    .eq('status', 'published')
    .eq('is_indexable', true)
    .order('published_at', { ascending: false })
    .range(from, to);

  const items = (posts || []).map((p) => {
    const pageUrl = `${base}/watch/${p.slug}`;
    return `  <url>
    <loc>${escapeHtml(pageUrl)}</loc>
    <lastmod>${new Date(p.updated_at).toISOString()}</lastmod>
    <video:video>
      <video:thumbnail_loc>${escapeHtml(p.thumbnail_url)}</video:thumbnail_loc>
      <video:title>${escapeHtml(p.title.slice(0, 100))}</video:title>
      <video:description>${escapeHtml(p.description.slice(0, 2000))}</video:description>
      <video:content_loc>${escapeHtml(p.video_url)}</video:content_loc>
      <video:duration>${Math.max(1, p.duration_seconds || 60)}</video:duration>
      <video:publication_date>${new Date(p.published_at).toISOString()}</video:publication_date>
      <video:family_friendly>no</video:family_friendly>
    </video:video>
  </url>`;
  });

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:video="http://www.google.com/schemas/sitemap-video/1.1">
${items.join('\n')}
</urlset>`;
}

export async function renderImageSitemapShard(
  sb: SupabaseClient,
  settings: SiteSettings,
  shardPage: number
): Promise<string> {
  const base = settings.site_domain.replace(/\/$/, '');
  const from = (Math.max(1, shardPage) - 1) * SHARD_SIZE;
  const to = from + SHARD_SIZE - 1;

  const { data: posts } = await sb
    .from('posts')
    .select('slug, thumbnail_url, thumbnail_alt, updated_at')
    .eq('status', 'published')
    .eq('is_indexable', true)
    .order('updated_at', { ascending: false })
    .range(from, to);

  const items = (posts || []).map(
    (p) => `  <url>
    <loc>${escapeHtml(`${base}/watch/${p.slug}`)}</loc>
    <lastmod>${new Date(p.updated_at).toISOString()}</lastmod>
    <image:image>
      <image:loc>${escapeHtml(p.thumbnail_url)}</image:loc>
      <image:caption>${escapeHtml(p.thumbnail_alt)}</image:caption>
    </image:image>
  </url>`
  );

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
${items.join('\n')}
</urlset>`;
}

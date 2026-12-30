import { Hono } from 'hono';
import type { Env, PostItem } from '../types';
import { getDrawerNavigation, getPostsPage, getSiteSettings, getSupabase } from '../db/supabase';
import { renderPageLayout, renderPostGrid, renderUniquePagination } from '../ui/layout';
import {
  buildBreadcrumbSchema,
  buildOrganizationAndWebsiteSchema,
  buildVideoAndImageSchema,
  buildWebPageSchema,
  escapeHtml
} from '../seo/engine';
import {
  getSitemapSyncVersion,
  renderCategoriesSitemap,
  renderImageSitemapShard,
  renderPagesSitemap,
  renderRobotsTxt,
  renderSitemapIndex,
  renderTagsSitemap,
  renderVideoSitemapShard
} from '../seo/sitemap';

export const publicRoutes = new Hono<{ Bindings: Env }>();

// ============================================================
// 1. AUTO-SYNCED ROBOTS.TXT & XML SITEMAP INDEX + SHARDS
// ============================================================
publicRoutes.get('/robots.txt', async (c) => {
  const sb = getSupabase(c.env);
  const settings = await getSiteSettings(sb, c.env);
  c.header('Cache-Control', 'public, max-age=1800');
  return c.text(renderRobotsTxt(settings));
});

publicRoutes.get('/sitemap.xml', async (c) => {
  const sb = getSupabase(c.env);
  const [settings, etag] = await Promise.all([getSiteSettings(sb, c.env), getSitemapSyncVersion(sb)]);
  if (c.req.header('If-None-Match') === etag) return c.body(null, 304);

  const xml = await renderSitemapIndex(sb, settings);
  c.header('Content-Type', 'application/xml; charset=utf-8');
  c.header('ETag', etag);
  c.header('Cache-Control', 'public, max-age=60, must-revalidate');
  return c.body(xml);
});

publicRoutes.get('/sitemap-:sub', async (c) => {
  const sub = c.req.param('sub');
  const sb = getSupabase(c.env);
  const [settings, etag] = await Promise.all([getSiteSettings(sb, c.env), getSitemapSyncVersion(sb)]);
  if (c.req.header('If-None-Match') === etag) return c.body(null, 304);

  let xml: string | null = null;

  if (sub === 'pages.xml') {
    xml = await renderPagesSitemap(settings);
  } else if (sub === 'categories.xml') {
    xml = await renderCategoriesSitemap(sb, settings);
  } else if (sub === 'tags.xml') {
    xml = await renderTagsSitemap(sb, settings);
  } else {
    const vidMatch = /^videos-(\d+)\.xml$/.exec(sub);
    const imgMatch = /^images-(\d+)\.xml$/.exec(sub);
    if (vidMatch) {
      xml = await renderVideoSitemapShard(sb, settings, Number(vidMatch[1]));
    } else if (imgMatch) {
      xml = await renderImageSitemapShard(sb, settings, Number(imgMatch[1]));
    }
  }

  if (!xml) return c.text('Sitemap Not Found', 404);

  c.header('Content-Type', 'application/xml; charset=utf-8');
  c.header('ETag', etag);
  c.header('Cache-Control', 'public, max-age=60, must-revalidate');
  return c.body(xml);
});

// ============================================================
// 2. HOMEPAGE (NO HERO BANNER, 20 POSTS, COUNT-FREE PAGINATION)
// ============================================================
publicRoutes.get('/', async (c) => {
  const page = Math.max(1, Number(c.req.query('page') || '1') || 1);
  const sb = getSupabase(c.env);

  const [settings, nav, feed] = await Promise.all([
    getSiteSettings(sb, c.env),
    getDrawerNavigation(sb),
    getPostsPage(sb, { page })
  ]);

  const base = settings.site_domain.replace(/\/$/, '');
  const canonicalUrl = page > 1 ? `${base}/?page=${page}` : base;
  const pageTitle =
    page > 1
      ? `${settings.site_name} - Page ${page} | Adult Video Feed`
      : `${settings.site_name} - Free HD 18+ Adult Videos`;
  const pageDesc = `Explore curated 18+ adult videos on ${settings.site_name}. Fast streaming, organized categories, and verified content.`;

  const html = renderPageLayout({
    settings,
    nav,
    seo: {
      title: pageTitle,
      description: pageDesc,
      canonicalUrl,
      prevUrl: feed.hasPrev ? (page - 1 <= 1 ? base : `${base}/?page=${page - 1}`) : null,
      nextUrl: feed.hasNext ? `${base}/?page=${page + 1}` : null,
      schemas: [
        ...buildOrganizationAndWebsiteSchema(settings),
        buildWebPageSchema(pageTitle, pageDesc, canonicalUrl)
      ]
    },
    bodyHtml: `
      <h1 class="page-h1">${page > 1 ? `Latest Videos · Feed ${page}` : 'Latest Videos'}</h1>
      ${renderPostGrid(feed.posts)}
      ${renderUniquePagination('/', page, feed.hasPrev, feed.hasNext)}
    `
  });

  c.header('Cache-Control', 'public, s-maxage=90, stale-while-revalidate=300');
  return c.html(html);
});

// ============================================================
// 3. PROGRAMMATIC SEO CATEGORY LANDING PAGES
// ============================================================
publicRoutes.get('/category/:slug', async (c) => {
  const slug = c.req.param('slug');
  const page = Math.max(1, Number(c.req.query('page') || '1') || 1);
  const sb = getSupabase(c.env);

  const [{ data: cat }, settings, nav] = await Promise.all([
    sb.from('categories').select('*').eq('slug', slug).maybeSingle(),
    getSiteSettings(sb, c.env),
    getDrawerNavigation(sb)
  ]);

  if (!cat) return c.html('<h1>404 Category Not Found</h1>', 404);

  const feed = await getPostsPage(sb, { page, categoryId: cat.id });
  const base = settings.site_domain.replace(/\/$/, '');
  const catBase = `${base}/category/${cat.slug}`;
  const canonicalUrl = page > 1 ? `${catBase}?page=${page}` : catBase;
  const relatedCats = nav.categories.filter((x) => x.slug !== cat.slug).slice(0, 10);

  const html = renderPageLayout({
    settings,
    nav,
    seo: {
      title: page > 1 ? `${cat.meta_title} - Page ${page}` : cat.meta_title,
      description: cat.meta_description,
      canonicalUrl,
      noindex: !cat.is_indexable,
      prevUrl: feed.hasPrev ? (page - 1 <= 1 ? catBase : `${catBase}?page=${page - 1}`) : null,
      nextUrl: feed.hasNext ? `${catBase}?page=${page + 1}` : null,
      schemas: [
        buildBreadcrumbSchema([
          { name: 'Home', url: base },
          { name: cat.name, url: catBase }
        ]),
        buildWebPageSchema(cat.meta_title, cat.meta_description, canonicalUrl)
      ]
    },
    bodyHtml: `
      <nav class="breadcrumb" aria-label="Breadcrumb">
        <a href="/">Home</a><span>&rsaquo;</span><span>${escapeHtml(cat.name)}</span>
      </nav>
      <h1 class="page-h1">${escapeHtml(cat.h1_title)}</h1>
      ${cat.intro_html ? `<p style="color:var(--muted);margin-bottom:18px;max-width:860px;">${escapeHtml(cat.intro_html)}</p>` : ''}
      ${renderPostGrid(feed.posts)}
      ${renderUniquePagination(`/category/${cat.slug}`, page, feed.hasPrev, feed.hasNext)}
      ${
        relatedCats.length || cat.supporting_text
          ? `<section class="section-block">
               ${relatedCats.length ? `<h2 class="section-title">Related Categories</h2><div class="tag-pills">${relatedCats.map((r) => `<a href="/category/${escapeHtml(r.slug)}">${escapeHtml(r.name)}</a>`).join('')}</div>` : ''}
               ${cat.supporting_text ? `<p style="margin-top:16px;color:var(--muted);font-size:.9rem;max-width:900px;">${escapeHtml(cat.supporting_text)}</p>` : ''}
             </section>`
          : ''
      }
    `
  });

  c.header('Cache-Control', 'public, s-maxage=120, stale-while-revalidate=300');
  return c.html(html);
});

// ============================================================
// 4. TAG PAGES (Controlled Indexability)
// ============================================================
publicRoutes.get('/tag/:slug', async (c) => {
  const slug = c.req.param('slug');
  const page = Math.max(1, Number(c.req.query('page') || '1') || 1);
  const sb = getSupabase(c.env);

  const [{ data: tag }, settings, nav] = await Promise.all([
    sb.from('tags').select('*').eq('slug', slug).maybeSingle(),
    getSiteSettings(sb, c.env),
    getDrawerNavigation(sb)
  ]);

  if (!tag) return c.html('<h1>404 Tag Not Found</h1>', 404);

  const feed = await getPostsPage(sb, { page, tagId: tag.id });
  const base = settings.site_domain.replace(/\/$/, '');
  const tagBase = `${base}/tag/${tag.slug}`;

  return c.html(
    renderPageLayout({
      settings,
      nav,
      seo: {
        title: `${tag.name} Videos - ${settings.site_name}`,
        description: tag.meta_description || `Browse ${tag.name} adult videos on ${settings.site_name}.`,
        canonicalUrl: page > 1 ? `${tagBase}?page=${page}` : tagBase,
        noindex: !tag.is_indexable,
        prevUrl: feed.hasPrev ? (page - 1 <= 1 ? tagBase : `${tagBase}?page=${page - 1}`) : null,
        nextUrl: feed.hasNext ? `${tagBase}?page=${page + 1}` : null,
        schemas: [
          buildBreadcrumbSchema([
            { name: 'Home', url: base },
            { name: `Tag: ${tag.name}`, url: tagBase }
          ])
        ]
      },
      bodyHtml: `
        <nav class="breadcrumb" aria-label="Breadcrumb">
          <a href="/">Home</a><span>&rsaquo;</span><span>#${escapeHtml(tag.name)}</span>
        </nav>
        <h1 class="page-h1">#${escapeHtml(tag.name)}</h1>
        ${renderPostGrid(feed.posts)}
        ${renderUniquePagination(`/tag/${tag.slug}`, page, feed.hasPrev, feed.hasNext)}
      `
    })
  );
});

// ============================================================
// 5. SEARCH PAGE (Strictly Noindex)
// ============================================================
publicRoutes.get('/search', async (c) => {
  const q = (c.req.query('q') || '').trim();
  const page = Math.max(1, Number(c.req.query('page') || '1') || 1);
  const sb = getSupabase(c.env);

  const [settings, nav, feed] = await Promise.all([
    getSiteSettings(sb, c.env),
    getDrawerNavigation(sb),
    getPostsPage(sb, { page, query: q })
  ]);

  const base = settings.site_domain.replace(/\/$/, '');

  return c.html(
    renderPageLayout({
      settings,
      nav,
      searchQuery: q,
      seo: {
        title: `Search${q ? `: ${q}` : ''} - ${settings.site_name}`,
        description: `Search videos on ${settings.site_name}.`,
        canonicalUrl: `${base}/search`,
        noindex: true
      },
      bodyHtml: `
        <h1 class="page-h1">${q ? `Results for "${escapeHtml(q)}"` : 'Search Videos'}</h1>
        ${renderPostGrid(feed.posts)}
        ${renderUniquePagination(`/search?q=${encodeURIComponent(q)}`, page, feed.hasPrev, feed.hasNext)}
      `
    })
  );
});

// ============================================================
// 6. WATCH PAGE + VIDEOOBJECT + INTERNAL LINKING ENGINE
// ============================================================
publicRoutes.get('/watch/:slug', async (c) => {
  const slug = c.req.param('slug');
  const sb = getSupabase(c.env);

  const [{ data: post }, settings, nav] = await Promise.all([
    sb.from('posts').select('*, categories(name, slug)').eq('slug', slug).maybeSingle(),
    getSiteSettings(sb, c.env),
    getDrawerNavigation(sb)
  ]);

  if (!post) return c.html('<h1>404 Video Not Found</h1>', 404);
  if (post.status === 'removed') {
    c.header('X-Robots-Tag', 'noindex, nofollow');
    return c.html('<h1>410 Gone</h1><p>This video has been permanently removed.</p>', 410);
  }
  if (post.status !== 'published') return c.html('<h1>404 Video Not Found</h1>', 404);

  // Non-blocking view increment
  c.executionCtx.waitUntil(
    Promise.resolve(sb.from('posts').update({ views_count: (post.views_count || 0) + 1 }).eq('id', post.id))
  );

  // Fetch post tags, related (same category), popular, and recent posts for Internal Linking Intelligence
  const [postTagsRes, relatedRes, popularRes] = await Promise.all([
    sb.from('post_tags').select('tags(name, slug)').eq('post_id', post.id),
    sb
      .from('posts')
      .select('*, categories(name, slug)')
      .eq('status', 'published')
      .neq('id', post.id)
      .order('published_at', { ascending: false })
      .limit(8),
    sb
      .from('posts')
      .select('*, categories(name, slug)')
      .eq('status', 'published')
      .neq('id', post.id)
      .order('views_count', { ascending: false })
      .limit(4)
  ]);

  const postItem: PostItem = {
    ...post,
    category_name: post.categories?.name,
    category_slug: post.categories?.slug
  };
  const postTags = (postTagsRes.data || []).map((r: any) => r.tags).filter(Boolean);
  const mapRows = (rows: any[] | null): PostItem[] =>
    (rows || []).map((r) => ({ ...r, category_name: r.categories?.name, category_slug: r.categories?.slug }));

  const base = settings.site_domain.replace(/\/$/, '');
  const watchUrl = `${base}/watch/${post.slug}`;
  const title = post.meta_title || `${post.title} - ${settings.site_name}`;
  const desc = post.meta_description || post.description.slice(0, 158);

  return c.html(
    renderPageLayout({
      settings,
      nav,
      seo: {
        title,
        description: desc,
        canonicalUrl: watchUrl,
        noindex: !post.is_indexable,
        ogImage: post.thumbnail_url,
        ogType: 'video.other',
        schemas: [
          ...buildVideoAndImageSchema(settings, postItem),
          buildBreadcrumbSchema([
            { name: 'Home', url: base },
            ...(postItem.category_slug ? [{ name: postItem.category_name!, url: `${base}/category/${postItem.category_slug}` }] : []),
            { name: post.title, url: watchUrl }
          ])
        ]
      },
      bodyHtml: `
        <nav class="breadcrumb" aria-label="Breadcrumb">
          <a href="/">Home</a><span>&rsaquo;</span>
          ${postItem.category_slug ? `<a href="/category/${escapeHtml(postItem.category_slug)}">${escapeHtml(postItem.category_name || '')}</a><span>&rsaquo;</span>` : ''}
          <span>${escapeHtml(post.title)}</span>
        </nav>

        <div class="player-box">
          <video controls preload="metadata" poster="${escapeHtml(post.thumbnail_url)}" style="width:100%;height:100%;">
            <source src="${escapeHtml(post.video_url)}" type="video/mp4" />
            Your browser does not support HTML5 video.
          </video>
        </div>

        <h1 style="font-size:1.38rem;margin-top:14px;">${escapeHtml(post.title)}</h1>
        <div style="margin-top:6px;font-size:.84rem;color:var(--muted);display:flex;gap:14px;flex-wrap:wrap;">
          ${postItem.category_slug ? `<span>Category: <a href="/category/${escapeHtml(postItem.category_slug)}" style="color:var(--text);text-decoration:underline;">${escapeHtml(postItem.category_name || '')}</a></span>` : ''}
          <span>Uploaded: <time datetime="${new Date(post.published_at).toISOString()}">${new Date(post.published_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</time></span>
        </div>

        <p style="color:var(--muted);margin-top:12px;max-width:920px;line-height:1.65;">${escapeHtml(post.description)}</p>

        ${
          postTags.length
            ? `<div class="tag-pills" style="margin-top:14px;">${postTags.map((t: any) => `<a href="/tag/${escapeHtml(t.slug)}">#${escapeHtml(t.name)}</a>`).join('')}</div>`
            : ''
        }

        <section class="section-block">
          <h2 class="section-title">Related &amp; Recent Videos</h2>
          ${renderPostGrid(mapRows(relatedRes.data))}
        </section>

        <section class="section-block">
          <h2 class="section-title">Popular Videos</h2>
          ${renderPostGrid(mapRows(popularRes.data))}
        </section>
      `
    })
  );
});

// ============================================================
// 7. LEGAL, COPYRIGHT, DMCA, 2257 & CONTENT REMOVAL PAGES
// ============================================================
const LEGAL_PAGES: Record<string, { title: string; body: (sName: string, email: string) => string }> = {
  'privacy-policy': {
    title: 'Privacy Policy',
    body: (s) =>
      `<p>${escapeHtml(s)} respects your privacy. We do not sell personal data. Only minimal server logs and browser age-confirmation preferences are used to keep the platform fast, secure, and compliant.</p>`
  },
  copyright: {
    title: 'Copyright Policy',
    body: (s) =>
      `<p>All media published on ${escapeHtml(s)} is verified for legal ownership, authorized licensing, and documented performer consent. Unauthorized redistribution or copyright infringement is strictly prohibited.</p>`
  },
  dmca: {
    title: 'DMCA Notice & Takedown Policy',
    body: (_s, email) =>
      `<p>If you believe copyrighted material appears without authorization, please submit an official notice via our <a href="/removal-request" style="color:var(--accent);text-decoration:underline;">Content Removal Form</a> or email <strong>${escapeHtml(email)}</strong> with the exact URL and proof of ownership. Verified claims result in immediate removal (HTTP 410 Gone).</p>`
  },
  terms: {
    title: 'Terms & Conditions',
    body: (s) =>
      `<p>${escapeHtml(s)} is strictly limited to adults aged 18+. We maintain zero tolerance for non-consensual content, hidden recordings, leaked private material, or any content involving minors.</p>`
  },
  '2257-compliance': {
    title: '18 U.S.C. § 2257 Compliance Statement',
    body: () =>
      `<p>All models, actors, and performers appearing in any visual depiction on this website were 18 years of age or older at the time of creation. Verified consent and age documentation are required prior to publication.</p>`
  }
};

publicRoutes.get('/:page{(privacy-policy|copyright|dmca|terms|2257-compliance)}', async (c) => {
  const key = c.req.param('page');
  const doc = LEGAL_PAGES[key];
  const sb = getSupabase(c.env);
  const [settings, nav] = await Promise.all([getSiteSettings(sb, c.env), getDrawerNavigation(sb)]);
  const base = settings.site_domain.replace(/\/$/, '');

  return c.html(
    renderPageLayout({
      settings,
      nav,
      seo: {
        title: `${doc.title} - ${settings.site_name}`,
        description: `${doc.title} and compliance guidelines for ${settings.site_name}.`,
        canonicalUrl: `${base}/${key}`
      },
      bodyHtml: `<article style="max-width:820px;line-height:1.75;">
        <nav class="breadcrumb" aria-label="Breadcrumb"><a href="/">Home</a><span>&rsaquo;</span><span>${escapeHtml(doc.title)}</span></nav>
        <h1 class="page-h1">${escapeHtml(doc.title)}</h1>
        <div style="color:var(--muted);">${doc.body(settings.site_name, settings.contact_email)}</div>
      </article>`
    })
  );
});

publicRoutes.get('/removal-request', async (c) => {
  const sb = getSupabase(c.env);
  const [settings, nav] = await Promise.all([getSiteSettings(sb, c.env), getDrawerNavigation(sb)]);
  const base = settings.site_domain.replace(/\/$/, '');

  return c.html(
    renderPageLayout({
      settings,
      nav,
      seo: {
        title: `Content Removal & DMCA Form - ${settings.site_name}`,
        description: 'Submit DMCA copyright, privacy, or non-consensual content removal requests.',
        canonicalUrl: `${base}/removal-request`
      },
      bodyHtml: `<section style="max-width:600px;">
        <h1 class="page-h1">Content Removal / DMCA Request</h1>
        <p style="color:var(--muted);margin-bottom:16px;">Use this form to report copyright infringement, privacy violations, or non-consensual material. Verified requests are permanently removed with HTTP 410.</p>
        <form method="post" action="/removal-request" style="display:flex;flex-direction:column;gap:12px;">
          <select name="request_type" required style="padding:10px;background:var(--surface);color:#fff;border:1px solid var(--border);border-radius:8px;">
            <option value="dmca">DMCA Copyright Infringement</option>
            <option value="non_consensual">Non-Consensual Content</option>
            <option value="privacy">Privacy Removal</option>
            <option value="underage_report">Urgent Safety Report</option>
          </select>
          <input type="url" name="target_url" required placeholder="Exact Video URL (https://...)" style="padding:10px;background:var(--surface);color:#fff;border:1px solid var(--border);border-radius:8px;" />
          <input type="email" name="reporter_email" required placeholder="Your Contact Email" style="padding:10px;background:var(--surface);color:#fff;border:1px solid var(--border);border-radius:8px;" />
          <textarea name="details" rows="5" required placeholder="Provide copyright registration, ownership proof, or details..." style="padding:10px;background:var(--surface);color:#fff;border:1px solid var(--border);border-radius:8px;"></textarea>
          <button type="submit" class="btn-primary">Submit Removal Request</button>
        </form>
      </section>`
    })
  );
});

publicRoutes.post('/removal-request', async (c) => {
  const b = await c.req.parseBody();
  const sb = getSupabase(c.env);
  await sb.from('removal_requests').insert({
    request_type: String(b.request_type || 'dmca'),
    target_url: String(b.target_url || '').slice(0, 500),
    reporter_email: String(b.reporter_email || '').slice(0, 200),
    details: String(b.details || '').slice(0, 3000)
  });

  return c.html(
    '<!DOCTYPE html><html><body style="background:#0a0a0e;color:#fff;font-family:sans-serif;padding:40px;text-align:center;"><h2>Request Received</h2><p>Your removal request has been logged for immediate compliance review.</p><a href="/" style="color:#e11d48;">Return to Home</a></body></html>'
  );
});

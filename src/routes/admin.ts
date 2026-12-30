import { Hono } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import type { Env } from '../types';
import { getSiteSettings, getSupabase, purgePublicEdgeCache } from '../db/supabase';
import { analyzePostSeo, escapeHtml } from '../seo/engine';
import { runEnterpriseSeoAudit } from '../cron/dailyAudit';

export const adminRoutes = new Hono<{ Bindings: Env }>();

async function signToken(secret: string, value: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(value));
  const hex = Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `${value}.${hex}`;
}

async function isAuthenticated(c: any): Promise<boolean> {
  const token = getCookie(c, 'vx_adm');
  if (!token) return false;
  const expected = await signToken(c.env.SESSION_SECRET || 'change-session-secret', 'admin_ok');
  return token === expected;
}

// ============================================================
// LOGIN / LOGOUT (Strict Noindex via seoMiddleware)
// ============================================================
adminRoutes.get('/login', (c) => {
  return c.html(`<!DOCTYPE html>
  <html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="robots" content="noindex, nofollow"><title>Admin Login</title></head>
  <body style="background:#0a0a0e;color:#fff;font-family:system-ui,sans-serif;display:flex;justify-content:center;align-items:center;min-height:100vh;margin:0;">
    <form method="post" action="/admin/login" style="background:#14141c;padding:28px;border-radius:12px;border:1px solid #262636;width:340px;">
      <h2 style="margin:0 0 16px;">Admin Control Login</h2>
      <input type="password" name="password" placeholder="Enter ADMIN_PASSWORD" required
        style="width:100%;padding:10px 12px;margin-bottom:12px;border-radius:8px;border:1px solid #333;background:#0a0a0e;color:#fff;box-sizing:border-box;" />
      <button type="submit" style="width:100%;padding:11px;background:#e11d48;border:none;color:#fff;border-radius:8px;font-weight:700;cursor:pointer;">Sign In</button>
    </form>
  </body></html>`);
});

adminRoutes.post('/login', async (c) => {
  const body = await c.req.parseBody();
  if (!c.env.ADMIN_PASSWORD || String(body.password) !== c.env.ADMIN_PASSWORD) {
    return c.text('Unauthorized: Invalid Admin Password', 401);
  }
  const signed = await signToken(c.env.SESSION_SECRET || 'change-session-secret', 'admin_ok');
  const isHttps = new URL(c.req.url).protocol === 'https:';
  setCookie(c, 'vx_adm', signed, {
    httpOnly: true,
    secure: isHttps,
    sameSite: 'Lax',
    path: '/',
    maxAge: 86400
  });
  return c.redirect('/admin');
});

adminRoutes.get('/logout', (c) => {
  deleteCookie(c, 'vx_adm', { path: '/' });
  return c.redirect('/admin/login');
});

adminRoutes.use('*', async (c, next) => {
  if (c.req.path === '/admin/login') return next();
  if (!(await isAuthenticated(c))) return c.redirect('/admin/login');
  return next();
});

// ============================================================
// MAIN ENTERPRISE ADMIN & SEO DASHBOARD
// ============================================================
adminRoutes.get('/', async (c) => {
  const sb = getSupabase(c.env);
  const [settings, syncRes, auditRes, postsRes, catsRes, tagsRes, kwRes, redRes, dmcaRes, blRes] =
    await Promise.all([
      getSiteSettings(sb, c.env),
      sb.from('sitemap_sync_state').select('*').order('section'),
      sb.from('seo_audit_reports').select('*').order('created_at', { ascending: false }).limit(1).maybeSingle(),
      sb.from('posts').select('*').order('created_at', { ascending: false }).limit(40),
      sb.from('categories').select('*').order('name'),
      sb.from('tags').select('*').order('name'),
      sb.from('seo_keywords').select('*').order('created_at', { ascending: false }).limit(40),
      sb.from('seo_redirects').select('*').order('created_at', { ascending: false }).limit(30),
      sb.from('removal_requests').select('*').eq('status', 'pending').order('created_at', { ascending: false }),
      sb.from('backlinks').select('*').order('created_at', { ascending: false }).limit(30)
    ]);

  const audit = auditRes.data;
  const issues: any[] = audit?.issues_json || [];
  const categories = catsRes.data || [];
  const tags = tagsRes.data || [];
  const posts = postsRes.data || [];
  const syncStates = syncRes.data || [];

  return c.html(`<!DOCTYPE html>
  <html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="robots" content="noindex, nofollow"><title>Admin Control - ${escapeHtml(settings.site_name)}</title>
  <style>
    body{background:#0a0a0e;color:#eee;font-family:system-ui,sans-serif;margin:0;padding:18px;line-height:1.45;}
    .wrap{max-width:1360px;margin:0 auto;}
    .topbar{display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:18px;}
    .card{background:#14141c;border:1px solid #262636;border-radius:10px;padding:18px;margin-bottom:18px;}
    .grid4{display:grid;grid-template-columns:repeat(auto-fit,minmax(175px,1fr));gap:10px;}
    .stat{background:#1c1c27;padding:12px;border-radius:8px;border:1px solid #262636;}
    .stat span{font-size:.82rem;color:#9ea0b8;}
    .stat b{font-size:1.35rem;display:block;color:#e11d48;margin-top:4px;}
    input,textarea,select{width:100%;padding:8px 10px;background:#0a0a0e;color:#fff;border:1px solid #303044;border-radius:6px;margin-bottom:8px;box-sizing:border-box;font-size:.9rem;}
    button,.btn{background:#e11d48;color:#fff;border:none;padding:8px 14px;border-radius:6px;cursor:pointer;font-weight:600;text-decoration:none;display:inline-block;font-size:.86rem;}
    .btn-dark{background:#232333;}
    table{width:100%;border-collapse:collapse;font-size:.85rem;margin-top:10px;}
    th,td{padding:8px;border-bottom:1px solid #262636;text-align:left;vertical-align:top;}
    th{color:#9ea0b8;font-weight:600;}
    .badge{padding:2px 7px;border-radius:4px;font-size:.75rem;font-weight:700;}
    .HIGH{background:#7f1d1d;color:#fecaca;} .MEDIUM{background:#78350f;color:#fde68a;} .LOW{background:#1e3a8a;color:#bfdbfe;}
    @media print{.no-print{display:none!important;} body{background:#fff;color:#000;} .card{border:1px solid #ccc;background:#fff;}}
  </style></head>
  <body><div class="wrap">
    <div class="topbar no-print">
      <h1 style="margin:0;font-size:1.4rem;">${escapeHtml(settings.site_name)} · Enterprise Admin &amp; SEO Control</h1>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <a class="btn btn-dark" href="/" target="_blank">Open Public Site</a>
        <a class="btn btn-dark" href="/sitemap.xml" target="_blank">View Sitemap Index</a>
        <a class="btn" href="/admin/audit/csv" style="background:#0f766e;">Export CSV</a>
        <button onclick="window.print()" style="background:#1d4ed8;">Export PDF</button>
        <a class="btn btn-dark" href="/admin/logout">Logout</a>
      </div>
    </div>

    <!-- 1. ENTERPRISE SEO AUDIT & AUTO SITEMAP SYNC -->
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">
        <h2 style="margin:0;">1. Enterprise SEO Audit &amp; Auto Sitemap Sync</h2>
        <div class="no-print" style="display:flex;gap:8px;">
          <form method="post" action="/admin/sitemap/resync"><button type="submit" style="background:#0f766e;">Purge &amp; Sync Sitemaps</button></form>
          <form method="post" action="/admin/audit/run"><button type="submit">Run Live Audit Now</button></form>
        </div>
      </div>

      <div class="grid4" style="margin-top:12px;">
        <div class="stat"><span>Total Known URLs</span><b>${audit?.total_urls ?? 0}</b></div>
        <div class="stat"><span>Indexable URLs</span><b>${audit?.indexable_urls ?? 0}</b></div>
        <div class="stat"><span>Non-Indexable</span><b>${audit?.non_indexable_urls ?? 0}</b></div>
        <div class="stat"><span>Missing/Dup Titles</span><b>${(audit?.missing_titles ?? 0) + (audit?.duplicate_titles ?? 0)}</b></div>
        <div class="stat"><span>Missing/Dup Desc</span><b>${(audit?.missing_descriptions ?? 0) + (audit?.duplicate_descriptions ?? 0)}</b></div>
        <div class="stat"><span>Missing Image ALT</span><b>${audit?.missing_alt ?? 0}</b></div>
        <div class="stat"><span>Orphan Pages</span><b>${audit?.orphan_pages ?? 0}</b></div>
        <div class="stat"><span>Cannibalized KW</span><b>${audit?.cannibalized_keywords ?? 0}</b></div>
      </div>

      <h3 style="margin:16px 0 6px;font-size:1rem;">Real-Time Sitemap Sync Health (Auto-Triggered by DB)</h3>
      <table>
        <tr><th>Section</th><th>Sync Version</th><th>Active Public URLs</th><th>Last Modified</th></tr>
        ${syncStates
          .map(
            (s: any) =>
              `<tr><td><b>${escapeHtml(s.section)}</b></td><td>v${s.sync_version}</td><td>${s.active_urls}</td><td>${new Date(s.last_modified).toLocaleString()}</td></tr>`
          )
          .join('')}
      </table>

      ${
        issues.length
          ? `<h3 style="margin:16px 0 6px;font-size:1rem;">Actionable Audit Issues</h3>
             <table><tr><th>Priority</th><th>URL</th><th>Issue</th><th>Recommended Fix</th></tr>
             ${issues
               .slice(0, 25)
               .map(
                 (i) =>
                   `<tr><td><span class="badge ${escapeHtml(i.priority)}">${escapeHtml(i.priority)}</span></td><td>${escapeHtml(i.url)}</td><td>${escapeHtml(i.issue)}</td><td>${escapeHtml(i.fix)}</td></tr>`
               )
               .join('')}
             </table>`
          : '<p style="color:#4ade80;margin-top:12px;">No critical issues recorded in latest audit.</p>'
      }
    </div>

    <!-- 2. BRAND, DOMAIN, GSC & ROBOTS SETTINGS -->
    <div class="card no-print">
      <h2 style="margin-top:0;">2. Brand, Domain, GSC &amp; Compliance Settings</h2>
      <form method="post" action="/admin/settings">
        <div class="grid4">
          <div><label>Site / Brand Name</label><input name="site_name" value="${escapeHtml(settings.site_name)}" required /></div>
          <div><label>Canonical Site Domain (https://...)</label><input name="site_domain" value="${escapeHtml(settings.site_domain)}" required /></div>
          <div><label>Google Search Console Code</label><input name="gsc_verification_code" value="${escapeHtml(settings.gsc_verification_code)}" placeholder="Verification meta content" /></div>
          <div><label>DMCA / Compliance Email</label><input name="contact_email" value="${escapeHtml(settings.contact_email)}" required /></div>
        </div>
        <label>Extra Robots.txt Rules (Optional)</label>
        <textarea name="robots_extra_rules" rows="2" placeholder="Disallow: /example-path">${escapeHtml(settings.robots_extra_rules)}</textarea>
        <label style="display:flex;align-items:center;gap:8px;margin-bottom:10px;width:auto;">
          <input type="checkbox" name="rta_enabled" value="1" ${settings.rta_enabled ? 'checked' : ''} style="width:auto;margin:0;" />
          <span>Enable 18+ RTA &amp; Adult SafeSearch Metadata (Required for Adult Compliance)</span>
        </label>
        <button type="submit">Save Global Settings &amp; Sync</button>
      </form>
    </div>

    <!-- 3. VIDEO PUBLISHER & CONTENT OPTIMIZATION ENGINE -->
    <div class="card no-print">
      <h2 style="margin-top:0;">3. Publish Video (Auto-Syncs Sitemaps + Live SEO Scorer)</h2>
      <form method="post" action="/admin/posts">
        <div class="grid4">
          <input name="title" required placeholder="Video Title (30-65 chars ideal)" />
          <input name="slug" required placeholder="url-friendly-slug" />
          <select name="category_id">
            <option value="">-- Primary Category --</option>
            ${categories.map((cat: any) => `<option value="${cat.id}">${escapeHtml(cat.name)}</option>`).join('')}
          </select>
          <input name="primary_keyword" placeholder="Primary SEO Keyword" />
        </div>
        <div class="grid4">
          <input name="video_url" type="url" required placeholder="Video MP4/HLS URL" />
          <input name="thumbnail_url" type="url" required placeholder="Thumbnail WebP/AVIF URL" />
          <input name="thumbnail_alt" required placeholder="Descriptive Image ALT Text" />
          <input name="duration_seconds" type="number" min="1" required placeholder="Duration (Seconds)" />
        </div>
        <div class="grid4">
          <input name="meta_title" placeholder="Custom SEO Meta Title (Optional)" />
          <input name="meta_description" placeholder="Custom Meta Description 110-160 chars" />
          <input name="tags_csv" placeholder="Tags (comma separated: hd, amateur)" />
        </div>
        <textarea name="description" rows="3" required placeholder="Original meaningful video description (40+ words recommended)..."></textarea>
        <label style="display:flex;align-items:center;gap:8px;margin-bottom:10px;width:auto;">
          <input type="checkbox" name="consent_verified" value="1" required style="width:auto;margin:0;" />
          <span>I confirm 18+ age verification, performer consent, and legal ownership for this video.</span>
        </label>
        <button type="submit">Publish Video &amp; Auto-Sync</button>
      </form>

      <h3 style="margin:18px 0 6px;font-size:1rem;">Published Content &amp; Live SEO Analysis</h3>
      <table>
        <tr><th>Video</th><th>SEO Score</th><th>Optimization Recommendations</th><th>Status</th><th>Actions</th></tr>
        ${posts
          .map((p: any) => {
            const analysis = analyzePostSeo(p);
            return `<tr>
              <td><a href="/watch/${escapeHtml(p.slug)}" target="_blank" style="color:#fff;text-decoration:underline;">${escapeHtml(p.title)}</a></td>
              <td><b>${analysis.score}/100</b></td>
              <td>${escapeHtml(analysis.issues.join(' ') || 'Fully Optimized')}</td>
              <td>${escapeHtml(p.status)}</td>
              <td style="display:flex;gap:6px;">
                <form method="post" action="/admin/posts/remove"><input type="hidden" name="id" value="${p.id}"/><button type="submit" class="btn-dark" style="padding:4px 8px;">Set 410</button></form>
                <form method="post" action="/admin/posts/delete"><input type="hidden" name="id" value="${p.id}"/><button type="submit" style="background:#7f1d1d;padding:4px 8px;">Delete</button></form>
              </td>
            </tr>`;
          })
          .join('')}
      </table>
    </div>

    <!-- 4. PROGRAMMATIC CATEGORIES, TAGS & KEYWORD RESEARCH -->
    <div class="card no-print">
      <h2 style="margin-top:0;">4. Programmatic SEO Categories &amp; Tags</h2>
      <form method="post" action="/admin/categories">
        <div class="grid4">
          <input name="name" required placeholder="Category Name" />
          <input name="slug" required placeholder="category-slug" />
          <input name="h1_title" required placeholder="Unique Category H1" />
          <input name="meta_title" required placeholder="Unique SEO Meta Title" />
        </div>
        <div class="grid4">
          <input name="meta_description" required placeholder="Unique Meta Description" />
          <input name="primary_keyword" placeholder="Primary Target Keyword" />
        </div>
        <textarea name="intro_html" rows="2" placeholder="Original Category Introduction..."></textarea>
        <textarea name="supporting_text" rows="2" placeholder="Supporting SEO information..."></textarea>
        <button type="submit">Save Category</button>
      </form>

      <h3 style="margin:16px 0 6px;font-size:1rem;">Tags (Toggle Indexability)</h3>
      <table>
        <tr><th>Tag</th><th>Slug</th><th>Indexable</th><th>Action</th></tr>
        ${tags
          .map(
            (t: any) =>
              `<tr><td>${escapeHtml(t.name)}</td><td>/tag/${escapeHtml(t.slug)}</td><td>${t.is_indexable ? 'INDEX' : 'NOINDEX'}</td>
              <td><form method="post" action="/admin/tags/toggle"><input type="hidden" name="id" value="${t.id}"/><input type="hidden" name="next" value="${t.is_indexable ? '0' : '1'}"/><button type="submit" class="btn-dark" style="padding:4px 8px;">Toggle</button></form></td></tr>`
          )
          .join('')}
      </table>

      <h3 style="margin:18px 0 6px;font-size:1rem;">Keyword Research &amp; Cannibalization Map</h3>
      <form method="post" action="/admin/keywords" class="grid4">
        <input name="keyword" required placeholder="Keyword / Long-Tail Phrase" />
        <select name="keyword_type">
          <option value="primary">Primary</option><option value="secondary">Secondary</option>
          <option value="long_tail">Long-Tail</option><option value="related">Related</option>
        </select>
        <select name="search_intent">
          <option value="exploratory">Exploratory</option><option value="transactional">Transactional</option>
          <option value="navigational">Navigational</option><option value="informational">Informational</option>
        </select>
        <input name="target_url" required placeholder="/category/slug or /watch/slug" />
        <button type="submit">Assign Keyword</button>
      </form>
      <table>
        <tr><th>Keyword</th><th>Type</th><th>Intent</th><th>Target Page</th><th>Remove</th></tr>
        ${(kwRes.data || [])
          .map(
            (k: any) =>
              `<tr><td>${escapeHtml(k.keyword)}</td><td>${k.keyword_type}</td><td>${k.search_intent}</td><td>${escapeHtml(k.target_url)}</td>
              <td><form method="post" action="/admin/keywords/delete"><input type="hidden" name="id" value="${k.id}"/><button type="submit" class="btn-dark" style="padding:4px 8px;">✕</button></form></td></tr>`
          )
          .join('')}
      </table>
    </div>

    <!-- 5. REDIRECTS, BACKLINKS & DMCA COMPLIANCE -->
    <div class="card no-print">
      <h2 style="margin-top:0;">5. 301/410 Redirects, Backlinks &amp; DMCA Queue</h2>
      <form method="post" action="/admin/redirects" class="grid4">
        <input name="source_path" required placeholder="/old-path" />
        <input name="target_url" placeholder="/new-path (blank for 410)" />
        <select name="status_code"><option value="301">301 Permanent</option><option value="302">302 Temporary</option><option value="410">410 Gone</option></select>
        <button type="submit">Save Redirect</button>
      </form>
      <table>
        <tr><th>Source</th><th>Target</th><th>Status</th><th>Hits</th></tr>
        ${(redRes.data || [])
          .map(
            (r: any) =>
              `<tr><td>${escapeHtml(r.source_path)}</td><td>${escapeHtml(r.target_url || 'GONE')}</td><td>${r.status_code}</td><td>${r.hits}</td></tr>`
          )
          .join('')}
      </table>

      <h3 style="margin:18px 0 6px;font-size:1rem;">Pending DMCA / Removal Requests (${(dmcaRes.data || []).length})</h3>
      <table>
        <tr><th>Type</th><th>Target URL</th><th>Reporter</th><th>Details</th><th>Action</th></tr>
        ${(dmcaRes.data || [])
          .map(
            (d: any) =>
              `<tr><td><b>${escapeHtml(d.request_type)}</b></td><td>${escapeHtml(d.target_url)}</td><td>${escapeHtml(d.reporter_email)}</td><td>${escapeHtml(d.details.slice(0, 120))}</td>
              <td><form method="post" action="/admin/dmca/approve"><input type="hidden" name="id" value="${d.id}"/><input type="hidden" name="target_url" value="${escapeHtml(d.target_url)}"/><button type="submit">Remove &amp; Set 410</button></form></td></tr>`
          )
          .join('')}
      </table>

      <h3 style="margin:18px 0 6px;font-size:1rem;">Backlink Authority Monitor</h3>
      <form method="post" action="/admin/backlinks" class="grid4">
        <input name="referring_domain" required placeholder="referringdomain.com" />
        <input name="source_url" type="url" required placeholder="https://referringdomain.com/article" />
        <input name="target_url" required placeholder="/category/slug" />
        <input name="anchor_text" placeholder="Anchor Text" />
        <button type="submit">Track Backlink</button>
      </form>
      <table>
        <tr><th>Domain</th><th>Source</th><th>Target</th><th>Anchor</th><th>Status</th></tr>
        ${(blRes.data || [])
          .map(
            (b: any) =>
              `<tr><td>${escapeHtml(b.referring_domain)}</td><td>${escapeHtml(b.source_url)}</td><td>${escapeHtml(b.target_url)}</td><td>${escapeHtml(b.anchor_text)}</td><td>${escapeHtml(b.link_status)}</td></tr>`
          )
          .join('')}
      </table>
    </div>
  </div></body></html>`);
});

// ============================================================
// ADMIN CRUD & AUTOMATION ENDPOINTS
// ============================================================
adminRoutes.post('/settings', async (c) => {
  const b = await c.req.parseBody();
  const sb = getSupabase(c.env);
  const siteDomain = String(b.site_domain || '').trim();
  await sb
    .from('site_settings')
    .update({
      site_name: String(b.site_name || 'VelvetX').trim(),
      site_domain: siteDomain,
      gsc_verification_code: String(b.gsc_verification_code || '').trim(),
      robots_extra_rules: String(b.robots_extra_rules || '').trim(),
      contact_email: String(b.contact_email || '').trim(),
      rta_enabled: b.rta_enabled === '1'
    })
    .eq('id', 1);

  await purgePublicEdgeCache(siteDomain);
  return c.redirect('/admin');
});

adminRoutes.post('/sitemap/resync', async (c) => {
  const sb = getSupabase(c.env);
  const settings = await getSiteSettings(sb, c.env);
  await sb.from('sitemap_sync_state').update({ last_modified: new Date().toISOString() }).neq('section', '');
  await purgePublicEdgeCache(settings.site_domain);
  return c.redirect('/admin');
});

adminRoutes.post('/posts', async (c) => {
  const b = await c.req.parseBody();
  const sb = getSupabase(c.env);
  const slug = String(b.slug || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-|-$/g, '');

  const { data: created } = await sb
    .from('posts')
    .insert({
      title: String(b.title).trim(),
      slug,
      category_id: b.category_id ? String(b.category_id) : null,
      primary_keyword: String(b.primary_keyword || '').trim(),
      meta_title: b.meta_title ? String(b.meta_title).trim() : null,
      meta_description: b.meta_description ? String(b.meta_description).trim() : null,
      video_url: String(b.video_url).trim(),
      thumbnail_url: String(b.thumbnail_url).trim(),
      thumbnail_alt: String(b.thumbnail_alt).trim(),
      duration_seconds: Math.max(1, Number(b.duration_seconds || 60)),
      description: String(b.description).trim(),
      consent_verified: b.consent_verified === '1',
      legal_owner_verified: b.consent_verified === '1',
      age_verified_performers: b.consent_verified === '1',
      status: 'published'
    })
    .select('id')
    .single();

  // Upsert Tags and link to Post
  const rawTags = String(b.tags_csv || '')
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);

  if (created && rawTags.length > 0) {
    for (const tagName of rawTags) {
      const tagSlug = tagName.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '');
      if (!tagSlug) continue;
      const { data: tagRow } = await sb
        .from('tags')
        .upsert({ name: tagName, slug: tagSlug }, { onConflict: 'slug' })
        .select('id')
        .single();
      if (tagRow) {
        await sb.from('post_tags').upsert({ post_id: created.id, tag_id: tagRow.id });
      }
    }
  }

  const settings = await getSiteSettings(sb, c.env);
  await purgePublicEdgeCache(settings.site_domain);
  return c.redirect('/admin');
});

adminRoutes.post('/posts/remove', async (c) => {
  const b = await c.req.parseBody();
  const sb = getSupabase(c.env);
  await sb.from('posts').update({ status: 'removed', is_indexable: false }).eq('id', String(b.id));
  const settings = await getSiteSettings(sb, c.env);
  await purgePublicEdgeCache(settings.site_domain);
  return c.redirect('/admin');
});

adminRoutes.post('/posts/delete', async (c) => {
  const b = await c.req.parseBody();
  const sb = getSupabase(c.env);
  await sb.from('posts').delete().eq('id', String(b.id));
  const settings = await getSiteSettings(sb, c.env);
  await purgePublicEdgeCache(settings.site_domain);
  return c.redirect('/admin');
});

adminRoutes.post('/categories', async (c) => {
  const b = await c.req.parseBody();
  const sb = getSupabase(c.env);
  const slug = String(b.slug).toLowerCase().trim().replace(/[^a-z0-9-]+/g, '-');
  await sb.from('categories').upsert(
    {
      name: String(b.name).trim(),
      slug,
      h1_title: String(b.h1_title).trim(),
      meta_title: String(b.meta_title).trim(),
      meta_description: String(b.meta_description).trim(),
      primary_keyword: String(b.primary_keyword || '').trim(),
      intro_html: String(b.intro_html || '').trim(),
      supporting_text: String(b.supporting_text || '').trim()
    },
    { onConflict: 'slug' }
  );
  const settings = await getSiteSettings(sb, c.env);
  await purgePublicEdgeCache(settings.site_domain);
  return c.redirect('/admin');
});

adminRoutes.post('/tags/toggle', async (c) => {
  const b = await c.req.parseBody();
  const sb = getSupabase(c.env);
  await sb.from('tags').update({ is_indexable: b.next === '1' }).eq('id', String(b.id));
  return c.redirect('/admin');
});

adminRoutes.post('/keywords', async (c) => {
  const b = await c.req.parseBody();
  const sb = getSupabase(c.env);
  await sb.from('seo_keywords').insert({
    keyword: String(b.keyword).trim(),
    keyword_type: String(b.keyword_type),
    search_intent: String(b.search_intent),
    target_url: String(b.target_url).trim()
  });
  return c.redirect('/admin');
});

adminRoutes.post('/keywords/delete', async (c) => {
  const b = await c.req.parseBody();
  const sb = getSupabase(c.env);
  await sb.from('seo_keywords').delete().eq('id', String(b.id));
  return c.redirect('/admin');
});

adminRoutes.post('/redirects', async (c) => {
  const b = await c.req.parseBody();
  const sb = getSupabase(c.env);
  await sb.from('seo_redirects').upsert(
    {
      source_path: String(b.source_path).trim(),
      target_url: b.target_url ? String(b.target_url).trim() : null,
      status_code: Number(b.status_code || 301)
    },
    { onConflict: 'source_path' }
  );
  return c.redirect('/admin');
});

adminRoutes.post('/dmca/approve', async (c) => {
  const b = await c.req.parseBody();
  const sb = getSupabase(c.env);
  let path = String(b.target_url || '');
  try {
    path = new URL(path).pathname;
  } catch {
    // keep raw path if not full URL
  }
  await sb.from('removal_requests').update({ status: 'removed_410' }).eq('id', String(b.id));
  await sb
    .from('seo_redirects')
    .upsert({ source_path: path, status_code: 410, target_url: null }, { onConflict: 'source_path' });

  if (path.startsWith('/watch/')) {
    const slug = path.replace('/watch/', '');
    await sb.from('posts').update({ status: 'removed', is_indexable: false }).eq('slug', slug);
  }
  const settings = await getSiteSettings(sb, c.env);
  await purgePublicEdgeCache(settings.site_domain);
  return c.redirect('/admin');
});

adminRoutes.post('/backlinks', async (c) => {
  const b = await c.req.parseBody();
  const sb = getSupabase(c.env);
  await sb.from('backlinks').upsert(
    {
      referring_domain: String(b.referring_domain).trim(),
      source_url: String(b.source_url).trim(),
      target_url: String(b.target_url).trim(),
      anchor_text: String(b.anchor_text || '').trim()
    },
    { onConflict: 'source_url' }
  );
  return c.redirect('/admin');
});

adminRoutes.post('/audit/run', async (c) => {
  await runEnterpriseSeoAudit(c.env, 'manual_admin');
  return c.redirect('/admin');
});

adminRoutes.get('/audit/csv', async (c) => {
  const sb = getSupabase(c.env);
  const { data } = await sb
    .from('seo_audit_reports')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  const issues: any[] = data?.issues_json || [];
  const csv = ['Priority,URL,Issue,Recommended Fix']
    .concat(
      issues.map(
        (i) =>
          `"${i.priority}","${String(i.url).replace(/"/g, '""')}","${String(i.issue).replace(/"/g, '""')}","${String(i.fix).replace(/"/g, '""')}"`
      )
    )
    .join('\n');

  c.header('Content-Type', 'text/csv; charset=utf-8');
  c.header('Content-Disposition', 'attachment; filename="enterprise-seo-audit.csv"');
  return c.body(csv);
});

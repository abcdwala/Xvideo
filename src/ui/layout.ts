import type { PostItem, SiteSettings } from '../types';
import { escapeHtml, renderSeoHeadTags, SeoHeadInput } from '../seo/engine';

export interface DrawerNav {
  categories: { name: string; slug: string }[];
  tags: { name: string; slug: string }[];
}

export function formatDuration(seconds: number): string {
  const total = Math.max(1, Math.floor(seconds || 60));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

export function renderPageLayout(opts: {
  settings: SiteSettings;
  seo: SeoHeadInput;
  nav: DrawerNav;
  bodyHtml: string;
  searchQuery?: string;
}): string {
  const { settings, seo, nav, bodyHtml, searchQuery = '' } = opts;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  ${renderSeoHeadTags(settings, seo)}
  <style>
    :root{
      --bg:#0a0a0e;--surface:#14141c;--surface2:#1c1c27;--border:#262636;
      --text:#f3f4f8;--muted:#9ea0b8;--accent:#e11d48;--accent-hover:#be123c;
    }
    *{box-sizing:border-box;margin:0;padding:0;}
    html{scroll-behavior:smooth;}
    body{background:var(--bg);color:var(--text);font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;line-height:1.5;-webkit-font-smoothing:antialiased;}
    a{color:inherit;text-decoration:none;}
    /* Sticky Header (NO HERO BANNER) */
    header{position:sticky;top:0;z-index:40;background:rgba(10,10,14,.96);backdrop-filter:blur(8px);border-bottom:1px solid var(--border);}
    .hdr{max-width:1380px;margin:0 auto;padding:11px 16px;display:flex;align-items:center;gap:12px;}
    .menu-btn{background:var(--surface);border:1px solid var(--border);width:42px;height:40px;border-radius:8px;cursor:pointer;display:flex;flex-direction:column;justify-content:center;align-items:center;gap:5px;flex-shrink:0;}
    .menu-btn:hover{border-color:var(--accent);}
    .menu-btn span{width:20px;height:2px;background:var(--text);display:block;border-radius:2px;}
    .brand{font-weight:800;font-size:1.22rem;letter-spacing:-0.02em;color:#fff;white-space:nowrap;display:flex;align-items:center;gap:4px;}
    .brand b{background:var(--accent);color:#fff;font-size:.7rem;padding:2px 6px;border-radius:5px;letter-spacing:.03em;}
    .search-form{flex:1;max-width:560px;margin-left:auto;display:flex;gap:6px;}
    .search-form input{width:100%;background:var(--surface);border:1px solid var(--border);color:var(--text);padding:9px 14px;border-radius:8px;font-size:.94rem;outline:none;}
    .search-form input:focus{border-color:var(--accent);}
    .search-form button{background:var(--accent);color:#fff;border:none;padding:0 16px;border-radius:8px;font-weight:600;cursor:pointer;white-space:nowrap;}
    .search-form button:hover{background:var(--accent-hover);}

    /* 3-Line Slide Drawer */
    .drawer-backdrop{position:fixed;inset:0;background:rgba(0,0,0,.68);z-index:60;display:none;}
    .drawer-backdrop.open{display:block;}
    .drawer{position:fixed;top:0;left:0;bottom:0;width:310px;max-width:86vw;background:var(--surface);border-right:1px solid var(--border);z-index:70;transform:translateX(-100%);transition:transform .22s cubic-bezier(.2,.8,.2,1);overflow-y:auto;padding:18px;}
    .drawer.open{transform:translateX(0);}
    .drawer-top{display:flex;justify-content:space-between;align-items:center;padding-bottom:12px;border-bottom:1px solid var(--border);}
    .drawer h3{font-size:.76rem;text-transform:uppercase;color:var(--muted);letter-spacing:.08em;margin:18px 0 10px;}
    .drawer-list{display:flex;flex-direction:column;gap:6px;}
    .drawer-list a{padding:8px 11px;border-radius:7px;background:var(--surface2);font-size:.9rem;transition:background .15s;}
    .drawer-list a:hover{background:var(--accent);color:#fff;}
    .tag-pills{display:flex;flex-wrap:wrap;gap:6px;}
    .tag-pills a{padding:5px 10px;border-radius:999px;background:var(--surface2);border:1px solid var(--border);font-size:.8rem;}
    .tag-pills a:hover{border-color:var(--accent);color:#fff;}

    /* Main Content & 20-Post Responsive Grid */
    main{max-width:1380px;margin:0 auto;padding:18px 16px 44px;min-height:76vh;}
    .page-h1{font-size:1.28rem;font-weight:700;margin-bottom:14px;}
    .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(265px,1fr));gap:16px;}
    .card{background:var(--surface);border:1px solid var(--border);border-radius:10px;overflow:hidden;transition:transform .15s ease,border-color .15s ease;}
    .card:hover{transform:translateY(-2px);border-color:#3c3c56;}
    .thumb-wrap{position:relative;aspect-ratio:16/9;background:#000;overflow:hidden;}
    .thumb-wrap img{width:100%;height:100%;object-fit:cover;display:block;}
    .dur{position:absolute;bottom:6px;right:6px;background:rgba(0,0,0,.82);color:#fff;font-size:.74rem;padding:2px 6px;border-radius:4px;font-weight:600;}
    .card-body{padding:10px 12px;}
    .card-title{font-size:.94rem;font-weight:600;line-height:1.35;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;}
    .card-meta{margin-top:7px;font-size:.79rem;color:var(--muted);display:flex;justify-content:space-between;align-items:center;}

    /* Unique Count-Free Pagination (Zero total count ever shown) */
    .pager{display:flex;justify-content:center;align-items:center;gap:8px;margin-top:30px;flex-wrap:wrap;}
    .pager a,.pager span{padding:9px 15px;border-radius:999px;background:var(--surface);border:1px solid var(--border);font-size:.88rem;font-weight:600;}
    .pager a:hover{border-color:var(--accent);}
    .pager .cur{background:var(--accent);border-color:var(--accent);color:#fff;}
    .pager .disabled{opacity:.38;pointer-events:none;}

    /* Watch & Legal Sections */
    .breadcrumb{font-size:.84rem;color:var(--muted);margin-bottom:12px;display:flex;flex-wrap:wrap;gap:6px;}
    .breadcrumb a:hover{color:#fff;}
    .player-box{background:#000;border-radius:12px;overflow:hidden;aspect-ratio:16/9;max-height:74vh;border:1px solid var(--border);}
    .section-block{margin-top:34px;border-top:1px solid var(--border);padding-top:20px;}
    .section-title{font-size:1.08rem;font-weight:700;margin-bottom:14px;}
    .btn-primary{background:var(--accent);color:#fff;border:none;padding:10px 20px;border-radius:8px;font-weight:700;cursor:pointer;}
    .btn-ghost{background:var(--surface2);color:#fff;border:1px solid var(--border);padding:8px 14px;border-radius:8px;cursor:pointer;}

    /* Footer */
    footer{border-top:1px solid var(--border);padding:26px 16px;text-align:center;color:var(--muted);font-size:.84rem;}
    .ft-links{display:flex;flex-wrap:wrap;justify-content:center;gap:16px;margin-bottom:10px;}
    .ft-links a:hover{color:#fff;text-decoration:underline;}

    /* Crawler-Safe 18+ Age Verification Overlay */
    .age-gate{position:fixed;inset:0;z-index:100;background:rgba(8,8,12,.95);display:none;align-items:center;justify-content:center;padding:20px;}
    .age-box{max-width:440px;background:var(--surface);border:1px solid var(--border);border-radius:14px;padding:26px;text-align:center;}
    .age-box h2{margin-bottom:10px;font-size:1.35rem;}
    .age-box p{color:var(--muted);font-size:.92rem;margin-bottom:18px;}
    .age-actions{display:flex;gap:10px;justify-content:center;}

    @media (max-width:600px){
      .hdr{gap:8px;padding:10px 12px;}
      .brand{font-size:1.05rem;}
      .search-form button{padding:0 12px;font-size:.86rem;}
      .grid{grid-template-columns:repeat(auto-fill,minmax(165px,1fr));gap:10px;}
    }
  </style>
</head>
<body>
  <header>
    <div class="hdr">
      <button class="menu-btn" id="openDrawer" aria-label="Open Categories and Tags menu" aria-expanded="false">
        <span></span><span></span><span></span>
      </button>
      <a class="brand" href="/">${escapeHtml(settings.site_name)}<b>18+</b></a>
      <form class="search-form" action="/search" method="get" role="search">
        <input type="search" name="q" value="${escapeHtml(searchQuery)}" placeholder="Search videos..." aria-label="Search videos" />
        <button type="submit">Search</button>
      </form>
    </div>
  </header>

  <div class="drawer-backdrop" id="drawerBackdrop"></div>
  <aside class="drawer" id="sideDrawer" aria-label="Categories and Tags Drawer">
    <div class="drawer-top">
      <strong style="font-size:1.08rem;">${escapeHtml(settings.site_name)}</strong>
      <button id="closeDrawer" class="btn-ghost" aria-label="Close menu" style="padding:4px 10px;">✕</button>
    </div>
    <h3>Categories</h3>
    <nav class="drawer-list" aria-label="Categories">
      ${
        nav.categories.length
          ? nav.categories.map((c) => `<a href="/category/${escapeHtml(c.slug)}">${escapeHtml(c.name)}</a>`).join('')
          : '<span style="color:var(--muted);font-size:.85rem;">No categories yet</span>'
      }
    </nav>
    <h3>Tags</h3>
    <div class="tag-pills">
      ${
        nav.tags.length
          ? nav.tags.map((t) => `<a href="/tag/${escapeHtml(t.slug)}">${escapeHtml(t.name)}</a>`).join('')
          : '<span style="color:var(--muted);font-size:.85rem;">No tags yet</span>'
      }
    </div>
    <h3>Compliance &amp; Legal</h3>
    <nav class="drawer-list" aria-label="Compliance Links">
      <a href="/privacy-policy">Privacy Policy</a>
      <a href="/copyright">Copyright Policy</a>
      <a href="/dmca">DMCA Takedown</a>
      <a href="/terms">Terms &amp; Conditions</a>
      <a href="/2257-compliance">18 U.S.C. § 2257</a>
      <a href="/removal-request">Content Removal Request</a>
    </nav>
  </aside>

  <main>${bodyHtml}</main>

  <footer>
    <div class="ft-links">
      <a href="/privacy-policy">Privacy Policy</a>
      <a href="/copyright">Copyright</a>
      <a href="/dmca">DMCA</a>
      <a href="/terms">Terms &amp; Conditions</a>
      <a href="/2257-compliance">18 U.S.C. 2257</a>
      <a href="/removal-request">Removal Request</a>
    </div>
    <p>18+ Adults Only · SafeSearch Compliant · &copy; ${new Date().getFullYear()} ${escapeHtml(settings.site_name)}</p>
  </footer>

  <div class="age-gate" id="ageGate" role="dialog" aria-modal="true" aria-labelledby="ageTitle">
    <div class="age-box">
      <h2 id="ageTitle">18+ Adult Content Notice</h2>
      <p>This website contains sexually explicit adult material intended strictly for adults aged 18 years or older.</p>
      <div class="age-actions">
        <button class="btn-primary" id="ageEnter">I am 18+ · Enter</button>
        <a class="btn-ghost" href="https://www.google.com" rel="nofollow">Exit</a>
      </div>
    </div>
  </div>

  <script>
    (function(){
      var d=document.getElementById('sideDrawer'),b=document.getElementById('drawerBackdrop'),btn=document.getElementById('openDrawer');
      function toggle(open){d.classList.toggle('open',open);b.classList.toggle('open',open);btn.setAttribute('aria-expanded',open?'true':'false');}
      btn.addEventListener('click',function(){toggle(true);},{passive:true});
      document.getElementById('closeDrawer').addEventListener('click',function(){toggle(false);},{passive:true});
      b.addEventListener('click',function(){toggle(false);},{passive:true});
      var isBot=/bot|crawler|spider|googlebot|bingbot|yandex|duckduckbot/i.test(navigator.userAgent);
      if(!isBot && !localStorage.getItem('vx_age_18')){
        document.getElementById('ageGate').style.display='flex';
      }
      document.getElementById('ageEnter').addEventListener('click',function(){
        localStorage.setItem('vx_age_18','1');
        document.getElementById('ageGate').style.display='none';
      },{passive:true});
    })();
  </script>
</body>
</html>`;
}

export function renderPostGrid(posts: PostItem[]): string {
  if (posts.length === 0) {
    return '<p style="color:var(--muted);padding:36px 0;text-align:center;">No videos available right now.</p>';
  }

  return `<div class="grid">
    ${posts
      .map((p, idx) => {
        const loadingAttr = idx < 4 ? 'loading="eager" fetchpriority="high"' : 'loading="lazy"';
        return `<article class="card">
          <a href="/watch/${escapeHtml(p.slug)}">
            <div class="thumb-wrap">
              <img src="${escapeHtml(p.thumbnail_url)}" alt="${escapeHtml(p.thumbnail_alt)}" width="${p.thumbnail_width || 1280}" height="${p.thumbnail_height || 720}" ${loadingAttr} decoding="async" />
              <span class="dur">${formatDuration(p.duration_seconds)}</span>
            </div>
            <div class="card-body">
              <h2 class="card-title">${escapeHtml(p.title)}</h2>
              <div class="card-meta">
                <span>${escapeHtml(p.category_name || 'Featured')}</span>
                <time datetime="${new Date(p.published_at).toISOString()}">${new Date(p.published_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</time>
              </div>
            </div>
          </a>
        </article>`;
      })
      .join('')}
  </div>`;
}

/**
 * Unique Count-Free Pagination:
 * - Never displays total available posts or total page count.
 * - Shows sliding window of previous visited steps + dynamic Next step only when LIMIT+1 confirmed more rows.
 */
export function renderUniquePagination(
  basePath: string,
  currentPage: number,
  hasPrev: boolean,
  hasNext: boolean
): string {
  if (!hasPrev && !hasNext) return '';

  const buildUrl = (p: number) => {
    if (p <= 1) return basePath;
    const sep = basePath.includes('?') ? '&' : '?';
    return `${basePath}${sep}page=${p}`;
  };

  const prevWindow: number[] = [];
  for (let p = Math.max(1, currentPage - 2); p < currentPage; p++) {
    prevWindow.push(p);
  }

  return `<nav class="pager" aria-label="Feed Navigation">
    ${hasPrev ? `<a href="${escapeHtml(buildUrl(currentPage - 1))}" rel="prev">← Newer</a>` : `<span class="disabled">← Newer</span>`}
    ${prevWindow.map((p) => `<a href="${escapeHtml(buildUrl(p))}">${p}</a>`).join('')}
    <span class="cur" aria-current="page">${currentPage}</span>
    ${hasNext ? `<a href="${escapeHtml(buildUrl(currentPage + 1))}">${currentPage + 1}</a>` : ''}
    ${hasNext ? `<a href="${escapeHtml(buildUrl(currentPage + 1))}" rel="next">Older →</a>` : `<span class="disabled">Older →</span>`}
  </nav>`;
}

import type { PostItem, SiteSettings } from '../types';

export function escapeHtml(str: string): string {
  return (str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatIsoDuration(seconds: number): string {
  const s = Math.max(1, Math.floor(seconds || 60));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  return `PT${h > 0 ? `${h}H` : ''}${m > 0 ? `${m}M` : ''}${rem}S`;
}

export interface SeoHeadInput {
  title: string;
  description: string;
  canonicalUrl: string;
  noindex?: boolean;
  prevUrl?: string | null;
  nextUrl?: string | null;
  ogImage?: string;
  ogType?: 'website' | 'video.other';
  schemas?: Record<string, unknown>[];
}

export function renderSeoHeadTags(settings: SiteSettings, seo: SeoHeadInput): string {
  const robots = seo.noindex
    ? 'noindex, follow'
    : 'index, follow, max-image-preview:large, max-video-preview:-1';

  const jsonLdScripts = (seo.schemas || [])
    .map((schema) => {
      // Escape '<' inside JSON-LD to prevent script tag breakout
      const safeJson = JSON.stringify(schema).replace(/</g, '\\u003c');
      return `<script type="application/ld+json">${safeJson}</script>`;
    })
    .join('\n  ');

  return `
  <title>${escapeHtml(seo.title)}</title>
  <meta name="description" content="${escapeHtml(seo.description)}" />
  <meta name="robots" content="${robots}" />
  <link rel="canonical" href="${escapeHtml(seo.canonicalUrl)}" />
  ${seo.prevUrl ? `<link rel="prev" href="${escapeHtml(seo.prevUrl)}" />` : ''}
  ${seo.nextUrl ? `<link rel="next" href="${escapeHtml(seo.nextUrl)}" />` : ''}
  ${settings.rta_enabled ? `<meta name="rating" content="adult" />\n  <meta name="rating" content="RTA-5042-1996-1400-1577-RTA" />` : ''}
  ${settings.gsc_verification_code ? `<meta name="google-site-verification" content="${escapeHtml(settings.gsc_verification_code)}" />` : ''}
  <meta property="og:site_name" content="${escapeHtml(settings.site_name)}" />
  <meta property="og:title" content="${escapeHtml(seo.title)}" />
  <meta property="og:description" content="${escapeHtml(seo.description)}" />
  <meta property="og:url" content="${escapeHtml(seo.canonicalUrl)}" />
  <meta property="og:type" content="${seo.ogType || 'website'}" />
  ${seo.ogImage ? `<meta property="og:image" content="${escapeHtml(seo.ogImage)}" />` : ''}
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${escapeHtml(seo.title)}" />
  <meta name="twitter:description" content="${escapeHtml(seo.description)}" />
  ${seo.ogImage ? `<meta name="twitter:image" content="${escapeHtml(seo.ogImage)}" />` : ''}
  ${jsonLdScripts}`;
}

export function buildOrganizationAndWebsiteSchema(settings: SiteSettings) {
  const base = settings.site_domain.replace(/\/$/, '');
  return [
    {
      '@context': 'https://schema.org',
      '@type': 'Organization',
      name: settings.site_name,
      url: base
    },
    {
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      name: settings.site_name,
      url: base,
      potentialAction: {
        '@type': 'SearchAction',
        target: `${base}/search?q={search_term_string}`,
        'query-input': 'required name=search_term_string'
      }
    }
  ];
}

export function buildWebPageSchema(title: string, description: string, url: string) {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    name: title,
    description,
    url
  };
}

export function buildBreadcrumbSchema(items: { name: string; url: string }[]) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, idx) => ({
      '@type': 'ListItem',
      position: idx + 1,
      name: item.name,
      item: item.url
    }))
  };
}

export function buildVideoAndImageSchema(settings: SiteSettings, post: PostItem) {
  const base = settings.site_domain.replace(/\/$/, '');
  const pageUrl = `${base}/watch/${post.slug}`;
  return [
    {
      '@context': 'https://schema.org',
      '@type': 'VideoObject',
      name: post.title,
      description: post.description,
      thumbnailUrl: [post.thumbnail_url],
      uploadDate: new Date(post.published_at).toISOString(),
      duration: formatIsoDuration(post.duration_seconds),
      contentUrl: post.video_url,
      embedUrl: pageUrl,
      isFamilyFriendly: false
    },
    {
      '@context': 'https://schema.org',
      '@type': 'ImageObject',
      contentUrl: post.thumbnail_url,
      name: post.thumbnail_alt,
      width: post.thumbnail_width || 1280,
      height: post.thumbnail_height || 720
    }
  ];
}

/**
 * Advanced Content Optimization Analyzer (No fake metrics)
 */
export function analyzePostSeo(post: Partial<PostItem>): { score: number; issues: string[] } {
  const issues: string[] = [];
  let score = 100;

  const title = (post.meta_title || post.title || '').trim();
  const desc = (post.meta_description || post.description || '').trim();
  const rawDescWords = (post.description || '').trim().split(/\s+/).filter(Boolean).length;
  const kw = (post.primary_keyword || '').trim().toLowerCase();

  if (title.length < 30 || title.length > 65) {
    score -= 15;
    issues.push(`Title is ${title.length} chars (ideal: 30-65).`);
  }
  if (desc.length < 110 || desc.length > 160) {
    score -= 15;
    issues.push(`Meta description is ${desc.length} chars (ideal: 110-160).`);
  }
  if (rawDescWords < 40) {
    score -= 20;
    issues.push(`Thin content (${rawDescWords} words; recommend 40+ words).`);
  }
  if (!post.thumbnail_alt || post.thumbnail_alt.trim().length < 10) {
    score -= 15;
    issues.push('Weak or missing Image ALT attribute.');
  }
  if (kw && !title.toLowerCase().includes(kw)) {
    score -= 10;
    issues.push('Primary keyword missing from Title.');
  }
  if (!post.category_id) {
    score -= 10;
    issues.push('Orphan risk: No category assigned.');
  }
  if (!post.consent_verified) {
    score -= 15;
    issues.push('Compliance alert: Performer consent not verified.');
  }

  return { score: Math.max(0, score), issues };
}

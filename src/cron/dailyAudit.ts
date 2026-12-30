import { getSupabase } from '../db/supabase';
import type { Env } from '../types';

export interface AuditIssue {
  priority: 'HIGH' | 'MEDIUM' | 'LOW';
  url: string;
  issue: string;
  fix: string;
}

export async function runEnterpriseSeoAudit(env: Env, runType = 'daily_auto') {
  const sb = getSupabase(env);

  const [postsRes, catsRes, kwRes, redirectsRes, syncRes] = await Promise.all([
    sb
      .from('posts')
      .select(
        'id, title, slug, meta_title, meta_description, description, thumbnail_alt, is_indexable, status, category_id, consent_verified'
      ),
    sb.from('categories').select('id, slug, meta_title, meta_description, is_indexable'),
    sb.from('seo_keywords').select('keyword, target_url'),
    sb.from('seo_redirects').select('source_path, target_url, status_code'),
    sb.from('sitemap_sync_state').select('*')
  ]);

  const posts = postsRes.data || [];
  const cats = catsRes.data || [];
  const keywords = kwRes.data || [];
  const redirects = redirectsRes.data || [];
  const syncStates = syncRes.data || [];

  const titleCounts: Record<string, number> = {};
  const descCounts: Record<string, number> = {};
  let missingTitles = 0;
  let missingDescs = 0;
  let missingAlt = 0;
  let orphanPages = 0;
  const issues: AuditIssue[] = [];

  for (const p of posts) {
    if (p.status !== 'published') continue;

    const t = (p.meta_title || p.title || '').trim();
    const d = (p.meta_description || p.description || '').trim();
    const rawWords = (p.description || '').trim().split(/\s+/).filter(Boolean).length;

    if (!t) {
      missingTitles++;
      issues.push({
        priority: 'HIGH',
        url: `/watch/${p.slug}`,
        issue: 'Missing title',
        fix: 'Add a unique 30-65 character title.'
      });
    } else {
      const tk = t.toLowerCase();
      titleCounts[tk] = (titleCounts[tk] || 0) + 1;
    }

    if (!d || d.length < 50) {
      missingDescs++;
      issues.push({
        priority: 'MEDIUM',
        url: `/watch/${p.slug}`,
        issue: 'Missing or short description',
        fix: 'Write a unique 110-160 character meta description.'
      });
    } else {
      const dk = d.toLowerCase();
      descCounts[dk] = (descCounts[dk] || 0) + 1;
    }

    if (rawWords < 40) {
      issues.push({
        priority: 'LOW',
        url: `/watch/${p.slug}`,
        issue: `Thin content (${rawWords} words)`,
        fix: 'Expand video description to 40+ descriptive words.'
      });
    }

    if (!p.thumbnail_alt || p.thumbnail_alt.trim().length < 5) {
      missingAlt++;
      issues.push({
        priority: 'MEDIUM',
        url: `/watch/${p.slug}`,
        issue: 'Missing Image ALT attribute',
        fix: 'Provide descriptive thumbnail ALT text.'
      });
    }

    if (!p.category_id) {
      orphanPages++;
      issues.push({
        priority: 'HIGH',
        url: `/watch/${p.slug}`,
        issue: 'Orphan page (no category assigned)',
        fix: 'Assign this video to a primary category for internal linking.'
      });
    }

    if (!p.consent_verified) {
      issues.push({
        priority: 'HIGH',
        url: `/watch/${p.slug}`,
        issue: '18+ Performer consent flag unverified',
        fix: 'Verify legal consent documentation or unpublish immediately.'
      });
    }
  }

  for (const c of cats) {
    if (!c.meta_title || !c.meta_description) {
      issues.push({
        priority: 'HIGH',
        url: `/category/${c.slug}`,
        issue: 'Category missing SEO metadata',
        fix: 'Complete meta title and meta description in Admin.'
      });
    }
  }

  const dupTitles = Object.values(titleCounts).filter((n) => n > 1).length;
  const dupDescs = Object.values(descCounts).filter((n) => n > 1).length;

  if (dupTitles > 0) {
    issues.push({
      priority: 'HIGH',
      url: 'Multiple Pages',
      issue: `${dupTitles} duplicate title(s) detected`,
      fix: 'Ensure every published video has a distinct title.'
    });
  }
  if (dupDescs > 0) {
    issues.push({
      priority: 'MEDIUM',
      url: 'Multiple Pages',
      issue: `${dupDescs} duplicate description(s) detected`,
      fix: 'Write unique descriptions for each page.'
    });
  }

  // Keyword Cannibalization Detection
  const kwTargets: Record<string, Set<string>> = {};
  for (const k of keywords) {
    const clean = k.keyword.trim().toLowerCase();
    if (!kwTargets[clean]) kwTargets[clean] = new Set();
    kwTargets[clean].add(k.target_url);
  }
  const cannibalized = Object.entries(kwTargets).filter(([, urls]) => urls.size > 1);
  for (const [kw, urls] of cannibalized) {
    issues.push({
      priority: 'HIGH',
      url: Array.from(urls).join(', '),
      issue: `Keyword cannibalization on "${kw}"`,
      fix: 'Map one primary search intent to a single canonical landing page.'
    });
  }

  // Redirect Chain Detection
  const sourcePaths = new Set(redirects.map((r) => r.source_path));
  for (const r of redirects) {
    if (r.target_url && sourcePaths.has(r.target_url)) {
      issues.push({
        priority: 'MEDIUM',
        url: r.source_path,
        issue: 'Redirect chain detected',
        fix: `Update ${r.source_path} to point directly to the final destination.`
      });
    }
  }

  // Sitemap Health Check
  if (syncStates.length === 0) {
    issues.push({
      priority: 'HIGH',
      url: '/sitemap.xml',
      issue: 'Sitemap sync table empty',
      fix: 'Run schema initialization or trigger sitemap resync.'
    });
  }

  const publishedPosts = posts.filter((p) => p.status === 'published');
  const indexableUrls =
    publishedPosts.filter((p) => p.is_indexable).length + cats.filter((c) => c.is_indexable).length + 1;
  const totalUrls = publishedPosts.length + cats.length + 1;

  const { data: report } = await sb
    .from('seo_audit_reports')
    .insert({
      run_type: runType,
      total_urls: totalUrls,
      indexable_urls: indexableUrls,
      non_indexable_urls: Math.max(0, totalUrls - indexableUrls),
      missing_titles: missingTitles,
      duplicate_titles: dupTitles,
      missing_descriptions: missingDescs,
      duplicate_descriptions: dupDescs,
      missing_alt: missingAlt,
      orphan_pages: orphanPages,
      cannibalized_keywords: cannibalized.length,
      issues_json: issues.slice(0, 250)
    })
    .select()
    .single();

  return report;
}
